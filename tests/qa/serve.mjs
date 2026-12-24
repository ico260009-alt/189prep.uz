// Serves a finished build the way Vercel does (vercel.json: rewrites and headers, with the
// Supabase origin swapped for the local one) and passes /api to an Express server.
//   node tests/qa/serve.mjs <port> <apiPort> <distDir>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [port, apiPort, dist] = [Number(process.argv[2]), Number(process.argv[3]), path.resolve(process.argv[4] || 'dist')];
const supa = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const { headers } = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).headers[0];
const HEADERS = Object.fromEntries(headers
  .filter((h) => !['Strict-Transport-Security', 'Content-Security-Policy-Report-Only'].includes(h.key))
  .map((h) => [h.key, h.value.replaceAll('https://*.supabase.co', supa).replaceAll('wss://*.supabase.co', supa.replace('http', 'ws'))]));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain', '.xml': 'text/xml' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/') || url.pathname === '/parse-pdf') {
    const up = http.request({ host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Bad gateway'); });
    req.pipe(up);
    return;
  }
  let file = path.join(dist, path.normalize(decodeURIComponent(url.pathname)));
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(port, '127.0.0.1');
