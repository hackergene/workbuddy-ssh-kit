import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { resourceUri, toolList } from '../src/mcp.js';
import { WorkspaceStore } from '../src/store.js';
import { WorkspaceService } from '../src/service.js';
import { startPanel } from '../src/panel.js';
import { fixture } from './fixture.js';

test('bundled MCP stdio handshakes, serves the view and routes remote file/tool calls', async (t) => {
  const f = await fixture();
  const directory = join(f.home, 'plugin-data');
  const store = new WorkspaceStore(directory);
  const workspace = store.save({
    name: 'test',
    host: f.target.host,
    mode: 'read',
    root: f.root,
    identity: join(f.home, '.ssh/test'),
  });
  writeFileSync(join(f.root, 'readme.txt'), 'Hello WorkBuddy');
  const client = new Client({ name: 'ssh-kit-test', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    await f.close();
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve('dist/cli.cjs'), 'serve'],
    cwd: f.home,
    env: {
      SSH_KIT_CONFIG: f.config,
      CODEBUDDY_PLUGIN_DATA: directory,
      HOME: f.home,
      PATH: process.env.PATH!,
    },
  });
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.name, 'ssh-kit');
  const { tools } = await client.listTools();
  assert.equal(tools.length, 16);
  assert.deepEqual(
    tools.map((t) => t.name),
    toolList().map((t) => t.name),
  );
  assert.deepEqual(
    tools
      .filter((t) => t._meta?.ui && (t._meta.ui as { visibility?: string[] }).visibility?.[0] === 'app')
      .map((t) => t.name),
    ['upload_file', 'download_file'],
  );
  assert.equal(tools.find((t) => t.name === 'run_command')?.annotations?.readOnlyHint, false);
  assert.equal(tools.find((t) => t.name === 'list_files')?.annotations?.readOnlyHint, true);
  for (const tool of tools) assert.equal(tool.inputSchema.additionalProperties, false);
  const resources = await client.listResources();
  assert.equal(resources.resources[0]?.uri, resourceUri);
  const view = (await client.readResource({ uri: resourceUri })).contents[0]!;
  assert.equal(view.mimeType, 'text/html;profile=mcp-app');
  assert('text' in view);
  assert.equal(view.text, readFileSync('dist/panel.html', 'utf8'));
  await assert.rejects(client.readResource({ uri: 'file:///unlisted' }));
  const invoke = async (name: string, args: Record<string, unknown> = {}) =>
    CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
  const list = await invoke('list_workspaces');
  assert.equal((list.structuredContent?.workspaces as { id: string }[])[0]?.id, workspace.id);
  assert(!JSON.stringify(list).includes('.ssh/test'));
  const panel = await invoke('ssh_panel');
  assert.equal(panel.structuredContent?.opened, false);
  assert.equal(f.connects(), 0);
  const scope = { workspace: workspace.id };
  const read = await invoke('read_file', { ...scope, path: 'readme.txt' });
  assert.equal(read.structuredContent?.content, 'Hello WorkBuddy');
  const shell = await invoke('run_command', { ...scope, command: 'pwd' });
  assert.equal(shell.isError, true);
  assert.equal(shell.structuredContent?.code, 'PERMISSION');
  assert.equal((await invoke('admin_info')).isError, true);
  assert.equal((await invoke('read_file', { ...scope, path: '../file' })).isError, true);
});

test('local panel has strict origin, host, authorization and method checks', async (t) => {
  const f = await fixture();
  const svc = new WorkspaceService(new WorkspaceStore(join(f.home, 'data')), f.transport);
  const panel = await startPanel(svc, readFileSync('dist/panel.html', 'utf8'));
  t.after(async () => {
    panel.close();
    svc.close();
    await f.close();
  });
  const url = new URL(panel.url);
  assert.equal(url.hostname, '127.0.0.1');
  const secret = url.hash.slice(1);
  assert.equal(secret.length, 64);
  const page = await fetch(url);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert(page.headers.get('content-security-policy')?.includes("script-src 'sha256-"));
  assert(!(await page.text()).includes(secret));
  const headers = {
    origin: url.origin,
    authorization: 'Bearer ' + secret,
    'content-type': 'application/json',
  };
  const post = (
    overrides: Record<string, string> = {},
    body = JSON.stringify({ name: 'admin_info', args: {} }),
  ) => fetch(url.origin + '/api', { method: 'POST', headers: { ...headers, ...overrides }, body });
  assert.equal((await fetch(url.origin + '/api')).status, 403);
  const invalid: Record<string, string>[] = [
    { origin: '' },
    { origin: 'https://example.org' },
    { authorization: 'Bearer invalid' },
    { 'content-type': 'text/plain' },
  ];
  for (const other of invalid) {
    assert.equal((await post(other)).status, 403);
  }
  const good = await post();
  assert.deepEqual(await good.json(), { result: { workspaces: [] } });
  assert.deepEqual((await (await post({}, '{}')).json()).error.code, 'INVALID_INPUT');
  assert.equal(f.connects(), 0);
});

test('unexpected remote payloads cannot select a different path or enter the workspace picker', async () => {
  const { decodeResponse } = await import('../src/results.js');
  const probe = { home: '/home', root: '/srv', system: 'Linux', directories: ['app'], truncated: false };
  assert.deepEqual(decodeResponse({ op: 'probe' }, probe), probe);
  const invalid = [
    [{ op: 'probe' }, { ...probe, root: 'relative' }],
    [{ op: 'probe' }, { ...probe, directories: ['../moved'] }],
    [
      { op: 'list_files', path: 'src' },
      { path: 'other', entries: [], next: null },
    ],
    [{ op: 'search_files' }, { matches: [{ path: '../moved' }], skipped: 0, truncated: false }],
    [
      { op: 'write_file', path: 'x' },
      { path: 'x', bytes: 1, sha256: 'oops', created: true },
    ],
    [{ op: 'constructor' }, {}],
  ] as const;
  for (const [req, data] of invalid)
    assert.throws(() => decodeResponse(req, data), { code: 'PROTOCOL' });
});
