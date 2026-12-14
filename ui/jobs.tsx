import { t } from './i18n.js';
import { useEffect, useState } from 'preact/hooks';
import { Check, Copy, Play, RefreshCw, Square, SquareTerminal } from 'lucide-preact';
import type { Job } from '../src/command.js';
import type { Summary } from '../src/model.js';
import { call, explain, local } from './bridge.js';
import { ErrorLine, join, Modal, timestamp } from './common.js';

type JobInfo = Pick<Job, 'id' | 'state' | 'startedAt' | 'exitCode'>;
function active(job: JobInfo) {
  return job.state === 'running' || job.state === 'stopping';
}

function separator(previous: string) {
  return previous && !previous.endsWith('\n') ? '\n' : '';
}

function formatOutput(job: Job) {
  return (
    (job.truncated ? t('truncated') : '') +
    job.stdout +
    (job.stderr ? separator(job.stdout) + job.stderr : '') +
    (job.error ? separator(job.stderr || job.stdout) + job.error.message : '')
  );
}

export function Commands({ w, folder }: { w: Summary; folder: string }) {
  const labels: Record<Job['state'], string> = {
    running: t('running'),
    stopping: t('stopping'),
    success: t('success'),
    failed: t('failed'),
    timeout: t('timedOut'),
    cancelled: t('cancelled'),
  };
  const [command, setCommand] = useState('');
  const [seconds, setSeconds] = useState(600);
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [current, select] = useState('');
  const [job, setJob] = useState<Job>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tick, refresh] = useState(0);
  const [terminal, setTerminal] = useState('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [copiedOutput, setCopiedOutput] = useState(false);
  const scope = { workspace: w.id };
  useEffect(() => {
    let valid = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const list = await call<{ jobs: JobInfo[] }>('list_jobs', scope);
        if (!valid) return;
        setJobs(list.jobs);
        const id = list.jobs.some((j) => j.id === current) ? current : list.jobs[0]?.id;
        if (current && id !== current) {
          select(id ?? '');
          setJob(undefined);
          return;
        }
        if (!id) return setJob(undefined);
        const info = await call<Job>('job_status', { ...scope, job: id });
        if (!valid) return;
        setJob(info);
        if (list.jobs.some(active)) timer = setTimeout(poll, 1500);
      } catch (e) {
        if (valid) setError(explain(e));
      }
    }
    void poll();
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [w.id, current, tick]);
  async function run() {
    if (!command.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await call<Job>('start_job', { ...scope, path: folder, command, timeout: seconds });
      setJob(result);
      select(result.id);
      refresh((n) => n + 1);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    if (!job || busy) return;
    setBusy(true);
    setError('');
    try {
      await call('stop_job', { ...scope, job: job.id });
      refresh((n) => n + 1);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  async function showTerminal() {
    setError('');
    setCopyState('idle');
    try {
      setTerminal((await call<{ command: string }>('admin_terminal', scope)).command);
    } catch (e) {
      setError(explain(e));
    }
  }
  return (
    <section class="commands">
      <div class="split">
        <div class="destination">
          <SquareTerminal size={16} />
          {folder === '.' ? w.root : join(w.root, folder)}
        </div>
        {local && <button onClick={showTerminal}>{t('terminal')}</button>}
      </div>
      <form
        class="command-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <div class="command-input">
          <span class="prompt" aria-hidden="true">
            $
          </span>
          <textarea
            value={command}
            aria-label={t('remoteCommand')}
            onInput={(e) => setCommand(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.repeat || e.isComposing) return;
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void run();
              }
            }}
            placeholder={t('commandHint')}
            spellcheck={false}
            rows={2}
          />
        </div>
        <div class="split command-bar">
          <small>
            {t('commandWarning')} · {t('runShortcut')}
          </small>
          <div class="inline">
            <select
              aria-label={t('timeout')}
              value={seconds}
              onChange={(e) => setSeconds(Number(e.currentTarget.value))}
            >
              <option value="60">{t('oneMinute')}</option>
              <option value="600">{t('tenMinutes')}</option>
              <option value="3600">{t('oneHour')}</option>
            </select>
            <button class="primary" type="submit" disabled={busy || !command.trim()}>
              <Play size={13} />
              {t('run')}
            </button>
          </div>
        </div>
      </form>
      <ErrorLine message={error} />
      <div class="job-grid">
        <div class="job-list">
          <div class="split">
            <strong>{t('jobs')}</strong>
            <button
              class="icon tiny"
              onClick={() => refresh((n) => n + 1)}
              aria-label={t('refreshJobs')}
            >
              <RefreshCw size={14} />
            </button>
          </div>
          {!jobs.length && <small>{t('noJobs')}</small>}
          {jobs.map((item) => (
            <button
              key={item.id}
              class={job?.id === item.id ? 'selected' : ''}
              onClick={() => {
                if (item.id === current) return;
                select(item.id);
                setJob(undefined);
                setCopiedOutput(false);
              }}
            >
              <span class="job-row-title">
                <i class={'dot state-' + item.state} />
                {labels[item.state]} · {item.id.slice(0, 6)}
              </span>
              <small>{timestamp(item.startedAt / 1000)}</small>
            </button>
          ))}
        </div>
        <div class="terminal">
          <div class="split">
            <span class="term-status">
              {job && <i class={'dot state-' + job.state} />}
              {job
                ? labels[job.state] + (job.exitCode !== null ? t('exitCode', job.exitCode) : '')
                : t('commandOutput')}
            </span>
            <div class="inline">
              {job && (job.truncated || job.stdout || job.stderr || job.error) && (
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(formatOutput(job));
                      setCopiedOutput(true);
                      setTimeout(() => setCopiedOutput(false), 1500);
                    } catch {
                      setError(t('copyOutputFailed'));
                    }
                  }}
                >
                  {copiedOutput ? <Check size={12} /> : <Copy size={12} />}
                  {copiedOutput ? t('copiedShort') : t('copyOutput')}
                </button>
              )}
              {job && active(job) && (
                <button onClick={stop} disabled={busy || job.state === 'stopping'}>
                  <Square size={11} />
                  {t('stop')}
                </button>
              )}
            </div>
          </div>
          {job ? (
            <pre>
              {job.truncated && t('truncated')}
              {job.stdout}
              {job.stderr && <span>{separator(job.stdout) + job.stderr}</span>}
              {job.error && <span>{separator(job.stderr || job.stdout) + job.error.message}</span>}
            </pre>
          ) : (
            <pre class="empty-console">{t('outputHint')}</pre>
          )}
        </div>
      </div>
      <small>{t('jobHint')}</small>
      {terminal && (
        <Modal title={t('terminal')} close={() => setTerminal('')}>
          <div class="form">
            <p>{t('terminalHint')}</p>
            <code class="terminal-command">{terminal}</code>
            {copyState === 'failed' && <ErrorLine message={t('copyFailed')} />}
            <div class="actions">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(terminal);
                    setCopyState('copied');
                  } catch {
                    setCopyState('failed');
                  }
                }}
              >
                {copyState === 'copied' ? <Check size={15} /> : <Copy size={15} />}
                {copyState === 'copied' ? t('copied') : t('copy')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
