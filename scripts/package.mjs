import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'fflate';
import {
  archive,
  digest,
  plugin,
  project,
  release,
  stageCli,
  stageConnector,
  stagePlugin,
  collect,
  releases,
  sourceFiles,
} from './artifacts.mjs';

const staging = mkdtempSync(join(tmpdir(), 'ssh-kit-release-'));
try {
  const dir = join(staging, plugin);
  const connector = join(staging, 'connector');
  const cli = join(staging, project);
  stagePlugin(dir);
  stageConnector(connector);
  stageCli(cli);
  mkdirSync(release, { recursive: true });
  const outputs = releases;
  writeFileSync(join(release, outputs[0]), archive(collect(dir, plugin + '/')));
  writeFileSync(join(release, outputs[1]), archive(collect(connector)));
  execFileSync('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', release], {
    cwd: cli,
    stdio: 'pipe',
  });
  // npm uses the Node runtime's zlib, which can change the compressed bytes
  // between Node releases even when the underlying tar stream is identical.
  const tarball = join(release, outputs[2]);
  writeFileSync(tarball, gzipSync(gunzipSync(readFileSync(tarball)), { mtime: 0, level: 9 }));
  writeFileSync(join(release, outputs[3]), archive(sourceFiles()));
  const sums =
    outputs.map((name) => digest(readFileSync(join(release, name))) + '  ' + name).join('\n') + '\n';
  writeFileSync(join(release, 'SHA256SUMS'), sums);
  process.stdout.write(sums);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
