import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { SshTransport } from '../src/ssh.js';
import { fixture, helper } from './fixture.js';

test('OpenSSH connects using a configured alias and canonicalizes paths', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const result = await f.transport.call(f.target, { op: 'probe', root: '~' });
  assert.equal(result.root, f.home);
  assert.deepEqual(result.directories, ['.ssh', "project's 工作区"]);
});

test('probe tolerates unterminated shell output and a disappearing directory entry', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const startup = `
import contextlib
import os
from unittest.mock import Mock

print("Welcome", end="")
missing = Mock()
missing.name = "missing"
missing.is_dir.side_effect = FileNotFoundError()
folder = Mock()
folder.name = "present"
folder.is_dir.return_value = True
os.scandir = lambda path: contextlib.nullcontext([missing, folder])
`;
  const transport = new SshTransport(startup + helper, { config: f.config, multiplex: false });
  t.after(() => transport.close());
  const probe = await transport.call(f.target, { op: 'probe', root: f.root });
  assert.deepEqual(probe.directories, ['present']);
});

test('host verification is strict even when the SSH config is permissive', async (t) => {
  const f = await fixture({ known: false });
  t.after(() => f.close());
  appendFileSync(f.config, '  VisualHostKey yes\n');
  const probe = { op: 'probe', root: f.root };
  await assert.rejects(f.transport.call(f.target, probe), { code: 'HOST_KEY' });
  assert(!existsSync(f.knownFile));
  await assert.rejects(f.transport.call(f.target, probe, { setup: {} }), {
    code: 'VERIFY_KEY',
    message: f.pin,
  });
  assert(!existsSync(f.knownFile));
  await assert.rejects(
    f.transport.call(f.target, probe, { setup: { trust: 'SHA256:' + 'a'.repeat(43) } }),
    { code: 'VERIFY_KEY', message: f.pin },
  );
  assert(!existsSync(f.knownFile));
  const result = await f.transport.call(f.target, probe, { setup: { trust: f.pin } });
  assert.equal(result.root, f.root);
  assert.match(readFileSync(f.knownFile, 'utf8'), /ssh-ed25519/);
  await f.transport.call(f.target, probe);
});

test('a changed server key is never accepted by setup', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const other = await fixture();
  t.after(() => other.close());
  const wrongKey = f.knownLine.split(' ')[0] + ' ' + other.knownLine.split(' ').slice(1).join(' ');
  writeFileSync(f.knownFile, wrongKey);
  await assert.rejects(
    f.transport.call(f.target, { op: 'probe', root: f.root }, { setup: { trust: f.pin } }),
    { code: 'HOST_KEY_CHANGED' },
  );
  assert.equal(readFileSync(f.knownFile, 'utf8'), wrongKey);
});

test('calls reuse a connection and commands report both streams and exit status', async (t) => {
  const f = await fixture({ multiplex: true });
  t.after(() => f.close());
  const run = (command: string) =>
    f.transport.call(f.target, { op: 'run_command', root: f.root, path: '.', command, timeout: 5 });
  assert.deepEqual(await run('printf hi; printf err >&2; exit 17'), {
    stdout: 'hi',
    stderr: 'err',
    exitCode: 17,
    timedOut: false,
    truncated: false,
  });
  assert.equal((await run('pwd')).stdout, f.root + '\n');
  assert.equal(f.connects(), 1);
});

test('a failed connection is reported and the next explicit call can reconnect', async (t) => {
  const f = await fixture({ multiplex: true });
  t.after(() => f.close());
  const probe = { op: 'probe', root: f.root };
  assert.equal((await f.transport.call(f.target, probe)).root, f.root);
  f.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await f.transport.call(f.target, probe)).root, f.root);
  assert.equal(f.connects(), 2);
});

test('an interrupted write-capable command is not automatically replayed', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const req = {
    op: 'run_command',
    root: f.root,
    path: '.',
    command: 'printf begin; sleep 3; printf done',
    timeout: 6,
  };
  await assert.rejects(f.transport.call(f.target, req, { onData: () => f.disconnect() }), {
    code: 'SSH',
  });
  assert.equal(f.connects(), 1);
});

test('OpenSSH applies the configured jump host and authenticates both loopback hops', async (t) => {
  const remote = await fixture();
  t.after(() => remote.close());
  const jump = await fixture({ host: 'test-jump', jumpToPort: remote.port });
  t.after(() => jump.close());
  const direct = readFileSync(remote.config, 'utf8');
  const bastion = readFileSync(jump.config, 'utf8').replace(
    'StrictHostKeyChecking no',
    'StrictHostKeyChecking yes',
  );
  writeFileSync(remote.config, direct + '  ProxyJump test-jump\n' + bastion);
  const probe = await remote.transport.call(remote.target, { op: 'probe', root: remote.root });
  assert.equal(probe.root, remote.root);
  assert.equal(jump.connects(), 1);
  assert.equal(remote.connects(), 1);
});
