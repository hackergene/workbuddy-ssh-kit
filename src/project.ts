import { realpathSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { isErrno, KitError } from './errors.js';
import { parse, workspaceId, type Workspace } from './model.js';
import type { WorkspaceStore } from './store.js';
import { directory, hash, readLocal } from './working-files.js';

export const projects = 'ssh-kit-projects';
export const records = 'ssh-kit-records';
export const projectPath = (store: WorkspaceStore, id: string) => join(store.directory, projects, id);
export const recordPath = (store: WorkspaceStore, id: string) => join(store.directory, records, id);

// Keep the binding out of the tree that a remote file or a local editor can modify.
// A reconfigured target, even with a manually reused id, invalidates this binding.
export function binding(workspace: Workspace) {
  return hash(JSON.stringify(workspace));
}
export function checkBinding(store: WorkspaceStore, workspace: Workspace) {
  const id = workspace.id;
  if (
    !directory(store.directory, [projects, id]) ||
    !directory(store.directory, [records, id]) ||
    readLocal(recordPath(store, id), 'binding', 128)?.toString() !== binding(workspace)
  )
    throw new KitError(
      'UNBOUND',
      'Working copy is missing or no longer matches the saved workspace. Reopen its local manager.',
    );
}

export function mismatch() {
  return new KitError(
    'WORKSPACE_MISMATCH',
    'This session is locked to another workspace. Open a new session in the intended working copy.',
  );
}

export type Scope = { id: string; project: boolean };

function projectId(store: WorkspaceStore, path: string) {
  if (!isAbsolute(path)) throw mismatch();
  const managed = (part: string) => part.toLowerCase() === projects;
  const claimed = path.split(sep).some(managed);
  let actual: string;
  try {
    actual = realpathSync.native(path);
  } catch (e) {
    if (isErrno(e, 'ENOENT') && !claimed) return undefined;
    throw mismatch();
  }
  const parts = actual.split(sep);
  const parent = parts.findIndex(managed);
  if (parent === -1) {
    if (claimed) throw mismatch();
    return undefined;
  }
  // Never treat an old copy from a different plugin profile as an unscoped cwd.
  const id = parts[parent + 1];
  if (!id || !workspaceId.safeParse(id).success) throw mismatch();
  const declared = path.split(sep);
  if (claimed && declared[declared.findIndex(managed) + 1]?.toLowerCase() !== id) throw mismatch();
  checkBinding(store, store.get(id));
  if (realpathSync.native(projectPath(store, id)) !== parts.slice(0, parent + 2).join(sep))
    throw mismatch();
  return id;
}

// WorkBuddy passes the task root via CODEBUDDY_PROJECT_DIR and normally starts
// the stdio server in the same directory. An explicit flag can only narrow it.
export function detectScope(
  store: WorkspaceStore,
  requested?: string,
  cwd = process.cwd(),
  project = process.env.CODEBUDDY_PROJECT_DIR,
): Scope | undefined {
  const fromCwd = projectId(store, cwd);
  const fromHost = project ? projectId(store, project) : undefined;
  if (fromCwd && fromHost && fromCwd !== fromHost) throw mismatch();
  const pinned = fromCwd ?? fromHost;
  if (requested !== undefined) {
    const id = parse(workspaceId, requested);
    if (pinned && pinned !== id) throw mismatch();
    store.get(id);
    return { id, project: !!pinned };
  }
  return pinned ? { id: pinned, project: true } : undefined;
}
