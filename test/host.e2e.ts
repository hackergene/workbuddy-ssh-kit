// Called exclusively by scripts/check-workbuddy.mjs with its disposable profile.
// All model replies are deterministic, served on loopback. No real account is used.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { WorkingCopy } from '../src/copy.js';
import { configureProject } from '../src/project-settings.js';
import { hash } from '../src/working-files.js';
import { WorkspaceStore } from '../src/store.js';
import { fixture } from './fixture.js';

const prefix = 'mcp__plugin_ssh_kit_ssh_kit__';
const custom = 'mcp__ssh_kit_project__';
const model = 'ssh-kit-loopback';
const sandbox =
  '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))(allow network-outbound (remote unix-socket))';

export async function verifyProject(env: {
  HOME: string;
  WORKBUDDY_CONFIG_DIR: string;
  WORKBUDDY_CLI_PATH: string;
  PATH: string;
}) {
  const f = await fixture({ host: 'demo', project: 'test-project' });
  const cb = env.WORKBUDDY_CONFIG_DIR;
  assert.equal(cb, join(env.HOME, 'cb'));
  const store = new WorkspaceStore(join(cb, 'plugins/data/ssh-kit-workbuddy-plugins-local'));
  const a = store.save({ name: 'first', host: f.target.host, root: f.root, mode: 'shell' });
  const secondRoot = join(f.home, 'other');
  mkdirSync(secondRoot);
  const b = store.save({ name: 'second', host: f.target.host, root: secondRoot, mode: 'read' });
  const file = 'answer.cjs';
  const before = 'module.exports = 41;\n';
  const session = randomUUID();
  // Use the same discovery path as the WorkBuddy desktop. A catalog entry
  // alone does not prove ToolSearch and DeferExecuteTool can actually run it.
  const allowed = ['list_workspaces', 'read_file', 'edit_file', 'run_command'];
  const search = ['ToolSearch', { tool_names: allowed.map((n) => prefix + n) }] as const;
  const invoke = (name: string, params: object = {}) =>
    ['DeferExecuteTool', { toolName: prefix + name, params }] as const;
  const testProject = invoke('run_command', { workspace: a.id, command: 'pwd -P && node check.cjs' });
  let ops: ReadonlyArray<readonly [string, object] | null> = [
    search,
    invoke('list_workspaces'),
    invoke('run_command', { workspace: b.id, command: 'pwd' }),
    invoke('read_file', { workspace: a.id, path: file }),
    invoke('edit_file', {
      workspace: a.id,
      path: file,
      oldText: '41',
      newText: '42',
      expected: hash(before),
    }),
    testProject,
    ['Bash', { command: 'pwd' }],
    null,
    search,
    invoke('list_workspaces'),
    testProject,
  ];
  const responses: string[] = [];
  const calls = new Set<string>();
  let instructions = false;
  let sawHistory = false;
  const mock = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString()) as {
      messages: { role: string; content: unknown }[];
      tools?: { function: { name: string } }[];
    };
    input.tools?.forEach((tool) => calls.add(tool.function.name));
    const messages = JSON.stringify(input.messages);
    if (
      messages.includes('ssh-kit working copy') &&
      messages.includes('ssh-kit-project') &&
      messages.includes(a.id)
    )
      instructions = true;
    const i = responses.length;
    if (i === 8) sawHistory = messages.includes('SSH_REMOTE_OK_42');
    const last = input.messages.filter((m) => m.role === 'tool').at(-1);
    responses.push(JSON.stringify(last?.content ?? ''));
    const op = ops[i];
    const delta = op
      ? {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              index: 0,
              id: 'call_' + i,
              type: 'function',
              function: { name: op[0], arguments: JSON.stringify(op[1]) },
            },
          ],
        }
      : { role: 'assistant', content: 'Done' };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const emit = (delta: object, finish_reason: string | null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'chat-' + i,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      );
    emit(delta, null);
    emit({}, op ? 'tool_calls' : 'stop');
    res.end('data: [DONE]\n\n');
  });
  try {
    const copy = new WorkingCopy(store, f.transport, a);
    const { folder } = await copy.run({
      action: 'init',
      workspace: a.id,
    });
    configureProject(store, a, copy, {
      sync: 'project',
      remoteTools: true,
      writeBack: false,
      terminal: false,
    });
    writeFileSync(join(f.root, file), before);
    writeFileSync(
      join(f.root, 'check.cjs'),
      "const value=require('./answer.cjs'); if(value!==42) process.exit(1); console.log('SSH_REMOTE_OK_'+value);",
    );
    mock.listen(0, '127.0.0.1');
    await once(mock, 'listening');
    const address = mock.address();
    assert(address && typeof address !== 'string');
    writeFileSync(
      join(cb, 'models.json'),
      JSON.stringify({
        models: [
          {
            id: model,
            name: 'Offline test',
            vendor: 'local',
            apiKey: 'localhost-fixture',
            maxInputTokens: 128000,
            maxOutputTokens: 4096,
            supportsToolCall: true,
            url: 'http://127.0.0.1:' + address.port + '/v1/chat/completions',
          },
        ],
        availableModels: [model],
      }),
      { flag: 'wx', mode: 0o600 },
    );
    const run = (resume: boolean, route?: { folder: string; json: string }) =>
      promisify(execFile)(
        '/usr/bin/sandbox-exec',
        [
          '-p',
          sandbox,
          process.execPath,
          env.WORKBUDDY_CLI_PATH,
          '-p',
          resume ? 'Verify the same project again.' : 'Check the current SSH workspace.',
          '--model',
          model,
          resume ? '--resume' : '--session-id',
          route ? randomUUID() : session,
          ...(route ? ['--strict-mcp-config', '--mcp-config', route.json] : []),
          '--output-format',
          'stream-json',
          '--verbose',
          ...(route ? ['--tools', 'Bash,PowerShell,Read,Glob,Grep,Edit,Write,NoDefer(mcp__*)'] : []),
          '--permission-mode',
          'default',
          '--allowedTools',
          'Bash(pwd)',
          'ToolSearch',
          'DeferExecuteTool',
          ...allowed.map((name) => (route ? custom : prefix) + name),
        ],
        {
          cwd: route?.folder ?? folder,
          env: { ...env, SSH_KIT_CONFIG: f.config },
          timeout: 40000,
          maxBuffer: 4 * 1024 * 1024,
        },
      );
    const { stdout } = await run(false);
    assert(instructions, 'Host did not load the working copy instructions.');
    assert(calls.has('ToolSearch') && calls.has('DeferExecuteTool'));
    for (const name of ['Bash', 'PowerShell', 'Read', 'Glob', 'Grep', 'Edit', 'Write'])
      assert(!calls.has(name), 'Unexpected local tool ' + name);
    assert.equal(responses.length, 8);
    for (const name of allowed) assert(responses[1]!.includes(prefix + name));
    assert(
      responses[2]!.includes(a.id) &&
        !responses[2]!.includes(b.id) &&
        /bound\\*":true/.test(responses[2]!),
    );
    assert(responses[3]!.includes('WORKSPACE_MISMATCH'));
    assert(responses[4]!.includes(hash(before)));
    assert(responses[5]!.includes(hash(before.replace('41', '42'))));
    assert(responses[6]!.includes(f.root) && responses[6]!.includes('SSH_REMOTE_OK_42'));
    assert.equal(readFileSync(join(f.root, file), 'utf8'), before.replace('41', '42'));
    assert.equal(readFileSync(join(folder, file), 'utf8'), before.replace('41', '42'));
    assert.match(stdout, /Bash.*does not exist in the current tool set/);
    await run(true);
    assert(sawHistory, 'Host resume did not preserve the prior remote test result.');
    assert.equal(responses.length, 12);
    assert(responses[10]!.includes(a.id) && !responses[10]!.includes(b.id));
    assert(responses[11]!.includes(f.root) && responses[11]!.includes('SSH_REMOTE_OK_42'));
    console.log(
      'WorkBuddy found and executed deferred tools, verified one SSH binding, refused local tools and another project, edited 41 to 42, synced the file and reran the remote test after resume.',
    );
    // Reuse the exact same custom connector JSON in both project roots.
    // No per-host --workspace pin or test adapter may choose the target.
    const bundled = join(env.HOME, 'ssh-kit', 'workbuddy.mjs');
    const generated = await promisify(execFile)(process.execPath, [bundled, 'project-connector'], {
      cwd: env.HOME,
      env: { ...env, SSH_KIT_CONFIG: f.config },
      timeout: 5000,
    });
    const json = generated.stdout.trim();
    const server = JSON.parse(json).mcpServers['ssh-kit-project'];
    assert.equal(server.args.at(-1), '--project-only');
    assert.equal(server.env.SSH_KIT_DATA_DIR, store.directory);
    const other = new WorkingCopy(store, f.transport, b);
    const second = await other.run({ action: 'init', workspace: b.id });
    configureProject(store, b, other, {
      sync: 'off',
      remoteTools: true,
      writeBack: false,
      terminal: false,
    });
    writeFileSync(join(secondRoot, file), 'PROJECT_B_ONLY');
    for (const [cwd, active, wrong, expected] of [
      [folder, a, b, '42'],
      [second.folder, b, a, 'PROJECT_B_ONLY'],
    ] as const) {
      responses.length = 0;
      calls.clear();
      ops = [
        [custom + 'list_workspaces', {}],
        [custom + 'read_file', { workspace: active.id, path: file }],
        [custom + 'read_file', { workspace: wrong.id, path: file }],
      ];
      await run(false, { folder: cwd, json });
      assert(
        calls.has(custom + 'list_workspaces'),
        'The generated project connector was not indexed: ' +
          [...calls].filter((n) => n.includes('list_workspaces')).join(','),
      );
      assert.equal(responses.length, 4);
      assert(
        responses[1]!.includes(active.id) &&
          !responses[1]!.includes(wrong.id) &&
          responses[1]!.includes('bound'),
      );
      assert(responses[2]!.includes(expected));
      assert(responses[3]!.includes('WORKSPACE_MISMATCH'));
    }
    console.log(
      'The same generated project-only connector selected A and B from their folders and rejected cross-project reads.',
    );
  } finally {
    mock.close();
    mock.closeAllConnections();
    await f.close();
  }
}
