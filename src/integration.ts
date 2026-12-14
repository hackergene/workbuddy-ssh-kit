import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { KitError } from './errors.js';
import type { Workspace } from './model.js';
import { checkBinding, projectPath, projects, recordPath, records } from './project.js';
import { readOptions, rulesMatch } from './project-settings.js';
import { shellQuote } from './ssh.js';
import type { WorkspaceStore } from './store.js';
import { readLocal } from './working-files.js';

const hostBundle = 'com.workbuddy.workbuddy-ai';
const executable = '/WorkBuddy AI.app/Contents/MacOS/Electron';

function runtime(store: WorkspaceStore, config?: string) {
  return {
    command: process.execPath,
    cli: resolve(process.argv[1]!),
    env: { SSH_KIT_DATA_DIR: store.directory, ...(config ? { SSH_KIT_CONFIG: config } : {}) },
  };
}

export function connector(store: WorkspaceStore, config?: string, scope?: string) {
  const { command, cli, env } = runtime(store, config);
  const dedicated = scope === 'project-only';
  const flags = dedicated ? ['--project-only'] : scope ? ['--workspace', scope] : [];
  return {
    mcpServers: {
      [dedicated ? 'ssh-kit-project' : 'ssh-kit']: {
        type: 'stdio',
        command,
        args: [cli, 'serve', ...flags],
        ...(scope ? { env } : {}),
      },
    },
  };
}

// Print an opt-in snippet. Never write a shell startup file. The path test
// deliberately requires the managed root itself rather than an arbitrary cwd.
export function shellInit(store: WorkspaceStore, config?: string) {
  const { command, cli, env } = runtime(store, config);
  const fixed = Object.entries(env)
    .map(([key, value]) => key + '=' + shellQuote(value))
    .join(' ');
  const parent = shellQuote(join(store.directory, projects));
  const markers = shellQuote(join(store.directory, records));
  return [
    '# >>> ssh-kit WorkBuddy zsh >>>',
    '() {',
    '  emulate -L zsh',
    '  [[ -o interactive && -t 0 && -t 1 && -z ${ZSH_EXECUTION_STRING-} ]] || return 0',
    '  [[ ${__CFBundleIdentifier-} == ' +
      shellQuote(hostBundle) +
      ' && -n ${WORKBUDDY_APP_VERSION-} ]] || return 0',
    '  [[ $PWD:h == ' + parent + ' ]] || return 0',
    '  local id=$PWD:t',
    "  [[ $id =~ '^[0-9a-f]{16}$' && -f " + markers + '/"$id"/auto-terminal ]] || return 0',
    '  [[ $(/bin/ps -p "$PPID" -o comm=) == *' + shellQuote(executable) + ' ]] || return 0',
    '  exec /usr/bin/env ' +
      fixed +
      ' ' +
      shellQuote(command) +
      ' ' +
      shellQuote(cli) +
      ' terminal --auto "$id"',
    '}',
    '# <<< ssh-kit WorkBuddy zsh <<<',
  ].join('\n');
}

// exec preserves the terminal's parent. Re-check the actual process and the
// external binding in Node even if a previously generated snippet is stale.
export function requireAutoTerminal(store: WorkspaceStore, workspace: Workspace) {
  checkBinding(store, workspace);
  const options = readOptions(store, workspace);
  const host = spawnSync('/bin/ps', ['-p', String(process.ppid), '-o', 'comm='], {
    encoding: 'utf8',
    timeout: 1500,
  });
  if (
    process.platform !== 'darwin' ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.env.__CFBundleIdentifier !== hostBundle ||
    !process.env.WORKBUDDY_APP_VERSION ||
    host.status !== 0 ||
    !host.stdout.trim().endsWith(executable) ||
    realpathSync.native(process.cwd()) !== realpathSync.native(projectPath(store, workspace.id)) ||
    !options.terminal ||
    !rulesMatch(store, workspace, options.remoteTools) ||
    readLocal(recordPath(store, workspace.id), 'auto-terminal', 128)?.toString() !== workspace.id
  )
    throw new KitError(
      'AUTO_TERMINAL',
      'Open a new WorkBuddy terminal at the opted-in project root, or use the manual SSH command.',
    );
}
