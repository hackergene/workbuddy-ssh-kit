import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, isAbsolute } from 'node:path';
import { z } from 'zod';
import { isErrno, KitError } from './errors.js';
import { parse, workspaceSchema, type Workspace, type WorkspaceDraft } from './model.js';

const config = z.strictObject({
  version: z.literal(1),
  workspaces: z.array(workspaceSchema).max(200),
});

export function dataDirectory(env = process.env) {
  const dir =
    env.SSH_KIT_DATA_DIR ||
    env.CODEBUDDY_PLUGIN_DATA ||
    env.PLUGIN_DATA ||
    join(homedir(), '.config', 'workbuddy-ssh-kit');
  if (!isAbsolute(dir))
    throw new KitError('CONFIG', 'Use an absolute ssh-kit data directory outside the current project.');
  return resolve(dir);
}

export class WorkspaceStore {
  readonly file: string;
  constructor(readonly directory = dataDirectory()) {
    this.file = join(directory, 'workspaces.json');
  }

  list(): Workspace[] {
    try {
      const stat = lstatSync(this.file);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('Invalid config file');
      const { workspaces } = config.parse(JSON.parse(readFileSync(this.file, 'utf8')));
      if (new Set(workspaces.map((w) => w.id)).size !== workspaces.length)
        throw new Error('Duplicate id');
      return workspaces;
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return [];
      throw new KitError(
        'CONFIG',
        'Cannot read workspaces.json. Check its permissions and format. No changes made.',
      );
    }
  }

  get(id: string) {
    const workspace = this.list().find((w) => w.id === id);
    if (!workspace)
      throw new KitError(
        'NOT_FOUND',
        'Workspace no longer exists or has changed. Call list_workspaces again.',
      );
    return workspace;
  }

  save(draft: WorkspaceDraft, previousId?: string) {
    // Rotate the handle even on edits. A tool call in an older chat must never
    // follow a reused name to a different host, root or permission level.
    const workspace = parse(workspaceSchema, { ...draft, id: randomBytes(8).toString('hex') });
    this.change((rows) => {
      if (rows.some((w) => w.name === workspace.name && w.id !== previousId))
        throw new KitError('CONFLICT', 'Workspace name already in use.');
      if (previousId) {
        const index = rows.findIndex((w) => w.id === previousId);
        if (index === -1) throw new KitError('CONFLICT', 'Workspace changed. Reload before editing.');
        rows[index] = workspace;
      } else {
        rows.push(workspace);
      }
    });
    return workspace;
  }

  remove(id: string) {
    this.change((rows) => {
      const index = rows.findIndex((w) => w.id === id);
      if (index === -1) throw new KitError('NOT_FOUND', 'Workspace not found.');
      rows.splice(index, 1);
    });
  }

  private change(update: (rows: Workspace[]) => void) {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const lock = this.file + '.lock';
    const tmp = this.file + '.' + randomBytes(8).toString('hex');
    try {
      closeSync(openSync(lock, 'wx', 0o600));
    } catch (error) {
      if (isErrno(error, 'EEXIST'))
        throw new KitError(
          'BUSY',
          'Another panel is editing workspaces. Retry or check workspaces.json.lock.',
        );
      throw new KitError('CONFIG', 'Unable to create the workspace lock. Check the data directory.');
    }
    try {
      const rows = this.list();
      update(rows);
      const data = parse(config, { version: 1, workspaces: rows });
      writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
      renameSync(tmp, this.file);
    } finally {
      if (existsSync(tmp)) rmSync(tmp, { force: true });
      rmSync(lock, { force: true });
    }
  }
}
