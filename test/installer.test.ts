import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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
