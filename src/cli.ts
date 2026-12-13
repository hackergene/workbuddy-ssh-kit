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

declare const VERSION: string;

const usage = `workbuddy-ssh-kit ${VERSION}
  serve                            WorkBuddy MCP server over stdio (default)
  ui [--no-open]                   Open the local workspace manager
  doctor                           Check the local runtime without connecting
  mcp-config                       Print JSON for a custom WorkBuddy MCP server
  list                             List configured workspaces
  add NAME HOST ROOT [--mode read|edit|shell] [--user USER] [--port PORT] [--identity PATH]
  remove ID                        Forget a workspace, keeping remote files
  terminal ID                      Interactive SSH terminal in a shell workspace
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
  if (!['add', 'remove', 'terminal', 'ui'].includes(command) && args.length)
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
  const service = new WorkspaceService(store, transport);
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
      const entry = {
        type: 'stdio',
        command: process.execPath,
        args: [join(__dirname, 'cli.cjs'), 'serve'],
      };
      console.log(JSON.stringify({ mcpServers: { 'ssh-kit': entry } }, null, 2));
      return;
    }
    case 'serve': {
      const server = createMcpServer(service, html(), VERSION);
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
    case 'terminal': {
      if (args.length !== 1 || !args[0] || args[0].startsWith('-')) throw new KitError('USAGE', usage);
      const workspace = store.get(args[0]);
      requireMode(workspace, 'shell');
      process.exitCode = transport.terminal(workspace);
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
