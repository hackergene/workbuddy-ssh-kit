import { useEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  FileText,
  FolderOpen,
  FolderSync,
  RefreshCw,
  MessagesSquare,
  SquareTerminal,
} from 'lucide-preact';
import type { CopyFile, CopyReview, CopyStatus } from '../src/copy.js';
import type { Summary } from '../src/model.js';
import { call, explain, local } from './bridge.js';
import { ErrorLine, Loading, Modal, timestamp } from './common.js';
import { t } from './i18n.js';
import { canCopy } from '../src/copy-path.js';
import { CopyButton, ProjectLinks, ProjectOverview, ProjectSetup } from './project.js';
import type { ProjectOptions } from '../src/project-settings.js';
import { PickFiles } from './pick.js';

const labels = {
  clean: 'copyClean',
  modified: 'copyDirty',
  conflict: 'copyConflict',
  blocked: 'copyBlocked',
  missing: 'copyMissing',
} as const;

type Review = { file: CopyFile; data: CopyReview };
function Comparison({
  review,
  w,
  busy,
  close,
  confirm,
}: {
  review: Review;
  w: Summary;
  busy: boolean;
  close: () => void;
  confirm: (choice?: 'remote' | 'merged') => void;
}) {
  const { file, data } = review;
  const conflict = file.state === 'conflict';
  const [accept, setAccept] = useState(false);
  return (
    <Modal wide title={conflict ? t('copyResolve') : t('copyReview')} close={close}>
      <div class="form copy-review">
        <div class="copy-target">
          <strong>{w.host}</strong>
          <code>{w.root.replace(/\/$/, '') + '/' + file.path}</code>
        </div>
        <p>{conflict ? t('copyConflictHelp') : t('copyPushHint')}</p>
        {data.truncated && <p class="copy-warning">{t('copyPartial')}</p>}
        <div class="copy-versions">
          {(['base', 'local', 'remote'] as const).map(
            (key) =>
              data[key] !== undefined && (
                <div key={key}>
                  <strong>
                    {t(({ base: 'copyBase', local: 'copyLocal', remote: 'copyRemote' } as const)[key])}
                  </strong>
                  <pre tabIndex={0}>{data[key] ?? t('copyMissing')}</pre>
                </div>
              ),
          )}
        </div>
        {file.backup && (
          <div class="copy-line">
            <code>{file.backup}</code>
            <CopyButton label={t('copyBackup')} value={file.backup} />
          </div>
        )}
        {accept && <p class="copy-warning">{t('copyOverwrite')}</p>}
        <div class="copy-actions">
          <button disabled={busy} onClick={accept ? () => setAccept(false) : close}>
            {t('cancel')}
          </button>
          {conflict ? (
            <>
              <button
                class={accept ? 'danger' : ''}
                disabled={busy}
                onClick={() => (accept ? confirm('remote') : setAccept(true))}
              >
                {accept ? t('copyAcceptConfirm') : t('copyAccept')}
              </button>
              {!accept && data.local !== null && (
                <button class="primary" disabled={busy} onClick={() => confirm('merged')}>
                  {t('copyMerged')}
                </button>
              )}
            </>
          ) : (
            w.mode !== 'read' && (
              <button class="primary" disabled={busy} onClick={() => confirm()}>
                <ArrowUpFromLine size={14} />
                {t('copySubmit')}
              </button>
            )
          )}
        </div>
      </div>
    </Modal>
  );
}

export function WorkingCopyView({
  w,
  initialPath,
  folder,
  openPanel,
  browse,
}: {
  w: Summary;
  initialPath: string;
  folder: string;
  openPanel: () => void;
  browse: () => void;
}) {
  const [status, setStatus] = useState<CopyStatus>();
  const [configuring, setConfiguring] = useState(false);
  const [picking, setPicking] = useState(false);
  const [path, setPath] = useState(initialPath);
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<Parameters<typeof t>[0] | ''>('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const activity = useRef(0);
  const reviewing = useRef(false);

  function closeReview() {
    reviewing.current = false;
    setReview(undefined);
  }

  async function update(action: string, fields: Record<string, unknown> = {}) {
    if (running.current) return;
    running.current = true;
    activity.current++;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const project = action === 'configure' || action === 'refresh';
      const next = await call<CopyStatus>(project ? 'admin_project' : 'admin_copy', {
        workspace: w.id,
        action,
        ...fields,
      });
      if (action === 'configure') {
        setConfiguring(false);
        setNotice(configuring ? 'projectChanged' : 'projectStopped');
      }
      setStatus(next);
      const row = next.files.find((row) => row.path === fields.path);
      if (row?.state === 'conflict') setNotice('copyConflictSaved');
      else if (action === 'pull') {
        setPath('');
        setNotice(row?.state === 'modified' ? 'copyKept' : 'copyPulled');
      } else if (action === 'push') setNotice('copySubmitted');
      else if (action === 'resolve') setNotice('copyResolved');
    } catch (e) {
      setError(explain(e));
    } finally {
      if (action !== 'status') closeReview();
      running.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (local) void update('status');
  }, [w.id]);
  useEffect(() => {
    if (!local || !status?.ready || review || picking || configuring) return;
    const refresh = () => {
      if (!running.current && !reviewing.current) void update('status');
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [status?.ready, review, w.id, picking, configuring]);

  // Poll local status only. The server follows the selected root while
  // the native editor has focus, including when this page is hidden.
  const sync = status?.project?.options.sync;
  useEffect(() => {
    if (!local || !sync || sync === 'off' || review || picking || configuring) return;
    let active = true;
    let polling = false;
    const poll = async () => {
      if (document.hidden || polling || running.current || reviewing.current) return;
      const observed = activity.current;
      polling = true;
      try {
        const next = await call<CopyStatus>('admin_project', { workspace: w.id, action: 'status' });
        if (active && observed === activity.current) setStatus(next);
      } catch (e) {
        if (active && observed === activity.current) setError(explain(e));
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [sync, w.id, review, picking, configuring]);

  function setup() {
    setError('');
    setNotice('');
    setConfiguring(true);
  }
  function configure(options: ProjectOptions) {
    void update('configure', { options });
  }

  async function compare(file: CopyFile) {
    if (running.current) return;
    setError('');
    setNotice('');
    running.current = true;
    activity.current++;
    setBusy(true);
    try {
      const data = await call<CopyReview>('admin_review', {
        workspace: w.id,
        path: file.path,
        revision: file.revision,
      });
      reviewing.current = true;
      setReview({ file, data });
    } catch (e) {
      setError(explain(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (!local)
    return (
      <div class="restricted">
        <FolderSync size={28} />
        <h2>{t('workingCopy')}</h2>
        <p>{t('copyAdmin')}</p>
        <button onClick={openPanel}>{t('openPanel')}</button>
      </div>
    );

  const changed = status?.files.filter((file) => file.state !== 'clean').length ?? 0;
  return (
    <section class="copy-panel" aria-busy={busy}>
      {error && !configuring && <ErrorLine message={error} />}
      {notice && (
        <div class="copy-note" role="status">
          {t(notice)}
        </div>
      )}
      {!status && !error && <Loading />}
      {!status && error && <button onClick={() => update('status')}>{t('refresh')}</button>}
      {status && !status.ready && (
        <div class="copy-setup">
          <MessagesSquare size={26} />
          <h2>{t('projectTitle')}</h2>
          <p>{t('projectIntro')}</p>
          <div class="copy-target">
            <strong>{w.host}</strong>
            <code>{w.root}</code>
          </div>
          <button class="primary" disabled={busy} onClick={setup}>
            <FolderSync size={15} />
            {t('projectNew')}
          </button>
          <div class="project-divider" />
          <h3>{t('projectManual')}</h3>
          <p>{t('copyIntro')}</p>
          {path && <code>{path}</code>}
          <button disabled={busy} onClick={() => update('init')}>
            {t('copyCreate')}
          </button>
          <small>{t('copySettings')}</small>
        </div>
      )}
      {status?.ready && (
        <>
          {status.project && (
            <ProjectOverview
              project={status.project}
              busy={busy}
              setup={setup}
              refresh={() => void update('refresh')}
              stop={() => configure({ ...status.project!.options, sync: 'off', writeBack: false })}
            />
          )}
          <div class="copy-block">
            <div class="copy-line">
              <strong>
                <FolderOpen size={16} />
                {t('copyFolder')}
              </strong>
              <CopyButton value={status.folder} label={t('copyFolderPath')} />
            </div>
            <code class="copy-folder-path">{status.folder}</code>
            <p>{t('copyLink')}</p>
            {status.project && <ProjectLinks project={status.project} id={w.id} />}
            {status.terminal && (
              <details>
                <summary>
                  <SquareTerminal size={14} />
                  {t('copyTerminal')}
                </summary>
                <p>{t('copyTerminalHint')}</p>
                <div class="copy-line">
                  <code>{status.terminal}</code>
                  <CopyButton value={status.terminal} label={t('copyCommand')} />
                </div>
              </details>
            )}
          </div>
          <form
            class="copy-fetch"
            onSubmit={(event) => {
              event.preventDefault();
              if (canCopy(path)) void update('pull', { path });
            }}
          >
            <input
              value={path}
              aria-label={t('copyRelative')}
              placeholder={t('copyRelative')}
              onInput={(e) => setPath(e.currentTarget.value)}
              disabled={busy}
            />
            <button disabled={busy || !canCopy(path)} class="primary">
              <ArrowDownToLine size={14} />
              {t('copyPull')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setNotice('');
                setError('');
                setPicking(true);
              }}
            >
              <FolderSync size={14} />
              {t('pickTitle')}
            </button>
          </form>
          {picking && (
            <PickFiles w={w} folder={folder} close={() => setPicking(false)} updated={setStatus} />
          )}
          {path && !canCopy(path) && <ErrorLine message={t('copyInvalid')} />}
          <div class="copy-block copy-tracked">
            <div class="copy-line">
              <strong>
                {t('copyCount', status.files.length)} <small>{t('copyPending', changed)}</small>
              </strong>
              <button disabled={busy} onClick={() => update('status')}>
                <RefreshCw size={14} class={busy ? 'spin' : ''} />
                {t('copyRefresh')}
              </button>
            </div>
            {!status.files.length && (
              <div class="copy-empty">
                <p>{t('copyEmpty')}</p>
                <button onClick={browse}>
                  <FolderOpen size={14} />
                  {t('copyPick')}
                </button>
              </div>
            )}
            {status.files.map((file) => (
              <div class="copy-line copy-row" key={file.path}>
                <div class="copy-filename">
                  <div>
                    <FileText size={15} />
                    <code>{file.path}</code>
                  </div>
                  <small>{t('copyLast', timestamp(file.syncedAt / 1000))}</small>
                  {sync !== 'off' && status.project?.report?.missingRemote.includes(file.path) && (
                    <small class="project-caution">{t('projectRemoteMissing')}</small>
                  )}
                </div>
                <span class={'copy-badge ' + file.state}>
                  {t(
                    file.reviewRequired && file.state === 'modified'
                      ? 'projectManualReview'
                      : labels[file.state],
                  )}
                </span>
                <div class="copy-actions">
                  {file.state !== 'conflict' && file.state !== 'blocked' && (
                    <button disabled={busy} onClick={() => update('pull', { path: file.path })}>
                      {t('copyPull')}
                    </button>
                  )}
                  {(file.state === 'modified' || file.state === 'conflict') && (
                    <button class="primary" disabled={busy} onClick={() => compare(file)}>
                      {file.state === 'conflict' ? t('copyResolve') : t('copyReview')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <small>
            {t(
              w.mode === 'read'
                ? 'copyReadOnly'
                : sync && sync !== 'off'
                  ? 'projectNoDeletes'
                  : 'copyNote',
            )}
          </small>
        </>
      )}
      {configuring && status && (
        <ProjectSetup
          w={w}
          status={status}
          busy={busy}
          error={error}
          save={configure}
          close={() => {
            setError('');
            setConfiguring(false);
          }}
        />
      )}
      {review && (
        <Comparison
          review={review}
          w={w}
          busy={busy}
          close={() => {
            if (!busy) closeReview();
          }}
          confirm={(choice) =>
            update(choice ? 'resolve' : 'push', {
              path: review.file.path,
              revision: review.file.revision,
              ...(choice && { choice }),
            })
          }
        />
      )}
    </section>
  );
}
