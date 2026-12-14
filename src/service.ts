import { z } from 'zod';
import { discoverAliases } from './aliases.js';
import { Jobs } from './command.js';
import { WorkingCopy, copyAction, copyReview } from './copy.js';
import { KitError } from './errors.js';
import { connector, shellInit } from './integration.js';
import { LiveProjects } from './live.js';
import { configureProject, projectOptions, readOptions, rulesMatch } from './project-settings.js';
import { checkBinding, mismatch, type Scope } from './project.js';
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
const projectAction = z.discriminatedUnion('action', [
  workspaceRef.extend({ action: z.literal('status') }),
  workspaceRef.extend({ action: z.literal('configure'), options: projectOptions }),
  workspaceRef.extend({ action: z.literal('refresh') }),
]);

export class WorkspaceService {
  readonly jobs = new Jobs();
  readonly live: LiveProjects;
  private panelTarget?: string;
  openPanel?: () => Promise<void>;
  constructor(
    readonly store: WorkspaceStore,
    readonly transport: SshTransport,
    readonly scope?: Scope,
  ) {
    this.live = new LiveProjects(store, transport);
  }

  workspace(id: string) {
    if (this.scope && this.scope.id !== id) throw mismatch();
    const workspace = this.store.get(id);
    if (this.scope?.project) checkBinding(this.store, workspace);
    return workspace;
  }

  private inventory(details = false) {
    const rows = this.scope ? [this.workspace(this.scope.id)] : this.store.list();
    return { workspaces: details ? rows : rows.map(summary), ...(this.scope ? { bound: true } : {}) };
  }

  private terminal(id: string, here = false) {
    const parts = [process.execPath, process.argv[1]!, 'terminal', ...(here ? ['--here'] : []), id];
    const env =
      'SSH_KIT_DATA_DIR=' +
      shellQuote(this.store.directory) +
      (this.transport.configPath ? ' SSH_KIT_CONFIG=' + shellQuote(this.transport.configPath) : '');
    return (here ? 'exec env ' : '') + env + ' ' + parts.map(shellQuote).join(' ');
  }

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
        ...this.inventory(),
        hint: args.open_browser
          ? 'Local panel opened. Setup and fingerprint confirmation belong to the user.'
          : 'Use ssh_panel with open_browser=true to manage workspaces in the local browser.',
      };
    }
    if (name === 'list_workspaces') return this.inventory();
    if (!def.access) throw new KitError('PERMISSION', 'No access policy defined for this operation.');
    const workspace = this.workspace(parse(workspaceId, args.workspace));
    requireMode(workspace, def.access);
    const { id, root } = workspace;
    if (name === 'list_jobs') return { jobs: this.jobs.list(id) };
    if (name === 'job_status' || name === 'stop_job')
      return { ...this.jobs.get(id, String(args.job), name === 'stop_job') };
    const { workspace: _id, ...fields } = args;
    // A remote command must not silently test an old version while the
    // editor is waiting to send changes or a merge needs human review.
    if (def.writes) {
      const options = readOptions(this.store, workspace);
      if (options.writeBack) {
        const state = new WorkingCopy(this.store, this.transport, workspace).status();
        if (!rulesMatch(this.store, workspace, true) || state.files.some((row) => row.state !== 'clean'))
          throw new KitError(
            'PENDING_DRAFT',
            'Wait for the editor to sync or review conflicts in the local panel before changing the remote project.',
          );
      }
    }
    if (name === 'start_job') {
      const task = this.jobs.start(id, async (taskSignal, onData) => {
        const result = await this.transport.call(
          workspace,
          { ...fields, op: 'run_command', root },
          { signal: taskSignal, onData },
        );
        void this.live.refresh(id, undefined, true);
        return result;
      });
      return { ...task };
    }
    const result = await this.transport.call(workspace, { ...fields, op: name, root }, { signal });
    if (!def.writes) return result;
    // Sync failure must never turn a completed remote edit into a failed
    // tool call that the client may repeat. Do not expose local paths.
    // A slow or queued snapshot must not exhaust the host's tool timeout.
    // The refresh continues and its result remains visible to the watcher.
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'refreshing'>((resolve) => {
      timer = setTimeout(() => resolve('refreshing'), 1500);
    });
    const sync = await Promise.race([this.live.refresh(id, signal, true), deadline]).finally(() =>
      clearTimeout(timer),
    );
    if (!sync) return result;
    if (sync === 'refreshing') return { ...result, projectSync: { refreshing: true } };
    return {
      ...result,
      projectSync: {
        pulled: sync.pulled,
        pending: sync.pending,
        conflicts: sync.conflicts,
        missing: sync.missing,
        truncated: sync.truncated,
        ...(sync.error ? { error: sync.error.code } : {}),
      },
    };
  }

  // Only the most recently selected panel project follows the user into
  // another WorkBuddy tab. Bound MCP sessions retain their own lifecycle.
  focusPanel(id?: string) {
    if (id) this.workspace(id);
    if (this.panelTarget && this.panelTarget !== id && !this.scope?.project)
      this.live.stop(this.panelTarget);
    this.panelTarget = id;
    if (id) this.live.watch(id);
  }

  // These operations are exclusively available in the local browser with its
  // ephemeral session credential, or in the CLI. They are never MCP tools.
  async admin(name: string, input: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (
      this.scope &&
      ![
        'admin_info',
        'admin_copy',
        'admin_review',
        'admin_terminal',
        'admin_project',
        'admin_focus',
      ].includes(name)
    )
      throw mismatch();
    switch (name) {
      case 'admin_info':
        return this.inventory(true);
      case 'admin_focus': {
        const args = parse(z.strictObject({ workspace: workspaceId.nullable() }), input);
        this.focusPanel(args.workspace ?? undefined);
        return { selected: !!args.workspace };
      }
      case 'admin_project': {
        const action = parse(projectAction, input);
        const workspace = this.workspace(action.workspace);
        const copy = new WorkingCopy(this.store, this.transport, workspace);
        if (action.action === 'configure') {
          if (!copy.status().ready) await copy.run({ action: 'init', workspace: workspace.id }, signal);
          configureProject(this.store, workspace, copy, action.options);
          this.live.stop(workspace.id);
          if (this.scope?.project || this.panelTarget === workspace.id) this.live.watch(workspace.id);
        }
        if (action.action !== 'status') await this.live.refresh(workspace.id, signal);
        return this.projectStatus(workspace.id, copy.status());
      }
      case 'admin_review': {
        const args = parse(copyReview, input);
        const copy = new WorkingCopy(this.store, this.transport, this.workspace(args.workspace));
        return copy.review(args);
      }
      case 'admin_copy': {
        const action = parse(copyAction, input);
        const workspace = this.workspace(action.workspace);
        const copy = new WorkingCopy(this.store, this.transport, workspace);
        const status = await copy.run(action, signal);
        return this.projectStatus(workspace.id, status);
      }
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
        if (previousId) {
          this.jobs.close(previousId);
          this.live.stop(previousId);
        }
        return { workspace: saved };
      }
      case 'admin_remove': {
        const { workspace } = parse(workspaceRef, input);
        this.store.remove(workspace);
        this.jobs.close(workspace);
        this.live.stop(workspace);
        return { removed: true };
      }
      case 'admin_terminal': {
        const workspace = this.workspace(parse(workspaceRef, input).workspace);
        requireMode(workspace, 'shell');
        return { command: this.terminal(workspace.id, !!this.scope?.project) };
      }
      default:
        throw new KitError('UNKNOWN_TOOL', 'Unknown local operation.');
    }
  }

  private projectStatus(id: string, status: ReturnType<WorkingCopy['status']>) {
    const workspace = this.workspace(id);
    if (!status.ready) return { ...status };
    const options = readOptions(this.store, workspace);
    const shell = workspace.mode === 'shell';
    return {
      ...status,
      ...(shell ? { terminal: this.terminal(id, true) } : {}),
      project: {
        options,
        rulesMatch: rulesMatch(this.store, workspace, options.remoteTools),
        report: this.live.last(id),
        connector: JSON.stringify(
          connector(this.store, this.transport.configPath, 'project-only'),
          null,
          2,
        ),
        ...(shell && process.platform === 'darwin'
          ? { shellInit: shellInit(this.store, this.transport.configPath) }
          : {}),
      },
    };
  }

  async add(input: unknown) {
    if (this.scope) throw mismatch();
    const draft = parse(workspaceDraft, input);
    const info = await this.transport.call(draft, { op: 'probe', root: draft.root });
    return this.store.save({ ...draft, root: info.root });
  }

  close() {
    this.live.close();
    this.jobs.close();
    this.transport.close();
  }
}
