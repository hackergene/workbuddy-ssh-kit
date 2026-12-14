import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './mcp.js';
import { failure, KitError } from './errors.js';
import { openBrowser, startPanel } from './panel.js';
import { WorkspaceService } from './service.js';
import { SshTransport } from './ssh.js';
import { WorkspaceStore } from './store.js';
import { requireMode } from './model.js';
import { detectScope, mismatch, type Scope } from './project.js';
import { connector, requireAutoTerminal, shellInit } from './integration.js';
import { readOptions } from './project-settings.js';

declare const VERSION: string;

const usage = `workbuddy-ssh-kit ${VERSION}
  serve [--workspace ID|--project-only]  WorkBuddy MCP server over stdio (default)
  ui [--no-open]                   Open the local workspace manager
  doctor                           Check the local runtime without connecting
  mcp-config [--workspace ID|--project-only]  Print custom connector JSON
  list                             List configured workspaces
  add NAME HOST ROOT [--mode read|edit|shell] [--user USER] [--port PORT] [--identity PATH]
  remove ID                        Forget a workspace, keeping remote files
  copy init|status ID              Prepare or inspect a local working copy
  copy pull ID PATH                Pull a selected remote text file
  copy push ID PATH REVISION       Submit the reviewed draft from copy status
  copy resolve ID PATH REVISION merged|remote
                                   Rebase on the remote version without uploading
  project status|refresh|watch ID  Inspect or follow a project configured in the panel
  project configure ID JSON        Configure sync, writeBack, terminal and remoteTools
  shell-init zsh                   Print optional macOS WorkBuddy shell integration
  terminal [--here] ID             Open SSH, optionally requiring this working copy
  -h, --help                       Show this help
  -v, -V, --version                Print the version

Use a trusted SSH alias. For first-use fingerprint confirmation use the local panel.
SSH_KIT_DATA_DIR overrides CODEBUDDY_PLUGIN_DATA, PLUGIN_DATA and ~/.config/workbuddy-ssh-kit.`;

function parseAdd(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        mode: { type: 'string' },
        user: { type: 'string' },
        port: { type: 'string' },
        identity: { type: 'string' },
      },
    });
  } catch {
    throw new KitError('USAGE', usage);
  }
}

async function main() {
  const [command = 'serve', ...args] = process.argv.slice(2);
  const acceptsScope = command === 'serve' || command === 'mcp-config';
  const projectOnly = acceptsScope && args.length === 1 && args[0] === '--project-only';
  if (acceptsScope && args.length && !projectOnly && (args.length !== 2 || args[0] !== '--workspace'))
    throw new KitError('USAGE', usage);
  if (
    !acceptsScope &&
    !['add', 'remove', 'terminal', 'ui', 'copy', 'project', 'shell-init'].includes(command) &&
    args.length
  )
    throw new KitError('USAGE', usage);
  if (['--version', '-v', '-V'].includes(command)) {
    console.log(VERSION);
    return;
  }
  if (['--help', '-h', 'help'].includes(command)) {
    console.log(usage);
    return;
  }
  if (!['darwin', 'linux'].includes(process.platform))
    throw new KitError('PLATFORM', 'Use macOS or Linux with OpenSSH.');
  const store = new WorkspaceStore();
  const transport = new SshTransport(readFileSync(join(__dirname, 'remote.py'), 'utf8'), {
    config: process.env.SSH_KIT_CONFIG,
  });
  let scope: Scope | undefined;
  let bindingError: Error | undefined;
  try {
    scope = detectScope(store, acceptsScope ? args[1] : undefined);
    if (command === 'serve' && projectOnly && !scope?.project)
      throw new KitError(
        'UNBOUND',
        'ssh-kit-project only runs in a managed project. Choose its folder in WorkBuddy and start a new task.',
      );
  } catch (error) {
    if (command !== 'serve' || !(error instanceof KitError)) throw error;
    // A mismatched plugin profile must never expose the global inventory.
    // Keep stdio alive so the host can show the exact binding error.
    bindingError = error;
    scope = undefined;
  }
  const service = new WorkspaceService(store, transport, scope);
  const html = () => readFileSync(join(__dirname, 'panel.html'), 'utf8');
  let panel: Awaited<ReturnType<typeof startPanel>> | undefined;
  let opening: ReturnType<typeof startPanel> | undefined;
  async function localPanel() {
    if (!panel?.server.listening) {
      opening ??= startPanel(service, html());
      try {
        panel = await opening;
      } finally {
        opening = undefined;
      }
    }
    return panel;
  }
  service.openPanel = async () => {
    await openBrowser((await localPanel()).url);
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    panel?.close();
    service.close();
  };
  process.once('SIGINT', () => {
    close();
    process.exit(130);
  });
  process.once('SIGTERM', () => {
    close();
    process.exit(143);
  });
  process.once('exit', close);
  switch (command) {
    case 'mcp-config': {
      console.log(
        JSON.stringify(
          connector(store, transport.configPath, projectOnly ? 'project-only' : scope?.id),
          null,
          2,
        ),
      );
      return;
    }
    case 'serve': {
      const server = createMcpServer(service, html(), VERSION, bindingError);
      if (scope?.project && !bindingError) service.live.watch(scope.id);
      server.onclose = close;
      await server.connect(new StdioServerTransport());
      return;
    }
    case 'ui': {
      if (args.length > 1 || (args.length === 1 && args[0] !== '--no-open'))
        throw new KitError('USAGE', usage);
      const local = await localPanel();
      local.server.once('close', close);
      if (args[0] === '--no-open') console.log(local.url);
      else {
        try {
          await openBrowser(local.url);
        } catch (error) {
          close();
          throw error;
        }
        console.log('ssh-kit opened in your browser. Press Ctrl+C to close the local panel.');
      }
      return;
    }
    case 'doctor': {
      const ssh = spawnSync('ssh', ['-V'], { encoding: 'utf8', timeout: 3000 });
      const valid = ssh.status === 0 && /OpenSSH/.test(ssh.stderr + ssh.stdout);
      console.log(
        JSON.stringify(
          {
            version: VERSION,
            platform: process.platform,
            node: process.version,
            openssh: valid,
            config: store.file,
            workspaces: store.list().length,
          },
          null,
          2,
        ),
      );
      if (!valid) process.exitCode = 1;
      return;
    }
    case 'list':
      console.log(JSON.stringify(await service.execute('list_workspaces', {}), null, 2));
      return;
    case 'add': {
      const { values, positionals } = parseAdd(args);
      if (positionals.length !== 3) throw new KitError('USAGE', usage);
      const [name, host, root] = positionals;
      const workspace = await service.add({
        ...values,
        name,
        host,
        root,
        port: values.port === undefined ? undefined : Number(values.port),
      });
      console.log(
        JSON.stringify({
          name: workspace.name,
          id: workspace.id,
          root: workspace.root,
          mode: workspace.mode,
        }),
      );
      return;
    }
    case 'remove':
      if (args.length !== 1) throw new KitError('USAGE', usage);
      await service.admin('admin_remove', { workspace: args[0] });
      return;
    case 'copy': {
      const [action, workspace, path, revision, choice] = args;
      const count =
        action === 'init' || action === 'status'
          ? 2
          : action === 'pull'
            ? 3
            : action === 'push'
              ? 4
              : action === 'resolve'
                ? 5
                : 0;
      if (!count || args.length !== count) throw new KitError('USAGE', usage);
      const data = await service.admin('admin_copy', {
        action,
        workspace,
        ...(path !== undefined ? { path } : {}),
        ...(revision !== undefined ? { revision } : {}),
        ...(choice !== undefined ? { choice } : {}),
      });
      console.log(JSON.stringify(data, null, 2));
      if (
        path &&
        (data.files as { path: string; state: string }[]).some(
          (row) => row.path === path && row.state === 'conflict',
        )
      )
        process.exitCode = 2;
      return;
    }
    case 'shell-init':
      if (args.length !== 1 || args[0] !== 'zsh') throw new KitError('USAGE', usage);
      console.log(shellInit(store, transport.configPath));
      return;
    case 'project': {
      const [action, workspace, json] = args;
      if (
        !action ||
        !workspace ||
        !['configure', 'refresh', 'status', 'watch'].includes(action) ||
        args.length !== (action === 'configure' ? 3 : 2)
      )
        throw new KitError('USAGE', usage);
      if (action === 'watch') {
        const target = service.workspace(workspace);
        if (readOptions(store, target).sync === 'off')
          throw new KitError('SYNC_OFF', 'Enable file sync in the local manager first.');
        service.live.watch(workspace, true);
        console.log('Watching ' + workspace + '. Press Ctrl+C to stop.');
        return;
      }
      let options: unknown;
      if (json !== undefined)
        try {
          options = JSON.parse(json);
        } catch {
          throw new KitError('USAGE', usage);
        }
      const status = await service.admin('admin_project', {
        action,
        workspace,
        ...(json !== undefined ? { options } : {}),
      });
      console.log(JSON.stringify(status, null, 2));
      if ((status.project as { report?: { error?: unknown } } | undefined)?.report?.error)
        process.exitCode = 2;
      return;
    }
    case 'terminal': {
      const auto = args[0] === '--auto';
      const here = args[0] === '--here' || auto;
      const id = args[here ? 1 : 0];
      if (args.length !== (here ? 2 : 1) || !id || id.startsWith('-'))
        throw new KitError('USAGE', usage);
      if (here && detectScope(store, undefined, process.cwd(), '')?.id !== id) throw mismatch();
      const workspace = service.workspace(id);
      requireMode(workspace, 'shell');
      if (auto) requireAutoTerminal(store, workspace);
      if (here) {
        console.error('ssh-kit · ' + workspace.host + ' · ' + workspace.root);
        service.live.watch(id);
      }
      process.exitCode = await transport.terminal(workspace, auto);
      close();
      return;
    }
    default:
      throw new KitError('USAGE', usage);
  }
}

main().catch((error) => {
  const info = failure(error);
  console.error(info.code + ' — ' + info.message);
  process.exitCode = 1;
});
