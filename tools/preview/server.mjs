// DEV ONLY: serves the extension folder and injects the chrome.* mock + service worker
// into popup.html / options.html so the UI can be clicked through in a normal browser.
// Run: node tools/preview/server.mjs  → http://localhost:5178/options/options.html
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = Number(process.env.PORT) || 5178;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const INJECT = '<script src="/tools/preview/mock-chrome.js"></script>\n  <script type="module" src="/background/service-worker.js"></script>\n  ';

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = normalize(join(ROOT, path === '/' ? 'options/options.html' : path));
  if (!file.startsWith(normalize(ROOT))) { res.writeHead(403).end(); return; }
  try {
    let body = await readFile(file);
    if (file.endsWith('.html')) body = body.toString().replace('<script type="module"', `${INJECT}<script type="module"`);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`preview on http://localhost:${PORT}/options/options.html`));
