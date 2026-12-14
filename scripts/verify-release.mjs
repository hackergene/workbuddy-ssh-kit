import assert from 'node:assert/strict';
import { prepareMarketplace } from './prepare-marketplace.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { unzipSync } from 'fflate';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  collect,
  digest,
  hostedServer,
  plugin,
  project,
  release,
  releases,
  sourceFiles,
  version,
} from './artifacts.mjs';

const home = mkdtempSync(join(tmpdir(), 'ssh-kit-artifacts-'));
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: home,
  NPM_CONFIG_CACHE: join(home, 'npm-cache'),
};
// Report the file name only. A failed check must not echo the matching secret in CI.
function checkContent(path, content) {
  const text = Buffer.from(content).toString();
  assert(
    !text.includes('[TO' + 'DO:') &&
      !/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/.test(text) &&
      !/https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/#[a-f0-9]{64}/i.test(text) &&
      !/\/(?:Users|home)\/[\w.-]+\/|\/var\/folders\/|\/private\/tmp\//.test(text) &&
      !text.includes('node_modules/ssh2/' + 'test/') &&
      !text.includes(process.cwd()),
    'Unexpected artifact content in ' + path,
  );
}
const unpack = (name, target) => {
  const files = unzipSync(readFileSync(join(release, name)));
  if (name === releases[3]) {
    const expected = sourceFiles();
    assert.deepEqual(Object.keys(files).sort(), Object.keys(expected).sort());
    for (const [path, input] of Object.entries(expected)) {
      assert.equal(digest(files[path]), digest(readFileSync(input)), 'Source mismatch in ' + path);
    }
  }
  for (const [path, content] of Object.entries(files)) {
    assert(!path.startsWith('/') && !path.includes('..') && !path.includes('\\'));
    const file = join(target, path);
    assert.equal(relative(target, file), path);
    checkContent(path, content);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
};
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
async function testServer(command, args, root, extra = {}) {
  const c = new Client({ name: 'release-check', version });
  const server = new StdioClientTransport({ command, args, cwd: home, env: { ...env, ...extra } });
  try {
    await c.connect(server);
    assert.equal(c.getServerVersion().version, version);
    const { tools } = await c.listTools();
    assert.equal(tools.length, 16);
    const skill = readFileSync(join(root, 'skills/ssh-kit/SKILL.md'), 'utf8');
    for (const tool of tools) assert(skill.includes(tool.name), 'Undocumented tool ' + tool.name);
    const result = await c.callTool({ name: 'list_workspaces', arguments: {} });
    assert.deepEqual(result.structuredContent, { workspaces: [] });
    assert.equal((await c.listResources()).resources.length, 1);
  } finally {
    await c.close();
  }
}

try {
  const files = releases;
  const expected = files.map((f) => digest(readFileSync(join(release, f))) + '  ' + f).join('\n') + '\n';
  assert.equal(readFileSync(join(release, 'SHA256SUMS'), 'utf8'), expected);
  unpack(files[3], home);
  const src = join(home, project);
  for (const name of [
    'README.md',
    'CODE_OF_CONDUCT.md',
    'src/remote.py',
    'docs/WORKING-COPY.md',
    'src/copy.ts',
    'src/working-files.ts',
    'src/copy-path.ts',
    'src/project.ts',
    'src/integration.ts',
    'src/project-settings.ts',
    'src/live.ts',
    'ui/project.tsx',
    'test/live.test.ts',
    'ui/copy.tsx',
    'ui/pick.tsx',
    'test/binding.test.ts',
    'test/copy.test.ts',
    'test/host.e2e.ts',
    'test/openssh.e2e.ts',
    'test/remote.e2e.ts',
    'docs/images/project.png',
    'docs/images/project-settings.png',
    'scripts/build.mjs',
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/workflows/ci.yml',
    'ssh-kit/.codebuddy-plugin/plugin.json',
    'test/fixture.ts',
  ])
    assert(readFileSync(join(src, name)).length > 0);
  const pkg = json(join(src, 'package.json'));
  assert.equal(pkg.name, project);
  assert.equal(json(join(src, 'package-lock.json')).version, version);
  unpack(files[0], home);
  const root = join(home, plugin);
  const manifest = json(join(root, '.codebuddy-plugin/plugin.json'));
  assert.deepEqual(manifest, json(join(root, 'plugin.json')));
  assert.equal(manifest.name, plugin);
  assert.equal(manifest.version, version);
  assert.equal(manifest.repository, 'https://github.com/hackergene/' + project);
  assert.equal(manifest.homepage, manifest.repository + '#readme');
  assert.equal(manifest.extensions['ai.workbuddy'].display.displayName.zh, plugin);
  const entry = json(join(root, 'mcp.json')).mcpServers[plugin];
  assert.equal(entry.command, 'node');
  assert.deepEqual(entry.args, ['${PLUGIN_ROOT}/dist/cli.cjs', 'serve']);
  const args = entry.args.map((v) => v.replace('${PLUGIN_ROOT}', () => root));
  await testServer(process.execPath, args, root, {
    PLUGIN_ROOT: root,
    PLUGIN_DATA: join(home, 'data'),
  });

  const connector = join(home, 'connector');
  unpack(files[1], connector);
  const meta = json(join(connector, 'connector-meta.json'));
  assert.equal(meta.source, plugin);
  assert.equal(meta.version, version);
  for (const locale of ['en', 'zh']) {
    assert.equal(meta['name_' + locale], plugin);
    assert(meta['examples_' + locale].length >= 2);
    assert(meta['description_' + locale].length >= 20);
  }
  const servers = json(join(connector, 'mcp.json')).mcpServers;
  assert.deepEqual(Object.keys(servers), [plugin]);
  assert.equal(servers[plugin].command, project);
  const prefix = join(home, 'offline');
  execFileSync(
    'npm',
    [
      'install',
      '--global',
      '--prefix',
      prefix,
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(release, files[2]),
    ],
    { cwd: home, env, stdio: 'pipe' },
  );
  const cliRoot = join(prefix, 'lib/node_modules', project);
  for (const [path, file] of Object.entries(collect(cliRoot))) checkContent(path, readFileSync(file));
  const cli = json(join(cliRoot, 'package.json'));
  for (const key of ['repository', 'homepage', 'bugs']) {
    assert(pkg[key], 'Missing package metadata: ' + key);
    assert.deepEqual(cli[key], pkg[key]);
  }
  const executable = join(prefix, 'bin', project);
  const runtime = JSON.parse(execFileSync(executable, ['doctor'], { cwd: home, env, encoding: 'utf8' }));
  assert.equal(runtime.version, version);
  assert(runtime.openssh);
  const custom = JSON.parse(
    execFileSync(executable, ['mcp-config'], { cwd: home, env, encoding: 'utf8' }),
  ).mcpServers[plugin];
  await testServer(custom.command, custom.args, connector);
  await testServer(executable, servers[plugin].args, connector);
  // Exercise the exact npx argument order without downloading any public package.
  // Keep the simulated public submission in the disposable directory. The
  // release output must never contain a made-up repository URL.
  const fixtureUrl =
    'https://github.com/test-owner/' + project + '/releases/download/v' + version + '/' + files[2];
  const localBytes = readFileSync(join(release, files[2]));
  const serve = (body) => async (url) => {
    assert.equal(url, fixtureUrl);
    return { ok: true, url, body: new Response(body).body };
  };
  await assert.rejects(prepareMarketplace('invalid/owner', home, serve(localBytes)), /GITHUB_OWNER/);
  await assert.rejects(
    prepareMarketplace('test-owner', home, serve(localBytes.subarray(0, 10))),
    /Incomplete/,
  );
  await assert.rejects(prepareMarketplace('test-owner', home, serve('unrelated bytes')), /differs/);
  const generated = await prepareMarketplace('test-owner', home, serve(localBytes));
  const released = readFileSync(join(home, generated.filename));
  const archive = unzipSync(released);
  const mcp = JSON.parse(Buffer.from(archive['mcp.json']).toString());
  assert.deepEqual(mcp.mcpServers, { [plugin]: hostedServer(fixtureUrl) });
  assert.deepEqual(Object.keys(archive).sort(), [
    'connector-meta.json',
    'icon.svg',
    'mcp.json',
    'skills/ssh-kit/SKILL.md',
  ]);
  assert.equal(
    readFileSync(join(home, generated.filename + '.sha256'), 'utf8'),
    digest(released) + '  ' + generated.filename + '\n',
  );
  const hosted = hostedServer(join(release, files[2]));
  await testServer(hosted.command, hosted.args, connector, { npm_config_offline: 'true' });
  console.log(
    'Checksums, source archive, bundled plugin, CLI, custom MCP and offline npx startup passed.',
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
