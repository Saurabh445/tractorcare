#!/usr/bin/env node
/**
 * Serves a built Flutter web app (apps/<name>/build/web) so it can be opened in a browser during development.
 *
 *   node scripts/serve-web.mjs customer_app 5001
 *   node scripts/serve-web.mjs mechanic_app 5002
 *
 * Unknown paths fall back to index.html (the apps use path URLs, so reloading /bookings/123 must still work).
 * The ports must match CORS_ALLOWED_ORIGINS in .env (localhost:5001 and localhost:5002).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [app, portArg] = process.argv.slice(2);
if (!app || !/^[a-z_]+$/.test(app)) {
  console.error('Usage: node scripts/serve-web.mjs <customer_app|mechanic_app> <port>');
  process.exit(1);
}
const dir = join(root, 'apps', app, 'build', 'web');
if (!existsSync(join(dir, 'index.html'))) {
  console.error(`Nothing built yet. Run:  cd apps/${app} && flutter build web`);
  process.exit(1);
}
const port = Number(portArg ?? 5001);

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
  '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let file = normalize(join(dir, decodeURIComponent(url.pathname)));
  if (file !== dir && !file.startsWith(dir + sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(dir, 'index.html');
  const isIndex = file.endsWith('index.html') || file.endsWith('flutter_service_worker.js');
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': isIndex ? 'no-cache' : 'public, max-age=3600' });
  createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`${app} on http://localhost:${port}`));
