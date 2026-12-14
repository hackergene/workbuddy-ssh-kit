// No remote file gets to configure the local host or supply project instructions.
// Hidden directories include .git, .ssh, .workbuddy-ai, .codebuddy and .mcp.json.
const reserved = new Set([
  'agents.md',
  'agents.override.md',
  'codebuddy.local.md',
  'workbuddy.local.md',
  'claude.local.md',
  'codebuddy.md',
  'workbuddy.md',
  'claude.md',
  'mcp.json',
  'gemini.md',
]);
const encoder = new TextEncoder();
export function canCopy(path: string) {
  const parts = path.split('/');
  return (
    path.length > 0 &&
    !path.startsWith('~') &&
    !/[\u0000-\u001f\u007f]/u.test(path) &&
    path.isWellFormed() &&
    encoder.encode(path).length <= 2048 &&
    parts.length <= 40 &&
    parts.every(
      (part) =>
        !!part &&
        !part.startsWith('.') &&
        part === part.trim() &&
        !part.endsWith('.') &&
        !/[\\:\p{Cf}]/u.test(part) &&
        !reserved.has(part.normalize('NFKC').toLowerCase()) &&
        encoder.encode(part).length <= 255,
    )
  );
}

// Bulk discovery is deliberately narrower than an explicit, reviewed pull.
// Exclude generated trees and common credentials even under nested directories.
const ignored = new Set([
  'node_modules',
  'vendor',
  '__pycache__',
  'target',
  'dist',
  'build',
  'coverage',
  'venv',
]);
export function canDiscover(path: string) {
  const parts = path.normalize('NFKC').toLowerCase().split('/');
  return (
    canCopy(path) &&
    parts.every(
      (part) =>
        !ignored.has(part) &&
        !part.startsWith('.') &&
        !part.startsWith('~') &&
        !/^(?:id_(?:rsa|ecdsa|dsa|ed25519)(?:\.pub)?|authorized_keys|known_hosts|credentials(?:\.\w+)?|secrets?(?:\.\w+)?)$|\.(?:key|pem|p12|pfx|jks|keystore)$/i.test(
          part,
        ),
    )
  );
}
