import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plugin, stagePlugin } from './artifacts.mjs';
import { setupWorkBuddy } from './workbuddy.mjs';

const folder = mkdtempSync(join(tmpdir(), 'ssh-kit-register-'));
try {
  const target = join(folder, plugin);
  stagePlugin(target);
  setupWorkBuddy(target, process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
