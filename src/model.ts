import { isIP } from 'node:net';
import { z } from 'zod';
import { KitError } from './errors.js';

export const modes = ['read', 'edit', 'shell'] as const;
export const modeSchema = z.enum(modes);
const clean = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\u0000-\u001f\u007f]+$/u);

export const targetSchema = z.strictObject({
  host: z
    .string()
    .max(253)
    .refine(
      (s) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(s) || isIP(s) === 6,
      'Use a host name, SSH alias or IP address. Supply user and port separately.',
    ),
  user: z
    .string()
    .regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/)
    .optional(),
  port: z.number().int().min(1).max(65535).optional(),
  identity: clean
    .refine((s) => /^(?:~?\/)/.test(s) && !s.includes('%'), 'Use an absolute path or ~/.ssh/…')
    .optional(),
});
export const remoteRoot = clean.refine(
  (value) => value === '~' || value.startsWith('~/') || value.startsWith('/'),
  'The remote folder must be absolute or start with ~/ .',
);
export const workspaceId = z
  .string()
  .regex(/^[a-f0-9]{16}$/)
  .describe('Opaque id from list_workspaces.');
export const workspaceDraft = targetSchema.extend({
  name: clean.max(64).refine((s) => s.trim() === s, 'Trim the workspace name.'),
  root: remoteRoot,
  mode: modeSchema.default('read'),
});
export const workspaceSchema = workspaceDraft.extend({
  id: workspaceId,
  root: clean.startsWith('/'),
  mode: modeSchema,
});
export const relativePath = clean.refine(
  (s) => !s.startsWith('/') && !s.startsWith('~') && !s.split('/').includes('..'),
  'Use a workspace-relative path without .. or a leading / or ~.',
);
export const filePath = relativePath.refine(
  (s) => !['', '.'].includes(s.split('/').at(-1)!),
  'Expected a file path.',
);
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const expected = z
  .union([z.literal('new'), sha256])
  .describe("Use 'new' for creation or the SHA-256 from read_file for replacement.");
export const fingerprint = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/);
export const maxTransfer = 8 * 1024 * 1024;
export type Target = z.infer<typeof targetSchema>;
export type Workspace = z.infer<typeof workspaceSchema>;
export type WorkspaceDraft = z.infer<typeof workspaceDraft>;
export type Mode = Workspace['mode'];
export type Summary = Pick<Workspace, 'id' | 'name' | 'host' | 'root' | 'mode'>;

export function summary({ id, name, host, root, mode }: Workspace): Summary {
  return { id, name, host, root, mode };
}

export function requireMode(workspace: Workspace, required: Mode) {
  if (modes.indexOf(workspace.mode) < modes.indexOf(required)) {
    throw new KitError(
      'PERMISSION',
      `Workspace is in ${workspace.mode} mode. This operation requires ${required} access. Only the user can change it in the local panel.`,
    );
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0]!;
    throw new KitError(
      'INVALID_INPUT',
      [first.path.join('.'), first.message].filter(Boolean).join(' — '),
    );
  }
  return result.data;
}

export type { FileEntry, Listing, Match, Probe, SearchResult, TextPage } from './results.js';
export type CommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  truncated: boolean;
  timedOut: boolean;
};
