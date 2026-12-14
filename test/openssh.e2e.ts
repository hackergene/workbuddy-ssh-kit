// Optional acceptance check on macOS. A private ProxyCommand launches sshd
// in inetd mode over pipes. There is no listening port or persistent login.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { CopyStatus } from '../src/copy.js';

test('native OpenSSH client and sshd exchange drafts and open a scoped PTY without a listener', (t) => {
  const { username, uid, shell } = userInfo();
  assert(
    process.platform === 'darwin' && uid > 0 && existsSync('/usr/sbin/sshd'),
    'Run this optional check on macOS as a regular user with OpenSSH installed.',
  );
  assert(
    shell === '/bin/zsh' || shell === '/bin/bash' || shell === '/bin/sh',
    'Use a standard macOS login shell.',
  );
  const cli = resolve(process.env.SSH_KIT_TEST_CLI || 'dist/cli.cjs');
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'ssh-kit-sshd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Only simple literal paths may enter ProxyCommand and sshd_config.
  assert(
    /^\/[\w./-]+$/.test(dir) && /^[\w.-]+$/.test(username),
    'Use a simple private temporary path and username.',
  );
  const home = join(dir, 'home');
  const root = join(dir, "project's 文档");
  const data = join(dir, 'profile');
  const client = join(dir, 'client.conf');
  const server = join(dir, 'server.conf');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(root, { mode: 0o700 });
  const env = {
    HOME: home,
    TMPDIR: dir,
    PATH: process.env.PATH!,
    ZDOTDIR: home,
    SSH_KIT_DATA_DIR: data,
    SSH_KIT_CONFIG: client,
    TERM: 'dumb',
  };
  function run(binary: string, args: string[], cwd = dir, input = '', expected = 0) {
    const result = spawnSync(binary, args, { cwd, env, timeout: 15000, encoding: 'utf8', input });
    if (result.error) throw result.error;
    assert.equal(result.status, expected, result.stderr.slice(0, 400));
    return result.stdout;
  }
  for (const key of ['host', 'identity']) {
    run('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', join(dir, key)]);
  }
  const host = 'ssh-kit-stdio-test';
  writeFileSync(join(dir, 'known_hosts'), host + ' ' + readFileSync(join(dir, 'host.pub'), 'utf8'));
  writeFileSync(
    server,
    [
      'HostKey ' + join(dir, 'host'),
      'AuthorizedKeysFile ' + join(dir, 'identity.pub'),
      'PidFile ' + join(dir, 'sshd.pid'),
      'AllowUsers ' + username,
      'AuthenticationMethods publickey',
      'PasswordAuthentication no',
      'KbdInteractiveAuthentication no',
      'UsePAM no',
      'DisableForwarding yes',
      'PermitUserRC no',
      'PermitTTY yes',
      'SetEnv HOME=' +
        home +
        ' ZDOTDIR=' +
        home +
        ' PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
      'LogLevel ERROR',
      '',
    ].join('\n'),
  );
  writeFileSync(
    client,
    [
      'Host ' + host,
      'HostName 127.0.0.1',
      'HostKeyAlias ' + host,
      'IdentityFile ' + join(dir, 'identity'),
      'IdentityAgent none',
      'IdentitiesOnly yes',
      'UserKnownHostsFile ' + join(dir, 'known_hosts'),
      'GlobalKnownHostsFile /dev/null',
      'StrictHostKeyChecking yes',
      'BatchMode yes',
      'ProxyCommand /usr/sbin/sshd -i -e -f ' + server,
      '',
    ].join('\n'),
  );
  run('/usr/sbin/sshd', ['-t', '-f', server]);
  const command = (...args: string[]) => JSON.parse(run(process.execPath, [cli, ...args]));
  const { id } = command('add', 'test', host, root, '--mode', 'shell');
  assert.match(id, /^[a-f0-9]{16}$/);
  const { folder } = command('copy', 'init', id) as CopyStatus;
  const name = 'sample.md';
  const local = join(folder, name);
  const remote = join(root, name);
  const status = () => (command('copy', 'status', id) as CopyStatus).files[0]!;
  writeFileSync(remote, 'baseline\n');
  command('copy', 'pull', id, name);
  writeFileSync(local, 'first edit\n');
  assert.equal(readFileSync(remote, 'utf8'), 'baseline\n');
  command('copy', 'push', id, name, status().revision!);
  assert.equal(readFileSync(remote, 'utf8'), 'first edit\n');
  writeFileSync(local, 'second edit\n');
  writeFileSync(remote, 'other edit\n');
  run(process.execPath, [cli, 'copy', 'push', id, name, status().revision!], dir, '', 2);
  const review = status();
  assert.equal(review.state, 'conflict');
  assert.equal(readFileSync(join(review.backup!, 'base'), 'utf8'), 'first edit\n');
  assert.equal(readFileSync(join(review.backup!, 'local'), 'utf8'), 'second edit\n');
  assert.equal(readFileSync(join(review.backup!, 'remote'), 'utf8'), 'other edit\n');
  assert.equal(readFileSync(remote, 'utf8'), 'other edit\n');
  const input = 'test -t 0 && pwd -P > verify.txt\nexit\n';
  run(process.execPath, [cli, 'terminal', '--here', id], folder, input);
  assert.equal(readFileSync(join(root, 'verify.txt'), 'utf8').trim(), root);
  assert(!existsSync(join(folder, 'verify.txt')));
  // Enable project following in the isolated profile only. An existing
  // conflict is held for review while the terminal's new file is discovered.
  const prefs = { sync: 'project', writeBack: false, remoteTools: true, terminal: true };
  const project = command('project', 'configure', id, JSON.stringify(prefs));
  assert.equal(project.project.report.pulled, 1);
  assert.equal(project.project.report.conflicts, 1);
  assert.equal(readFileSync(join(folder, 'verify.txt'), 'utf8').trim(), root);
  writeFileSync(join(root, 'verify.txt'), 'remote updated');
  const next = command('project', 'refresh', id);
  assert.equal(next.project.report.pulled, 1);
  assert.equal(readFileSync(join(folder, 'verify.txt'), 'utf8'), 'remote updated');
  const snippet = run(process.execPath, [cli, 'shell-init', 'zsh'], dir);
  const rc = join(home, '.zshrc');
  writeFileSync(rc, snippet, { mode: 0o600 });
  run('/bin/zsh', ['-fn', rc]);
  assert.equal(run('/bin/zsh', ['-ic', 'printf isolated'], folder), 'isolated');
  run(process.execPath, [cli, 'terminal', '--auto', id], folder, '', 1);
  // Invalidate the only trusted test host key. A new CLI process must fail
  // without overwriting the draft, adopting a new baseline or leaking a lock.
  writeFileSync(join(dir, 'known_hosts'), '');
  run(process.execPath, [cli, 'copy', 'pull', id, name], dir, '', 1);
  assert.equal(readFileSync(local, 'utf8'), 'second edit\n');
  assert.deepEqual(status(), review);
  assert(!existsSync(join(data, 'ssh-kit-records', id, 'sync.lock')));
});
