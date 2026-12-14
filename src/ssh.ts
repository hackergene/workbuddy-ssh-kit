import { createHash, randomBytes } from 'node:crypto';
import {
  spawn,
  spawnSync,
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { KitError, RemoteError, isErrno } from './errors.js';
import { Transcript, type Output } from './command.js';
import { decodeResponse, type Probe, type Snapshot } from './results.js';
import {
  fingerprint,
  parse,
  targetSchema,
  type Target,
  type Workspace,
  type CommandResult,
} from './model.js';

export interface SshOptions {
  config?: string;
  multiplex?: boolean;
  binary?: string;
}

export interface CallOptions {
  signal?: AbortSignal;
  onData?: Output;
  // Only the local, user-operated setup flow can request first-use confirmation.
  setup?: { trust?: string };
}

type Packet = { op: string; root: string; timeout?: number; [key: string]: unknown };

const FRAME = '@ssh-kit/1 ';
const MAX_WIRE = 16 * 1024 * 1024;
const response = z.union([
  z.strictObject({ result: z.record(z.string(), z.unknown()) }),
  z.strictObject({ error: z.strictObject({ code: z.string().max(64), message: z.string().max(1024) }) }),
  z.strictObject({ stream: z.enum(['stdout', 'stderr']), text: z.string() }),
]);

export function shellQuote(text: string) {
  return "'" + text.replaceAll("'", "'\\''") + "'";
}

function destination(target: Target) {
  const args = [];
  if (target.port) args.push('-p', String(target.port));
  if (target.user) args.push('-l', target.user);
  if (target.identity) {
    const path = target.identity.startsWith('~/')
      ? join(homedir(), target.identity.slice(2))
      : target.identity;
    args.push('-oIdentitiesOnly=yes', '-i', path);
  }
  return [...args, '--', target.host];
}

function baseArgs(options: SshOptions) {
  return [
    ...(options.config ? ['-F', options.config] : []),
    '-a',
    '-x',
    '-oClearAllForwardings=yes',
    '-oPermitLocalCommand=no',
    '-oRemoteCommand=none',
    '-oUpdateHostKeys=no',
    '-oConnectTimeout=10',
    '-oConnectionAttempts=1',
    '-oServerAliveInterval=15',
    '-oServerAliveCountMax=2',
    '-oEscapeChar=none',
    '-oFingerprintHash=sha256',
    '-oVisualHostKey=no',
    '-oLogLevel=ERROR',
  ];
}

function onlyTarget({ host, port, user, identity }: Target) {
  return parse(targetSchema, { host, port, user, identity });
}

// OpenSSH owns the host key exchange, known_hosts file and authentication.
// Only answer its first-use question if a human already verified that exact
// fingerprint. Reject passphrases, password requests and every other prompt.
const askpass = `#!/bin/sh
PATH=/usr/bin:/bin
case "$SSH_ASKPASS_PROMPT" in ""|confirm) ;; *) exit 1 ;; esac
case "$1" in
  "The authenticity of host "*"key fingerprint is"*"SHA256:"*"continue connecting"*) ;;
  *) exit 1 ;;
esac
pin=$(printf '%s\\n' "$1" | grep -Eo 'SHA256:[a-zA-Z0-9+/]{43}' | head -n 1)
[ -n "$pin" ] || exit 1
printf '%s' "$pin" > "$SSH_KIT_CHALLENGE"
if [ "$pin" = "$SSH_KIT_TRUST" ]; then
  printf 'yes\\n'
else
  printf 'no\\n'
fi
`;

export function connectionError(stderr: string) {
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|host key .* has changed|revoked host key/i.test(stderr)) {
    return new KitError(
      'HOST_KEY_CHANGED',
      'Host key changed or was revoked. Verify with the administrator before reconnecting.',
    );
  }
  if (/host key verification failed|no .*host key is known/i.test(stderr)) {
    return new KitError(
      'HOST_KEY',
      'Verify the host fingerprint in the local setup panel or with OpenSSH in a trusted terminal.',
    );
  }
  if (
    /permission denied|too many authentication failures|bad permissions|no such identity/i.test(stderr)
  ) {
    return new KitError(
      'AUTH',
      'SSH authentication failed. Check the account, key permissions and ssh-agent. Do not paste secrets into chat.',
    );
  }
  if (
    /python3.*(not found|no such file|command not found)|module.*not found|SyntaxError/i.test(stderr)
  ) {
    return new KitError('PYTHON', 'The remote host needs Python 3.8+ on the non-interactive SSH PATH.');
  }
  if (/resolve hostname|name or service not known/i.test(stderr))
    return new KitError('HOST', 'Cannot resolve the SSH host. Check the alias or DNS.');
  if (/connection refused/i.test(stderr))
    return new KitError('REFUSED', 'Connection refused. Check the SSH port and server.');
  if (/timed out|timeout/i.test(stderr)) return new KitError('TIMEOUT', 'SSH connection timed out.');
  return new KitError(
    'SSH',
    'SSH session ended unexpectedly. Check the host, jump host and non-interactive shell. Verify remote state before repeating changes.',
  );
}

export class SshTransport {
  private directory?: string;
  private readonly sessions = new Set<ChildProcessWithoutNullStreams>();
  private readonly terminals = new Set<ChildProcess>();
  private readonly remote: string;
  private closed = false;

  constructor(
    helper: string,
    private readonly options: SshOptions = {},
  ) {
    // Only the fixed, bundled helper appears in the command line. All request
    // values (including file contents and commands) travel as JSON on stdin.
    this.remote = 'exec python3 -I -S -B -u -c ' + shellQuote(helper);
  }

  get configPath() {
    return this.options.config ? resolve(this.options.config) : undefined;
  }

  private runtime() {
    if (!this.directory) {
      // Unix domain sockets have a short path limit, especially on Darwin.
      this.directory = mkdtempSync('/tmp/ssh-kit-');
      chmodSync(this.directory, 0o700);
      writeFileSync(join(this.directory, 'confirm'), askpass, { mode: 0o700, flag: 'wx' });
    }
    return this.directory;
  }

  call(
    target: Target,
    request: Packet & { op: 'project_snapshot' },
    options?: CallOptions,
  ): Promise<Snapshot>;
  call(target: Target, request: Packet & { op: 'probe' }, options?: CallOptions): Promise<Probe>;
  call(
    target: Target,
    request: Packet & { op: 'run_command' },
    options?: CallOptions,
  ): Promise<CommandResult>;
  call(target: Target, request: Packet, options?: CallOptions): Promise<Record<string, unknown>>;
  async call(
    target: Target,
    request: Packet,
    options: CallOptions = {},
  ): Promise<Record<string, unknown>> {
    if (this.closed || options.signal?.aborted) throw new KitError('CANCELLED', 'Operation cancelled.');
    if (this.sessions.size >= 12) throw new KitError('BUSY', 'Too many simultaneous SSH requests.');
    const dest = onlyTarget(target);
    const setup = options.setup;
    if (setup && request.op !== 'probe')
      throw new KitError('INVALID_INPUT', 'Setup can only browse directories.');
    const data = JSON.stringify(request) + '\n';
    if (Buffer.byteLength(data) >= MAX_WIRE) throw new KitError('LIMIT', 'Request is too large.');
    const dir = this.runtime();
    const challenge = join(dir, randomBytes(10).toString('hex'));
    const key = createHash('sha256').update(JSON.stringify(dest)).digest('hex').slice(0, 16);
    const args = [
      ...baseArgs(this.options),
      '-T',
      '-oPasswordAuthentication=no',
      '-oKbdInteractiveAuthentication=no',
    ];
    const env = { ...process.env, LC_ALL: 'C', SSH_ASKPASS_REQUIRE: 'never' } as NodeJS.ProcessEnv;
    if (setup) {
      args.push('-oStrictHostKeyChecking=ask', '-oBatchMode=no', '-oNumberOfPasswordPrompts=0');
      env.SSH_ASKPASS = join(dir, 'confirm');
      env.SSH_ASKPASS_REQUIRE = 'force';
      env.SSH_KIT_CHALLENGE = challenge;
      env.SSH_KIT_TRUST = setup.trust ? parse(fingerprint, setup.trust) : '';
    } else {
      args.push('-oStrictHostKeyChecking=yes', '-oBatchMode=yes');
    }
    const multiplex = !setup && this.options.multiplex !== false;
    if (multiplex)
      args.push('-oControlMaster=auto', '-oControlPersist=45s', '-S', join(dir, 's-' + key + '-%C'));
    else args.push('-oControlMaster=no', '-S', 'none');
    args.push(...destination(dest), this.remote);
    const child = spawn(this.options.binary ?? 'ssh', args, { shell: false, env, stdio: 'pipe' });
    this.sessions.add(child);
    try {
      return await this.receive(child, data, request, options);
    } catch (error) {
      if (setup && error instanceof KitError && error.code !== 'HOST_KEY_CHANGED') {
        let pin = '';
        try {
          pin = readFileSync(challenge, 'utf8');
        } catch {
          /* No host key prompt. */
        }
        if (fingerprint.safeParse(pin).success && pin !== setup.trust)
          throw new KitError('VERIFY_KEY', pin);
      }
      throw error;
    } finally {
      this.sessions.delete(child);
      if (setup) rmSync(challenge, { force: true });
    }
  }

  private receive(
    child: ChildProcessWithoutNullStreams,
    input: string,
    request: Packet,
    options: CallOptions,
  ) {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const fragments: string[] = [];
      let stderr = '';
      let received = 0;
      let result: Record<string, unknown> | undefined;
      let failure: KitError | undefined;
      let force: NodeJS.Timeout | undefined;
      const output = new Transcript();
      const isCommand = request.op === 'run_command';
      const stop = (error: KitError) => {
        if (force) return;
        failure ??= error;
        // EOF tells the supervisor to terminate the remote process group.
        child.stdin.end();
        if (!isCommand) child.kill('SIGTERM');
        force = setTimeout(() => child.kill('SIGKILL'), 1200);
        force.unref();
      };
      const abort = () => stop(new KitError('CANCELLED', 'Operation cancelled.'));
      options.signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(
        () => stop(new KitError('TIMEOUT', 'Operation timed out. Check remote state before retrying.')),
        isCommand ? ((request.timeout ?? 20) + 15) * 1000 : 28000,
      );
      child.stdin.on('error', () => {
        /* Host-key rejection can close stdin early. */
      });
      child.stderr.setEncoding('utf8').on('data', (s: string) => {
        stderr = (stderr + s).slice(-8192);
      });
      child.stdout.setEncoding('utf8').on('data', (s: string) => {
        if (failure) return;
        received += Buffer.byteLength(s);
        if (received > MAX_WIRE)
          return stop(
            new KitError(
              'LIMIT',
              'SSH output exceeded 16 MiB; use a narrower query or redirect command output.',
            ),
          );
        // Base64 responses can span hundreds of SSH chunks. Join a frame
        // exactly once, instead of copying and rescanning each growing prefix.
        if (!s.includes('\n')) {
          fragments.push(s);
          return;
        }
        const lines = s.split('\n');
        const tail = lines.pop()!;
        if (fragments.length) {
          fragments.push(lines[0]!);
          lines[0] = fragments.join('');
          fragments.length = 0;
        }
        if (tail) fragments.push(tail);
        for (const line of lines) {
          if (!line.startsWith(FRAME)) continue;
          try {
            const packet = response.parse(JSON.parse(line.slice(FRAME.length)));
            if (result) throw new Error('Unexpected extra response');
            if ('error' in packet) return stop(new RemoteError(packet.error.code, packet.error.message));
            if ('stream' in packet) {
              if (!isCommand) throw new Error('Unexpected stream');
              output.append(packet.stream, packet.text);
              options.onData?.(packet.stream, packet.text);
            } else result = packet.result;
          } catch {
            return stop(new KitError('PROTOCOL', 'Malformed remote response.'));
          }
        }
      });
      child.on('error', (error) => {
        failure ??= new KitError(
          'RUNTIME',
          isErrno(error, 'ENOENT') ? 'OpenSSH executable not found on PATH.' : 'Cannot start OpenSSH.',
        );
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        clearTimeout(force);
        options.signal?.removeEventListener('abort', abort);
        if (failure) return reject(failure);
        if (code !== 0 || !result) return reject(connectionError(stderr));
        if (isCommand) {
          if (!Number.isInteger(result.exitCode) || typeof result.timedOut !== 'boolean')
            return reject(new KitError('PROTOCOL', 'Invalid exit status.'));
          return resolve({ ...output.result(result.exitCode as number, result.timedOut) });
        }
        try {
          resolve(decodeResponse(request, result));
        } catch (error) {
          reject(error);
        }
      });
      if (isCommand) child.stdin.write(input);
      else child.stdin.end(input);
    });
  }

  terminal(workspace: Workspace, automatic = false) {
    if (this.closed) throw new KitError('CANCELLED', 'SSH transport has stopped.');
    const target = onlyTarget(workspace);
    const root = shellQuote(workspace.root);
    const command =
      'cd -P ' + root + ' && [ "$(pwd -P)" = ' + root + ' ] && exec "${SHELL:-/bin/sh}" -i';
    return new Promise<number>((resolve, reject) => {
      const child = spawn(
        this.options.binary ?? 'ssh',
        [
          ...baseArgs(this.options),
          '-tt',
          '-S',
          'none',
          '-oStrictHostKeyChecking=yes',
          ...(automatic ? ['-oBatchMode=yes'] : []),
          ...destination(target),
          command,
        ],
        { stdio: 'inherit' },
      );
      this.terminals.add(child);
      child.once('error', () => reject(new KitError('RUNTIME', 'Cannot start OpenSSH.')));
      child.once('close', (code) => {
        this.terminals.delete(child);
        resolve(code ?? 1);
      });
    });
  }

  close() {
    this.closed = true;
    for (const child of this.terminals) child.kill('SIGTERM');
    for (const child of this.sessions) {
      child.stdin.end();
      child.kill('SIGTERM');
    }
    if (!this.directory) return;
    for (const file of readdirSync(this.directory)) {
      if (!file.startsWith('s-')) continue;
      spawnSync(
        this.options.binary ?? 'ssh',
        ['-F', '/dev/null', '-S', join(this.directory, file), '-O', 'exit', '--', 'localhost'],
        { timeout: 1000, stdio: 'ignore' },
      );
    }
    rmSync(this.directory, { recursive: true, force: true });
    this.directory = undefined;
  }
}
