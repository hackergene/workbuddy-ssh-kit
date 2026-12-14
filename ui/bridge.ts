import { t } from './i18n.js';
import { App } from '@modelcontextprotocol/ext-apps';

declare const VERSION: string;
export const version = VERSION;
export const local = window.parent === window;
let token = '';
let app: App | undefined;

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function connect() {
  if (local) {
    token = location.hash.slice(1);
    // Clear the fragment even if browser privacy settings block session storage.
    history.replaceState(null, '', location.pathname);
    try {
      if (token) {
        if (/^[a-f0-9]{64}$/.test(token)) sessionStorage.setItem('ssh-kit-session', token);
      } else token = sessionStorage.getItem('ssh-kit-session') ?? '';
    } catch {
      /* This tab can still use its in-memory credential. */
    }
    if (!/^[a-f0-9]{64}$/.test(token)) throw new ApiError('EXPIRED', t('reopen'));
    return;
  }
  app = new App({ name: 'ssh-kit', version }, {});
  await app.connect();
}

export async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (local) {
    const response = await fetch('/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ name, args }),
      cache: 'no-store',
    });
    if (!response.ok) throw new ApiError('EXPIRED', t('expired'));
    const body = await response.json();
    if (body.error) throw new ApiError(body.error.code, body.error.message);
    return body.result;
  }
  if (!app) throw new ApiError('DISCONNECTED', t('waiting'));
  const result = await app.callServerTool({ name, arguments: args });
  const first = result.content?.[0];
  const value =
    result.structuredContent ?? (first?.type === 'text' ? JSON.parse(first.text) : undefined);
  if (result.isError) throw new ApiError(value?.code ?? 'MCP', value?.message ?? t('mcpError'));
  return value as T;
}

export function explain(error: unknown) {
  if (error instanceof ApiError) {
    const messages: Record<string, string> = {
      CONFLICT: t('conflict'),
      INVALID_PROJECT: t('projectInvalid'),
      CUSTOM_RULES: t('projectRules'),
      PENDING_DRAFT: t('projectDirty'),
      UNSAFE_COPY: t('copyUnsafe'),
      STALE_COPY: t('copyStale'),
      LOCAL_EXISTS: t('copyExists'),
      WORKSPACE_MISMATCH: t('copyMismatch'),
      UNBOUND: t('copyUnbound'),
      HOST_KEY: t('hostKey'),
      HOST_KEY_CHANGED: t('hostKeyChanged'),
      AUTH: t('authFailed'),
      TIMEOUT: t('networkTimeout'),
      HOST: t('noHost'),
      REFUSED: t('refused'),
      PYTHON: t('python'),
      EACCES: t('denied'),
      ENOTDIR: t('notDirectory'),
      ENOENT: t('missing'),
      EEXIST: t('alreadyExists'),
      PERMISSION: t('permission'),
      BINARY: t('binary'),
      FILE_TOO_LARGE: t('copyTooLarge'),
      ENCODING: t('encoding'),
      NOT_FOUND: t('updated'),
      ROOT_CHANGED: t('rootChanged'),
      SSH: t('sshFailed'),
    };
    return messages[error.code] ?? error.message;
  }
  if (error instanceof TypeError) return t('localUnavailable');
  return error instanceof Error ? error.message : t('unknownError');
}
