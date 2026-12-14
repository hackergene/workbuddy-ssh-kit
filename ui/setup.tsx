import { t } from './i18n.js';
import { useEffect, useState } from 'preact/hooks';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Fingerprint,
  Folder,
  FolderInput,
  House,
  KeyRound,
  LoaderCircle,
  Trash2,
} from 'lucide-preact';
import type { Probe, Target, Workspace, Mode } from '../src/model.js';
import { call, ApiError, explain } from './bridge.js';
import { ErrorLine, join, Modal, parent, permissions } from './common.js';

export interface SetupSource {
  current?: Workspace;
  fromFolder?: Target & { root: string };
}

interface SetupProps extends SetupSource {
  close: () => void;
  done: (saved?: Workspace) => void;
}

export function Setup({ current, fromFolder, close, done }: SetupProps) {
  // Reuse connection fields only. A child workspace needs its own ID,
  // label, permissions and explicit user confirmation.
  const source = current ?? fromFolder;
  const [host, setHost] = useState(source?.host ?? '');
  const [user, setUser] = useState(source?.user ?? '');
  const [port, setPort] = useState(source?.port?.toString() ?? '');
  const [identity, setIdentity] = useState(source?.identity ?? '');
  const [name, setName] = useState(current?.name ?? '');
  const [customName, setCustomName] = useState(!!current);
  const [mode, setMode] = useState<Mode>(current?.mode ?? 'read');
  const [path, setPath] = useState(source?.root ?? '~');
  const [advanced, setAdvanced] = useState(!!(user || port || identity));
  const [probe, setProbe] = useState<Probe>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<{ pin: string; path: string }>();
  const [aliases, setAliases] = useState<string[]>();
  const [deleting, setDeleting] = useState(false);

  const target = (): Target => ({
    host: host.trim(),
    user: user.trim() || undefined,
    port: port ? Number(port) : undefined,
    identity: identity.trim() || undefined,
  });
  async function browse(folder: string, trust?: string) {
    if (pending) return;
    setPending(t('busyConnect'));
    setError('');
    setChallenge(undefined);
    try {
      const result = await call<Probe>('admin_browse', { target: target(), root: folder || '~', trust });
      setProbe(result);
      setPath(result.root);
      if (!customName || !name.trim()) {
        const suggestion = host.trim() + ' · ' + (result.root.split('/').at(-1) || '/');
        setName(suggestion.slice(0, 64).toWellFormed().trim());
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VERIFY_KEY')
        setChallenge({ pin: err.message, path: folder });
      else setError(explain(err));
    } finally {
      setPending('');
    }
  }
  useEffect(() => {
    if (fromFolder) void browse(fromFolder.root);
  }, []);
  async function loadAliases() {
    if (aliases) {
      setAliases(undefined);
      return;
    }
    setPending(t('busyAliases'));
    setError('');
    try {
      const result = await call<{ aliases: string[] }>('admin_aliases');
      setAliases(result.aliases);
    } catch (err) {
      setError(explain(err));
    } finally {
      setPending('');
    }
  }
  async function submit() {
    if (pending || !probe || !name.trim() || path !== probe.root) return;
    setPending(t('busySave'));
    setError('');
    try {
      const result = await call<{ workspace: Workspace }>('admin_save', {
        workspace: { ...target(), root: probe.root, name: name.trim(), mode },
        previousId: current?.id,
      });
      done(result.workspace);
    } catch (err) {
      setError(explain(err));
    } finally {
      setPending('');
    }
  }
  async function remove() {
    if (!current || pending) return;
    setPending(t('busyRemove'));
    setError('');
    try {
      await call('admin_remove', { workspace: current.id });
      done();
    } catch (err) {
      setError(explain(err));
    } finally {
      setPending('');
    }
  }

  const busy = !!pending;
  const step = deleting
    ? t('removeWorkspace')
    : challenge
      ? t('verifyHost')
      : probe
        ? t('chooseFolder')
        : current
          ? t('editWorkspace')
          : t('addWorkspace');
  return (
    <Modal
      title={step}
      close={() => {
        if (!busy) close();
      }}
    >
      {current && !challenge && (
        <div class="binding-warning" role="note">
          {t('copyRotate', 'ssh-kit-projects/' + current.id)}
        </div>
      )}
      {deleting ? (
        <div class="form">
          <p>{t('removeQuestion', current?.name)}</p>
          <ErrorLine message={error} />
          <div class="actions">
            <button disabled={busy} onClick={() => setDeleting(false)}>
              {t('cancel')}
            </button>
            <button class="danger" onClick={remove} disabled={busy}>
              {t('confirmRemove')}
            </button>
          </div>
        </div>
      ) : challenge ? (
        <div class="form">
          <div class="key">
            <Fingerprint size={26} />
            <div>
              <strong>
                {user.trim() && user.trim() + '@'}
                {host.trim()}
                {port && ' · ' + port}
              </strong>
              <code>{challenge.pin}</code>
            </div>
          </div>
          <p>{t('verifyHint')}</p>
          <div class="actions">
            <button onClick={() => setChallenge(undefined)}>{t('back')}</button>
            <button class="primary" onClick={() => browse(challenge.path, challenge.pin)}>
              {t('verifyContinue')}
            </button>
          </div>
        </div>
      ) : !probe ? (
        <form
          class="form"
          onSubmit={(e) => {
            e.preventDefault();
            void browse(path);
          }}
        >
          <div class="field">
            <div class="split">
              <label for="ssh-host">{t('sshHost')}</label>
              <button type="button" class="link" disabled={busy} onClick={loadAliases}>
                <FolderInput size={15} />
                {t('importAliases')}
              </button>
            </div>
            <input
              id="ssh-host"
              required
              disabled={busy}
              placeholder={t('hostHint')}
              value={host}
              onInput={(e) => setHost(e.currentTarget.value)}
              spellcheck={false}
              autoFocus
            />
            {aliases && (
              <div class="aliases">
                {aliases.length ? (
                  aliases.map((alias) => (
                    <button
                      key={alias}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setHost(alias);
                        setAliases(undefined);
                        setUser('');
                        setPort('');
                        setIdentity('');
                        setAdvanced(false);
                      }}
                    >
                      {alias}
                    </button>
                  ))
                ) : (
                  <span>{t('noAliases')}</span>
                )}
              </div>
            )}
            <small>{t('authHint')}</small>
          </div>
          <button
            type="button"
            class="link muted advanced"
            aria-expanded={advanced}
            disabled={busy}
            onClick={() => setAdvanced(!advanced)}
          >
            {advanced ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            {t('advanced')}
          </button>
          {advanced && (
            <fieldset disabled={busy}>
              <div class="cols">
                <label>
                  {t('username')}
                  <input
                    value={user}
                    onInput={(e) => setUser(e.currentTarget.value)}
                    placeholder={t('useConfig')}
                    autoComplete="off"
                  />
                </label>
                <label>
                  {t('port')}
                  <input
                    type="number"
                    min="1"
                    max="65535"
                    placeholder={t('portHint')}
                    value={port}
                    onInput={(e) => setPort(e.currentTarget.value)}
                  />
                </label>
              </div>
              <label>
                {t('identity')}
                <input
                  placeholder="~/.ssh/id_ed25519"
                  value={identity}
                  onInput={(e) => setIdentity(e.currentTarget.value)}
                  autoComplete="off"
                  spellcheck={false}
                />
              </label>
            </fieldset>
          )}
          <label>
            {t('startingFolder')}
            <input
              disabled={busy}
              placeholder={t('pathHint')}
              value={path}
              onInput={(e) => setPath(e.currentTarget.value)}
              spellcheck={false}
            />
          </label>
          <div class="note">
            <KeyRound size={16} />
            <span>{t('localSettings')}</span>
          </div>
          <ErrorLine message={error} />
          <div class="actions">
            {current && (
              <button
                type="button"
                class="link red push"
                onClick={() => setDeleting(true)}
                disabled={busy}
              >
                <Trash2 size={15} />
                {t('remove')}
              </button>
            )}
            <button type="button" onClick={close} disabled={busy}>
              {t('cancel')}
            </button>
            <button class="primary" type="submit" disabled={busy || !host.trim()}>
              {busy ? (
                <>
                  <LoaderCircle size={15} class="spin" />
                  {pending}
                </>
              ) : (
                <>
                  {t('connectBrowse')}
                  <ChevronRight size={15} />
                </>
              )}
            </button>
          </div>
        </form>
      ) : (
        <div class="form compact">
          <div class="connected">
            <i class="dot ok" />
            {host}
            <span>{probe.system}</span>
          </div>
          <form
            class="inline"
            onSubmit={(e) => {
              e.preventDefault();
              void browse(path);
            }}
          >
            <button
              type="button"
              class="icon"
              aria-label={t('homeFolder')}
              disabled={busy}
              onClick={() => browse('~')}
            >
              <House size={17} />
            </button>
            <button
              type="button"
              class="icon"
              aria-label={t('parentFolder')}
              disabled={busy || probe.root === '/'}
              onClick={() => browse(parent(probe.root))}
            >
              <ArrowUp size={17} />
            </button>
            <input
              aria-label={t('remotePath')}
              value={path}
              onInput={(e) => setPath(e.currentTarget.value)}
              spellcheck={false}
              disabled={busy}
            />
            <button type="submit" disabled={busy}>
              {t('go')}
            </button>
          </form>
          <div class="folders">
            {probe.directories.length ? (
              probe.directories.map((dir) => (
                <button key={dir} disabled={busy} onClick={() => browse(join(probe.root, dir))}>
                  <Folder size={16} />
                  <span>{dir}</span>
                  <ChevronRight size={15} />
                </button>
              ))
            ) : (
              <small>{t('emptyFolder')}</small>
            )}
            {probe.truncated && <small>{t('folderLimit')}</small>}
          </div>
          <label>
            {t('workspaceName')}
            <input
              value={name}
              maxLength={64}
              onInput={(e) => {
                setCustomName(!!e.currentTarget.value.trim());
                setName(e.currentTarget.value);
              }}
              disabled={busy}
            />
          </label>
          <fieldset disabled={busy}>
            <legend>{t('access')}</legend>
            <div class="permission-options">
              {(Object.keys(permissions) as Mode[]).map((key) => {
                const item = permissions[key];
                return (
                  <button
                    key={key}
                    type="button"
                    class={'perm-' + key}
                    aria-pressed={mode === key}
                    onClick={() => setMode(key)}
                  >
                    <strong>
                      <item.icon size={15} />
                      {item.label}
                    </strong>
                    <small>{item.detail}</small>
                  </button>
                );
              })}
            </div>
          </fieldset>
          {mode === 'shell' && <div class="warning">{t('shellWarning')}</div>}
          {mode !== 'read' && (probe.home === probe.root || probe.root === '/') && (
            <div class="warning">{t('broadRoot')}</div>
          )}
          <ErrorLine message={error} />
          <div class="actions">
            <button
              class="link push"
              disabled={busy}
              onClick={() => {
                setProbe(undefined);
                setError('');
              }}
            >
              <ArrowLeft size={15} />
              {t('changeHost')}
            </button>
            <button
              class="primary"
              onClick={submit}
              disabled={busy || !name.trim() || path !== probe.root}
            >
              {busy ? (
                <>
                  <LoaderCircle class="spin" size={15} />
                  {pending}
                </>
              ) : (
                <>
                  <Check size={15} />
                  {t('useFolder')}
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
