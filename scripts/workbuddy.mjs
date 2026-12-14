// This installer also runs directly from an unpacked plugin. Node built-ins only.
// WorkBuddy's own tools are responsible for all marketplace and settings writes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const plugin = 'ssh-kit';
const marketplaceName = 'workbuddy-plugins-local';
const qualified = plugin + '@' + marketplaceName;
const pluginData = (home) => join(home, 'plugins', 'data', plugin + '-' + marketplaceName);
const entryScript = fileURLToPath(import.meta.url);
const digest = (content) => createHash('sha256').update(content).digest('hex');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const cachePath = (dir) => join(dir, 'plugins', 'cache', 'workbuddy-builtin', 'skill-plugin-creator');
export const defaultCli =
  '/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs';

export function locateWorkBuddy() {
  const candidates = process.env.WORKBUDDY_CONFIG_DIR
    ? [resolve(process.env.WORKBUDDY_CONFIG_DIR)]
    : ['.workbuddy-ai', '.workbuddy'].map((dir) => join(homedir(), dir));
  const home = candidates.find((path) => existsSync(cachePath(path)));
  if (!home)
    throw new Error(
      'Open WorkBuddy AI first, or set WORKBUDDY_CONFIG_DIR to its configuration folder containing skill-plugin-creator.',
    );
  const cache = cachePath(home);
  const scripts = readdirSync(cache)
    .map((version) => join(cache, version, 'scripts'))
    .filter(
      (path) =>
        existsSync(join(path, 'register_plugin.py')) && existsSync(join(path, 'validate_plugin.py')),
    )
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
  if (!scripts)
    throw new Error('WorkBuddy plugin-creator scripts not found. Update the desktop client.');
  const marketplace = join(home, 'plugins', 'marketplaces', marketplaceName);
  const cli = process.env.WORKBUDDY_CLI_PATH || defaultCli;
  return { home, marketplace, scripts, cli };
}

function hashTree(folder) {
  const paths = readdirSync(folder, { withFileTypes: true, recursive: true });
  if (paths.some((item) => item.isSymbolicLink()))
    throw new Error('Refusing to replace a symlinked plugin.');
  return digest(
    paths
      .filter((item) => item.isFile() && item.name !== '.DS_Store')
      .map((item) => {
        const file = join(item.parentPath, item.name);
        return relative(folder, file) + ':' + digest(readFileSync(file));
      })
      .sort()
      .join('\n'),
  );
}

// In WorkBuddy 5.12.4 the desktop connector and bundled CLI expand different
// root variables. Only the local registration is bound to this profile. Keep
// the portable archive free of machine paths and never resolve code from cwd.
function cacheRoot(home, version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version))
    throw new Error('Invalid ssh-kit version.');
  return join(home, 'plugins', 'cache', marketplaceName, plugin, version);
}

function bindLocalServer(target, home, version) {
  const path = join(target, 'mcp.json');
  const config = json(path);
  const root = cacheRoot(home, version);
  config.mcpServers[plugin] = {
    type: 'stdio',
    command: 'node',
    args: [join(root, 'dist', 'cli.cjs'), 'serve'],
    // Share the same profile even if the desktop probe omits plugin variables.
    env: { CODEBUDDY_PLUGIN_DATA: pluginData(home) },
  };
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
}

function register({ home, marketplace, scripts }, source, replace) {
  const entry = join(marketplace, plugin);
  const validate = (file, path) =>
    execFileSync('python3', ['-B', join(scripts, file), path], {
      stdio: 'inherit',
      env: { ...process.env, WORKBUDDY_CONFIG_DIR: home },
    });
  const manifest = json(join(source, '.codebuddy-plugin', 'plugin.json'));
  if (manifest.name !== plugin) throw new Error('Expected the ssh-kit plugin.');
  mkdirSync(marketplace, { recursive: true, mode: 0o700 });
  const staged = mkdtempSync(join(marketplace, '.staging-'));
  const target = join(staged, plugin);
  const backup = join(staged, 'previous');
  let registered = false;
  try {
    // Only copy release files. A directory dragged from Finder can contain
    // unrelated files and untrusted configuration.
    for (const file of [
      '.codebuddy-plugin/plugin.json',
      'plugin.json',
      'mcp.json',
      'skills/ssh-kit/SKILL.md',
      'ai.workbuddy/assets/icon.svg',
      'README.md',
      'LICENSE',
      'SECURITY.md',
      'workbuddy.mjs',
      'dist/cli.cjs',
      'dist/remote.py',
      'dist/panel.html',
      'dist/THIRD_PARTY_NOTICES.txt',
    ]) {
      const input = join(source, file);
      if (!lstatSync(input).isFile() || realpathSync(input) !== join(realpathSync(source), file))
        throw new Error('Invalid plugin file ' + file);
      mkdirSync(dirname(join(target, file)), { recursive: true });
      copyFileSync(input, join(target, file));
    }
    bindLocalServer(target, home, manifest.version);
    validate('validate_plugin.py', target);
    const existing = existsSync(entry);
    if (existing && (!lstatSync(entry).isDirectory() || lstatSync(entry).isSymbolicLink()))
      throw new Error('An existing ssh-kit path was left unchanged.');
    const changed = !existing || hashTree(entry) !== hashTree(target);
    if (existing && changed && !replace)
      throw new Error(
        'A different ssh-kit is already registered. Back it up, then pass --replace to update.',
      );
    if (existing && changed) renameSync(entry, backup);
    try {
      if (changed) renameSync(target, entry);
      validate('register_plugin.py', entry);
      registered = true;
    } catch (error) {
      if (changed) {
        if (existsSync(entry)) renameSync(entry, join(staged, 'failed'));
        if (existsSync(backup)) renameSync(backup, entry);
      }
      throw error;
    }
  } finally {
    // If rollback itself failed, keep the old copy for manual recovery.
    if (registered || !existsSync(backup)) rmSync(staged, { recursive: true, force: true });
    else console.error('Previous plugin preserved at', backup);
  }
}

function install({ home, marketplace, cli }) {
  const env = { ...process.env, WORKBUDDY_CONFIG_DIR: home, CODEBUDDY_CONFIG_DIR: home };
  const run = (...args) =>
    execFileSync(process.execPath, [cli, 'plugin', ...args], {
      cwd: home,
      env,
      stdio: 'inherit',
      timeout: 60000,
    });
  const known = join(home, 'plugins', 'known_marketplaces.json');
  const previous = existsSync(known) ? json(known)[marketplaceName] : undefined;
  if (
    previous &&
    (!previous.installLocation ||
      !existsSync(previous.installLocation) ||
      realpathSync(previous.installLocation) !== realpathSync(marketplace))
  ) {
    throw new Error('Another local marketplace uses the same name. No installation attempted.');
  }
  run('validate', marketplace);
  if (!previous) run('marketplace', 'add', marketplace);
  const installed = join(home, 'plugins', 'installed_plugins.json');
  const versions = existsSync(installed) ? json(installed).plugins?.[qualified] : undefined;
  if (versions?.some((p) => p.scope === 'user')) {
    run('update', qualified);
    run('enable', qualified);
  } else run('install', qualified);
  const expected = json(join(marketplace, plugin, 'plugin.json')).version;
  const result = json(installed).plugins?.[qualified]?.find((p) => p.scope === 'user');
  if (result?.version !== expected || !existsSync(join(result.installPath, 'dist', 'cli.cjs'))) {
    throw new Error(
      'WorkBuddy did not confirm installation of the requested version. Check the local plugin manager.',
    );
  }
  installedEntry(home, result);
  console.log(
    'Installed ' + qualified + ' ' + expected + '. Restart WorkBuddy and check the ssh-kit connector.',
  );
}

function installedEntry(home, result) {
  const root = cacheRoot(home, result.version);
  const cli = join(root, 'dist', 'cli.cjs');
  const server = json(join(root, 'mcp.json')).mcpServers?.[plugin];
  const entry = server?.args?.[0];
  if (
    server?.command !== 'node' ||
    server?.args?.length !== 2 ||
    server.args[1] !== 'serve' ||
    server.env?.CODEBUDDY_PLUGIN_DATA !== pluginData(home) ||
    entry !== cli ||
    realpathSync(result.installPath) !== realpathSync(root) ||
    realpathSync(cli) !== join(realpathSync(home), relative(home, cli))
  )
    throw new Error(
      'WorkBuddy cached a different MCP entry. Check the installed version and plugin directory.',
    );
  return cli;
}

// Start the installed build, never an arbitrary script from the registry or cwd.
// Reuse this process so Ctrl+C closes the server and all its SSH connections.
async function installedCommand(args) {
  const { home } = locateWorkBuddy();
  const registry = join(home, 'plugins', 'installed_plugins.json');
  const current =
    existsSync(registry) && json(registry).plugins?.[qualified]?.find((p) => p.scope === 'user');
  if (!current) throw new Error('Install ssh-kit in the WorkBuddy local marketplace first.');
  const cli = installedEntry(home, current);
  process.env.CODEBUDDY_PLUGIN_DATA = pluginData(home);
  process.argv = [process.execPath, cli, ...args];
  await import(pathToFileURL(cli).href);
}

export function setupWorkBuddy(source, args) {
  const [action = 'register', ...flags] = args;
  if (!['register', 'install'].includes(action) || flags.some((flag) => flag !== '--replace'))
    throw new Error('Usage: node workbuddy.mjs [register|install] [--replace]');
  const info = locateWorkBuddy();
  if (action === 'install' && !existsSync(info.cli))
    throw new Error(
      'Set WORKBUDDY_CLI_PATH to the WorkBuddy desktop CLI .mjs file, or use the custom MCP configuration.',
    );
  register(info, source, flags.includes('--replace'));
  if (action === 'install') install(info);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(entryScript)
) {
  try {
    if (process.argv[2] === 'panel' && process.argv.length === 3)
      await installedCommand(['ui', '--no-open']);
    else if (process.argv[2] === 'project-connector' && process.argv.length === 3)
      await installedCommand(['mcp-config', '--project-only']);
    else if (process.argv[2] === 'shell-init' && process.argv[3] === 'zsh' && process.argv.length === 4)
      await installedCommand(['shell-init', 'zsh']);
    else setupWorkBuddy(dirname(entryScript), process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
