import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isErrno, KitError } from './errors.js';
import { filePath, maxTransfer } from './model.js';

import { canCopy } from './copy-path.js';

export const copyPath = filePath.refine(
  canCopy,
  'Choose a visible project file. Hidden paths, links and project instructions are excluded.',
);

export const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const nonce = () => randomBytes(12).toString('hex');
export const unsafe = () =>
  new KitError(
    'UNSAFE_COPY',
    'Check the working copy for links, other file types or invalid local metadata.',
  );
export const stale = () =>
  new KitError('STALE_COPY', 'This version has changed. Refresh the working copy before proceeding.');

function stat(path: string) {
  try {
    return lstatSync(path);
  } catch (e) {
    if (isErrno(e, 'ENOENT')) return undefined;
    throw e;
  }
}

// Always start at the trusted data directory, checking each descendant, including
// those created by the user's editor after a previous operation.
export function directory(root: string, parts: string[], create = false) {
  const start = stat(root);
  if (!start) {
    if (create) throw unsafe();
    return false;
  }
  if (!start.isDirectory()) throw unsafe();
  let path = root;
  for (const name of parts) {
    path = join(path, name);
    if (create && !stat(path)) {
      try {
        mkdirSync(path, { mode: 0o700 });
      } catch (e) {
        if (!isErrno(e, 'EEXIST')) throw e;
      }
    }
    const entry = stat(path);
    if (!entry) return false;
    if (!entry.isDirectory()) throw unsafe();
  }
  return true;
}

// The CLI exits synchronously on SIGINT/SIGTERM, even while waiting for SSH.
// Keep the descriptor open so we never remove a replacement lock by mistake.
export function lockCopy(root: string) {
  const path = join(root, 'sync.lock');
  let fd: number;
  try {
    fd = openSync(path, 'wx', 0o600);
  } catch (e) {
    if (isErrno(e, 'EEXIST'))
      throw new KitError(
        'BUSY',
        'A working copy operation is in progress. Check sync.lock if it persists.',
      );
    throw e;
  }
  const held = fstatSync(fd);
  const release = () => {
    process.off('exit', release);
    try {
      const entry = stat(path);
      if (entry?.ino === held.ino && entry.dev === held.dev) unlinkSync(path);
    } finally {
      closeSync(fd);
    }
  };
  process.once('exit', release);
  return release;
}

export function readLocal(root: string, path: string, limit = maxTransfer) {
  if (!directory(root, path.split('/').slice(0, -1))) return undefined;
  const file = join(root, path);
  const entry = stat(file);
  if (!entry) return undefined;
  if (!entry.isFile() || entry.nlink !== 1) throw unsafe();
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.nlink !== 1 || before.ino !== entry.ino || before.dev !== entry.dev)
      throw unsafe();
    if (before.size > limit) throw new KitError('LIMIT', 'Working copy file exceeds its size limit.');
    const data = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < before.size) {
      const n = readSync(fd, data, offset, before.size - offset, null);
      if (!n) throw stale();
      offset += n;
    }
    const after = fstatSync(fd);
    if (before.size !== after.size || before.ctimeMs !== after.ctimeMs || after.nlink !== 1)
      throw stale();
    return data;
  } finally {
    closeSync(fd);
  }
}

// Write to an adjacent private file. First pulls use an exclusive link rather
// than rename so an editor creating the destination always wins.
export function writeLocal(root: string, path: string, data: Buffer | string, expected?: string) {
  directory(root, path.split('/').slice(0, -1), true);
  const target = join(root, path);
  const temp = join(dirname(target), '.ssh-kit-' + nonce());
  const fd = openSync(temp, 'wx', 0o600);
  try {
    writeFileSync(fd, data, { flush: true });
    if (expected === undefined) {
      try {
        linkSync(temp, target);
      } catch (e) {
        if (isErrno(e, 'EEXIST')) throw stale();
        throw e;
      }
    } else {
      const previous = readLocal(root, path);
      if (!previous || hash(previous) !== expected) throw stale();
      renameSync(temp, target);
    }
  } finally {
    closeSync(fd);
    try {
      unlinkSync(temp);
    } catch (e) {
      if (!isErrno(e, 'ENOENT')) throw e;
    }
  }
}
