import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { WorkspaceStore } from '../src/store.js';

test('desktop Connect can launch the registered server without CLI variable expansion', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ssh-kit desktop 中文-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const scripts = join(home, 'plugins/cache/workbuddy-builtin/skill-plugin-creator/1.0.0/scripts');
  mkdirSync(scripts, { recursive: true });
  for (const name of ['validate_plugin.py', 'register_plugin.py'])
    writeFileSync(join(scripts, name), '');
  const env = { HOME: home, PATH: process.env.PATH!, WORKBUDDY_CONFIG_DIR: home };
  const result = spawnSync(process.execPath, [resolve('scripts/register.mjs'), 'register'], {
    cwd: home,
    env,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const source = join(home, 'plugins/marketplaces/workbuddy-plugins-local/ssh-kit');
  const { version } = JSON.parse(readFileSync(join(source, 'plugin.json'), 'utf8'));
  const cache = join(home, 'plugins/cache/workbuddy-plugins-local/ssh-kit', version);
  cpSync(source, cache, { recursive: true });
  const entry = JSON.parse(readFileSync(join(cache, 'mcp.json'), 'utf8')).mcpServers['ssh-kit'];
  assert.deepEqual(entry.args, [join(cache, 'dist/cli.cjs'), 'serve']);
  const profile = join(home, 'plugins/data/ssh-kit-workbuddy-plugins-local');
  assert.deepEqual(entry.env, { CODEBUDDY_PLUGIN_DATA: profile });
  const saved = new WorkspaceStore(profile).save({
    name: 'profile test',
    host: 'example.invalid',
    root: '/workspace',
    mode: 'read',
  });
  // The desktop probe launches the exact argument vector, with the plugin as cwd.
  // Do not substitute variables here: doing so hid a broken connector card in 1.0.1.
  const client = new Client({ name: 'desktop-probe', version });
  try {
    await client.connect(
      new StdioClientTransport({ ...entry, cwd: cache, env: { ...env, ...entry.env } }),
    );
    assert.equal(client.getServerVersion()?.version, version);
    const panel = CallToolResultSchema.parse(
      await client.callTool({ name: 'ssh_panel', arguments: {} }),
    );
    assert(!panel.isError);
    assert.equal(panel.structuredContent?.opened, false);
    assert.deepEqual(panel.structuredContent?.workspaces, [saved]);
    assert.equal((await client.listResources()).resources[0]?.uri, 'ui://ssh-kit/workspace.html');
  } finally {
    await client.close();
  }

  const panelArgs = [join(cache, 'workbuddy.mjs'), 'panel'];
  const absent = spawnSync(process.execPath, panelArgs, {
    cwd: home,
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(absent.status, 1);
  assert.match(absent.stderr, /Install ssh-kit/);
  const registry = join(home, 'plugins/installed_plugins.json');
  const register = (installPath: string) =>
    writeFileSync(
      registry,
      JSON.stringify({
        plugins: {
          'ssh-kit@workbuddy-plugins-local': [{ scope: 'user', version, installPath }],
        },
      }),
    );
  register(home);
  const mismatched = spawnSync(process.execPath, panelArgs, {
    cwd: home,
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(mismatched.status, 1);
  assert.match(mismatched.stderr, /different MCP entry/);
  register(cache);
  const installed = (...args: string[]) => {
    const result = spawnSync(process.execPath, [join(cache, 'workbuddy.mjs'), ...args], {
      cwd: home,
      env,
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const dedicated = JSON.parse(installed('project-connector')).mcpServers['ssh-kit-project'];
  assert.equal(dedicated.command, process.execPath);
  assert.deepEqual(dedicated.args, [join(cache, 'dist/cli.cjs'), 'serve', '--project-only']);
  assert.deepEqual(dedicated.env, { SSH_KIT_DATA_DIR: profile });
  const zsh = join(home, '.zshrc');
  writeFileSync(zsh, '# keep this file intact');
  const fragment = installed('shell-init', 'zsh');
  assert(fragment.includes(dedicated.args[0]) && fragment.includes(profile));
  assert(fragment.includes('terminal --auto'));
  assert.equal(readFileSync(zsh, 'utf8'), '# keep this file intact');
  const child = spawn(process.execPath, panelArgs, { cwd: home, env, timeout: 10000 });
  const closed = once(child, 'close');
  try {
    let raw = '';
    for await (const chunk of child.stdout) {
      raw += chunk.toString();
      if (raw.includes('\n')) break;
    }
    const url = new URL(raw.trim());
    assert.equal(url.hostname, '127.0.0.1');
    const res = await fetch(url.origin + '/api', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: url.origin,
        Authorization: 'Bearer ' + url.hash.slice(1),
      },
      body: JSON.stringify({ name: 'admin_info', args: {} }),
    });
    assert.deepEqual(await res.json(), { result: { workspaces: [saved] } });
  } finally {
    child.kill('SIGINT');
    await closed;
  }
});

test('local installation preserves files, rolls back failed updates and detects stale marketplaces', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ssh-kit-reg-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const scripts = join(home, 'plugins/cache/workbuddy-builtin/skill-plugin-creator/1.0.0/scripts');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'validate_plugin.py'), '');
  const register = join(scripts, 'register_plugin.py');
  writeFileSync(register, '');
  const marketplace = join(home, 'plugins/marketplaces/workbuddy-plugins-local');
  const target = join(marketplace, 'ssh-kit');
  const existing = join(target, 'README.md');
  const env = { HOME: home, PATH: process.env.PATH, WORKBUDDY_CONFIG_DIR: home };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [resolve('scripts/register.mjs'), 'register', ...args], {
      cwd: home,
      env,
      encoding: 'utf8',
    });
  assert.equal(run().status, 0);
  assert.equal(run().status, 0);
  writeFileSync(existing, 'prior contents');
  const refused = run();
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /already registered/);
  writeFileSync(register, 'raise SystemExit(2)\n');
  assert.equal(run('--replace').status, 1);
  assert.equal(readFileSync(existing, 'utf8'), 'prior contents');
  writeFileSync(register, '');
  symlinkSync(register, join(target, 'linked'));
  assert.equal(run('--replace').status, 1);
  assert.equal(readFileSync(existing, 'utf8'), 'prior contents');
  rmSync(join(target, 'linked'));
  assert.equal(run('--replace').status, 0);
  assert.equal(readFileSync(existing, 'utf8'), readFileSync('ssh-kit/README.md', 'utf8'));

  const cli = join(home, 'cli.mjs');
  writeFileSync(cli, 'throw new Error("Should not run the WorkBuddy CLI on conflict");');
  writeFileSync(
    join(home, 'plugins/known_marketplaces.json'),
    JSON.stringify({ 'workbuddy-plugins-local': { installLocation: join(home, 'missing') } }),
  );
  const stale = spawnSync(process.execPath, [join(target, 'workbuddy.mjs'), 'install'], {
    cwd: home,
    env: { ...env, WORKBUDDY_CLI_PATH: cli },
    encoding: 'utf8',
  });
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /Another local marketplace uses the same name/);
  assert.doesNotMatch(stale.stderr, /ENOENT/);
});

test('failed local browser launch returns a diagnosis and exits without a lingering server', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ssh-kit-headless-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [resolve('dist/cli.cjs'), 'ui'], {
    cwd: home,
    env: { HOME: home, PATH: home },
    timeout: 5000,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /NO_BROWSER/);
  assert(!result.stdout.includes('127.0.0.1'));
});
