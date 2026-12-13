import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverAliases } from '../src/aliases.js';
import { WorkspaceStore, dataDirectory } from '../src/store.js';
import { targetSchema, workspaceDraft, summary, relativePath } from '../src/model.js';
import { shellQuote } from '../src/ssh.js';
import { spawnSync } from 'node:child_process';
import { failure } from '../src/errors.js';

function home(t: { after: (fn: () => void) => void }) {
  const path = mkdtempSync(join(tmpdir(), 'ssh-kit-settings-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
const draft = workspaceDraft.parse({
  name: '模型服务',
  host: 'dev',
  identity: '~/.ssh/key',
  user: 'tester',
  root: '/srv/demo',
});

test('workspace IDs change when a target or permission is edited', (t) => {
  const store = new WorkspaceStore(join(home(t), 'data'));
  assert.deepEqual(store.list(), []);
  assert(!existsSync(store.directory));
  const first = store.save(draft);
  assert.equal(first.mode, 'read');
  assert.equal(statSync(store.file).mode & 0o777, 0o600);
  assert.equal(statSync(store.directory).mode & 0o777, 0o700);
  assert.deepEqual(Object.keys(summary(first)).sort(), ['host', 'id', 'mode', 'name', 'root']);
  const second = store.save({ ...draft, mode: 'edit' }, first.id);
  assert.notEqual(second.id, first.id);
  assert.throws(() => store.get(first.id), { code: 'NOT_FOUND' });
  assert.throws(() => store.save(draft, first.id), { code: 'CONFLICT' });
  assert.deepEqual(new WorkspaceStore(store.directory).get(second.id), second);
  assert.throws(() => store.save(draft), { code: 'CONFLICT' });
  store.remove(second.id);
  assert.deepEqual(store.list(), []);
});

test('corrupt, symlinked and locked config files cannot be overwritten', (t) => {
  const path = home(t);
  const store = new WorkspaceStore(path);
  writeFileSync(store.file, 'bad json');
  assert.throws(() => store.save(draft), { code: 'CONFIG' });
  assert.equal(readFileSync(store.file, 'utf8'), 'bad json');
  rmSync(store.file);
  const actual = join(path, 'target');
  writeFileSync(actual, '{}');
  symlinkSync(actual, store.file);
  assert.throws(() => store.save(draft), { code: 'CONFIG' });
  writeFileSync(store.file + '.lock', 'held');
  assert.throws(() => store.save(draft), { code: 'BUSY' });
  assert.equal(readFileSync(actual, 'utf8'), '{}');
});

test('plugin storage follows WorkBuddy and an explicit CLI override', () => {
  assert.throws(() => dataDirectory({ PLUGIN_DATA: 'project' }), { code: 'CONFIG' });
  assert.equal(dataDirectory({ PLUGIN_DATA: '/example/a' }), '/example/a');
  assert.equal(dataDirectory({ CODEBUDDY_PLUGIN_DATA: '/example/wb' }), '/example/wb');
  assert.equal(
    dataDirectory({ PLUGIN_DATA: '/example/a', SSH_KIT_DATA_DIR: '/example/b' }),
    '/example/b',
  );
});

test('config scan handles literal Host aliases, nested Include cycles, spaces and exclusions', (t) => {
  const path = home(t);
  const ssh = join(path, '.ssh');
  mkdirSync(join(ssh, 'config.d'), { recursive: true });
  writeFileSync(
    join(ssh, 'config'),
    'Host dev staging *.example !disabled # comment\nInclude config.d/*.conf\nInclude "~/\.ssh/extra file"\nHost = dev\nMatch exec "touch ignored"\n',
  );
  writeFileSync(join(ssh, 'config.d', 'a.conf'), 'host worker\nInclude config\nHost *\n');
  writeFileSync(join(ssh, 'extra file'), 'hOsT=release\n');
  writeFileSync(join(path, 'outside'), 'Host outside\n');
  symlinkSync(join(path, 'outside'), join(ssh, 'config.d', 'b.conf'));
  assert.deepEqual(discoverAliases(path), {
    aliases: ['dev', 'release', 'staging', 'worker'],
    skipped: 1,
  });
});

test('target, username and relative path validation reject unsafe inputs', () => {
  for (const host of [
    '-oX',
    'user@host',
    'host -p 22',
    'a/b',
    'hello\nworld',
    '$(date)',
    '*',
    '',
    'bad%h',
  ])
    assert(!targetSchema.safeParse({ host }).success, host);
  for (const host of ['dev', 'a_2', 'example.org', '::1', '192.0.2.1'])
    assert(targetSchema.safeParse({ host }).success);
  for (const args of [
    { user: '-u' },
    { port: 0 },
    { port: 65536 },
    { port: 1.5 },
    { identity: 'key' },
    { password: 'invalid' },
    { proxyCommand: 'ignored' },
  ])
    assert(!targetSchema.safeParse({ host: 'dev', ...args }).success);
  for (const path of ['..', '../x', 'a/../../b', '/tmp', '~/.ssh', 'x\0y', 'a\nb'])
    assert(!relativePath.safeParse(path).success);
  for (const path of ['.', "a'b.txt", '正常 目录/文件', 'src/../literal'.replace('..', '...')])
    assert(relativePath.safeParse(path).success);
});

test('POSIX quoting preserves every character and errors hide local details', () => {
  const value = " ' $USER ; echo unsafe; ' \n -- * $(date)";
  const out = spawnSync('/bin/sh', ['-c', 'printf %s ' + shellQuote(value)], { encoding: 'utf8' });
  assert.equal(out.stdout, value);
  assert(!JSON.stringify(failure(new Error('sensitive'))).includes('sensitive'));
});
