import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const plugin = 'ssh-kit';
export const project = 'workbuddy-ssh-kit';
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
export const { version } = pkg;
export const release = join(root, 'release');
export const releases = [
  `${plugin}-${version}.zip`,
  `${plugin}-connector-${version}.zip`,
  `${project}-${version}.tgz`,
  `${project}-${version}-source.zip`,
];
export const digest = (content) => createHash('sha256').update(content).digest('hex');
const included = ['LICENSE', 'SECURITY.md'];
const bundle = ['dist/cli.cjs', 'dist/remote.py', 'dist/panel.html', 'dist/THIRD_PARTY_NOTICES.txt'];
const skill = 'skills/ssh-kit/SKILL.md';

export function collect(dir, prefix = '') {
  const result = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath, entry.name);
    result[prefix + relative(dir, source).split(sep).join('/')] = source;
  }
  return result;
}

export function sourceFiles() {
  // Allowlist repository content so credentials, logs, local configs and build
  // artifacts do not end up in a release produced outside of a git checkout.
  const files = {};
  const topLevel = [
    '.gitignore',
    '.prettierrc.json',
    '.prettierignore',
    '.gitattributes',
    ...included,
    'README.md',
    'README.en.md',
    'CHANGELOG.md',
    'CODE_OF_CONDUCT.md',
    'CONTRIBUTING.md',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'ruff.toml',
  ];
  for (const name of topLevel) files[project + '/' + name] = join(root, name);
  const folders = {
    '.github': /^(workflows|ISSUE_TEMPLATE)\/[\w.-]+\.yml$|^pull_request_template\.md$/,
    docs: /^([\w.-]+\.md|images\/(setup|workspace|workspace-en|welcome|mobile|project|project-settings)\.png)$/,
    marketplace: /^(CLI\.md|mcp\.json|connector-meta\.json)$/,
    scripts: /^[\w-]+\.mjs$/,
    src: /^[\w-]+\.(?:ts|py)$/,
    test: /^[\w.-]+\.ts$/,
    ui: /^[\w-]+\.(?:tsx?|css)$/,
    [plugin]:
      /^(\.codebuddy-plugin\/plugin\.json|README\.md|ai\.workbuddy\/assets\/icon\.svg|skills\/ssh-kit\/SKILL\.md|mcp\.json)$/,
  };
  for (const [folder, pattern] of Object.entries(folders)) {
    for (const [path, input] of Object.entries(collect(join(root, folder)))) {
      if (pattern.test(path)) files[project + '/' + folder + '/' + path] = input;
    }
  }
  return files;
}

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(root, from), to);
}

export function stagePlugin(destination) {
  const pluginFiles = [
    '.codebuddy-plugin/plugin.json',
    'mcp.json',
    'ai.workbuddy/assets/icon.svg',
    skill,
    'README.md',
  ];
  for (const path of pluginFiles) copy(join(plugin, path), join(destination, path));
  copy('scripts/workbuddy.mjs', join(destination, 'workbuddy.mjs'));
  // WorkBuddy's local marketplace uses the nested manifest. Portable Agent
  // Plugins clients discover the same, byte-identical metadata at the root.
  copy(join(plugin, '.codebuddy-plugin/plugin.json'), join(destination, 'plugin.json'));
  for (const path of [...included, ...bundle]) copy(path, join(destination, path));
}

export function stageConnector(destination) {
  for (const path of ['connector-meta.json', 'mcp.json'])
    copy(join('marketplace', path), join(destination, path));
  copy(join(plugin, skill), join(destination, skill));
  copy(join(plugin, 'ai.workbuddy/assets/icon.svg'), join(destination, 'icon.svg'));
}

export function stageCli(destination) {
  for (const file of [...bundle, ...included]) copy(file, join(destination, file));
  copy('marketplace/CLI.md', join(destination, 'README.md'));
  writeFileSync(
    join(destination, 'package.json'),
    JSON.stringify(
      {
        name: project,
        version,
        repository: pkg.repository,
        homepage: pkg.homepage,
        bugs: pkg.bugs,
        description: 'SSH remote workspaces for WorkBuddy AI',
        license: 'MIT',
        bin: { [project]: 'dist/cli.cjs' },
        files: ['dist', 'SECURITY.md', 'README.md', 'LICENSE'],
        engines: { node: '>=22.14' },
        os: ['darwin', 'linux'],
      },
      null,
      2,
    ) + '\n',
  );
}

export function archive(entries) {
  const sorted = {};
  for (const key of Object.keys(entries).sort()) {
    if (!existsSync(entries[key])) throw new Error('Missing ' + key);
    sorted[key] = [
      readFileSync(entries[key]),
      { os: 3, attrs: (key.endsWith('.cjs') ? 0o100755 : 0o100644) << 16 },
    ];
  }
  return zipSync(sorted, { mtime: new Date(2000, 0, 1), level: 9 });
}

// Use an immutable release version, with no registry lookup by package name.
// The pre-submission step verifies the hosted bytes against the local build.
export function hostedServer(tarball) {
  return {
    type: 'stdio',
    command: 'npx',
    args: ['--yes', '--ignore-scripts', '--package=' + tarball, project, 'serve'],
    runtime: { type: 'node', version: '>=22.14.0' },
  };
}
