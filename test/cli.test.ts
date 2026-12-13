import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { join, resolve } from 'node:path';
import { fixture } from './fixture.js';

test('CLI supports short flags and reports invalid arguments as usage errors', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ssh-kit-cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve('dist/cli.cjs'), ...args], {
      cwd: home,
      env: { HOME: home, PATH: home },
      encoding: 'utf8',
      timeout: 5000,
    });
  const help = run('-h');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^workbuddy-ssh-kit .*--no-open/s);
  for (const flag of ['-v', '-V']) {
    const version = run(flag);
    assert.equal(version.status, 0);
    assert.match(version.stdout, /^\d+\.\d+\.\d+/);
    assert(help.stdout.startsWith('workbuddy-ssh-kit ' + version.stdout));
  }
  for (const args of [
    ['add', '--unknown-flag', 'a', 'b', '/tmp'],
    ['add', 'a', 'b', '/tmp', '--port'],
    ['serve', '--extra'],
    ['mcp-config', 'extra'],
    ['doctor', 'extra'],
    ['list', '--extra'],
    ['terminal'],
    ['terminal', '--extra'],
    ['terminal', 'id', 'extra'],
    ['ui', 'extra'],
    ['ui', '--no-open', '--no-open'],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stderr, 'USAGE — ' + help.stdout, args.join(' '));
  }
});

test(
  'CLI checks the host, adds a workspace and opens a PTY in the canonical folder',
  { timeout: 25000 },
  async (t) => {
    const f = await fixture({ terminal: true });
    t.after(() => f.close());
    const env = {
      HOME: f.home,
      SSH_KIT_CONFIG: f.config,
      SSH_KIT_DATA_DIR: join(f.home, 'data'),
      PATH: process.env.PATH,
    };
    async function cli(args: string[], input = '') {
      const child = spawn(process.execPath, [resolve('dist/cli.cjs'), ...args], {
        env,
        cwd: f.home,
        timeout: 8000,
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on('data', (d) => out.push(d));
      child.stderr.on('data', (d) => err.push(d));
      child.stdin.on('error', () => {});
      const done = once(child, 'close');
      child.stdin.end(input);
      const [status] = await done;
      return { status, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() };
    }
    assert.equal(JSON.parse((await cli(['doctor'])).stdout).openssh, true);
    assert.equal(f.connects(), 0);
    const first = await cli(['add', 'docs', f.target.host, f.root]);
    assert.equal(first.status, 0, first.stderr);
    const read = JSON.parse(first.stdout);
    assert.equal(read.mode, 'read');
    const refused = await cli(['terminal', read.id]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /PERMISSION/);
    assert.equal(f.ptyRequests(), 0);
    const added = await cli(['add', 'app', f.target.host, f.root, '--mode', 'shell']);
    assert.equal(added.status, 0, added.stderr);
    const shell = JSON.parse(added.stdout);
    assert.equal(shell.root, f.root);
    const interactive = await cli(['terminal', shell.id], 'pwd -P\nexit 0\n');
    assert.equal(interactive.status, 0, interactive.stderr);
    assert.equal(f.ptyRequests(), 1);
    assert.equal(interactive.stdout.trim(), f.root);
    const removed = await cli(['remove', shell.id]);
    assert.equal(removed.status, 0);
    const remaining = JSON.parse((await cli(['list'])).stdout);
    assert.deepEqual(
      remaining.workspaces.map((w: { id: string }) => w.id),
      [read.id],
    );
  },
);
