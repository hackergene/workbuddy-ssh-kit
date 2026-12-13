import { t, language, switchLanguage } from './i18n.js';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  ChevronRight,
  CircleAlert,
  Folder,
  FolderOpen,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  SquareTerminal,
} from 'lucide-preact';
import { call, connect, explain, local, version } from './bridge.js';
import { Access, ErrorLine, Loading } from './common.js';
import { Setup } from './setup.js';
import { Files, SearchView } from './files.js';
import { Commands } from './jobs.js';
import type { Workspace, Summary } from '../src/model.js';
import './style.css';

function Logo() {
  return (
    <svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true" fill="none">
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#106352" />
      <path
        d="M17 21l12 11-12 11M34 43h13"
        stroke="white"
        stroke-width="5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="46" cy="19" r="4" fill="#a2f1bc" />
    </svg>
  );
}
function FirstSteps({ setup }: { setup: () => void }) {
  return (
    <section class="welcome">
      <div class="visual" aria-hidden="true">
        <div>
          <SquareTerminal size={28} />
        </div>
        <span />
        <div>
          <Server size={31} />
        </div>
      </div>
      <h1>{t('welcome')}</h1>
      <p>{t('welcomeIntro')}</p>
      <button class="primary" onClick={setup}>
        <Plus size={17} />
        {local ? t('addWorkspace') : t('openPanel')}
      </button>
      <div class="footnote">
        <ShieldCheck size={15} />
        {t('welcomeHint')}
      </div>
    </section>
  );
}

function tabs() {
  return [
    ['files', t('files'), FolderOpen],
    ['search', t('search'), Search],
    ['commands', t('commands'), SquareTerminal],
  ] as const;
}
function Project({
  w,
  edit,
  status,
  online,
}: {
  w: Summary;
  edit: () => void;
  status?: boolean;
  online: (ok: boolean) => void;
}) {
  const [tab, choose] = useState('files');
  const [folder, go] = useState('.');
  return (
    <main class="workspace">
      <header class="workspace-title">
        <div class="host-icon">
          <Server size={22} />
        </div>
        <div class="name">
          <h1>
            {w.name}
            <Access mode={w.mode} />
          </h1>
          <div class="hostpath" title={w.host + ' · ' + w.root}>
            {w.host}
            <ChevronRight size={13} />
            {w.root}
          </div>
        </div>
        <div class="status">
          {status === undefined ? (
            <>
              <LoaderCircle class="spin" size={14} />
              {t('connecting')}
            </>
          ) : (
            <>
              <i class={status ? 'dot ok' : 'dot bad'} />
              {status ? t('connected') : t('readFailed')}
            </>
          )}
        </div>
        <button
          class="icon"
          onClick={edit}
          aria-label={t('editWorkspace')}
          title={local ? t('editWorkspace') : t('manageInBrowser')}
        >
          <Settings2 size={18} />
        </button>
      </header>
      <nav class="tabs">
        {tabs().map(([id, label, Icon]) => (
          <button
            key={id}
            class={id === tab ? 'current' : ''}
            aria-pressed={id === tab}
            onClick={() => choose(id)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </nav>
      {tab === 'files' ? (
        <Files w={w} folder={folder} go={go} online={online} />
      ) : tab === 'search' ? (
        <SearchView w={w} folder={folder} />
      ) : w.mode === 'shell' ? (
        <Commands w={w} folder={folder} />
      ) : (
        <div class="restricted">
          <LockKeyhole size={28} />
          <h2>{t('noShell')}</h2>
          <p>{t('noShellHelp')}</p>
          <button onClick={edit}>
            <Pencil size={14} />
            {t('managePermissions')}
          </button>
        </div>
      )}
    </main>
  );
}

function Main() {
  const [locale, setLocale] = useState(language);
  const [rows, setRows] = useState<Summary[]>([]);
  const [selected, setSelected] = useState('');
  const [connections, setConnections] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [config, configure] = useState<Workspace | null | undefined>();
  const [sidebar, showSide] = useState(true);
  const [filter, setFilter] = useState('');
  const current = rows.find((row) => row.id === selected);
  async function reload() {
    setError('');
    setNotice('');
    try {
      const info = await call<{ workspaces: Summary[] }>(local ? 'admin_info' : 'list_workspaces');
      setRows(info.workspaces);
      if (!info.workspaces.some((w) => w.id === selected)) setSelected('');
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
    if (config?.id) {
      setRows((old) =>
        saved ? old.map((w) => (w.id === config.id ? saved : w)) : old.filter((w) => w.id !== config.id),
      );
      setConnections((old) => {
        const next = { ...old };
        delete next[config.id];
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
      configure((existing as Workspace | undefined) ?? null);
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
  const visible = rows.filter((w) =>
    (w.name + ' ' + w.host).toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <div class={'app ' + (local ? 'local' : 'embedded')}>
      <header class="top">
        {rows.length > 0 && (
          <button
            class="icon toggle-side"
            aria-label={t('toggleSidebar')}
            onClick={() => showSide(!sidebar)}
          >
            <PanelLeft size={18} />
          </button>
        )}
        <button class="brand" aria-label={t('home')} onClick={() => setSelected('')}>
          <Logo />
          ssh-kit
        </button>
        <span class="top-label">{t('remoteWorkspaces')}</span>
        <div class="inline right">
          <button
            class="link locale"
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
            <RefreshCw size={16} />
          </button>
          {rows.length > 0 && (
            <button class="primary" onClick={() => setup()}>
              <Plus size={16} />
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
          {sidebar && (
            <aside class="sidebar">
              <div class="side-label">
                {t('workspaces')}
                <span>{rows.length}</span>
              </div>
              {rows.length > 5 && (
                <div class="filter">
                  <Search size={15} />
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
                    <Server size={17} />
                    <span>
                      <strong>{row.name}</strong>
                      <small>{row.host}</small>
                    </span>
                    <i
                      class={
                        connections[row.id] === undefined
                          ? 'dot'
                          : connections[row.id]
                            ? 'dot ok'
                            : 'dot bad'
                      }
                    />
                  </button>
                ))}
              </div>
              <div class="side-foot">
                <KeyRound size={14} />
                OpenSSH<span>v{version}</span>
              </div>
            </aside>
          )}
          {current ? (
            <Project
              key={current.id}
              w={current}
              status={connections[current.id]}
              online={(ok) => setConnections((prev) => ({ ...prev, [current.id]: ok }))}
              edit={() => setup(current)}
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
      {config !== undefined && (
        <Setup current={config ?? undefined} close={() => configure(undefined)} done={finish} />
      )}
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
