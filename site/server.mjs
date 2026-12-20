// Tiny zero-dependency static server for claude-code-wrapped.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const ROUTES = { '/': 'index.html', '/s': 's.html', '/s/': 's.html' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200).end('ok'); return; }
  const rel = ROUTES[url.pathname] || url.pathname.replace(/^\/+/, '');
  const file = path.join(DIR, path.normalize(rel));
  if (!file.startsWith(DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
  const ext = path.extname(file);
  const headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  let body = fs.readFileSync(file);
  if (rel === 'wrap.mjs') {
    // the script learns its own home so the share link points back here
    const proto = req.headers['x-forwarded-proto'] || 'http';
    body = Buffer.from(body.toString('utf8').replace("'__SITE__'", JSON.stringify(`${proto}://${req.headers.host}`)));
    headers['cache-control'] = 'no-cache';
  } else headers['cache-control'] = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
  res.writeHead(200, headers).end(body);
}).listen(process.env.PORT || 3000, () => console.log('claude-code-wrapped on', process.env.PORT || 3000));
