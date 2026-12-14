/**
 * Exercise the host shipped with the WorkBuddy desktop client. No chat, model
 * credentials or external model provider required. All runtime state is temporary.
 */
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { stagePlugin, plugin } from './artifacts.mjs';
import { locateWorkBuddy } from './workbuddy.mjs';

const { cli, scripts } = locateWorkBuddy();
if (!existsSync(cli)) throw new Error('Need WorkBuddy desktop CLI. See CONTRIBUTING.md.');
const home = mkdtempSync(join(tmpdir(), 'ssh-kit-workbuddy-'));
const cb = join(home, 'cb');
const cwd = join(home, 'project');
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: home,
  WORKBUDDY_CONFIG_DIR: cb,
  CODEBUDDY_CONFIG_DIR: cb,
  WORKBUDDY_CLI_PATH: resolve(cli),
  CODEBUDDY_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_TELEMETRY: '1',
};
const run = (...args) =>
  execFileSync(process.execPath, [cli, ...args], { cwd, env, stdio: 'inherit', timeout: 25000 });
try {
  mkdirSync(cwd);
  cpSync(scripts, join(cb, 'plugins/cache/workbuddy-builtin/skill-plugin-creator/test/scripts'), {
    recursive: true,
  });
  const dir = join(home, plugin);
  stagePlugin(dir);
  run('plugin', 'validate', dir);
  const install = (...args) =>
    execFileSync(process.execPath, [join(dir, 'workbuddy.mjs'), 'install', ...args], {
      cwd,
      env,
      stdio: 'inherit',
      timeout: 90000,
    });
  // Simulate a prior version, then verify the untouched release after an upgrade.
  for (const file of ['plugin.json', '.codebuddy-plugin/plugin.json']) {
    const path = join(dir, file);
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    manifest.version = '0.0.1';
    writeFileSync(path, JSON.stringify(manifest, null, 2));
  }
  install();
  stagePlugin(dir);
  install('--replace');
  run('plugin', 'list', '--json');
  const processHost = spawn(
    process.execPath,
    [
      cli,
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--no-session-persistence',
      '--verbose',
      '--debug',
      'plugin,mcp',
    ],
    { cwd, env, stdio: ['pipe', 'ignore', 'ignore'] },
  );
  const closed = once(processHost, 'close');
  processHost.stdin.on('error', () => {});
  processHost.stdin.write(
    JSON.stringify({
      type: 'control_request',
      request_id: 'ssh-kit',
      request: { subtype: 'initialize' },
    }) + '\n',
  );
  let connected = false;
  try {
    const logs = join(cb, 'logs');
    for (let attempt = 0; attempt < 80 && processHost.exitCode === null && !connected; attempt++) {
      await delay(250);
      if (!existsSync(logs)) continue;
      const files = readdirSync(logs, { recursive: true }).filter((f) => f.endsWith('.log'));
      for (const file of files) {
        const lines = readFileSync(join(logs, file), 'utf8')
          .split('\n')
          .filter(
            (line) =>
              line.includes('[pid=' + processHost.pid + ']') && line.includes('plugin:ssh-kit:ssh-kit'),
          );
        const prepared = lines.find((line) =>
          /MCP catalog prepared .*tools=14\b|has 14 tools to index/.test(line),
        );
        if (
          prepared &&
          lines.some((s) => s.includes('status changed to: connected') || s.includes('-> connected'))
        ) {
          connected = true;
          console.log('WorkBuddy connected and indexed all 14 model-visible ssh-kit tools.');
          break;
        }
      }
    }
  } finally {
    processHost.stdin.end();
    const force = setTimeout(() => processHost.kill('SIGTERM'), 5000);
    await closed;
    clearTimeout(force);
  }
  if (!connected)
    throw new Error(
      'WorkBuddy did not confirm that the packaged MCP server connected and indexed its tools.',
    );
  if (process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec')) {
    const { tsImport } = await import('tsx/esm/api');
    const { verifyProject } = await tsImport('../test/host.e2e.ts', import.meta.url);
    await verifyProject(env);
  } else console.log('Skipped the macOS-only offline project routing check.');
} finally {
  rmSync(home, { recursive: true, force: true });
}
