import { setImmediate as yieldToHost } from 'node:timers/promises';
import { WorkingCopy, alias, maxFiles } from './copy.js';
import { canDiscover } from './copy-path.js';
import { failure, KitError } from './errors.js';
import { binding, checkBinding } from './project.js';
import { readOptions, rulesMatch, type ProjectOptions } from './project-settings.js';
import type { SshTransport } from './ssh.js';
import type { WorkspaceStore } from './store.js';
import { stale } from './working-files.js';

export type SyncReport = {
  checkedAt: number;
  pulled: number;
  pushed: number;
  pending: number;
  conflicts: number;
  missing: number;
  missingRemote: string[];
  blocked: number;
  skipped: number;
  truncated: boolean;
  error?: { code: string; message: string };
};

type Revision = { revision: string; since: number };
type Cache = {
  stamps: Map<string, { base: string; stamp: string }>;
  drafts: Map<string, Revision>;
  report?: SyncReport;
  task?: Promise<SyncReport | undefined>;
  timer?: NodeJS.Timeout;
  failures: number;
};
const blank = (): SyncReport => ({
  checkedAt: Date.now(),
  pulled: 0,
  pushed: 0,
  pending: 0,
  conflicts: 0,
  missing: 0,
  missingRemote: [],
  blocked: 0,
  skipped: 0,
  truncated: false,
});
const refused = new Set(['LOCAL_EXISTS', 'UNSAFE_COPY', 'LIMIT', 'BINARY', 'STALE_COPY']);
export const intervalMs = 5000;

// One bounded snapshot per active project. No background service, directory
// crawl of the local machine, push of untracked files or delete propagation.
export class LiveProjects {
  private readonly caches = new Map<string, Cache>();
  private readonly shutdown = new AbortController();

  constructor(
    private readonly store: WorkspaceStore,
    private readonly transport: SshTransport,
  ) {}

  private cache(id: string): Cache {
    if (this.shutdown.signal.aborted) throw new KitError('CANCELLED', 'Project sync has stopped.');
    let cache = this.caches.get(id);
    if (!cache) {
      cache = { stamps: new Map(), drafts: new Map(), failures: 0 };
      this.caches.set(id, cache);
    }
    return cache;
  }

  last(id: string) {
    return this.caches.get(id)?.report;
  }

  // Follow the bound host root or the selected panel workspace. Switching
  // editor tabs keeps it live, selecting another workspace stops it.
  watch(id: string, keepAlive = false) {
    const cache = this.cache(id);
    if (cache.timer) return;
    const schedule = (ms: number) => {
      cache.timer = setTimeout(async () => {
        if (this.caches.get(id) !== cache) return;
        const report = await this.refresh(id);
        if (this.caches.get(id) !== cache) return;
        if ((!report && keepAlive) || report?.error?.code === 'NOT_FOUND') {
          this.stop(id);
          return;
        }
        cache.failures = report?.error ? Math.min(cache.failures + 1, 4) : 0;
        schedule(intervalMs * 2 ** cache.failures);
      }, ms);
      if (!keepAlive) cache.timer.unref();
    };
    schedule(0);
  }

  stop(id: string) {
    const cache = this.caches.get(id);
    if (cache?.timer) clearTimeout(cache.timer);
    this.caches.delete(id);
  }

  close() {
    this.shutdown.abort();
    for (const id of this.caches.keys()) this.stop(id);
  }

  // Read-only operations never implicitly enable the watcher. Explicit
  // post-write refreshes queue behind a possibly older in-flight snapshot.
  async refresh(id: string, signal?: AbortSignal, afterWrite = false): Promise<SyncReport | undefined> {
    if (this.shutdown.signal.aborted) return;
    const cache = this.cache(id);
    if (cache.task) {
      if (!afterWrite) return cache.task;
      await cache.task;
      if (this.caches.get(id) !== cache) return;
      if (cache.task) return cache.task;
    }
    const request = signal ? AbortSignal.any([this.shutdown.signal, signal]) : this.shutdown.signal;
    const report = blank();
    const task = this.sync(id, cache, report, request).catch((error: unknown) => {
      report.error = failure(error);
      return report;
    });
    cache.task = task;
    try {
      cache.report = await task;
      return cache.report;
    } finally {
      if (cache.task === task) delete cache.task;
    }
  }

  private async sync(id: string, cache: Cache, report: SyncReport, signal: AbortSignal) {
    const workspace = this.store.get(id);
    const options = readOptions(this.store, workspace);
    if (options.sync === 'off') {
      cache.stamps.clear();
      cache.drafts.clear();
      return;
    }
    const authorize = () => {
      signal.throwIfAborted();
      if (this.caches.get(id) !== cache) throw stale();
      const current = this.store.get(id);
      checkBinding(this.store, current);
      if (
        binding(current) !== binding(workspace) ||
        JSON.stringify(readOptions(this.store, current)) !== JSON.stringify(options)
      )
        throw stale();
      if (!rulesMatch(this.store, current, options.remoteTools))
        throw new KitError(
          'CUSTOM_RULES',
          'Project instructions have changed. Automatic actions have stopped.',
        );
    };
    authorize();
    const copy = new WorkingCopy(this.store, this.transport, workspace);
    const entries = copy.baseline();
    if (!entries.length && options.sync === 'tracked') return report;
    const index = new Map(entries.map((entry) => [alias(entry.path), entry]));
    const files = entries.map(({ path, base, conflict }) => {
      const prev = cache.stamps.get(path);
      return {
        path,
        base,
        ...(conflict ? { hold: true } : {}),
        ...(prev?.base === base ? { stamp: prev.stamp } : {}),
      };
    });
    const result = await this.transport.call(
      workspace,
      {
        op: 'project_snapshot',
        root: workspace.root,
        files,
        discover: options.sync === 'project' && entries.length < maxFiles,
      },
      { signal },
    );
    authorize();
    report.skipped = result.skipped;
    report.truncated = result.truncated || (options.sync === 'project' && entries.length >= maxFiles);
    const next: Cache['stamps'] = new Map();
    const missing = new Set<string>();
    const occurrences = new Map<string, number>();
    for (const row of result.rows) {
      const key = alias(row.path);
      occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    }
    let sliceStart = performance.now();
    for (const row of result.rows) {
      // Keep the MCP transport and terminal responsive during large pulls.
      if (performance.now() - sliceStart > 40) {
        await yieldToHost();
        authorize();
        sliceStart = performance.now();
      }
      const key = alias(row.path);
      const entry = index.get(key);
      if (
        occurrences.get(key) !== 1 ||
        (entry ? entry.path !== row.path : options.sync !== 'project' || !canDiscover(row.path))
      ) {
        report.skipped++;
        continue;
      }
      if ('missing' in row) {
        if (entry) missing.add(row.path);
        continue;
      }
      if (entry?.conflict) continue;
      if ('base64' in row) {
        try {
          const state = await copy.receiveSnapshot(row.path, entry?.base, row, authorize, signal);
          if (state !== 'clean') continue;
          report.pulled++;
        } catch (error) {
          if (!(error instanceof KitError) || !refused.has(error.code)) throw error;
          if (error.code === 'LIMIT') report.truncated = true;
          report.skipped++;
          continue;
        }
      } else if (!entry || row.sha256 !== entry.base) {
        throw new KitError('PROTOCOL', 'Invalid file revision in project snapshot.');
      }
      next.set(row.path, { base: row.sha256, stamp: row.stamp });
    }
    report.missingRemote = [...missing];
    cache.stamps = next;
    authorize();
    await this.drafts(id, cache, report, copy, missing, options, authorize, signal);
    report.checkedAt = Date.now();
    return report;
  }

  private async drafts(
    id: string,
    cache: Cache,
    report: SyncReport,
    copy: WorkingCopy,
    missing: Set<string>,
    options: ProjectOptions,
    authorize: () => void,
    signal: AbortSignal,
  ) {
    const waiting = new Map<string, Revision>();
    const state = copy.status();
    for (const row of state.files) {
      const { path, revision } = row;
      if (row.state === 'missing') missing.add(path);
      if (row.state === 'conflict') report.conflicts++;
      if (row.state === 'blocked') report.blocked++;
      if (row.state !== 'modified') continue;
      report.pending++;
      if (
        !options.writeBack ||
        !revision ||
        row.reviewRequired ||
        !cache.stamps.has(path) ||
        !canDiscover(path)
      )
        continue;
      // Two observations a second apart keep partial editor saves out of SSH.
      const draft = cache.drafts.get(path);
      if (!draft || draft.revision !== revision) {
        waiting.set(path, { revision, since: Date.now() });
        continue;
      }
      if (Date.now() - draft.since < 1000 || report.pushed >= 10) {
        waiting.set(path, draft);
        continue;
      }
      authorize();
      const result = await copy.pushDraft(path, revision, authorize, signal);
      cache.stamps.delete(path);
      if (result === 'clean') {
        report.pending--;
        report.pushed++;
      } else if (result === 'conflict') {
        report.conflicts++;
        report.pending--;
      }
    }
    if (this.caches.get(id) === cache) cache.drafts = waiting;
    report.missing = missing.size;
  }
}
