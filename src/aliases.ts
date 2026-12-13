import { globSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { targetSchema } from './model.js';

// This is a picker, not a second OpenSSH configuration interpreter. Never run
// ssh -G to enumerate aliases: user configuration may contain Match exec.
export function discoverAliases(home = homedir()) {
  const root = join(home, '.ssh');
  const names = new Set<string>();
  const visited = new Set<string>();
  let skipped = 0;
  let canonical: string;
  try {
    canonical = realpathSync(root);
  } catch {
    return { aliases: [], skipped };
  }

  function read(path: string, depth: number) {
    if (depth > 12 || visited.size >= 64) {
      skipped++;
      return;
    }
    try {
      const actual = realpathSync(path);
      const rel = relative(canonical, actual);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        skipped++;
        return;
      }
      if (visited.has(actual)) return;
      visited.add(actual);
      const info = statSync(actual);
      if (!info.isFile() || info.size > 512 * 1024) {
        skipped++;
        return;
      }
      for (const line of readFileSync(actual, 'utf8').split(/\r?\n/)) {
        const directive = /^\s*(Host|Include)(?:\s*=\s*|\s+)(.*)$/i.exec(line);
        if (!directive) continue;
        const fields = directive[2]!.match(/"(?:[^"\\]|\\.)*"|[^\s#"]+|#.*/g) ?? [];
        for (const field of fields) {
          if (field.startsWith('#')) break;
          const name = field.replace(/^"|"$/g, '').replace(/\\(["\\])/g, '$1');
          if (directive[1]!.toLowerCase() === 'host') {
            if (names.size < 1000 && targetSchema.safeParse({ host: name }).success) names.add(name);
          } else {
            const pattern = resolve(root, name.startsWith('~/') ? join(home, name.slice(2)) : name);
            const glob = relative(root, pattern);
            if (
              glob.startsWith('..') ||
              isAbsolute(glob) ||
              glob.includes('**') ||
              glob.split('/').length > 12
            ) {
              skipped++;
              continue;
            }
            for (const child of globSync(glob, { cwd: root }).sort().slice(0, 64))
              read(join(root, child), depth + 1);
          }
        }
      }
    } catch {
      if (depth > 0) skipped++;
    }
  }
  read(join(root, 'config'), 0);
  return { aliases: [...names].sort(), skipped };
}
