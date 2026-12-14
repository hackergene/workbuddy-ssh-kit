import assert from 'node:assert/strict';
import {
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type CopyStatus } from '../src/copy.js';
import { detectScope } from '../src/project.js';
import { WorkspaceService } from '../src/service.js';
import { WorkspaceStore } from '../src/store.js';
import { fixture } from './fixture.js';

async function setup(t: TestContext, mode: 'read' | 'edit' | 'shell' = 'edit') {
  const f = await fixture();
  t.after(() => f.close());
  mkdirSync(join(f.root, 'src'));
  const store = new WorkspaceStore(join(f.home, 'data'));
  const workspace = store.save({ name: 'test', host: f.target.host, root: f.root, mode });
  const service = new WorkspaceService(store, f.transport);
  const run = async (action: string, args: Record<string, unknown> = {}) =>
    (await service.admin('admin_copy', { workspace: workspace.id, action, ...args })) as CopyStatus;
  const init = await run('init');
  const path = "src/测试's file.md";
  const remote = join(f.root, path);
  const local = join(init.folder, path);
  const current = async () => (await run('status')).files.find((file) => file.path === path)!;
  const pull = () => run('pull', { path });
  const push = async () => run('push', { path, revision: (await current()).revision });
  const resolve = async (choice: string) =>
    run('resolve', { path, choice, revision: (await current()).revision });
  return { f, store, workspace, service, run, init, path, remote, local, current, pull, push, resolve };
}

test('only selected UTF-8 drafts are pulled, local edits survive refresh and deletes do not propagate', async (t) => {
  const { run, init, path, remote, local, current, pull, push, f } = await setup(t);
  assert.deepEqual(await run('init'), init);
  assert.equal(f.connects(), 0);
  for (const folder of ['.codebuddy', '.workbuddy-ai'])
    assert.deepEqual(
      JSON.parse(readFileSync(join(init.folder, folder, 'settings.local.json'), 'utf8')).permissions
        .deny,
      ['Bash', 'PowerShell'],
    );
  const start = 'hello\r\n工作区\r\n' + 'z'.repeat(280000);
  writeFileSync(remote, start);
  writeFileSync(join(f.root, 'unselected'), 'private');
  await pull();
  assert.equal(readFileSync(local, 'utf8'), start);
  assert.equal(statSync(local).mode & 0o777, 0o600);
  assert(!readdirSync(init.folder).includes('unselected'));
  assert.equal((await current()).state, 'clean');
  writeFileSync(local, 'first edit');
  const old = (await current()).revision;
  assert.equal((await current()).state, 'modified');
  await pull();
  assert.equal(readFileSync(local, 'utf8'), 'first edit');
  writeFileSync(local, 'reviewed edit');
  await assert.rejects(run('push', { path, revision: old }), { code: 'STALE_COPY' });
  assert.equal(readFileSync(remote, 'utf8'), start);
  await push();
  assert.equal(readFileSync(remote, 'utf8'), 'reviewed edit');
  assert.equal((await current()).state, 'clean');
  unlinkSync(local);
  assert.equal((await current()).state, 'missing');
  await assert.rejects(push(), { code: 'STALE_COPY' });
  await pull();
  assert.equal(readFileSync(local, 'utf8'), 'reviewed edit');
  writeFileSync(remote, '');
  await pull();
  assert.equal(readFileSync(local, 'utf8'), '');
  writeFileSync(local, 'still here');
  unlinkSync(remote);
  await assert.rejects(push(), { code: 'ENOENT' });
  assert.equal(readFileSync(local, 'utf8'), 'still here');
  assert(!readdirSync(join(f.root, 'src')).length);
});

test('a conflict keeps three verified versions, rebases without a write and requires a new submission', async (t) => {
  const { remote, local, current, pull, push, resolve, init } = await setup(t);
  writeFileSync(remote, 'base');
  await pull();
  writeFileSync(local, 'ours');
  writeFileSync(remote, 'theirs');
  await push();
  const conflict = await current();
  assert.equal(conflict.state, 'conflict');
  assert(!conflict.backup!.startsWith(init.folder));
  for (const [name, content] of [
    ['base', 'base'],
    ['local', 'ours'],
    ['remote', 'theirs'],
  ] as const)
    assert.equal(readFileSync(join(conflict.backup!, name), 'utf8'), content);
  await assert.rejects(push(), { code: 'STALE_COPY' });
  writeFileSync(remote, 'theirs again');
  await resolve('remote');
  assert.equal((await current()).state, 'conflict');
  assert.notEqual((await current()).backup, conflict.backup);
  assert.equal(readFileSync(local, 'utf8'), 'ours');
  writeFileSync(local, 'merged');
  await resolve('merged');
  assert.equal((await current()).state, 'modified');
  assert.equal(readFileSync(remote, 'utf8'), 'theirs again');
  await push();
  assert.equal(readFileSync(remote, 'utf8'), 'merged');
  assert.equal(readFileSync(join(conflict.backup!, 'local'), 'utf8'), 'ours');
  writeFileSync(local, 'other local');
  writeFileSync(remote, 'next remote');
  await pull();
  assert.equal((await current()).state, 'conflict');
  await resolve('remote');
  assert.equal(readFileSync(local, 'utf8'), 'next remote');
  assert.equal((await current()).state, 'clean');
});

test('rejects host settings, links, reserved paths, aliases and damaged metadata', async (t) => {
  const { f, path, init, remote, local, run, pull, push, current, workspace, service } = await setup(t);
  for (const bad of [
    '.ssh/config',
    'a/.env',
    '../escape',
    'sub//file',
    'x/./y',
    'file\\name',
    '/tmp/x',
    'src/.workbuddy-ai/settings.local.json',
    'mcp.json',
    'AGENTS.md',
    'src/CodeBuddy.MD',
    '~/.profile',
    'a\u202eb',
  ])
    await assert.rejects(run('pull', { path: bad }), { code: 'INVALID_INPUT' });
  await assert.rejects(run('status', { folder: f.home }), { code: 'INVALID_INPUT' });
  await assert.rejects(service.execute('admin_copy', { action: 'init', workspace: workspace.id }), {
    code: 'UNKNOWN_TOOL',
  });
  assert.equal(f.connects(), 0);
  writeFileSync(remote, Buffer.from([1, 0, 2]));
  await assert.rejects(pull(), { code: 'BINARY' });
  writeFileSync(remote, 'remote');
  const outside = join(f.home, 'outside');
  mkdirSync(outside);
  const child = join(init.folder, 'src');
  symlinkSync(outside, child);
  await assert.rejects(pull(), { code: 'UNSAFE_COPY' });
  assert.deepEqual(readdirSync(outside), []);
  unlinkSync(child);
  mkdirSync(child);
  writeFileSync(local, 'local existing');
  await assert.rejects(pull(), { code: 'LOCAL_EXISTS' });
  unlinkSync(local);
  await pull();
  await assert.rejects(run('pull', { path: path.toUpperCase() }), { code: 'UNSAFE_COPY' });
  const privateFile = join(outside, 'private');
  writeFileSync(privateFile, 'local secret');
  for (const link of [symlinkSync, linkSync]) {
    unlinkSync(local);
    link(privateFile, local);
    assert.equal((await current()).state, 'blocked');
    await assert.rejects(run('push', { path, revision: 'a'.repeat(64) }), { code: 'UNSAFE_COPY' });
  }
  unlinkSync(local);
  writeFileSync(local, 'now edited');
  const base = join(init.storage, 'base');
  writeFileSync(join(base, readdirSync(base)[0]!), 'damaged');
  await assert.rejects(push(), { code: 'UNSAFE_COPY' });
  assert.equal(readFileSync(remote, 'utf8'), 'remote');
  assert.equal(readFileSync(privateFile, 'utf8'), 'local secret');
  writeFileSync(join(init.storage, 'index.json'), '{}');
  await assert.rejects(run('status'), { code: 'UNSAFE_COPY' });
});

test('read-only drafts, concurrent changes, locks and a removed binding fail closed', async (t) => {
  const { store, workspace, service, f, init, run, pull, push, path, local, remote } = await setup(
    t,
    'read',
  );
  assert(!init.terminal);
  const other = store.save({ ...workspace, name: 'other', mode: 'shell' });
  writeFileSync(remote, 'remote');
  const active = pull();
  await assert.rejects(pull(), { code: 'BUSY' });
  await active;
  writeFileSync(local, 'local');
  await assert.rejects(push(), { code: 'PERMISSION' });
  const scope = detectScope(store, undefined, join(init.folder, 'src'), '');
  assert.deepEqual(scope, { project: true, id: workspace.id });
  const scoped = new WorkspaceService(store, f.transport, scope);
  assert.deepEqual((await scoped.execute('list_workspaces', {})).workspaces, [{ ...workspace }]);
  assert.equal((await scoped.execute('ssh_panel', {})).bound, true);
  assert.equal((await scoped.admin('admin_info', {})).bound, true);
  for (const name of ['admin_save', 'admin_remove', 'admin_browse', 'admin_aliases'])
    await assert.rejects(scoped.admin(name, {}), { code: 'WORKSPACE_MISMATCH' });
  await assert.rejects(scoped.admin('admin_copy', { action: 'status', workspace: other.id }), {
    code: 'WORKSPACE_MISMATCH',
  });
  await assert.rejects(scoped.execute('list_jobs', { workspace: other.id }), {
    code: 'WORKSPACE_MISMATCH',
  });
  assert.throws(() => detectScope(store, other.id, init.folder, ''), { code: 'WORKSPACE_MISMATCH' });
  const second = (await service.admin('admin_copy', {
    action: 'init',
    workspace: other.id,
  })) as CopyStatus;
  assert.throws(() => detectScope(store, undefined, init.folder, second.folder), {
    code: 'WORKSPACE_MISMATCH',
  });
  assert.deepEqual(detectScope(store, undefined, f.home, init.folder), scope);
  const inFlight = run('pull', { path });
  store.save({ ...workspace, mode: 'shell' }, workspace.id);
  await assert.rejects(inFlight, { code: 'NOT_FOUND' });
  await assert.rejects(scoped.execute('list_workspaces', {}), { code: 'NOT_FOUND' });
  assert.throws(() => detectScope(store, undefined, init.folder, ''), { code: 'NOT_FOUND' });
  assert.equal(readFileSync(local, 'utf8'), 'local');
  const old = second.folder + '-old';
  renameSync(second.folder, old);
  symlinkSync(old, second.folder);
  await assert.rejects(service.admin('admin_copy', { action: 'status', workspace: other.id }), {
    code: 'UNSAFE_COPY',
  });
  rmSync(second.folder);
});

test('a deleted draft can recover after a second remote edit without losing the original conflict', async (t) => {
  const { run, current, workspace, remote, local, path, service, pull, resolve } = await setup(t);
  writeFileSync(remote, 'original');
  await pull();
  writeFileSync(local, 'saved local');
  writeFileSync(remote, 'first remote change');
  await pull();
  const first = await current();
  unlinkSync(local);
  writeFileSync(remote, 'second remote change');
  await resolve('remote');
  const next = await current();
  assert.notEqual(next.backup, first.backup);
  const preview = await service.admin('admin_review', {
    path,
    workspace: workspace.id,
    revision: next.revision,
  });
  assert.deepEqual(preview, {
    base: 'original',
    local: null,
    remote: 'second remote change',
    truncated: false,
  });
  for (const row of [first, next])
    assert.equal(readFileSync(join(row.backup!, 'local'), 'utf8'), 'saved local');
  await assert.rejects(run('resolve', { path, choice: 'remote', revision: first.revision }), {
    code: 'STALE_COPY',
  });
  await assert.rejects(resolve('merged'), { code: 'STALE_COPY' });
  writeFileSync(remote, 'third change');
  await pull();
  await resolve('remote');
  assert.equal((await current()).state, 'clean');
  assert.equal(readFileSync(local, 'utf8'), 'third change');
  assert.equal(readFileSync(join(first.backup!, 'remote'), 'utf8'), 'first remote change');
});

test('previews preserve UTF-8 at 128 KiB and a replacement also backs up edits after a conflict', async (t) => {
  const { workspace, service, remote, local, path, pull, resolve, current } = await setup(t);
  writeFileSync(remote, '汉'.repeat(50000));
  await pull();
  writeFileSync(remote, '🎨'.repeat(50000));
  writeFileSync(local, 'A' + '🙂'.repeat(50000));
  await pull();
  const row = await current();
  const review = await service.admin('admin_review', {
    workspace: workspace.id,
    path,
    revision: row.revision,
  });
  assert.equal(review.truncated, true);
  for (const column of ['base', 'local', 'remote']) {
    const text = String(review[column]);
    assert(!text.includes('\ufffd'));
    assert(Buffer.byteLength(text) <= 128 * 1024 && Buffer.byteLength(text) > 128 * 1024 - 4);
  }
  writeFileSync(local, 'edited after conflict');
  await assert.rejects(
    service.admin('admin_review', { workspace: workspace.id, path, revision: row.revision }),
    { code: 'STALE_COPY' },
  );
  await resolve('remote');
  const saved = readdirSync(row.backup!).find((name) => name.startsWith('replaced-'))!;
  assert.equal(readFileSync(join(row.backup!, saved), 'utf8'), 'edited after conflict');
  assert.equal(readFileSync(local, 'utf8'), readFileSync(remote, 'utf8'));
});

test('an alias or stale project path cannot silently disable scope detection', async (t) => {
  const { f, store, init, workspace } = await setup(t);
  const nested = join(init.folder, 'nested');
  symlinkSync(f.root, nested);
  assert.throws(() => detectScope(store, undefined, f.home, nested), { code: 'WORKSPACE_MISMATCH' });
  const stale = join(f.home, 'SSH-KIT-PROJECTS', workspace.id);
  assert.throws(() => detectScope(store, undefined, stale, ''), { code: 'WORKSPACE_MISMATCH' });
});

test('the file and byte limits prevent partial drafts and unneeded connections', async (t) => {
  const { init, pull, remote, local, f } = await setup(t);
  const index = join(init.storage, 'index.json');
  // Model a full catalog without performing hundreds of network transfers.
  const populate = (count: number, bytes: number) =>
    writeFileSync(
      index,
      JSON.stringify({
        version: 1,
        files: Array.from({ length: count }, (_, i) => ({
          path: 'file-' + i,
          base: 'd'.repeat(64),
          bytes,
          syncedAt: 0,
        })),
      }),
    );
  writeFileSync(remote, 'a');
  populate(200, 1);
  await assert.rejects(pull(), { code: 'LIMIT' });
  assert.equal(f.connects(), 0);
  populate(8, 8 * 1024 * 1024);
  const before = readFileSync(index);
  await assert.rejects(pull(), { code: 'LIMIT' });
  assert.deepEqual(readFileSync(index), before);
  assert.throws(() => statSync(local), { code: 'ENOENT' });
  assert.equal(f.connects(), 1);
});

test('a replaced lock is preserved, and a symlinked working root is refused', async (t) => {
  const { init, pull, remote, run, f } = await setup(t);
  writeFileSync(remote, 'a');
  const lock = join(init.storage, 'sync.lock');
  const active = pull();
  renameSync(lock, lock + '.previous');
  writeFileSync(lock, 'new holder');
  await active;
  assert.equal(readFileSync(lock, 'utf8'), 'new holder');
  await assert.rejects(pull(), { code: 'BUSY' });
  unlinkSync(lock);
  renameSync(init.folder, init.folder + '.previous');
  symlinkSync(f.home, init.folder);
  await assert.rejects(run('status'), { code: 'UNSAFE_COPY' });
});
