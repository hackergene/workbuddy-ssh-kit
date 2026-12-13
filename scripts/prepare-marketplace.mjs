import { mkdtempSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  archive,
  collect,
  digest,
  hostedServer,
  plugin,
  project,
  release,
  releases,
  stageConnector,
  version,
} from './artifacts.mjs';

// Only fetch a versioned artifact from the repository explicitly named by the
// maintainer. Never claim a name on npm or let npx resolve an unowned package.
export async function prepareMarketplace(owner, destination, request = fetch) {
  if (!owner || !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(owner))
    throw new Error('Usage: npm run prepare:marketplace -- GITHUB_OWNER');
  const tarball = releases[2];
  const url =
    'https://github.com/' + owner + '/' + project + '/releases/download/v' + version + '/' + tarball;
  const built = readFileSync(join(release, tarball));
  const checks = readFileSync(join(release, 'SHA256SUMS'), 'utf8').split('\n');
  if (!checks.includes(digest(built) + '  ' + tarball))
    throw new Error('Local CLI checksum mismatch. Verify the release first.');
  const remote = await request(url, { signal: AbortSignal.timeout(30000) });
  if (!remote.ok || !remote.body || !remote.url.startsWith('https://'))
    throw new Error('Could not fetch ' + url + ' (HTTP ' + remote.status + ').');
  let offset = 0;
  for await (const chunk of remote.body) {
    if (!built.subarray(offset, offset + chunk.length).equals(chunk))
      throw new Error('Published CLI differs from the verified local archive.');
    offset += chunk.length;
  }
  if (offset !== built.length) throw new Error('Incomplete CLI artifact.');
  const folder = mkdtempSync(join(tmpdir(), 'ssh-kit-public-'));
  try {
    stageConnector(folder);
    const mcpServers = { [plugin]: hostedServer(url) };
    writeFileSync(join(folder, 'mcp.json'), JSON.stringify({ mcpServers }, null, 2) + '\n');
    const filename = plugin + '-marketplace-' + version + '.zip';
    const contents = archive(collect(folder));
    writeFileSync(join(destination, filename), contents);
    writeFileSync(join(destination, filename + '.sha256'), digest(contents) + '  ' + filename + '\n');
    return { filename, url };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv.length !== 3) throw new Error('Usage: npm run prepare:marketplace -- GITHUB_OWNER');
  const { filename, url } = await prepareMarketplace(process.argv[2], release);
  console.log('Prepared ' + filename + ' with verified CLI from ' + url + '. No submission was made.');
}
