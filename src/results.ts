import { z } from 'zod';
import { KitError } from './errors.js';
import { maxTransfer, sha256 } from './model.js';

// The remote helper runs on a different machine. Validate its replies before
// exposing them as MCP results, displaying them, or persisting a directory.
const path = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\0-\x1f\x7f]+$/u);
const name = path.refine((s) => s !== '.' && s !== '..' && !s.includes('/'));
const absolute = path.startsWith('/');
const relative = path.refine((s) => !s.startsWith('/') && !s.split('/').includes('..'));
const size = z.int().min(0).max(maxTransfer);
const probe = z.strictObject({
  root: absolute,
  home: absolute,
  system: z.string().max(128),
  directories: z.array(name).max(500),
  truncated: z.boolean(),
});
const entry = z.strictObject({
  name,
  kind: z.enum(['file', 'dir', 'link', 'other']),
  size: z.int().nonnegative(),
  modified: z.int(),
});
const listing = z.strictObject({
  path: relative,
  entries: z.array(entry).max(300),
  next: z.int().positive().nullable(),
});
const page = z.strictObject({
  path: relative,
  content: z.string().max(2 * 256 * 1024),
  sha256,
  bytes: size,
  start: z.int().positive(),
  next: z.int().positive().nullable(),
});
const hit = z.strictObject({
  path: relative,
  line: z.int().positive().optional(),
  text: z.string().max(1000).optional(),
});
const search = z.strictObject({
  matches: z.array(hit).max(200),
  truncated: z.boolean(),
  skipped: z.int().nonnegative(),
});
const write = z.strictObject({ path: relative, bytes: size, sha256, created: z.boolean() });
const download = z.strictObject({
  path: relative,
  base64: z.string().max(4 * Math.ceil(maxTransfer / 3)),
  bytes: size,
  sha256,
});
const snapshot = z.strictObject({
  rows: z
    .array(
      z.union([
        z.strictObject({ path: relative, missing: z.literal(true) }),
        z.strictObject({
          path: relative,
          sha256,
          stamp: z
            .string()
            .max(160)
            .regex(/^[0-9-]+$/),
        }),
        download.extend({
          stamp: z
            .string()
            .max(160)
            .regex(/^[0-9-]+$/),
        }),
      ]),
    )
    .max(200),
  skipped: z.int().nonnegative(),
  truncated: z.boolean(),
});
export type Snapshot = z.infer<typeof snapshot>;
const responses: Record<string, z.ZodType<Record<string, unknown>>> = {
  probe,
  project_snapshot: snapshot,
  list_files: listing,
  read_file: page,
  search_files: search,
  find_files: search,
  make_directory: z.strictObject({ path: relative, created: z.literal(true) }),
  write_file: write,
  edit_file: write,
  upload_file: write,
  download_file: download,
};

export type Probe = z.infer<typeof probe>;
export type FileEntry = z.infer<typeof entry>;
export type Listing = z.infer<typeof listing>;
export type TextPage = z.infer<typeof page>;
export type Match = z.infer<typeof hit>;
export type SearchResult = z.infer<typeof search>;

export function decodeResponse(request: { op: string; path?: unknown }, value: unknown) {
  const schema = Object.hasOwn(responses, request.op) ? responses[request.op] : undefined;
  const result = schema?.safeParse(value);
  if (!result?.success || ('path' in result.data && result.data.path !== request.path)) {
    throw new KitError('PROTOCOL', 'Invalid remote response. Check the remote helper and SSH session.');
  }
  return result.data;
}
