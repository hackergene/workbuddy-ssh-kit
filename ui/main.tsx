import { t, language, switchLanguage } from './i18n.js';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  Folder,
  FolderOpen,
  FolderSync,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Moon,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SquareTerminal,
  Sun,
} from 'lucide-preact';
import { call, connect, explain, local, version } from './bridge.js';
import { Access, ErrorLine, join, Loading, switchTheme, theme } from './common.js';
import { Setup, type SetupSource } from './setup.js';
import { Files, SearchView } from './files.js';
import { Commands } from './jobs.js';
import { WorkingCopyView } from './copy.js';
import type { Workspace, Summary } from '../src/model.js';
import './style.css';

function Logo() {
  return (
    <svg class="brand-mark" width="22" height="22" viewBox="0 0 64 64" aria-hidden="true" fill="none">
      <rect x="2" y="2" width="60" height="60" rx="14" class="mark-bg" />
      <path
        d="M17 21l12 11-12 11M34 43h13"
        class="mark-fg"
        stroke-width="5.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="47" cy="18" r="4.5" fill="#22c55e" />
    </svg>
  );
}
function FirstSteps({ setup }: { setup: () => void }) {
  const pillars = [
    ['SSH', t('pillarAuthTitle'), t('pillarAuthDesc')],
    ['SHA256', t('pillarKeyTitle'), t('pillarKeyDesc')],
    ['R/W/$', t('pillarAccessTitle'), t('pillarAccessDesc')],
  ] as const;
  return (
    <section class="welcome">
      <div class="welcome-card">
        <span class="eyebrow">{t('welcomeEyebrow')}</span>
        <h1>{t('welcome')}</h1>
        <p>{t('welcomeIntro')}</p>
        <div class="welcome-actions">
          <button class="primary" onClick={setup}>
            <Plus size={15} />
            {local ? t('addWorkspace') : t('openPanel')}
          </button>
        </div>
        <div class="pillars">
          {pillars.map(([tag, title, desc]) => (
            <div key={tag} class="pillar">
              <code>{tag}</code>
              <div>
                <strong>{title}</strong>
                <small>{desc}</small>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function tabs() {
  return [
    ['files', t('files'), FolderOpen],
    ['search', t('search'), Search],
    ['copy', t('workingCopy'), FolderSync],
    ['commands', t('commands'), SquareTerminal],
  ] as const;
}
function Project({
  w,
  edit,
  saveFolder,
  showProject,
  status,
  online,
  bound,
}: {
  w: Summary;
  edit: () => void;
  saveFolder: (path: string) => void;
  showProject: boolean;
  status?: boolean;
  online: (ok: boolean) => void;
  bound: boolean;
}) {
  const [tab, choose] = useState((bound && local) || showProject ? 'copy' : 'files');
  const [draft, setDraft] = useState('');
  function selectDraft(path: string) {
    setDraft(path);
    choose('copy');
  }
  const [folder, go] = useState('.');
  const [copyPathState, setCopyPathState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copyRoot() {
    try {
      await navigator.clipboard.writeText(w.host + ':' + w.root);
      setCopyPathState('copied');
      setTimeout(() => setCopyPathState('idle'), 1500);
    } catch {
      setCopyPathState('failed');
      setTimeout(() => setCopyPathState('idle'), 2500);
    }
  }
  return (
    <main class="workspace">
      <header class="workspace-title">
        <div class="name">
          <div class="title-row">
            <h1>{w.name}</h1>
            <Access mode={w.mode} />
            {bound && (
              <span class="copy-bound">
                <LockKeyhole size={12} />
                {t('copyBound')}
              </span>
            )}
          </div>
          <div class="hostpath" title={w.host + ':' + w.root}>
            <span class="host-seg">{w.host}</span>
            <span class="path-sep">:</span>
            <span class="root-seg">{w.root}</span>
            <button
              class="icon tiny copy-path"
              onClick={copyRoot}
              aria-label={t('copyPath')}
              title={
                copyPathState === 'copied'
                  ? t('copiedShort')
                  : copyPathState === 'failed'
                    ? t('copyPathFailed')
                    : t('copyPath')
              }
            >
              {copyPathState === 'copied' ? (
                <Check size={12} />
              ) : copyPathState === 'failed' ? (
                <CircleAlert size={12} />
              ) : (
                <Copy size={12} />
              )}
            </button>
            {copyPathState === 'failed' && (
              <span class="copy-fail" role="status">
                {t('copyPathFailed')}
              </span>
            )}
          </div>
        </div>
        <div class="title-tools">
          {(status !== undefined || tab === 'files') && (
            <div class="status">
              {status === undefined ? (
                <>
                  <LoaderCircle class="spin" size={13} />
                  {t('connecting')}
                </>
              ) : (
                <>
                  <i class={status ? 'dot ok' : 'dot bad'} />
                  {status ? t('connected') : t('readFailed')}
                </>
              )}
            </div>
          )}
          {!bound && (
            <button
              class="icon"
              onClick={edit}
              aria-label={t('editWorkspace')}
              title={local ? t('editWorkspace') : t('manageInBrowser')}
            >
              <Settings2 size={16} />
            </button>
          )}
        </div>
      </header>
      <nav class="tabs">
        {tabs().map(([id, label, Icon]) => (
          <button
            key={id}
            class={id === tab ? 'current' : ''}
            aria-pressed={id === tab}
            onClick={() => {
              setDraft('');
              choose(id);
            }}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </nav>
      {tab === 'files' ? (
        <Files
          w={w}
          folder={folder}
          go={go}
          online={online}
          selectDraft={selectDraft}
          saveFolder={
            local && !bound && folder !== '.' ? () => saveFolder(join(w.root, folder)) : undefined
          }
        />
      ) : tab === 'search' ? (
        <SearchView w={w} folder={folder} selectDraft={selectDraft} />
      ) : tab === 'copy' ? (
        <WorkingCopyView
          w={w}
          folder={folder}
          initialPath={draft}
          openPanel={edit}
          browse={() => choose('files')}
        />
      ) : w.mode === 'shell' ? (
        <Commands w={w} folder={folder} />
      ) : (
        <div class="restricted">
          <LockKeyhole size={28} />
          <h2>{t('noShell')}</h2>
          <p>{t('noShellHelp')}</p>
          {!bound && (
            <button onClick={edit}>
              <Pencil size={14} />
              {t('managePermissions')}
            </button>
          )}
        </div>
      )}
    </main>
  );
}

const compactQuery = '(max-width: 820px)';

function Main() {
  const [locale, setLocale] = useState(language);
  const [colorTheme, setColorTheme] = useState(theme);
  const [rows, setRows] = useState<Summary[]>([]);
  const [bound, setBound] = useState(false);
  const [selected, setSelected] = useState('');
  const [connections, setConnections] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [config, configure] = useState<SetupSource>();
  const [newProject, setNewProject] = useState('');
  const [sidebar, showSide] = useState(true);
  const [compact, setCompact] = useState(() => window.matchMedia?.(compactQuery).matches ?? false);
  const [filter, setFilter] = useState('');
  const current = rows.find((row) => row.id === selected);
  useEffect(() => {
    if (!local || loading) return;
    void call('admin_focus', { workspace: current?.id ?? null }).catch((e) => setError(explain(e)));
  }, [current?.id, loading]);
  const showSidebar = compact || sidebar;
  const showFilter = !compact && rows.length > 5;
  useEffect(() => {
    const media = window.matchMedia?.(compactQuery);
    if (!media) return;
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    if (!showFilter && filter) setFilter('');
  }, [showFilter, filter]);
  async function reload() {
    setError('');
    setNotice('');
    try {
      const info = await call<{ workspaces: Summary[]; bound?: boolean }>(
        local ? 'admin_info' : 'list_workspaces',
      );
      setRows(info.workspaces);
      setBound(!!info.bound);
      if (info.bound && info.workspaces.length === 1) setSelected(info.workspaces[0]!.id);
      else if (!info.workspaces.some((w) => w.id === selected)) setSelected('');
    } catch (e) {
      setError(explain(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  function finish(saved?: Workspace) {
    configure(undefined);
    setNewProject(config?.fromFolder ? (saved?.id ?? '') : '');
    const id = config?.current?.id;
    if (id) {
      setRows((old) =>
        saved ? old.map((w) => (w.id === id ? saved : w)) : old.filter((w) => w.id !== id),
      );
      setConnections((old) => {
        const next = { ...old };
        delete next[id];
        return next;
      });
    } else if (saved) {
      setRows((old) => [...old, saved]);
    }
    setSelected(saved?.id ?? '');
    setError('');
    setFilter('');
  }
  async function setup(existing?: Summary) {
    if (local) {
      configure({ current: existing as Workspace | undefined });
      return;
    }
    setError('');
    try {
      await call('ssh_panel', { open_browser: true });
      setNotice(t('panelOpened'));
    } catch (e) {
      setError(explain(e));
    }
  }
  const activeFilter = showFilter ? filter.toLowerCase() : '';
  const visible = activeFilter
    ? rows.filter((w) => (w.name + ' ' + w.host).toLowerCase().includes(activeFilter))
    : rows;
  return (
    <div class={'app ' + (local ? 'local' : 'embedded')}>
      <header class="top">
        {rows.length > 0 && !compact && (
          <button
            class="icon toggle-side"
            aria-label={t('toggleSidebar')}
            onClick={() => showSide(!sidebar)}
          >
            <PanelLeft size={18} />
          </button>
        )}
        <button
          class="brand"
          aria-label={t('home')}
          onClick={() => {
            if (!bound) setSelected('');
          }}
        >
          <Logo />
          <span>ssh-kit</span>
        </button>
        <div class="inline right">
          <button
            class="icon"
            aria-label={colorTheme === 'dark' ? t('switchThemeLight') : t('switchThemeDark')}
            title={colorTheme === 'dark' ? t('switchThemeLight') : t('switchThemeDark')}
            onClick={() => setColorTheme(switchTheme())}
          >
            {colorTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button
            class="icon locale"
            aria-label={locale === 'en' ? '切换为中文' : 'Switch to English'}
            onClick={() => setLocale(switchLanguage())}
          >
            {locale === 'en' ? '中文' : 'EN'}
          </button>
          <button
            class="icon"
            aria-label={t('refreshWorkspaces')}
            title={t('refreshWorkspaces')}
            onClick={reload}
          >
            <RefreshCw size={15} />
          </button>
          {rows.length > 0 && !showSidebar && !bound && (
            <button class="primary compact-add" onClick={() => setup()}>
              <Plus size={14} />
              {t('addWorkspace')}
            </button>
          )}
        </div>
      </header>
      {error && <ErrorLine message={error} />}
      {notice && (
        <div class="notice">
          {notice}
          <button class="link" onClick={reload}>
            {t('refresh')}
          </button>
        </div>
      )}
      {loading ? (
        <Loading />
      ) : !rows.length ? (
        <FirstSteps setup={() => setup()} />
      ) : (
        <div class="layout">
          {showSidebar && (
            <aside class="sidebar">
              <div class="side-label">
                <span>{t('workspaces')}</span>
                <em class="count">{rows.length}</em>
                {!bound && (
                  <button
                    class="icon tiny side-add"
                    aria-label={t('addWorkspace')}
                    title={t('addWorkspace')}
                    onClick={() => setup()}
                  >
                    <Plus size={15} />
                  </button>
                )}
              </div>
              {showFilter && (
                <div class="filter side-filter">
                  <Search size={14} />
                  <input
                    aria-label={t('filterWorkspaces')}
                    value={filter}
                    onInput={(e) => setFilter(e.currentTarget.value)}
                    placeholder={t('nameOrHost')}
                  />
                </div>
              )}
              <div class="list">
                {visible.map((row) => (
                  <button
                    key={row.id}
                    class={row.id === selected ? 'selected' : ''}
                    onClick={() => setSelected(row.id)}
                  >
                    <i
                      class={
                        connections[row.id] === undefined
                          ? 'dot'
                          : connections[row.id]
                            ? 'dot ok'
                            : 'dot bad'
                      }
                    />
                    <span class="ws-meta">
                      <strong>{row.name}</strong>
                      <small>{row.host}</small>
                    </span>
                    <span class={'mode-pip ' + row.mode} title={row.mode}>
                      {row.mode === 'read' ? 'R' : row.mode === 'edit' ? 'W' : '$'}
                    </span>
                  </button>
                ))}
              </div>
              <div class="side-foot">
                <KeyRound size={13} />
                OpenSSH<span>v{version}</span>
              </div>
            </aside>
          )}
          {current ? (
            <Project
              key={current.id}
              w={current}
              bound={bound}
              status={connections[current.id]}
              online={(ok) => setConnections((prev) => ({ ...prev, [current.id]: ok }))}
              edit={() => setup(current)}
              showProject={current.id === newProject}
              saveFolder={(root) => configure({ fromFolder: { ...current, root } })}
            />
          ) : (
            <main class="overview">
              <h1>{t('selectWorkspace')}</h1>
              <p>{t('selectHint')}</p>
              <div class="cards">
                {rows.map((row) => (
                  <button key={row.id} onClick={() => setSelected(row.id)}>
                    <div class="host-icon">
                      <Folder size={19} />
                    </div>
                    <div class="name">
                      <strong>{row.name}</strong>
                      <small>
                        {row.host} · {row.root}
                      </small>
                    </div>
                    <Access mode={row.mode} />
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            </main>
          )}
        </div>
      )}
      {config !== undefined && <Setup {...config} close={() => configure(undefined)} done={finish} />}
    </div>
  );
}

const root = document.getElementById('root')!;
render(<Loading label={t('init')} />, root);
connect()
  .then(() => render(<Main />, root))
  .catch((error) =>
    render(
      <div class="blank">
        <CircleAlert size={24} />
        <p>{explain(error)}</p>
      </div>,
      root,
    ),
  );
