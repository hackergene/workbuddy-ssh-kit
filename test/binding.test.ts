import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { CopyStatus } from '../src/copy.js';
import { WorkspaceStore } from '../src/store.js';
import { fixture } from './fixture.js';

const cli = resolve('dist/cli.cjs');
test(
  'two bound stdio sessions, explicit pin, terminal cwd and permissions remain independent',
  { timeout: 55000 },
  async (t) => {
    const a = await fixture({ host: 'one', project: 'first', terminal: true });
    t.after(() => a.close());
    const b = await fixture({ host: 'two', project: 'second', terminal: true });
    t.after(() => b.close());
    const store = new WorkspaceStore(join(a.home, "manager's data"));
    const one = store.save({ name: 'one', host: a.target.host, mode: 'shell', root: a.root });
    const two = store.save({ name: 'two', host: b.target.host, mode: 'shell', root: b.root });
    writeFileSync(join(a.root, 'info.txt'), 'A');
    writeFileSync(join(b.root, 'info.txt'), 'B');
    writeFileSync(a.config, readFileSync(b.config), { flag: 'a' });
    const env = {
      PATH: process.env.PATH!,
      HOME: a.home,
      SSH_KIT_DATA_DIR: store.directory,
      SSH_KIT_CONFIG: a.config,
    };
    async function run(cwd: string, args: string[], shell?: string) {
      const child = spawn(shell ? '/bin/sh' : process.execPath, shell ? ['-c', shell] : [cli, ...args], {
        cwd,
        env,
        timeout: 12000,
      });
      const done = once(child, 'close');
      const out: Buffer[] = [],
        err: Buffer[] = [];
      child.stdout.on('data', (value) => out.push(value));
      child.stderr.on('data', (value) => err.push(value));
      child.stdin.on('error', () => {});
      child.stdin.end(shell ? 'pwd -P\nexit\n' : '');
      const [code] = await done;
      return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() };
    }
    async function copy(action: string, id: string, ...args: string[]): Promise<CopyStatus> {
      const res = await run(a.home, ['copy', action, id, ...args]);
      assert.equal(res.code, 0, res.err);
      return JSON.parse(res.out);
    }
    const first = await copy('init', one.id);
    const second = await copy('init', two.id);
    assert(first.terminal?.startsWith('exec env '));
    mkdirSync(join(first.folder, 'src'));
    async function connect(cwd: string, params: string[] = [], project?: string) {
      const client = new Client({ name: 'scope-test', version: '1' });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [cli, 'serve', ...params],
          cwd,
          env: { ...env, ...(project ? { CODEBUDDY_PROJECT_DIR: project } : {}) },
        }),
      );
      t.after(() => client.close());
      return async (name: string, args: Record<string, unknown> = {}) =>
        CallToolResultSchema.parse(await client.callTool({ name, arguments: args })).structuredContent!;
    }
    const dedicated = await connect(first.folder, ['--project-only']);
    const unbound = await connect(a.home, ['--project-only']);
    const mixed = await connect(first.folder, [], second.folder);
    for (const [invoke, expected] of [
      [unbound, 'UNBOUND'],
      [mixed, 'WORKSPACE_MISMATCH'],
    ] as const) {
      const problem = await invoke('list_workspaces');
      assert.equal(problem.code, expected);
      assert(!('workspaces' in problem));
      assert.equal((await invoke('ssh_panel', { open_browser: true })).code, expected);
      assert.equal((await invoke('read_file', { workspace: one.id, path: 'info.txt' })).code, expected);
    }
    const alpha = await connect(join(first.folder, 'src'));
    const beta = await connect(b.home, [], second.folder);
    const pinned = await connect(a.home, ['--workspace', one.id]);
    for (const invoke of [alpha, pinned, dedicated]) {
      assert.deepEqual(await invoke('list_workspaces'), { bound: true, workspaces: [one] });
      assert.equal((await invoke('ssh_panel')).bound, true);
      assert.equal(
        (await invoke('run_command', { workspace: two.id, command: 'pwd' })).code,
        'WORKSPACE_MISMATCH',
      );
      assert.equal((await invoke('admin_review', { workspace: one.id })).code, 'UNKNOWN_TOOL');
    }
    assert.deepEqual(await beta('list_workspaces'), { bound: true, workspaces: [two] });
    assert.equal(
      (await beta('read_file', { workspace: one.id, path: 'info.txt' })).code,
      'WORKSPACE_MISMATCH',
    );
    assert.equal((await run(first.folder, ['terminal', two.id])).code, 1);
    assert.equal((await run(b.home, [], first.terminal)).code, 1);
    assert.equal((await run(second.folder, [], first.terminal)).code, 1);
    assert.equal((await run(first.folder, ['mcp-config', '--workspace', two.id])).code, 1);
    const config = JSON.parse((await run(first.folder, ['mcp-config'])).out).mcpServers['ssh-kit'];
    assert.deepEqual(config.args, [cli, 'serve', '--workspace', one.id]);
    assert.equal(config.env.SSH_KIT_DATA_DIR, store.directory);
    assert.equal(config.env.SSH_KIT_CONFIG, a.config);
    const custom = JSON.parse((await run(first.folder, ['mcp-config', '--project-only'])).out)
      .mcpServers['ssh-kit-project'];
    assert.equal(custom.env.SSH_KIT_DATA_DIR, store.directory);
    assert.deepEqual(custom.args, [cli, 'serve', '--project-only']);
    const hook = await run(a.home, ['shell-init', 'zsh']);
    assert.equal(hook.code, 0, hook.err);
    assert.match(hook.out, /WorkBuddy AI\.app/);
    assert.match(hook.out, /ZSH_EXECUTION_STRING/);
    assert.match(hook.out, /auto-terminal/);
    const options = { sync: 'off', writeBack: false, terminal: true, remoteTools: true };
    const configured = await run(first.folder, [
      'project',
      'configure',
      one.id,
      JSON.stringify(options),
    ]);
    assert.equal(configured.code, 0, configured.err);
    assert.deepEqual(JSON.parse(configured.out).project.options, options);
    const notWorkBuddy = await run(first.folder, ['terminal', '--auto', one.id]);
    assert.equal(notWorkBuddy.code, 1);
    assert.match(notWorkBuddy.err, /AUTO_TERMINAL/);
    assert(first.terminal?.includes('SSH_KIT_CONFIG='));
    assert.equal(a.connects() + b.connects(), 0);

    const [readA, readB] = await Promise.all([
      alpha('read_file', { workspace: one.id, path: 'info.txt' }),
      beta('read_file', { workspace: two.id, path: 'info.txt' }),
    ]);
    assert.equal(readA.content, 'A');
    assert.equal(readB.content, 'B');
    const term = await run(first.folder, [], first.terminal);
    assert.equal(term.code, 0, term.err);
    assert(term.out.includes(a.root), term.out);
    assert.equal(a.ptyRequests(), 1);
    assert.equal(b.ptyRequests(), 0);

    await copy('pull', one.id, 'info.txt');
    writeFileSync(join(first.folder, 'info.txt'), 'edited');
    const status = await copy('status', one.id);
    await copy('push', one.id, 'info.txt', status.files[0]!.revision!);
    assert.equal(readFileSync(join(a.root, 'info.txt'), 'utf8'), 'edited');
    assert.equal(readFileSync(join(b.root, 'info.txt'), 'utf8'), 'B');
    store.save({ ...one, mode: 'read' }, one.id);
    assert.equal((await alpha('list_workspaces')).code, 'NOT_FOUND');
    const obsolete = await connect(first.folder, ['--project-only']);
    assert.equal((await obsolete('list_workspaces')).code, 'NOT_FOUND');
    assert.equal((await pinned('run_command', { workspace: one.id, command: 'pwd' })).code, 'NOT_FOUND');
    assert.equal((await run(first.folder, [], first.terminal)).code, 1);
    assert.equal((await run(first.folder, ['list'])).code, 1);
    assert.equal(a.ptyRequests(), 1);
    assert.equal((await beta('read_file', { workspace: two.id, path: 'info.txt' })).content, 'B');
    const restored = await connect(second.folder);
    assert.deepEqual(await restored('list_workspaces'), { bound: true, workspaces: [two] });
  },
);
