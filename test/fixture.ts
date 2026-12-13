import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import ssh2, { type Connection } from 'ssh2';
import { SshTransport } from '../src/ssh.js';

export const helper = readFileSync(new URL('../src/remote.py', import.meta.url), 'utf8');

// OpenSSH keeps Ed25519 public keys at their required fixed width, including
// leading zero bytes. Some ssh2 key generator versions trim those bytes.
function keyPair(path: string) {
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'fixture', '-f', path], {
    timeout: 5000,
    stdio: 'pipe',
  });
  return { private: readFileSync(path), public: readFileSync(path + '.pub', 'utf8').trim() };
}

// Each test talks to a real OpenSSH client and a single-use SSH server on the
// loopback interface. Generated keys and known_hosts never leave the fixture.
export async function fixture({
  known = true,
  multiplex = false,
  terminal = false,
  jumpToPort = 0,
  project = "project's 工作区",
  host = 'test-local',
} = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ssh-kit-test-')));
  const ssh = join(home, '.ssh');
  mkdirSync(ssh, { mode: 0o700 });
  const config = join(ssh, 'config');
  const knownFile = join(ssh, 'known_hosts');
  const root = join(home, project);
  mkdirSync(root);
  const privatePath = join(ssh, 'test');
  let serverKey;
  let pub;
  try {
    serverKey = keyPair(join(ssh, 'host'));
    pub = ssh2.utils.parseKey(keyPair(privatePath).public);
    if (pub instanceof Error) throw pub;
  } catch (error) {
    rmSync(home, { recursive: true, force: true });
    throw error;
  }
  const connections = new Set<Connection>();
  let connects = 0;
  let ptyRequests = 0;
  const server = new ssh2.Server({ hostKeys: [serverKey.private] }, (client) => {
    connects++;
    connections.add(client);
    client.on('error', () => {}).on('close', () => connections.delete(client));
    client.on('authentication', (ctx) => {
      if (
        ctx.method === 'publickey' &&
        ctx.username === 'fixture' &&
        pub.getPublicSSH().equals(ctx.key.data) &&
        (!ctx.signature || pub.verify(ctx.blob!, ctx.signature, ctx.hashAlgo))
      )
        ctx.accept();
      else ctx.reject(['publickey']);
    });
    client.on('ready', () => {
      if (jumpToPort) {
        // The test jump host can only reach the second loopback fixture.
        client.on('tcpip', (accept, reject, info) => {
          if (info.destIP !== '127.0.0.1' || info.destPort !== jumpToPort) return reject();
          const socket = connect(jumpToPort, '127.0.0.1');
          const stream = accept();
          socket.on('error', () => stream.destroy());
          stream.on('error', () => socket.destroy()).on('close', () => socket.destroy());
          stream.pipe(socket).pipe(stream);
        });
      }
      client.on('session', (accept) => {
        const session = accept();
        let hasPty = false;
        if (terminal)
          session.on('pty', (accept) => {
            hasPty = true;
            ptyRequests++;
            accept?.();
          });
        session.on('exec', (start, reject, info) => {
          const interactive = terminal && hasPty && info.command.startsWith('cd -P ');
          if (!interactive && !info.command.startsWith('exec python3 -I -S -B -u -c ')) return reject();
          const channel = start();
          const proc = spawn('/bin/sh', ['-c', info.command], {
            cwd: home,
            env: { PATH: process.env.PATH, HOME: home, SHELL: '/bin/sh', LANG: 'en_US.UTF-8' },
          });
          proc.stdin.on('error', () => {});
          channel.on('error', () => proc.stdin.end());
          channel.pipe(proc.stdin);
          proc.stdout.pipe(channel, { end: false });
          proc.stderr.pipe(channel.stderr, { end: false });
          channel.on('close', () => proc.stdin.end());
          proc.on('close', (code) => {
            channel.exit(code ?? 1);
            channel.end();
          });
        });
      });
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No fixture port');
  const target = { host };
  const knownLine = '[127.0.0.1]:' + address.port + ' ' + serverKey.public + '\n';
  const pin =
    'SHA256:' +
    createHash('sha256')
      .update(Buffer.from(serverKey.public.split(' ')[1]!, 'base64'))
      .digest('base64')
      .replace(/=+$/, '');
  if (known) writeFileSync(knownFile, knownLine);
  writeFileSync(
    config,
    `Host ${host}
  HostName 127.0.0.1
  Port ${address.port}
  User fixture
  IdentitiesOnly yes
  IdentityAgent none
  IdentityFile "${privatePath}"
  UserKnownHostsFile "${knownFile}"
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking no
`,
    { mode: 0o600 },
  );
  const transport = new SshTransport(helper, { config, multiplex });
  return {
    home,
    config,
    root,
    knownFile,
    knownLine,
    pin,
    target,
    port: address.port,
    transport,
    connects: () => connects,
    ptyRequests: () => ptyRequests,
    disconnect: () => {
      for (const c of connections) c.end();
    },
    async close() {
      transport.close();
      for (const client of connections) client.end();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(home, { recursive: true, force: true });
    },
  };
}
