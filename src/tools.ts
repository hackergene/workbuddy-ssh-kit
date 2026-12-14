import { z } from 'zod';
import {
  expected,
  filePath,
  maxTransfer,
  relativePath,
  sha256,
  workspaceId,
  type Mode,
} from './model.js';

interface Definition {
  title: string;
  description: string;
  schema: z.ZodObject;
  access?: Mode;
  writes?: boolean;
  appOnly?: boolean;
}

const scope = { workspace: workspaceId };
const folder = { path: relativePath.default('.').describe('Directory relative to the workspace root.') };
const file = { ...scope, path: filePath };
const search = {
  ...scope,
  ...folder,
  glob: z
    .string()
    .min(1)
    .max(256)
    .default('*')
    .describe('Match basenames or relative paths using shell-style wildcards.'),
  limit: z.int().min(1).max(200).default(50),
};
const cmd = {
  ...scope,
  ...folder,
  command: z
    .string()
    .min(1)
    .max(32768)
    .regex(/^[^\0]+$/)
    .describe('Remote /bin/sh command. Never include passwords or tokens.'),
};
const job = { ...scope, job: z.string().regex(/^[a-f0-9]{16}$/) };
const content = z
  .string()
  .max(1024 * 1024)
  .refine((s) => !s.includes('\0') && s.isWellFormed(), 'Expected valid UTF-8 text without NUL.');

export const tools = {
  ssh_panel: {
    title: 'ssh-kit · 工作区面板',
    description:
      'Show the SSH workspace panel. Set open_browser=true only on user request to open local setup, manage hosts, or use a client without MCP Apps. Never returns the local session credential.',
    schema: z.strictObject({ open_browser: z.boolean().default(false) }),
    writes: true,
  },
  list_workspaces: {
    title: '列出远程工作区',
    description:
      'List SSH workspaces, their opaque ids, roots and access levels without connecting. In a managed working copy require bound:true and the single matching id. Never infer the target from another session.',
    schema: z.strictObject({}),
  },
  list_files: {
    title: '浏览远程目录',
    description:
      'List one page of files, directories and links. Pass next as offset to continue. Relative paths only. Links cannot be followed.',
    schema: z.strictObject({
      ...scope,
      ...folder,
      offset: z.int().min(0).max(50000).default(0),
      limit: z.int().min(1).max(300).default(100),
    }),
    access: 'read',
  },
  read_file: {
    title: '读取远程文件',
    description:
      'Read a UTF-8 page and SHA-256 of the whole remote file. Line numbers start at 1. Use next as start for more. Limit 8 MiB per file.',
    schema: z.strictObject({
      ...file,
      start: z.int().min(1).default(1),
      lines: z.int().min(1).max(10000).default(300),
    }),
    access: 'read',
  },
  find_files: {
    title: '查找远程文件',
    description:
      'Find regular files recursively with a glob such as *.ts or src/*.py. Skips .git, node_modules, .venv and __pycache__.',
    schema: z.strictObject(search),
    access: 'read',
  },
  search_files: {
    title: '搜索远程文本',
    description:
      'Search UTF-8 files for literal text. Returns relative paths, 1-based line numbers and bounded snippets. Binary files and files above 2 MiB are skipped.',
    schema: z.strictObject({
      ...search,
      query: z.string().min(1).max(1024),
      caseSensitive: z.boolean().default(false),
    }),
    access: 'read',
  },
  write_file: {
    title: '写入远程文件',
    description:
      "Create or atomically replace an entire UTF-8 file. Use expected='new' for creation, or the SHA-256 returned by read_file. Never overwrite a partial read. Requires edit or shell access.",
    schema: z.strictObject({ ...file, content, expected }),
    access: 'edit',
    writes: true,
  },
  edit_file: {
    title: '替换远程文本',
    description:
      'Atomically replace exact text after checking the SHA-256 from read_file. The match must be unique unless all=true. Requires edit or shell access.',
    schema: z.strictObject({
      ...file,
      expected: sha256,
      oldText: z.string().min(1).max(262144),
      newText: content,
      all: z.boolean().default(false),
    }),
    access: 'edit',
    writes: true,
  },
  make_directory: {
    title: '创建远程目录',
    description:
      'Create one new directory in an existing parent without replacing anything. Requires edit or shell access.',
    schema: z.strictObject(file),
    access: 'edit',
    writes: true,
  },
  upload_file: {
    title: '上传到远程工作区',
    description:
      'Upload bytes selected by the user. Base64 only, 8 MiB maximum. Does not read local paths.',
    schema: z.strictObject({
      ...file,
      base64: z
        .string()
        .max(4 * Math.ceil(maxTransfer / 3))
        .refine((s) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s), 'Invalid base64.'),
      expected,
    }),
    access: 'edit',
    writes: true,
    appOnly: true,
  },
  download_file: {
    title: '下载远程文件',
    description: 'Return base64 for an explicit user download, up to 8 MiB. Does not write local paths.',
    schema: z.strictObject(file),
    access: 'read',
    appOnly: true,
  },
  run_command: {
    title: '执行远程命令',
    description:
      'Run /bin/sh in the selected remote directory with the full rights of the SSH user. Requires shell access. No local fallback. Inspect exitCode and timedOut. Use start_job for longer work.',
    schema: z.strictObject({ ...cmd, timeout: z.int().min(1).max(25).default(15) }),
    access: 'shell',
    writes: true,
  },
  start_job: {
    title: '启动远程任务',
    description:
      'Start a remote shell command in the background of this connector process. Returns a job id immediately. Requires shell access. The job ends on timeout or disconnect.',
    schema: z.strictObject({ ...cmd, timeout: z.int().min(1).max(3600).default(600) }),
    access: 'shell',
    writes: true,
  },
  list_jobs: {
    title: '列出远程任务',
    description: 'List jobs started by this connector process in the specified workspace.',
    schema: z.strictObject(scope),
    access: 'shell',
  },
  job_status: {
    title: '查看任务输出',
    description: 'Get the job state and the latest stdout and stderr. Use the id returned by start_job.',
    schema: z.strictObject(job),
    access: 'shell',
  },
  stop_job: {
    title: '停止远程任务',
    description:
      'Request cancellation of a job owned by this connector and workspace. Check job_status afterwards.',
    schema: z.strictObject(job),
    access: 'shell',
    writes: true,
  },
} satisfies Record<string, Definition>;

export type ToolName = keyof typeof tools;
export function definition(name: string): Definition | undefined {
  return Object.hasOwn(tools, name) ? tools[name as ToolName] : undefined;
}
