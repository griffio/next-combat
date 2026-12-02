// Dev server: the game as static files plus POST /commander (the LLM commander) and POST /names (the men's names),
// both in server/commander.js, with the keys read from .env and never sent to the browser.
//   node serve.mjs            http://localhost:8080
//   node serve.mjs --https    https://<lan address>:8443 with a self-signed certificate: an iPad only gets WebGPU
//                             over HTTPS, so this is how the game is opened on one over the LAN
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handlePerfReport } from './server/perf-report.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const reportDirectory = path.join(root, '.perf-reports');
const useHttps = process.argv.includes('--https');
const port = +(process.env.PORT || (useHttps ? 8443 : 8080));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
// never served: dotfiles (.env, .git), the server side, tooling and reference copies
const PRIVATE = new Set(['server', 'worker', 'tools', 'ref', 'node_modules']);
const HIDDEN = /^(package(-lock)?\.json|wrangler\.jsonc|serve\.mjs|.*\.md)$/;

export function loadEnv(file = path.join(root, '.env')) {
  const env = {};
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}
const env = { ...loadEnv(), GATEWAY: process.env.GATEWAY || 'pixel-ops' };

// handler: which of server/commander.js's exports answers the request
async function commander(req, res, handler = 'handleCommander') {
  let mod;
  try { mod = await import('./server/commander.js'); } catch (e) { res.writeHead(503, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'commander not available: ' + String(e.message).slice(0, 120) })); }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 64 * 1024) { res.writeHead(413); return res.end(); } chunks.push(c); }
  const request = new Request('http://local' + req.url, { method: req.method, headers: { 'content-type': req.headers['content-type'] || 'application/json' }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
  const out = await mod[handler](request, env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
}

function handler(req, res) {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  if (p === '/commander' || p === '/names') return commander(req, res, p === '/names' ? 'handleNames' : 'handleCommander').catch((e) => { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message).slice(0, 160) })); });
  if (p === '/perf-report') return handlePerfReport(req, res, reportDirectory).catch(error => {
    console.error('Could not read performance report', error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  if (p.includes('\0')) { res.writeHead(400); return res.end(); }      // fs throws on a NUL in a path, which would take the server down
  if (p.endsWith('/')) p += 'index.html';
  const parts = p.split('/').filter(Boolean);
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root) || parts.some(s => s.startsWith('.')) || PRIVATE.has(parts[0]) || (parts.length === 1 && HIDDEN.test(parts[0]))) { res.writeHead(404); return res.end('not found'); }
  try {
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } catch { res.writeHead(400); res.end(); }
}

const main = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
let server;
if (!main) { /* imported for loadEnv: do not listen */ } else if (useHttps) {
  const dir = path.join(os.tmpdir(), 'next-combat-cert');
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  if (!fs.existsSync(key)) {
    fs.mkdirSync(dir, { recursive: true });
    execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${key}" -out "${cert}" -days 365 -subj "/CN=next-combat.local"`, { stdio: 'ignore' });
  }
  server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler);
} else server = http.createServer(handler);

if (server) server.listen(port, '0.0.0.0', () => {
  const proto = useHttps ? 'https' : 'http';
  console.log(`Next Combat → ${proto}://localhost:${port}`);
  for (const ifs of Object.values(os.networkInterfaces())) for (const i of ifs || [])
    if (i.family === 'IPv4' && !i.internal) console.log(`              ${proto}://${i.address}:${port}${useHttps ? '' : '   (an iPad needs --https for WebGPU)'}`);
});
