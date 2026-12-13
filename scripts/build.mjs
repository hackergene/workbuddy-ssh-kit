import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, chmodSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const text = (path) => readFileSync(path, 'utf8');
const { version } = JSON.parse(text('package.json'));
const manifest = JSON.parse(text('ssh-kit/.codebuddy-plugin/plugin.json'));
const connector = JSON.parse(text('marketplace/connector-meta.json'));
const skillVersion = text('ssh-kit/skills/ssh-kit/SKILL.md').match(/^version: (\S+)$/m)?.[1];
const lock = JSON.parse(text('package-lock.json'));
if (
  [manifest.version, connector.version, skillVersion, lock.version, lock.packages[''].version].some(
    (v) => v !== version,
  )
)
  throw new Error('Release versions must match');
if (
  !connector.minWorkbuddyVersion ||
  manifest.extensions?.['ai.workbuddy']?.policy?.minWorkbuddyVersion !== connector.minWorkbuddyVersion
)
  throw new Error('Plugin and connector minimum WorkBuddy versions must match');
const common = {
  bundle: true,
  minify: true,
  legalComments: 'none',
  metafile: true,
  define: { VERSION: JSON.stringify(version), 'process.env.NODE_ENV': '"production"' },
};
mkdirSync('dist', { recursive: true });
const server = await build({
  ...common,
  entryPoints: ['src/cli.ts'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'dist/cli.cjs',
  banner: { js: '#!/usr/bin/env node' },
});
chmodSync('dist/cli.cjs', 0o755);
copyFileSync('src/remote.py', 'dist/remote.py');
const app = await build({
  ...common,
  entryPoints: ['ui/main.tsx'],
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  outfile: 'dist/panel.js',
  write: false,
});
const js = app.outputFiles.find((f) => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script');
const css = app.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '';
const icon = Buffer.from(text('ssh-kit/ai.workbuddy/assets/icon.svg')).toString('base64');
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ssh-kit · 远程工作区</title><link rel="icon" href="data:image/svg+xml;base64,${icon}"><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`;
writeFileSync('dist/panel.html', html);

// Include copyright notices for the actual bundled code, not all dev packages.
const licenses = new Map();
for (const meta of [app.metafile, server.metafile]) {
  for (const output of Object.values(meta.outputs))
    for (const [path, usage] of Object.entries(output.inputs)) {
      if (!usage.bytesInOutput || !path.startsWith('node_modules/')) continue;
      const dir = path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)[0];
      if (licenses.has(dir)) continue;
      const pkg = JSON.parse(text(join(dir, 'package.json')));
      const file = [
        'LICENSE',
        'LICENSE.md',
        'LICENSE.txt',
        'License',
        'LICENSE-MIT',
        'license',
        'license.md',
        'LICENSE.MIT',
      ]
        .map((f) => join(dir, f))
        .find((f) => existsSync(f));
      if (!file) throw new Error('Missing license for ' + dir);
      licenses.set(dir, `## ${pkg.name} ${pkg.version} (${pkg.license})\n\n${text(file).trim()}`);
    }
}
writeFileSync('dist/THIRD_PARTY_NOTICES.txt', [...licenses.values()].sort().join('\n\n') + '\n');
console.log(`Built ssh-kit ${version} for Node.js and MCP Apps.`);
