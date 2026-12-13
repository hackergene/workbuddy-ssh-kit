import { z } from 'zod';
import { discoverAliases } from './aliases.js';
import { Jobs } from './command.js';
import { KitError } from './errors.js';
import {
  fingerprint,
  parse,
  remoteRoot,
  requireMode,
  summary,
  targetSchema,
  workspaceDraft,
  workspaceId,
} from './model.js';
import { shellQuote, SshTransport } from './ssh.js';
import { WorkspaceStore } from './store.js';
import { definition } from './tools.js';

const browse = z.strictObject({ target: targetSchema, root: remoteRoot, trust: fingerprint.optional() });
const save = z.strictObject({ workspace: workspaceDraft, previousId: workspaceId.optional() });
const workspaceRef = z.strictObject({ workspace: workspaceId });

export class WorkspaceService {
  readonly jobs = new Jobs();
  openPanel?: () => Promise<void>;
  constructor(
    readonly store: WorkspaceStore,
    readonly transport: SshTransport,
  ) {}

  async execute(name: string, input: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const def = definition(name);
    if (!def) throw new KitError('UNKNOWN_TOOL', 'Unknown tool.');
    const args = parse(def.schema, input);
    if (name === 'ssh_panel') {
      if (args.open_browser) {
        if (!this.openPanel)
          throw new KitError('NO_BROWSER', 'Local setup unavailable in this process.');
        await this.openPanel();
      }
      return {
        opened: !!args.open_browser,
        workspaces: this.store.list().map(summary),
        hint: args.open_browser
          ? 'Local panel opened. Setup and fingerprint confirmation belong to the user.'
          : 'Use ssh_panel with open_browser=true to manage workspaces in the local browser.',
      };
    }
    if (name === 'list_workspaces') return { workspaces: this.store.list().map(summary) };
    if (!def.access) throw new KitError('PERMISSION', 'No access policy defined for this operation.');
    const workspace = this.store.get(parse(workspaceId, args.workspace));
    requireMode(workspace, def.access);
    const { id, root } = workspace;
    if (name === 'list_jobs') return { jobs: this.jobs.list(id) };
    if (name === 'job_status' || name === 'stop_job')
      return { ...this.jobs.get(id, String(args.job), name === 'stop_job') };
    const { workspace: _id, ...fields } = args;
    if (name === 'start_job') {
      const task = this.jobs.start(id, async (taskSignal, onData) => {
        return this.transport.call(
          workspace,
          { ...fields, op: 'run_command', root },
          { signal: taskSignal, onData },
        );
      });
      return { ...task };
    }
    return this.transport.call(workspace, { ...fields, op: name, root }, { signal });
  }

  // These operations are exclusively available in the local browser with its
  // ephemeral session credential, or in the CLI. They are never MCP tools.
  async admin(name: string, input: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    switch (name) {
      case 'admin_info':
        return { workspaces: this.store.list() };
      case 'admin_aliases':
        return discoverAliases();
      case 'admin_browse': {
        const { target, root, trust } = parse(browse, input);
        return this.transport.call(target, { op: 'probe', root }, { setup: { trust }, signal });
      }
      case 'admin_save': {
        const { workspace, previousId } = parse(save, input);
        const result = await this.transport.call(
          workspace,
          { op: 'probe', root: workspace.root },
          { signal },
        );
        if (result.root !== workspace.root)
          throw new KitError(
            'ROOT_CHANGED',
            'The folder resolves to a different path. Browse and confirm the canonical path first.',
          );
        const saved = this.store.save(workspace, previousId);
        if (previousId) this.jobs.close(previousId);
        return { workspace: saved };
      }
      case 'admin_remove': {
        const { workspace } = parse(workspaceRef, input);
        this.store.remove(workspace);
        this.jobs.close(workspace);
        return { removed: true };
      }
      case 'admin_terminal': {
        const workspace = this.store.get(parse(workspaceRef, input).workspace);
        requireMode(workspace, 'shell');
        const parts = [process.execPath, process.argv[1]!, 'terminal', workspace.id].map(shellQuote);
        return {
          command: 'SSH_KIT_DATA_DIR=' + shellQuote(this.store.directory) + ' ' + parts.join(' '),
        };
      }
      default:
        throw new KitError('UNKNOWN_TOOL', 'Unknown local operation.');
    }
  }

  async add(input: unknown) {
    const draft = parse(workspaceDraft, input);
    const info = await this.transport.call(draft, { op: 'probe', root: draft.root });
    return this.store.save({ ...draft, root: info.root });
  }

  close() {
    this.jobs.close();
    this.transport.close();
  }
}
