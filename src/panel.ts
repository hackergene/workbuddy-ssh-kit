import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { z } from 'zod';
import { failure, KitError } from './errors.js';
import { parse } from './model.js';
import type { WorkspaceService } from './service.js';

const envelope = z.strictObject({ name: z.string().max(64), args: z.record(z.string(), z.unknown()) });
const limit = 13 * 1024 * 1024;
async function receive(req: IncomingMessage) {
  if (Number(req.headers['content-length']) > limit)
    throw new KitError('LIMIT', 'Panel request too large.');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new KitError('LIMIT', 'Panel request too large.');
    chunks.push(chunk);
  }
  try {
    return parse(envelope, JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch {
    throw new KitError('INVALID_INPUT', 'Invalid panel request.');
  }
}

export async function openBrowser(url: string) {
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url], { shell: false, stdio: 'ignore', detached: true });
  // xdg-open may stay alive for the lifetime of the browser. Catch immediate
  // failures without keeping the connector or the request open indefinitely.
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 1500);
    const failed = () => {
      clearTimeout(timer);
      reject(
        new KitError(
          'NO_BROWSER',
          'No browser available. Run workbuddy-ssh-kit ui --no-open on this machine.',
        ),
      );
    };
    child.once('error', failed);
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else failed();
    });
    child.unref();
  });
}

export async function startPanel(service: WorkspaceService, html: string, idleMs = 30 * 60 * 1000) {
  const secret = randomBytes(32).toString('hex');
  const bearer = Buffer.from('Bearer ' + secret);
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => "'sha256-" + createHash('sha256').update(match[1]!).digest('base64') + "'")
    .join(' ');
  let origin: string;
  let timer: NodeJS.Timeout;
  const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'; script-src ${hashes}; style-src 'unsafe-inline'; img-src data: blob:`,
    );
    if ('http://' + req.headers.host !== origin) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (
      req.method !== 'POST' ||
      req.url !== '/api' ||
      req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json' ||
      auth.length !== bearer.length ||
      !timingSafeEqual(auth, bearer)
    ) {
      res.writeHead(403).end();
      return;
    }
    timer.refresh();
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const { name, args } = await receive(req);
      const result = name.startsWith('admin_')
        ? await service.admin(name, args, controller.signal)
        : await service.execute(name, args, controller.signal);
      res.end(JSON.stringify({ result }));
    } catch (error) {
      res.end(JSON.stringify({ error: failure(error) }));
    }
  });
  server.once('close', () => service.focusPanel());
  server.maxConnections = 24;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new KitError('PANEL', 'Could not start the local panel.');
  origin = 'http://127.0.0.1:' + address.port;
  function close() {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
  timer = setTimeout(close, idleMs);
  timer.unref();
  return { server, url: origin + '/#' + secret, close };
}
