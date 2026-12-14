import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDownToLine, Check, LoaderCircle, Search } from 'lucide-preact';
import { canCopy } from '../src/copy-path.js';
import type { CopyStatus } from '../src/copy.js';
import type { SearchResult, Summary } from '../src/model.js';
import { ApiError, call, explain } from './bridge.js';
import { ErrorLine, Modal } from './common.js';
import { t } from './i18n.js';

// Search only on request, never recursively pull a whole home directory.
// Every queued path has been individually displayed for selection.
export function PickFiles({
  w,
  folder,
  close,
  updated,
}: {
  w: Summary;
  folder: string;
  close: () => void;
  updated: (value: CopyStatus) => void;
}) {
  const [root, setRoot] = useState(folder);
  const [glob, setGlob] = useState('*');
  const [files, setFiles] = useState<string[]>();
  const [short, setShort] = useState(false);
  const [selected, select] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [results, setResults] = useState<{ path: string; error?: string }[]>([]);
  const [error, setError] = useState('');
  const stop = useRef(false);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  function clear() {
    select([]);
    setFiles(undefined);
    setResults([]);
    setError('');
  }

  async function search() {
    if (busy) return;
    clear();
    setBusy(true);
    try {
      const found = await call<SearchResult>('find_files', {
        workspace: w.id,
        path: root || '.',
        glob: glob || '*',
        limit: 200,
      });
      const names = [...new Set(found.matches.map((row) => row.path).filter(canCopy))];
      setShort(found.truncated || found.skipped > 0 || names.length !== found.matches.length);
      setFiles(names);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function pull() {
    if (busy || !selected.length) return;
    stop.current = false;
    setBusy(true);
    setError('');
    setResults([]);
    const completed = new Set<string>();
    try {
      for (const path of selected) {
        if (stop.current) break;
        setProgress(path);
        try {
          const value = await call<CopyStatus>('admin_copy', { workspace: w.id, action: 'pull', path });
          updated(value);
          completed.add(path);
          const state = value.files.find((row) => row.path === path)?.state;
          const note =
            state === 'conflict'
              ? t('copyConflictSaved')
              : state === 'modified'
                ? t('copyKept')
                : undefined;
          setResults((rows) => [...rows, { path, error: note }]);
        } catch (e) {
          setResults((rows) => [...rows, { path, error: explain(e) }]);
          // Local file-specific failures can be skipped. Stop the queue if the
          // target, connection, permissions, session or binding need attention.
          if (
            !(e instanceof ApiError) ||
            ![
              'ENOENT',
              'BINARY',
              'ENCODING',
              'FILE_TYPE',
              'FILE_TOO_LARGE',
              'LOCAL_EXISTS',
              'EACCES',
            ].includes(e.code)
          )
            break;
        }
      }
      if (stop.current) setError(t('pickStopped'));
    } finally {
      select(selected.filter((path) => !completed.has(path)));
      setBusy(false);
      setProgress('');
    }
  }
  return (
    <Modal
      title={t('pickTitle')}
      close={() => {
        if (!busy) close();
        else stop.current = true;
      }}
    >
      <div class="form pick-files">
        <div class="copy-target">
          <strong>{w.host}</strong>
          <code>{w.root}</code>
        </div>
        <p>{t('pickHelp')}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label>
            {t('pickFolder')}
            <input
              disabled={busy}
              value={root}
              onInput={(e) => {
                clear();
                setRoot(e.currentTarget.value);
              }}
              placeholder="src"
            />
          </label>
          <label>
            {t('pickGlob')}
            <input
              disabled={busy}
              value={glob}
              onInput={(e) => {
                clear();
                setGlob(e.currentTarget.value);
              }}
              placeholder="*.ts"
            />
          </label>
          <button disabled={busy}>
            <Search size={14} />
            {t('pickFind')}
          </button>
        </form>
        <ErrorLine message={error} />
        {files && (
          <>
            {short && <small>{t('pickPartial')}</small>}
            {files.length ? (
              <>
                <div class="copy-line">
                  <strong>{t('pickSelected', selected.length)}</strong>
                  <button
                    class="link"
                    disabled={busy}
                    onClick={() => select(selected.length ? [] : files.slice(0, 50))}
                  >
                    {selected.length ? t('pickClear') : t('pickSelect', Math.min(files.length, 50))}
                  </button>
                </div>
                <div class="pick-list">
                  {files.map((path) => (
                    <label key={path}>
                      <input
                        type="checkbox"
                        checked={selected.includes(path)}
                        disabled={busy || (!selected.includes(path) && selected.length >= 50)}
                        onChange={(event) =>
                          select(
                            event.currentTarget.checked
                              ? [...selected, path]
                              : selected.filter((name) => name !== path),
                          )
                        }
                      />
                      <code>{path}</code>
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <p>{t('noMatches')}</p>
            )}
          </>
        )}
        {results.length > 0 && (
          <div class="pick-results" role="status">
            {results.map((row) => (
              <div key={row.path} class={row.error ? 'pick-issue' : ''}>
                {!row.error && <Check size={14} />} <code>{row.path}</code> {row.error}
              </div>
            ))}
          </div>
        )}
        {busy && (
          <div class="copy-target" role="status">
            <LoaderCircle class="spin" size={14} />
            <code>{progress || t('loading')}</code>
          </div>
        )}
        <div class="copy-actions">
          {progress ? (
            <button
              onClick={() => {
                stop.current = true;
              }}
            >
              {t('pickStop')}
            </button>
          ) : (
            <button disabled={busy} onClick={close}>
              {t('close')}
            </button>
          )}
          <button class="primary" disabled={busy || !selected.length} onClick={pull}>
            <ArrowDownToLine size={14} />
            {t('pickPull', selected.length)}
          </button>
        </div>
      </div>
    </Modal>
  );
}
