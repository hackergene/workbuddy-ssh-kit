import type { CommandResult } from './model.js';
import { failure, KitError } from './errors.js';
import { randomBytes } from 'node:crypto';

export type Output = (stream: 'stdout' | 'stderr', text: string) => void;
export type Run = (signal: AbortSignal, onData: Output) => Promise<CommandResult>;

export class Transcript {
  stdout = '';
  stderr = '';
  truncated = false;
  constructor(private readonly limit = 64 * 1024) {}
  append(stream: 'stdout' | 'stderr', text: string) {
    const next = this[stream] + text;
    if (next.length > this.limit) this.truncated = true;
    this[stream] = next.slice(-this.limit);
  }
  result(exitCode: number | null, timedOut = false): CommandResult {
    return { stdout: this.stdout, stderr: this.stderr, truncated: this.truncated, exitCode, timedOut };
  }
}

export interface Job extends CommandResult {
  id: string;
  workspace: string;
  startedAt: number;
  state: 'running' | 'stopping' | 'cancelled' | 'success' | 'failed' | 'timeout';
  error?: { code: string; message: string };
}

export class Jobs {
  private records = new Map<string, { control: AbortController; job: Job }>();

  start(workspace: string, run: Run): Job {
    if (this.records.size >= 32) {
      for (const [id, record] of this.records) {
        if (!this.active(record.job)) {
          this.records.delete(id);
          break;
        }
      }
    }
    if ([...this.records.values()].filter(({ job }) => this.active(job)).length >= 6) {
      throw new KitError('BUSY', 'At most 6 simultaneous background jobs.');
    }
    const id = randomBytes(8).toString('hex');
    const control = new AbortController();
    const live = new Transcript();
    const job: Job = { id, workspace, startedAt: Date.now(), state: 'running', ...live.result(null) };
    this.records.set(id, { control, job });
    void run(control.signal, (stream, text) => {
      live.append(stream, text);
      Object.assign(job, live.result(null));
    })
      .then((result) => {
        Object.assign(job, result);
        job.state = result.timedOut ? 'timeout' : result.exitCode === 0 ? 'success' : 'failed';
      })
      .catch((error) => {
        job.state = control.signal.aborted ? 'cancelled' : 'failed';
        if (job.state === 'failed') job.error = failure(error);
      });
    return { ...job };
  }

  private active(job: Job) {
    return job.state === 'running' || job.state === 'stopping';
  }
  get(workspace: string, id: string, stop = false) {
    const record = this.records.get(id);
    if (!record || record.job.workspace !== workspace)
      throw new KitError('JOB_NOT_FOUND', 'Unknown job in this workspace or connector process.');
    if (stop && record.job.state === 'running') {
      record.job.state = 'stopping';
      record.control.abort();
    }
    return { ...record.job };
  }
  list(workspace: string) {
    return [...this.records.values()]
      .filter(({ job }) => job.workspace === workspace)
      .map(({ job }) => ({
        id: job.id,
        state: job.state,
        startedAt: job.startedAt,
        exitCode: job.exitCode,
      }))
      .reverse();
  }
  close(workspace?: string) {
    for (const [id, { job, control }] of this.records) {
      if (!workspace || workspace === job.workspace) {
        control.abort();
        this.records.delete(id);
      }
    }
  }
}
