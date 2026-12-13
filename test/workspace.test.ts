import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WorkspaceService } from '../src/service.js';
import { WorkspaceStore } from '../src/store.js';
import type { Mode } from '../src/model.js';
import { fixture } from './fixture.js';

async function ready(t: TestContext, mode: Mode = 'edit') {
  const f = await fixture({ multiplex: true });
  const s = new WorkspaceService(new WorkspaceStore(join(f.home, 'local')), f.transport);
  t.after(async () => {
    s.close();
    await f.close();
  });
  const w = s.store.save({ name: 'dev', root: f.root, host: f.target.host, mode });
  const call = (op: string, args: Record<string, unknown> = {}) =>
    s.execute(op, { workspace: w.id, ...args });
  const path = (name: string) => join(f.root, name);
  return { ...f, s, w, call, path };
}

test('read/edit/shell are enforced before connecting, with no admin tools on MCP', async (t) => {
  const { call, s, w, connects } = await ready(t, 'read');
  for (const [name, args] of [
    ['write_file', { path: 'x', expected: 'new', content: 'x' }],
    ['edit_file', { path: 'x', expected: '0'.repeat(64), oldText: 'a', newText: 'b' }],
    ['upload_file', { path: 'x', expected: 'new', base64: '' }],
    ['make_directory', { path: 'x' }],
    ['run_command', { command: 'pwd' }],
    ['start_job', { command: 'pwd' }],
    ['list_jobs', {}],
    ['stop_job', { job: '0'.repeat(16) }],
  ] as const)
    await assert.rejects(call(name, args), { code: 'PERMISSION' });
  for (const name of [
    'admin_save',
    'admin_remove',
    'admin_browse',
    'admin_aliases',
    '__proto__',
    'constructor',
  ])
    await assert.rejects(call(name), { code: 'UNKNOWN_TOOL' });
  for (const input of [
    { path: '../secret' },
    { path: '/etc' },
    { root: '/' },
    { host: 'new' },
    { mode: 'shell' },
    { unexpected: true },
  ])
    await assert.rejects(call('list_files', input), { code: 'INVALID_INPUT' });
  const next = s.store.save({ ...w, mode: 'edit' }, w.id);
  await assert.rejects(call('list_files'), { code: 'NOT_FOUND' });
  await assert.rejects(s.execute('run_command', { workspace: next.id, command: 'pwd' }), {
    code: 'PERMISSION',
  });
  assert.equal(connects(), 0);
});

test('paginated listings and exact editing preserve UTF-8, CRLF and permissions', async (t) => {
  const { path, call } = await ready(t);
  const name = "代码 ' $(touch nope) .ts";
  const data = '第一行\r\n第二行\r\n世界\r\n';
  writeFileSync(path(name), data, { mode: 0o755 });
  await call('make_directory', { path: 'src' });
  const list = await call('list_files', { limit: 1 });
  assert.equal(list.next, 1);
  assert.equal((list.entries as { name: string }[])[0]?.name, 'src');
  const next = await call('list_files', { offset: list.next });
  assert.equal(next.next, null);
  const first = await call('read_file', { path: name, lines: 2 });
  assert.equal(first.content, '第一行\r\n第二行\r\n');
  assert.equal(first.next, 3);
  assert.equal(first.sha256, createHash('sha256').update(data).digest('hex'));
  const second = await call('read_file', { path: name, start: first.next });
  assert.equal(second.content, '世界\r\n');
  assert.equal(second.sha256, first.sha256);
  const edit = { path: name, expected: first.sha256, oldText: '行', newText: '段' };
  await assert.rejects(call('edit_file', edit), { code: 'MATCH' });
  await call('edit_file', { ...edit, all: true });
  assert.equal(readFileSync(path(name), 'utf8'), data.replaceAll('行', '段'));
  assert.equal(statSync(path(name)).mode & 0o777, 0o755);
  assert(!existsSync(path('nope')));
  await assert.rejects(call('edit_file', { ...edit, all: true }), { code: 'CONFLICT' });
  await assert.rejects(call('write_file', { path: name, expected: 'new', content: 'wrong' }), {
    code: 'CONFLICT',
  });
});

test('read_file allows an empty first page but rejects the line after EOF', async (t) => {
  const { path, call } = await ready(t, 'read');
  writeFileSync(path('empty'), '');
  const empty = await call('read_file', { path: 'empty', start: 1 });
  assert.equal(empty.content, '');
  assert.equal(empty.next, null);
  writeFileSync(path('two'), 'one\ntwo\n');
  await assert.rejects(call('read_file', { path: 'two', start: 3 }), { code: 'RANGE' });
});

test('optimistic concurrency allows just one of two conflicting writes', async (t) => {
  const { path, call } = await ready(t);
  const original = await call('write_file', { path: 'file', content: 'start', expected: 'new' });
  const results = await Promise.allSettled(
    ['left', 'right'].map((content) =>
      call('write_file', { path: 'file', content, expected: original.sha256 }),
    ),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.equal(rejected?.reason.code, 'CONFLICT');
  assert.match(readFileSync(path('file'), 'utf8'), /^(left|right)$/);
  assert.deepEqual(readdirSync(path('.')), ['file']);
});

test('directory links, file symlinks, changed roots and traversal cannot escape file operations', async (t) => {
  const { path, call, home, root } = await ready(t);
  const outside = join(home, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'private'), 'not visible');
  symlinkSync(outside, path('linked'));
  symlinkSync(join(outside, 'private'), path('alias'));
  for (const name of ['linked/private', 'alias']) {
    await assert.rejects(call('read_file', { path: name }));
    await assert.rejects(call('write_file', { path: name, expected: 'new', content: 'wrong' }));
  }
  assert.deepEqual((await call('search_files', { query: 'visible' })).matches, []);
  assert.deepEqual((await call('find_files')).matches, []);
  await assert.rejects(call('make_directory', { path: 'linked/new-folder' }));
  assert(!existsSync(join(outside, 'new-folder')));
  assert.equal(readFileSync(join(outside, 'private'), 'utf8'), 'not visible');
  renameSync(root, root + '-old');
  symlinkSync(outside, root);
  await assert.rejects(call('list_files'));
});

test('uploads round trip bytes, refuse collisions and text decoding of binaries', async (t) => {
  const { call } = await ready(t);
  const base64 = randomBytes(131072).toString('base64');
  const args = { path: 'image.bin', base64, expected: 'new' };
  await call('upload_file', args);
  const result = await call('download_file', { path: args.path });
  assert.equal(result.base64, base64);
  assert.equal(result.bytes, 131072);
  await assert.rejects(call('read_file', { path: args.path }), { code: 'BINARY' });
  await assert.rejects(call('upload_file', args), { code: 'CONFLICT' });
  await assert.rejects(call('upload_file', { ...args, base64: 'invalid' }), { code: 'INVALID_INPUT' });
});

test('literal search, file globs, scope and result bounds work together', async (t) => {
  const { path, call } = await ready(t, 'read');
  for (const dir of ['src', 'src/nested', 'src/.git', 'src/node_modules']) mkdirSync(path(dir));
  for (const name of [
    'index.ts',
    'src/app.ts',
    'src/nested/other.ts',
    'src/.git/file.ts',
    'src/node_modules/dep.ts',
  ])
    writeFileSync(path(name), 'a.b\nA.B\nxayb\n');
  writeFileSync(path('src/binary'), Buffer.from([0, 255]));
  const files = await call('find_files', { path: 'src', glob: '**/*.ts' });
  assert.deepEqual(files.matches, [{ path: 'src/app.ts' }, { path: 'src/nested/other.ts' }]);
  const recursive = await call('find_files', { glob: 'src/**/*.ts', limit: 2 });
  assert.deepEqual(recursive.matches, files.matches);
  assert.equal(recursive.truncated, false);
  const mixed = await call('find_files', { glob: '**/src/**/nested/**/other.[tj]s' });
  assert.deepEqual(mixed.matches, [{ path: 'src/nested/other.ts' }]);
  const hits = await call('search_files', { query: 'A.B', caseSensitive: true, path: 'src' });
  assert.deepEqual(hits.matches, [
    { path: 'src/app.ts', line: 2, text: 'A.B' },
    { path: 'src/nested/other.ts', line: 2, text: 'A.B' },
  ]);
  assert.equal(hits.skipped, 1);
  const limited = await call('search_files', { query: 'a.b', path: 'src', limit: 1 });
  assert.equal(limited.truncated, true);
  assert.equal((limited.matches as unknown[]).length, 1);
});

test('file and content searches only truncate when another match exists', async (t) => {
  const { path, call } = await ready(t, 'read');
  writeFileSync(path('a.ts'), 'hit\nmiss\n');
  writeFileSync(path('b.txt'), 'miss\n');
  const find = () => call('find_files', { glob: '*.ts', limit: 1 });
  const search = () => call('search_files', { query: 'hit', limit: 1 });
  const file = await find();
  const line = await search();
  assert.deepEqual(file.matches, [{ path: 'a.ts' }]);
  assert.deepEqual(line.matches, [{ path: 'a.ts', line: 1, text: 'hit' }]);
  assert.equal(file.truncated, false);
  assert.equal(line.truncated, false);
  writeFileSync(path('c.ts'), 'hit\n');
  assert.deepEqual(await find(), { ...file, truncated: true });
  assert.deepEqual(await search(), { ...line, truncated: true });
  writeFileSync(path('a.ts'), 'hit\nhit\n');
  assert.deepEqual(await search(), { ...line, truncated: true });
});

test('shell output is bounded, directory-scoped, and timeout remains distinguishable from a command failure', async (t) => {
  const { call, path } = await ready(t, 'shell');
  mkdirSync(path('src'));
  const result = await call('run_command', { path: 'src', command: 'pwd; printf "中文" >&2; exit 7' });
  assert.equal(result.exitCode, 7);
  assert.equal(result.stdout, path('src') + '\n');
  assert.equal(result.stderr, '中文');
  const large = await call('run_command', { command: "printf '%090000d' 0; printf END" });
  assert(large.truncated);
  assert.equal((large.stdout as string).length, 65536);
  assert((large.stdout as string).endsWith('END'));
  const timed = await call('run_command', { command: 'sleep 3; touch should-not-exist', timeout: 1 });
  assert.equal(timed.timedOut, true);
  assert(!existsSync(path('should-not-exist')));
});

test('jobs stream partial output, have workspace ownership and cancel the remote group', async (t) => {
  const { call, w, s, path } = await ready(t, 'shell');
  const second = s.store.save({ ...w, name: 'other' });
  const job = await call('start_job', { command: 'printf ready; sleep 1; touch finished', timeout: 10 });
  await assert.rejects(s.execute('job_status', { workspace: second.id, job: job.id }), {
    code: 'JOB_NOT_FOUND',
  });
  const poll = async (predicate: (result: Record<string, unknown>) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const state = await call('job_status', { job: job.id });
      if (predicate(state)) return state;
      await delay(30);
    }
    throw new Error('Missing expected job state.');
  };
  await poll((r) => r.stdout === 'ready');
  await call('stop_job', { job: job.id });
  await poll((r) => r.state === 'cancelled');
  await delay(1100);
  assert(!existsSync(path('finished')));
  const completed = await call('start_job', { command: 'exit 0' });
  await delay(650);
  assert.equal((await call('job_status', { job: completed.id })).state, 'success');
});

test('8 MiB is a usable transfer boundary and oversized reads fail explicitly', async (t) => {
  const { path, call } = await ready(t);
  const bytes = 8 * 1024 * 1024;
  const content = Buffer.alloc(bytes, 0x5a);
  const base64 = content.toString('base64');
  const expected = createHash('sha256').update(content).digest('hex');
  const write = await call('upload_file', { path: 'limit.bin', base64, expected: 'new' });
  assert.equal(write.bytes, bytes);
  assert.equal(write.sha256, expected);
  const read = await call('download_file', { path: 'limit.bin' });
  assert.equal(read.sha256, expected);
  assert.equal(read.base64, base64);
  writeFileSync(path('limit.bin'), Buffer.alloc(bytes + 1));
  await assert.rejects(call('download_file', { path: 'limit.bin' }), { code: 'LIMIT' });
});

test('page boundaries and expanding edits do not corrupt large files', async (t) => {
  const { path, call } = await ready(t);
  const content = 'a'.repeat(256 * 1024 - 1) + '\n' + 'b'.repeat(64) + '\n';
  writeFileSync(path('large.txt'), content);
  const first = await call('read_file', { path: 'large.txt' });
  assert.equal(first.next, 2);
  assert.equal((first.content as string).length, 256 * 1024);
  const last = await call('read_file', { path: 'large.txt', start: first.next });
  assert.equal(last.next, null);
  assert.equal(first.sha256, last.sha256);
  assert.equal(first.content + String(last.content), content);
  await assert.rejects(
    call('edit_file', {
      path: 'large.txt',
      expected: first.sha256,
      oldText: 'a',
      newText: 'x'.repeat(40),
      all: true,
    }),
    { code: 'LIMIT' },
  );
  assert.equal(readFileSync(path('large.txt'), 'utf8'), content);
  writeFileSync(path('line.txt'), 'X'.repeat(256 * 1024 + 1));
  await assert.rejects(call('read_file', { path: 'line.txt' }), { code: 'LIMIT' });
  await assert.rejects(call('read_file', { path: 'large.txt', start: 9 }), { code: 'RANGE' });
});

test('read scopes reject special files, malformed UTF-8 and off-root inputs at the remote boundary', async (t) => {
  const { root, target, transport, path, call } = await ready(t);
  writeFileSync(path('invalid.txt'), Buffer.from([0xc2]));
  await assert.rejects(call('read_file', { path: 'invalid.txt' }), { code: 'ENCODING' });
  await assert.rejects(call('read_file', { path: './' }), { code: 'INVALID_INPUT' });
  for (const name of ['/', '../', '../outside', 'nested/../../outside', '~/.ssh']) {
    await assert.rejects(
      transport.call(target, { op: 'list_files', root, path: name, offset: 0, limit: 5 }),
      { code: 'OUTSIDE' },
    );
  }
  await assert.rejects(
    transport.call(target, { op: 'list_files', root: root + '/..', path: '.', offset: 0, limit: 5 }),
    { code: 'BAD_ROOT' },
  );
});

test('admin operations require a canonical folder and revoke stale handles when settings change', async (t) => {
  const { s, w, root, call } = await ready(t, 'read');
  const { name, host, mode } = w;
  await assert.rejects(
    s.admin('admin_save', { workspace: { host, name, mode, root: root + '/.' }, previousId: w.id }),
    { code: 'ROOT_CHANGED' },
  );
  const saved = await s.admin('admin_save', {
    workspace: { host, name, mode: 'edit', root },
    previousId: w.id,
  });
  const id = (saved.workspace as { id: string }).id;
  assert.notEqual(id, w.id);
  await assert.rejects(call('list_files'), { code: 'NOT_FOUND' });
  await assert.rejects(s.admin('admin_terminal', { workspace: id }), { code: 'PERMISSION' });
  await s.admin('admin_remove', { workspace: id });
  assert.deepEqual(await s.execute('list_workspaces', {}), { workspaces: [] });
  assert(existsSync(root));
});
