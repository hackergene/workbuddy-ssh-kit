// Opt-in acceptance test on a disposable, already trusted OpenSSH alias.
// The remote Python process owns a fresh TemporaryDirectory. Ending its stdin
// cleans up only the files it created. No listening socket or agent is installed.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { CopyStatus } from '../src/copy.js';
import { shellQuote } from '../src/ssh.js';

const fixture = `
import json, os, pathlib, platform, sys, tempfile
with tempfile.TemporaryDirectory(prefix="ssh-kit-acceptance-") as temp:
    root = pathlib.Path(temp).resolve()
    for name in ("project A 项目", "B"):
        folder = root / name
        folder.mkdir()
        (folder / "src").mkdir()
        (folder / "src" / "answer.py").write_text("value = 41\\n" if name != "B" else "value = 91\\n")
        (folder / "check.py").write_text('from src.answer import value\\nassert value == 42\\nprint("REMOTE_OK", value)\\n')
        (folder / "editor.md").write_text("draft")
        (folder / ".env").write_text("exclude")
        (folder / "AGENTS.md").write_text("exclude")
    (root / "project A 项目" / "alias").symlink_to(root / "B")
    print(json.dumps({"root": str(root), "system": platform.system(), "python":platform.python_version()}), flush=True)
    sys.stdin.readline()
print("cleaned" if not root.exists() else "leftover", flush=True)
`;

test(
  'isolated SSH server supports bound tasks, native drafts, SSH PTY, transfers and background jobs',
  { timeout: 120000 },
  async (t) => {
    const host = process.env.SSH_KIT_TEST_HOST;
    const config = process.env.SSH_KIT_TEST_CONFIG;
    assert(
      host && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(host) && config && isAbsolute(config),
      'Set SSH_KIT_TEST_HOST and SSH_KIT_TEST_CONFIG to a disposable SSH alias and an absolute OpenSSH config path.',
    );
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'ssh-kit-accept-'));
    const cli = resolve(process.env.SSH_KIT_TEST_CLI || 'dist/cli.cjs');
    const env = {
      HOME: home,
      PATH: process.env.PATH!,
      SSH_KIT_DATA_DIR: join(home, 'data'),
      SSH_KIT_CONFIG: config,
      ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}),
    };
    const hold = spawn(
      'ssh',
      [
        '-F',
        config,
        '-T',
        '-a',
        '-x',
        '-oBatchMode=yes',
        '-oStrictHostKeyChecking=yes',
        '-oClearAllForwardings=yes',
        '-oPermitLocalCommand=no',
        '-oRemoteCommand=none',
        '-oConnectTimeout=10',
        '-oUpdateHostKeys=no',
        '--',
        host,
        'exec python3 -I -S -B -u -c ' + shellQuote(fixture),
      ],
      { cwd: home, env, timeout: 115000, stdio: ['pipe', 'pipe', 'inherit'] },
    );
    const closed = once(hold, 'close');
    const lines = createInterface({ input: hold.stdout })[Symbol.asyncIterator]();
    const client = new Client({ name: 'remote-acceptance', version: '1' });
    let created = false;
    t.after(async () => {
      try {
        await client.close();
      } finally {
        hold.stdin.end();
        const [exit] = await closed;
        rmSync(home, { recursive: true, force: true });
        if (created) {
          assert.equal(exit, 0);
          assert.equal(
            (await lines.next()).value,
            'cleaned',
            'Check temporary directory cleanup on the test host.',
          );
        }
      }
    });
    const header = await lines.next();
    assert(!header.done, 'The temporary project did not start. Check the alias and its key.');
    const guest = JSON.parse(header.value);
    created = true;
    assert(
      typeof guest.root === 'string' &&
        guest.root.startsWith('/') &&
        guest.root.split('/').at(-1).startsWith('ssh-kit-acceptance-'),
    );
    t.diagnostic('SSH guest ' + guest.system + ' / Python ' + guest.python);
    const run = (...args: string[]) =>
      JSON.parse(
        execFileSync(process.execPath, [cli, ...args], {
          cwd: home,
          env,
          encoding: 'utf8',
          timeout: 30000,
        }),
      );
    const root = guest.root + '/project A 项目';
    const { id } = run('add', 'A', host, root, '--mode', 'shell');
    const b = run('add', 'B', host, guest.root + '/B', '--mode', 'read');
    const status: CopyStatus = run(
      'project',
      'configure',
      id,
      JSON.stringify({ sync: 'project', remoteTools: true, terminal: false, writeBack: true }),
    );
    assert.equal(status.project?.report?.error, undefined);
    assert.deepEqual(status.files.map((r) => r.path).sort(), ['check.py', 'editor.md', 'src/answer.py']);
    const cwd = status.folder;
    assert(!existsSync(join(cwd, 'alias')));
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, 'serve', '--project-only'],
        cwd,
        env: { ...env, CODEBUDDY_PROJECT_DIR: cwd },
      }),
    );
    async function call(name: string, args: Record<string, unknown> = {}, error?: string) {
      const result = CallToolResultSchema.parse(
        await client.callTool({
          name,
          arguments: name === 'list_workspaces' ? {} : { workspace: id, ...args },
        }),
      );
      const data = result.structuredContent!;
      if (error) {
        assert(result.isError);
        assert.equal(data.code, error);
      } else assert(!result.isError, JSON.stringify(data));
      return data;
    }
    const list = await call('list_workspaces');
    assert.equal(list.bound, true);
    assert.deepEqual(
      (list.workspaces as { id: string }[]).map((r) => r.id),
      [id],
    );
    const path = 'src/answer.py';
    await call('read_file', { path, workspace: b.id }, 'WORKSPACE_MISMATCH');
    assert.equal(((await call('search_files', { query: 'value = 41' })).matches as unknown[]).length, 1);
    const { sha256 } = await call('read_file', { path });
    await call('edit_file', { path, expected: sha256, oldText: '41', newText: '42' });
    await call('write_file', { path, expected: sha256, content: 'stale' }, 'CONFLICT');
    const test = await call('run_command', { command: 'pwd -P && python3 -B check.py' });
    assert.equal(test.exitCode, 0);
    assert.equal(String(test.stdout).trim(), root + '\nREMOTE_OK 42');
    assert.equal(readFileSync(join(cwd, path), 'utf8'), 'value = 42\n');
    const bytes = Buffer.from([0, 1, 2, 0, 255]).toString('base64');
    await call('upload_file', { path: 'data.bin', expected: 'new', base64: bytes });
    assert.equal((await call('download_file', { path: 'data.bin' })).base64, bytes);
    const { id: job } = await call('start_job', { command: 'python3 -B check.py' });
    for (let i = 0; i < 50; i++) {
      const result = await call('job_status', { job });
      if (result.exitCode === 0) {
        assert.match(String(result.stdout), /REMOTE_OK 42/);
        break;
      }
      await delay(200);
    }
    assert.equal((await call('job_status', { job })).exitCode, 0);
    const pty = execFileSync(process.execPath, [cli, 'terminal', '--here', id], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 25000,
      input: "pwd -P\nprintf 'pty-created' > terminal.md\nexit\n",
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    assert(pty.includes(root));
    writeFileSync(join(cwd, 'editor.md'), 'saved locally');
    let editor;
    for (let attempt = 0; attempt < 40; attempt++) {
      await delay(500);
      editor = await call('read_file', { path: 'editor.md' });
      if (editor.content === 'saved locally' && existsSync(join(cwd, 'terminal.md'))) break;
    }
    assert.equal(editor?.content, 'saved locally');
    assert.equal(readFileSync(join(cwd, 'terminal.md'), 'utf8'), 'pty-created');
    assert.equal((await call('read_file', { path })).content, 'value = 42\n');
  },
);
