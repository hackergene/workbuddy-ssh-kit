import { t, language } from './i18n.js';
import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { CircleAlert, LoaderCircle, LockKeyhole, PencilLine, SquareTerminal, X } from 'lucide-preact';
import type { Mode } from '../src/model.js';

export type Theme = 'light' | 'dark';
const themeKey = 'ssh-kit-theme';

function preferredTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* Opaque origin in sandboxed MCP Apps iframe. */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export let theme: Theme = preferredTheme();
document.documentElement.dataset.theme = theme;

export function switchTheme(): Theme {
  theme = theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    /* In-memory only. */
  }
  return theme;
}

export const permissions = {
  read: {
    get label() {
      return t('read');
    },
    icon: LockKeyhole,
    get detail() {
      return t('readDetail');
    },
  },
  edit: {
    get label() {
      return t('editAccess');
    },
    icon: PencilLine,
    get detail() {
      return t('editDetail');
    },
  },
  shell: {
    get label() {
      return t('shell');
    },
    icon: SquareTerminal,
    get detail() {
      return t('shellDetail');
    },
  },
};
export function Access({ mode }: { mode: Mode }) {
  const { label, icon: Icon } = permissions[mode];
  return (
    <span class={'access ' + mode}>
      <Icon size={13} />
      {label}
    </span>
  );
}
export function Loading({ label = t('loading') }: { label?: string }) {
  return (
    <div class="loading" role="status">
      <LoaderCircle size={18} class="spin" />
      {label}
    </div>
  );
}
export function ErrorLine({ message }: { message: string }) {
  return message ? (
    <div class="error" role="alert">
      <CircleAlert size={16} />
      <span>{message}</span>
    </div>
  ) : null;
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ComponentChildren;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      class={wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div class="modal-heading">
        <h2>{title}</h2>
        <button class="icon" aria-label={t('close')} onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function join(folder: string, name: string) {
  return folder === '.' ? name : folder.replace(/\/$/, '') + '/' + name;
}
export function parent(folder: string) {
  return folder.slice(0, Math.max(0, folder.lastIndexOf('/'))) || (folder.startsWith('/') ? '/' : '.');
}
export function bytes(n: number) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
export function timestamp(seconds: number) {
  const d = new Date(seconds * 1000);
  return d
    .toLocaleString(language === 'en' ? 'en-CA' : 'zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    .replaceAll('/', '-');
}
