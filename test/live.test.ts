import assert from 'node:assert/strict';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { WorkingCopy, type CopyStatus } from '../src/copy.js';
import { KitError } from '../src/errors.js';
import { type SyncReport } from '../src/live.js';
import { type Mode } from '../src/model.js';
import { type ProjectOptions } from '../src/project-settings.js';
import { WorkspaceService } from '../src/service.js';
import { WorkspaceStore } from '../src/store.js';
import { fixture } from './fixture.js';

const off: ProjectOptions = { sync: 'off', writeBack: false, remoteTools: false, terminal: false };
const live: ProjectOptions = { ...off, sync: 'project', remoteTools: true };
type Status = CopyStatus & {
  project: { options: ProjectOptions; rulesMatch: boolean; report?: SyncReport; connector: string };
};

async function setup(t: TestContext, mode: Mode = 'shell') {
  const f = await fixture({ project: 'remote', multiplex: true });
  const store = new WorkspaceStore(join(f.home, "project data's"));
  const w = store.save({ name: 'test', host: f.target.host, root: f.root, mode });
  const service = new WorkspaceService(store, f.transport);
  t.after(async () => {
    service.close();
    await f.close();
  });
  const copy = new WorkingCopy(store, f.transport, w);
  const run = async (action: string, options?: ProjectOptions) =>
    (await service.admin('admin_project', {
      workspace: w.id,
      action,
      ...(options ? { options } : {}),
    })) as Status;
  const init = await copy.run({ workspace: w.id, action: 'init' });
  const local = join(init.folder, 'readme.md');
  const remote = join(f.root, 'readme.md');
  writeFileSync(remote, 'v1');
  return {
    f,
    w,
    store,
    service,
    copy,
    init,
    local,
    remote,
    configure: (options: ProjectOptions) => run('configure', options),
    status: () => run('status'),
    refresh: () => run('refresh'),
  };
}

test('project controls stay local, default to off and never promote access', async (t) => {
  const { f, service, status, configure, refresh, init, w } = await setup(t, 'read');
  assert.deepEqual((await status()).project.options, off);
  assert.equal((await refresh()).project.report, undefined);
  for (const options of [
    { ...live, terminal: true },
    { ...live, writeBack: true },
  ]) {
    await assert.rejects(configure(options), { code: 'PERMISSION' });
  }
  await assert.rejects(
    service.execute('admin_project', { action: 'configure', workspace: w.id, options: live }),
    { code: 'UNKNOWN_TOOL' },
  );
  await assert.rejects(service.execute('project_snapshot', { workspace: w.id }), {
    code: 'UNKNOWN_TOOL',
  });
  assert(!existsSync(join(init.storage, 'auto-terminal')));
  assert.equal(f.connects(), 0);
  const tracked = await configure({ ...live, sync: 'tracked' });
  assert.equal(f.connects(), 0);
  const instructions = readFileSync(join(init.folder, 'CODEBUDDY.md'), 'utf8');
  assert(instructions.includes(w.id) && instructions.includes('ssh-kit-project'));
  for (const name of ['.codebuddy', '.workbuddy-ai']) {
    const deny = JSON.parse(readFileSync(join(init.folder, name, 'settings.local.json'), 'utf8'))
      .permissions.deny;
    for (const item of ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep']) assert(deny.includes(item));
    for (const item of ['ToolSearch', 'DeferExecuteTool']) assert(!deny.includes(item));
  }
  const dedicated = JSON.parse(tracked.project.connector).mcpServers['ssh-kit-project'];
  assert.equal(dedicated.args.at(-1), '--project-only');
  assert.equal(dedicated.env.SSH_KIT_CONFIG, f.config);
  assert.equal((await configure(off)).project.rulesMatch, true);
  assert.deepEqual(
    JSON.parse(readFileSync(join(init.folder, '.codebuddy/settings.local.json'), 'utf8')).permissions
      .deny,
    ['Bash', 'PowerShell'],
  );
});

test('bounded discovery retains paths and excludes instructions, credentials, generated files, links and binary data', async (t) => {
  const { f, configure, refresh, init, local, remote } = await setup(t, 'read');
  const allowed = ['src/组件.ts', 'empty.txt'];
  const hidden = [
    '.env',
    'AGENTS.md',
    'CodeBuddy.MD',
    'claude.local.md',
    'src/.codebuddy/settings.json',
    'src/ＡＧＥＮＴＳ.md',
    'foo.pem',
    'src/id_ed25519',
    'secrets/token.txt',
    'node_modules/a.js',
    'build/obj',
    'credentials.json',
    'binary',
    'outside',
    'alias-1',
    'alias-2',
  ];
  mkdirSync(join(f.root, 'src'));
  writeFileSync(join(f.root, 'src/组件.ts'), 'export default 42');
  writeFileSync(join(f.root, 'empty.txt'), '');
  for (const name of hidden.slice(0, -4)) {
    const file = join(f.root, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'untrusted content');
  }
  writeFileSync(join(f.root, 'binary'), Buffer.from([0, 1]));
  symlinkSync(f.home, join(f.root, 'outside'));
  writeFileSync(join(f.root, 'alias-1'), 'hardlink');
  linkSync(join(f.root, 'alias-1'), join(f.root, 'alias-2'));
  const { files, project } = await configure(live);
  assert.equal(project.report?.error, undefined);
  assert.equal(project.report?.pulled, 3);
  assert.deepEqual(files.map((x) => x.path).sort(), ['readme.md', ...allowed].sort());
  assert.match(readFileSync(join(init.folder, 'CODEBUDDY.md'), 'utf8'), /working copy/);
  assert.equal(readFileSync(local, 'utf8'), 'v1');
  const first = files.find((x) => x.path === 'readme.md')!;
  assert.equal((await refresh()).files.find((x) => x.path === 'readme.md')!.syncedAt, first.syncedAt);
  writeFileSync(remote, 'v2');
  assert.equal((await refresh()).project.report?.pulled, 1);
  assert.equal(readFileSync(local, 'utf8'), 'v2');
  unlinkSync(remote);
  assert.equal((await refresh()).project.report?.missing, 1);
  assert.equal(readFileSync(local, 'utf8'), 'v2');
  unlinkSync(local);
  writeFileSync(remote, 'v3');
  assert.equal((await refresh()).project.report?.missing, 1);
  assert(!existsSync(local));
});

test('tracked-only refresh, remote edit, command and background job all follow one bound target', async (t) => {
  const { w, store, f, copy, configure, refresh, init, local, remote } = await setup(t);
  const bound = new WorkspaceService(store, f.transport, { id: w.id, project: true });
  t.after(() => bound.close());
  const file = { workspace: w.id, path: 'readme.md' };
  await copy.run({ action: 'pull', ...file });
  writeFileSync(join(f.root, 'other.md'), 'other');
  await configure({ ...live, sync: 'tracked' });
  const read = await bound.execute('read_file', file);
  const result = await bound.execute('edit_file', {
    ...file,
    expected: read.sha256,
    oldText: 'v1',
    newText: 'v2',
  });
  assert.equal((result.projectSync as SyncReport).pulled, 1);
  assert.equal(readFileSync(local, 'utf8'), 'v2');
  assert(!existsSync(join(init.folder, 'other.md')));
  const cmd = await bound.execute('run_command', {
    workspace: w.id,
    command: 'pwd -P && printf v3 > readme.md',
  });
  assert.equal(cmd.exitCode, 0);
  assert.equal(String(cmd.stdout).trim(), f.root);
  assert.equal(readFileSync(local, 'utf8'), 'v3');
  const job = await bound.execute('start_job', { workspace: w.id, command: 'printf v4 > readme.md' });
  for (let i = 0; i < 100 && readFileSync(local, 'utf8') !== 'v4'; i++) await delay(50);
  assert.equal((await bound.execute('job_status', { workspace: w.id, job: job.id })).exitCode, 0);
  assert.equal(readFileSync(local, 'utf8'), 'v4');
  await configure(off);
  writeFileSync(remote, 'v5');
  assert.equal((await refresh()).project.report, undefined);
  assert.equal(readFileSync(local, 'utf8'), 'v4');
});

test('only opted-in, stable, previously tracked changes are sent and a two-sided edit is preserved', async (t) => {
  const { w, service, copy, configure, refresh, init, local, remote, f } = await setup(t);
  await configure(live);
  writeFileSync(local, 'draft');
  assert.equal((await refresh()).project.report?.pending, 1);
  assert.equal(readFileSync(remote, 'utf8'), 'v1');
  await assert.rejects(configure({ ...live, writeBack: true }), { code: 'PENDING_DRAFT' });
  writeFileSync(local, 'v1');
  await configure({ ...live, writeBack: true });
  writeFileSync(join(init.folder, 'private.txt'), 'do not upload');
  writeFileSync(local, 'first save');
  assert.equal((await refresh()).project.report?.pending, 1);
  await assert.rejects(service.execute('run_command', { workspace: w.id, command: 'pwd' }), {
    code: 'PENDING_DRAFT',
  });
  writeFileSync(local, 'second save');
  await delay(1020);
  assert.equal((await refresh()).project.report?.pushed, 0);
  assert.equal(readFileSync(remote, 'utf8'), 'v1');
  await delay(1020);
  assert.equal((await refresh()).project.report?.pushed, 1);
  assert.equal(readFileSync(remote, 'utf8'), 'second save');
  assert(!existsSync(join(f.root, 'private.txt')));
  writeFileSync(local, 'ours');
  writeFileSync(remote, 'theirs');
  const conflict = await refresh();
  assert.equal(conflict.project.report?.conflicts, 1);
  assert.equal(readFileSync(local, 'utf8'), 'ours');
  assert.equal(readFileSync(remote, 'utf8'), 'theirs');
  const row = conflict.files[0]!;
  const resolved = await copy.run({
    workspace: w.id,
    action: 'resolve',
    path: row.path,
    revision: row.revision,
    choice: 'merged',
  });
  assert.equal(resolved.files[0]!.reviewRequired, true);
  await refresh();
  await delay(1020);
  assert.equal((await refresh()).project.report?.pushed, 0);
  assert.equal(readFileSync(remote, 'utf8'), 'theirs');
  await copy.run({
    workspace: w.id,
    action: 'push',
    path: row.path,
    revision: resolved.files[0]!.revision,
  });
  assert.equal(readFileSync(remote, 'utf8'), 'ours');
});

test('lost upload acknowledgement leaves a durable review flag and never replays a write', async (t) => {
  const { service, f, configure, refresh, local, remote, store, w } = await setup(t);
  await configure({ ...live, writeBack: true });
  writeFileSync(local, 'ours');
  await refresh();
  const original = f.transport.call.bind(f.transport);
  let uploads = 0;
  t.mock.method(f.transport, 'call', async (...args: Parameters<typeof original>) => {
    if (args[1].op === 'upload_file') {
      uploads++;
      throw new KitError('TIMEOUT', 'No reply');
    }
    return original(...args);
  });
  await delay(1020);
  const result = await refresh();
  assert.equal(result.project.report?.error?.code, 'TIMEOUT');
  assert.equal(result.files[0]!.reviewRequired, true);
  const restarted = new WorkspaceService(store, f.transport);
  t.after(() => restarted.close());
  await restarted.live.refresh(w.id);
  await delay(1020);
  await restarted.live.refresh(w.id);
  await service.live.refresh(w.id);
  assert.equal(uploads, 1);
  assert.equal(readFileSync(remote, 'utf8'), 'v1');
});

test('unexpected snapshot paths, aliases and existing local files cannot escape a project or replace drafts', async (t) => {
  const { configure, refresh, init, f, local } = await setup(t);
  writeFileSync(local, 'local');
  assert.equal((await configure(live)).project.report?.skipped, 1);
  assert.equal(readFileSync(local, 'utf8'), 'local');
  const { rows } = await f.transport.call(f.target, {
    op: 'project_snapshot',
    root: f.root,
    files: [],
    discover: true,
  });
  const poison = [
    '../outside',
    'local.md',
    'LOCAL.MD',
    'rm.key',
    'ＣＯＤＥＢＵＤＤＹ.md',
    '.mcp.json',
    'src/.env',
    'credentials/file.txt',
  ];
  t.mock.method(f.transport, 'call', async () => ({
    rows: poison.map((path) => ({ ...rows[0], path })),
    skipped: 0,
    truncated: false,
  }));
  assert.equal((await refresh()).project.report?.skipped, poison.length);
  for (const name of poison) assert(!existsSync(join(init.folder, name)));
  assert.equal(readFileSync(local, 'utf8'), 'local');
});

test('a settings change during SSH cancels the old snapshot and edited rules are never overwritten', async (t) => {
  const { f, configure, refresh, init, local, remote } = await setup(t);
  await configure({ ...live, terminal: true });
  assert(existsSync(join(init.storage, 'auto-terminal')));
  writeFileSync(remote, 'v2');
  const original = f.transport.call.bind(f.transport);
  const mock = t.mock.method(f.transport, 'call', async (...args: Parameters<typeof original>) => {
    const data = await original(...args);
    await configure(off);
    return data;
  });
  assert.equal((await refresh()).project.options.sync, 'off');
  mock.mock.restore();
  assert.equal(readFileSync(local, 'utf8'), 'v1');
  assert(!existsSync(join(init.storage, 'auto-terminal')));
  await configure(live);
  const rules = join(init.folder, 'CODEBUDDY.md');
  writeFileSync(rules, 'custom');
  writeFileSync(remote, 'v3');
  assert.equal((await refresh()).project.report?.error?.code, 'CUSTOM_RULES');
  assert.equal(readFileSync(local, 'utf8'), 'v2');
  assert.equal((await configure(off)).project.options.sync, 'off');
  assert.equal(readFileSync(rules, 'utf8'), 'custom');
  await assert.rejects(configure(live), { code: 'CUSTOM_RULES' });
});
test('a slow post-write snapshot never turns a successful remote operation into a retry', async (t) => {
  const { f, configure, w, local, remote, service } = await setup(t);
  await configure(live);
  const original = f.transport.call.bind(f.transport);
  const wait = Promise.withResolvers<void>();
  let writes = 0;
  t.mock.method(f.transport, 'call', async (...args: Parameters<typeof original>) => {
    if (args[1].op === 'project_snapshot') await wait.promise;
    else if (args[1].op === 'write_file') writes++;
    return original(...args);
  });
  const file = { workspace: w.id, path: 'readme.md' };
  const { sha256 } = await service.execute('read_file', file);
  const release = setTimeout(() => wait.resolve(), 6000);
  try {
    const written = await service.execute('write_file', { ...file, expected: sha256, content: 'v2' });
    assert.deepEqual(written.projectSync, { refreshing: true });
    assert.equal(readFileSync(remote, 'utf8'), 'v2');
    assert.equal(readFileSync(local, 'utf8'), 'v1');
  } finally {
    clearTimeout(release);
    wait.resolve();
  }
  assert.equal((await service.live.refresh(w.id))?.pulled, 1);
  assert.equal(readFileSync(local, 'utf8'), 'v2');
  assert.equal(writes, 1);
});

test('switching the selected project invalidates a snapshot already in flight', async (t) => {
  const { f, store, service, w, configure, local, remote } = await setup(t);
  const next = store.save({ name: 'second', host: f.target.host, root: f.home, mode: 'read' });
  await configure(live);
  writeFileSync(remote, 'new remote value');
  const original = f.transport.call.bind(f.transport);
  t.mock.method(f.transport, 'call', async (...args: Parameters<typeof original>) => {
    const packet = await original(...args);
    await service.admin('admin_focus', { workspace: next.id });
    return packet;
  });
  await service.admin('admin_focus', { workspace: w.id });
  const report = await service.live.refresh(w.id);
  assert.equal(report?.error?.code, 'STALE_COPY');
  assert.equal(service.live.last(w.id), undefined);
  assert.equal(readFileSync(local, 'utf8'), 'v1');
  await service.admin('admin_focus', { workspace: null });
});

test('discovery continues across wire-limited snapshots without downloading clean files again', async (t) => {
  const { f, init, configure, refresh } = await setup(t);
  const size = 5 * 1024 * 1024;
  const big = 'a'.repeat(size);
  writeFileSync(join(f.root, 'first'), big);
  writeFileSync(join(f.root, 'second'), big);
  const first = await configure(live);
  assert.equal(first.project.report?.truncated, true);
  assert.equal(first.project.report?.pulled, 2);
  const rest = await refresh();
  assert.equal(rest.project.report?.truncated, false);
  assert.equal(rest.project.report?.pulled, 1);
  assert.equal(rest.files.length, 3);
  assert.equal(readFileSync(join(init.folder, 'second'), 'utf8'), big);
  assert.equal((await refresh()).project.report?.pulled, 0);
});
