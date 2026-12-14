import { t } from './i18n.js';
import { canCopy } from '../src/copy-path.js';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowDown,
  ArrowUp,
  Braces,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  File,
  FileCode2,
  FilePlus2,
  FileSymlink,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  RefreshCw,
  Save,
  Search,
  Upload,
  X,
} from 'lucide-preact';
import type { FileEntry, Listing, Match, SearchResult, Summary, TextPage } from '../src/model.js';
import { call, explain, local } from './bridge.js';
import { bytes, ErrorLine, join, Loading, Modal, parent, timestamp } from './common.js';

function FileIcon({ item }: { item: FileEntry }) {
  if (item.kind === 'dir') return <Folder class="folder-icon" size={16} />;
  if (item.kind === 'link') return <FileSymlink size={15} class="file-icon" />;
  if (/\.(md|txt|rst|csv|log)$/i.test(item.name)) return <FileText size={15} class="file-icon" />;
  if (/\.(json|yaml|yml|toml)$/i.test(item.name)) return <Braces size={15} class="file-icon" />;
  if (/\.(jsx?|tsx?|css|html|vue|rs|sh|py|java|php|go|rb|c|h|cpp)$/i.test(item.name))
    return <FileCode2 size={15} class="file-icon" />;
  return <File size={15} class="file-icon" />;
}

async function download(workspace: string, path: string) {
  const data = await call<{ base64: string }>('download_file', { workspace, path });
  const binary = atob(data.base64);
  const buffer = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) buffer[i] = binary.charCodeAt(i);
  saveDownload(new Blob([buffer], { type: 'application/octet-stream' }), path);
}

function saveDownload(blob: Blob, path: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = path.split('/').at(-1)!;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 15000);
}

function readSelection(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (file.size > 8 * 1024 * 1024) return reject(new Error(t('fileTooLarge')));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error(t('fileReadFailed')));
    reader.readAsDataURL(file);
  });
}

interface ViewerProps {
  w: Summary;
  path: string;
  line?: number;
  close: () => void;
  changed: () => void;
  selectDraft: (path: string) => void;
}
function Viewer({ w, path, line, close, changed, selectDraft }: ViewerProps) {
  const [start, setStart] = useState(line ? Math.max(1, line - 10) : 1);
  const [history, setHistory] = useState<number[]>([]);
  const [page, setPage] = useState<TextPage>();
  const [edit, setEdit] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const editing = edit !== undefined;
  const original = page?.content ?? '';
  const { crlf, baseline } = useMemo(() => {
    const crlf = original.includes('\r\n') && !/(^|[^\r])\n/.test(original);
    return { crlf, baseline: crlf ? original.replaceAll('\r\n', '\n') : original };
  }, [original]);
  const dirty = editing && edit !== baseline;
  const [discard, setDiscard] = useState(false);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    setPage(undefined);
    call<TextPage>('read_file', { workspace: w.id, path, start, lines: 2000 })
      .then((data) => {
        if (active) setPage(data);
      })
      .catch((e) => {
        if (active) setError(explain(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [start, revision, w.id, path]);
  async function save() {
    if (!page || edit === undefined || busy) return;
    setBusy(true);
    setError('');
    try {
      const content = crlf ? edit.replace(/\r?\n/g, '\r\n') : edit;
      await call('write_file', { workspace: w.id, path, content, expected: page.sha256 });
      setEdit(undefined);
      setDiscard(false);
      changed();
      refresh(revision + 1);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  function leave() {
    if (busy && editing) return;
    if (dirty) setDiscard(true);
    else close();
  }
  const partial = !!page && (start > 1 || page.next !== null);
  const currentText = editing ? edit : original;
  const lineCount = page ? (currentText ? currentText.replace(/\n$/, '').split('\n').length : 0) : 0;
  return (
    <Modal title={path} close={leave} wide>
      {discard && (
        <div class="confirm">
          {t('discardPrompt')}
          <button onClick={() => setDiscard(false)}>{t('keepEditing')}</button>
          <button class="danger" onClick={close}>
            {t('discard')}
          </button>
        </div>
      )}
      <div class="viewer">
        <div class="split viewer-bar">
          <div class="meta-pills">
            {page && (
              <>
                <span>{bytes(page.bytes)}</span>
                <span>{lineCount === 1 ? t('singleLine') : t('linesCount', lineCount)}</span>
                <span>UTF-8</span>
                <span>{crlf ? 'CRLF' : 'LF'}</span>
                {partial && <span>{t('paged').replace(/^ · /, '')}</span>}
              </>
            )}
            {editing && <span class="shortcut-hint">{t('saveShortcut')}</span>}
          </div>
          <div class="inline">
            {local && page && !editing && canCopy(path) && (
              <button onClick={() => selectDraft(path)}>
                <FolderSync size={14} />
                {t('copyAdd')}
              </button>
            )}
            {!editing && (
              <button onClick={() => download(w.id, path).catch((e) => setError(explain(e)))}>
                <Download size={14} />
                {t('download')}
              </button>
            )}
            {page && w.mode !== 'read' && !partial && !editing && (
              <button disabled={busy} class="primary" onClick={() => setEdit(baseline)}>
                {t('edit')}
              </button>
            )}
            {editing && (
              <>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (dirty) setDiscard(true);
                    else setEdit(undefined);
                  }}
                >
                  {t('cancel')}
                </button>
                <button class="primary" onClick={save} disabled={busy || !dirty}>
                  <Save size={14} />
                  {t('save')}
                </button>
              </>
            )}
          </div>
        </div>
        <ErrorLine message={error} />
        {editing && error && (
          <button
            class="link"
            onClick={() =>
              saveDownload(new Blob([edit], { type: 'text/plain;charset=utf-8' }), path + '.draft.txt')
            }
          >
            <Download size={14} />
            {t('saveDraft')}
          </button>
        )}
        {busy && !page ? (
          <Loading />
        ) : editing ? (
          <textarea
            class="editor"
            spellcheck={false}
            aria-label={t('fileContent')}
            value={edit}
            onInput={(e) => setEdit(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.repeat || e.isComposing) return;
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (dirty && !busy) void save();
              }
            }}
            disabled={busy}
          />
        ) : page ? (
          <pre class="code">
            {original
              .replace(/\n$/, '')
              .split('\n')
              .map((s, i) => (
                <div key={i} class={line === start + i ? 'mark' : ''}>
                  <span>{start + i}</span>
                  {s.replace(/\r$/, '')}
                </div>
              ))}
          </pre>
        ) : null}
        {partial && (
          <div class="actions">
            <button
              disabled={busy || start === 1}
              onClick={() => {
                setStart(history.at(-1) ?? 1);
                setHistory(history.slice(0, -1));
              }}
            >
              <ChevronLeft size={15} />
              {t('backPage')}
            </button>
            <span>{t('startingAt', start)}</span>
            <button
              disabled={busy || !page?.next}
              onClick={() => {
                setHistory([...history, start]);
                setStart(page!.next!);
              }}
            >
              {t('forwardPage')}
              <ChevronRight size={15} />
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function Files({
  w,
  folder,
  go,
  online,
  selectDraft,
  saveFolder,
}: {
  w: Summary;
  folder: string;
  go: (s: string) => void;
  online: (ok: boolean) => void;
  selectDraft: (path: string) => void;
  saveFolder?: () => void;
}) {
  const [page, setPage] = useState<Listing>();
  const [offset, setOffset] = useState(0);
  const [refresh, reload] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);
  const [viewer, setViewer] = useState<Match>();
  const [create, setCreate] = useState<'file' | 'dir'>();
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState('');
  const [filter, setFilter] = useState('');
  const [hidden, showHidden] = useState(false);
  const [sort, setSort] = useState<{ key: 'name' | 'size' | 'modified'; dir: 'asc' | 'desc' } | null>(
    null,
  );
  const uploadRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [queue, setQueue] = useState<File[]>([]);
  const [uploadError, setUploadError] = useState('');
  const [sent, setSent] = useState(0);
  const stopQueue = useRef(false);
  const scope = { workspace: w.id };
  const editable = w.mode !== 'read';
  const limit = 100;
  useEffect(() => {
    let active = true;
    setError('');
    setBusy(true);
    call<Listing>('list_files', { ...scope, path: folder, offset, limit })
      .then((data) => {
        if (active) {
          setPage(data);
          online(true);
        }
      })
      .catch((e) => {
        if (active) {
          setPage(undefined);
          setError(explain(e));
          online(false);
        }
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [folder, w.id, offset, refresh]);
  function navigate(to: string) {
    setOffset(0);
    setFilter('');
    setNotice('');
    go(to);
  }
  async function createHere() {
    if (!name || !create || busy) return;
    if (name.includes('/') || name === '.' || name === '..') return setCreateError(t('enterName'));
    const path = join(folder, name);
    setBusy(true);
    setCreateError('');
    try {
      if (create === 'file') await call('write_file', { ...scope, path, expected: 'new', content: '' });
      else await call('make_directory', { ...scope, path });
      setCreate(undefined);
      reload((n) => n + 1);
      if (create === 'file') setViewer({ path });
    } catch (e) {
      setCreateError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  function chooseUpload(files: File[], dropped = false) {
    if (!files.length || !editable || busy || queue.length) return;
    setNotice('');
    setError('');
    setUploadError('');
    setSent(0);
    if (files.length > 20 || files.reduce((sum, file) => sum + file.size, 0) > 64 * 1024 * 1024) {
      setError(t('dropLimit'));
      return;
    }
    if (files.some((file) => file.size > 8 * 1024 * 1024)) {
      setError(t('fileTooLarge'));
      return;
    }
    if (
      files.some(
        (file) =>
          !file.name ||
          file.name === '.' ||
          file.name === '..' ||
          /[\\/\u0000-\u001f\u007f\p{Cf}]/u.test(file.name),
      ) ||
      new Set(files.map((file) => file.name.normalize('NFC').toLowerCase())).size !== files.length
    ) {
      setError(t('dropNames'));
      return;
    }
    if (!dropped && files.length === 1) void upload(files, false);
    else setQueue(files);
  }

  async function upload(files: File[], reviewed: boolean) {
    if (busy || !editable) return;
    setError('');
    setNotice('');
    setUploadError('');
    stopQueue.current = false;
    setBusy(true);
    let completed = 0;
    try {
      for (const file of files) {
        if (stopQueue.current) break;
        const base64 = await readSelection(file);
        await call('upload_file', { ...scope, path: join(folder, file.name), base64, expected: 'new' });
        completed++;
        if (reviewed) {
          setSent(sent + completed);
          setQueue(files.slice(completed));
        }
      }
      if (completed === files.length)
        setNotice(reviewed ? t('batchSent', sent + completed) : t('uploaded', files[0]!.name));
    } catch (e) {
      if (reviewed) setUploadError(files[completed]!.name + ' · ' + explain(e));
      else setError(explain(e));
    } finally {
      if (completed) reload((n) => n + 1);
      setBusy(false);
    }
  }

  function clearDrop() {
    dragDepth.current = 0;
    setDragging(false);
  }

  function toggleSort(key: 'name' | 'size' | 'modified') {
    const first: 'asc' | 'desc' = key === 'name' ? 'asc' : 'desc';
    const second: 'asc' | 'desc' = first === 'asc' ? 'desc' : 'asc';
    setSort((prev) =>
      prev?.key !== key ? { key, dir: first } : prev.dir === first ? { key, dir: second } : null,
    );
  }
  const rows = useMemo(() => {
    const filtered =
      page?.entries.filter(
        (item) =>
          (hidden || !item.name.startsWith('.')) &&
          item.name.toLowerCase().includes(filter.toLowerCase()),
      ) ?? [];
    if (!sort) return filtered;
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if ((a.kind === 'dir') !== (b.kind === 'dir')) return a.kind === 'dir' ? -1 : 1;
      if (sort.key === 'size') return (a.size - b.size) * factor;
      if (sort.key === 'modified') return (a.modified - b.modified) * factor;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * factor;
    });
  }, [page, hidden, filter, sort]);
  const pieces = folder === '.' ? [] : folder.split('/');
  const sortMark = (key: 'name' | 'size' | 'modified') =>
    sort?.key === key ? sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : null;
  return (
    <section
      class={'files' + (dragging ? ' dragging' : '')}
      onDragEnter={(event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current++;
        if (editable && !busy && !viewer && !create && !queue.length) setDragging(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = editable && !busy ? 'copy' : 'none';
      }}
      onDragLeave={() => {
        if (--dragDepth.current <= 0) clearDrop();
      }}
      onDrop={(event) => {
        const data = event.dataTransfer;
        if (!data?.types.includes('Files')) return;
        event.preventDefault();
        clearDrop();
        if (viewer || create || queue.length || busy || !editable) return;
        if (Array.from(data.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
          setError(t('dropFolder'));
          return;
        }
        chooseUpload(Array.from(data.files), true);
      }}
    >
      {dragging && (
        <div class="files-drop">
          <Upload size={19} />
          {t('dropHint', w.host)}
        </div>
      )}
      <ErrorLine message={error} />
      {notice && (
        <div class="notice" role="status">
          <Check size={14} />
          {notice}
          <button class="icon tiny" onClick={() => setNotice('')} aria-label={t('dismiss')}>
            <X size={14} />
          </button>
        </div>
      )}
      <div class="explorer">
        <div class="pathbar">
          <button
            class="icon"
            aria-label={t('up')}
            disabled={folder === '.' || busy}
            onClick={() => navigate(parent(folder))}
          >
            <ArrowUp size={15} />
          </button>
          <div class="crumbs">
            <button class="link" onClick={() => navigate('.')} title={w.root}>
              <FolderOpen size={14} />
              {w.root.split('/').at(-1) || '/'}
            </button>
            {pieces.map((piece, i) => (
              <span key={i}>
                <ChevronRight size={13} />
                <button class="link" onClick={() => navigate(pieces.slice(0, i + 1).join('/'))}>
                  {piece}
                </button>
              </span>
            ))}
          </div>
          <div class="path-actions">
            {saveFolder && (
              <button
                class="icon"
                disabled={busy || !page || !!error}
                title={t('saveFolder')}
                aria-label={t('saveFolder')}
                onClick={saveFolder}
              >
                <FolderSync size={15} />
              </button>
            )}
            <button
              class="icon"
              aria-label={t('refreshFolder')}
              onClick={() => {
                setNotice('');
                reload((n) => n + 1);
              }}
              disabled={busy}
            >
              <RefreshCw class={busy ? 'spin' : ''} size={14} />
            </button>
            {editable && (
              <>
                <span class="sep" />
                <button
                  class="icon"
                  aria-label={t('newFile')}
                  title={t('newFile')}
                  disabled={busy}
                  onClick={() => {
                    setName('');
                    setCreateError('');
                    setCreate('file');
                  }}
                >
                  <FilePlus2 size={15} />
                </button>
                <button
                  class="icon"
                  aria-label={t('newDirectory')}
                  title={t('newDirectory')}
                  disabled={busy}
                  onClick={() => {
                    setName('');
                    setCreateError('');
                    setCreate('dir');
                  }}
                >
                  <FolderPlus size={15} />
                </button>
                <button
                  class="upload"
                  title={t('dropHint', w.host)}
                  disabled={busy}
                  onClick={() => uploadRef.current?.click()}
                >
                  <Upload size={13} />
                  {t('upload')}
                </button>
                <input
                  hidden
                  type="file"
                  multiple
                  disabled={busy}
                  ref={uploadRef}
                  aria-label={t('chooseFile')}
                  onChange={(e) => {
                    const files = Array.from(e.currentTarget.files ?? []);
                    e.currentTarget.value = '';
                    chooseUpload(files);
                  }}
                />
              </>
            )}
          </div>
        </div>
        <div class="filter-row">
          <div class="filter">
            <Search size={13} />
            <input
              aria-label={t('filterPage')}
              placeholder={t('filterFiles')}
              value={filter}
              onInput={(e) => setFilter(e.currentTarget.value)}
            />
          </div>
          <label class="toggle">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(e) => showHidden(e.currentTarget.checked)}
            />
            {t('hidden')}
          </label>
        </div>
        {busy && !page ? (
          <Loading label={t('reading')} />
        ) : (
          page && (
            <div class="table-wrap">
              <table aria-label={t('remoteFiles')}>
                <thead>
                  <tr>
                    <th
                      aria-sort={
                        sort?.key === 'name' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
                      }
                    >
                      <button
                        type="button"
                        class="sort-btn"
                        aria-label={t('sortBy', t('name'))}
                        onClick={() => toggleSort('name')}
                      >
                        {t('name')}
                        {sortMark('name')}
                      </button>
                    </th>
                    <th
                      aria-sort={
                        sort?.key === 'size' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
                      }
                    >
                      <button
                        type="button"
                        class="sort-btn"
                        aria-label={t('sortBy', t('size'))}
                        onClick={() => toggleSort('size')}
                      >
                        {t('size')}
                        {sortMark('size')}
                      </button>
                    </th>
                    <th
                      aria-sort={
                        sort?.key === 'modified'
                          ? sort.dir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                    >
                      <button
                        type="button"
                        class="sort-btn"
                        aria-label={t('sortBy', t('modified'))}
                        onClick={() => toggleSort('modified')}
                      >
                        {t('modified')}
                        {sortMark('modified')}
                      </button>
                    </th>
                    <th aria-label={t('actions')} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((item) => (
                    <tr key={item.name}>
                      <td>
                        <button
                          class="entry"
                          disabled={busy || !['file', 'dir'].includes(item.kind)}
                          title={item.name}
                          onClick={() =>
                            item.kind === 'dir'
                              ? navigate(join(folder, item.name))
                              : setViewer({ path: join(folder, item.name) })
                          }
                        >
                          <FileIcon item={item} />
                          <span>{item.name}</span>
                        </button>
                      </td>
                      <td>
                        {item.kind === 'dir' ? '—' : item.kind === 'link' ? t('link') : bytes(item.size)}
                      </td>
                      <td>{timestamp(item.modified)}</td>
                      <td>
                        {local &&
                          item.kind === 'file' &&
                          item.size <= 8 * 1024 * 1024 &&
                          canCopy(join(folder, item.name)) && (
                            <button
                              class="icon row-action"
                              aria-label={t('copyAddName', item.name)}
                              title={t('copyAdd')}
                              onClick={() => selectDraft(join(folder, item.name))}
                            >
                              <FolderSync size={14} />
                            </button>
                          )}
                        {item.kind === 'file' ? (
                          <button
                            class="icon row-action"
                            aria-label={t('downloadName', item.name)}
                            onClick={() =>
                              download(w.id, join(folder, item.name)).catch((e) => setError(explain(e)))
                            }
                          >
                            <Download size={14} />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && (
                <div class="blank">{page.entries.length ? t('noMatches') : t('directoryEmpty')}</div>
              )}
            </div>
          )
        )}
      </div>
      {page && (
        <div class="pagebar">
          <span>{t('pageCount', rows.length)}</span>
          {(page.next !== null || offset > 0) && (
            <div class="inline">
              <button disabled={!offset || busy} onClick={() => setOffset(Math.max(0, offset - limit))}>
                {t('previousPage')}
              </button>
              <span>{1 + offset / limit}</span>
              <button disabled={page.next === null || busy} onClick={() => setOffset(page.next!)}>
                {t('nextPage')}
              </button>
            </div>
          )}
        </div>
      )}
      {!!queue.length && (
        <Modal
          title={t('dropTitle')}
          close={() => {
            if (!busy) setQueue([]);
          }}
        >
          <div class="form upload-queue">
            <div class="copy-target">
              <FolderOpen size={16} />
              <strong>{w.host}</strong>
              <code>{folder === '.' ? w.root : w.root.replace(/\/$/, '') + '/' + folder}</code>
            </div>
            <p>{t('dropHelp')}</p>
            <ul>
              {queue.map((file) => (
                <li key={file.name}>
                  <bdi>{file.name}</bdi>
                  <small>{bytes(file.size)}</small>
                </li>
              ))}
            </ul>
            {sent > 0 && <small role="status">{t('batchSent', sent)}</small>}
            <ErrorLine message={uploadError} />
            <div class="actions">
              {busy ? (
                <button
                  onClick={() => {
                    stopQueue.current = true;
                  }}
                >
                  {t('dropStop')}
                </button>
              ) : (
                <button onClick={() => setQueue([])}>{t('cancel')}</button>
              )}
              <button class="primary" disabled={busy} onClick={() => void upload(queue, true)}>
                <Upload size={14} />
                {t('dropConfirm', queue.length)}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {viewer && (
        <Viewer
          w={w}
          selectDraft={selectDraft}
          path={viewer.path}
          close={() => setViewer(undefined)}
          changed={() => reload((n) => n + 1)}
        />
      )}
      {create && (
        <Modal
          title={create === 'file' ? t('newFile') : t('newDirectory')}
          close={() => setCreate(undefined)}
        >
          <form
            class="form"
            onSubmit={(e) => {
              e.preventDefault();
              void createHere();
            }}
          >
            <label>
              {t('name')}
              <input autoFocus required value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <ErrorLine message={createError} />
            <div class="actions">
              <button disabled={busy || !name} class="primary" type="submit">
                {t('create')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}

export function SearchView({
  w,
  folder,
  selectDraft,
}: {
  w: Summary;
  folder: string;
  selectDraft: (path: string) => void;
}) {
  const [text, setText] = useState('');
  const [glob, setGlob] = useState('');
  const [results, setResults] = useState<SearchResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [viewer, setViewer] = useState<Match>();
  async function search() {
    if (busy) return;
    setBusy(true);
    setError('');
    setResults(undefined);
    try {
      const args = { workspace: w.id, path: folder, glob: glob || '*' };
      setResults(
        await call<SearchResult>(
          text ? 'search_files' : 'find_files',
          text ? { ...args, query: text } : args,
        ),
      );
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section class="search">
      <form
        class="inline"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          placeholder={t('searchContent')}
          aria-label={t('searchContent')}
          autoFocus
        />
        <input
          value={glob}
          onInput={(e) => setGlob(e.currentTarget.value)}
          placeholder={t('patternHint')}
          aria-label={t('pattern')}
        />
        <button type="submit" class="primary" disabled={busy || (!text && !glob)}>
          <Search size={15} />
          {t('search')}
        </button>
      </form>
      <small>{t('searchHint', folder === '.' ? w.root : join(w.root, folder))}</small>
      <ErrorLine message={error} />
      {busy ? (
        <Loading label={t('searching')} />
      ) : results ? (
        <div class="results">
          <small>
            {t('resultCount', results.matches.length)}
            {results.truncated ? t('limitReached') : ''}
            {results.skipped ? t('skipped', results.skipped) : ''}
          </small>
          {results.matches.map((match, i) => (
            <button key={i} onClick={() => setViewer(match)}>
              <strong>
                {match.path}
                {match.line ? ':' + match.line : ''}
              </strong>
              {match.text && <code>{match.text}</code>}
            </button>
          ))}
        </div>
      ) : null}
      {viewer && (
        <Viewer
          path={viewer.path}
          selectDraft={selectDraft}
          line={viewer.line}
          w={w}
          close={() => setViewer(undefined)}
          changed={() => setResults(undefined)}
        />
      )}
    </section>
  );
}
