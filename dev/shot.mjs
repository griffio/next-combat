// Headless capture of a page through the DevTools protocol (plain --screenshot hangs on WebGPU pages under
// --virtual-time-budget). Prints the page's console output and uncaught errors, then saves a PNG.
//   node dev/shot.mjs <url> <out.png> [--w 1600] [--h 1000] [--wait 1500] [--timeout 40000] [--port 9333]
//                    [--eval '<js run in the page once it is ready>'] [--wait2 ms after the eval] [--touch] [--dpr 2]
// Waits until window.__ready is true (the harness sets it after its first frames), then --wait ms more.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const [url, out] = args;
if (!url || !out) { console.error('usage: node dev/shot.mjs <url> <out.png> [--w W] [--h H] [--wait ms]'); process.exit(2); }
const W = +opt('w', 1600), H = +opt('h', 1000), WAIT = +opt('wait', 1500), TIMEOUT = +opt('timeout', 40000), PORT = +opt('port', 9333);
const EVAL = opt('eval', ''), WAIT2 = +opt('wait2', 800), TOUCH = args.includes('--touch'), DPR = +opt('dpr', 1);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-shot-'));
const chrome = spawn(CHROME, ['--headless=new', '--enable-unsafe-webgpu', '--use-angle=metal', '--hide-scrollbars', '--no-first-run', '--mute-audio',
  `--window-size=${W},${H}`, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const done = (code) => { try { chrome.kill('SIGKILL'); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} process.exit(code); };
setTimeout(() => { console.error('TIMEOUT'); done(3); }, TIMEOUT + 15000);

let target = null;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(150);
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(t => t.type === 'page'); } catch {}
}
if (!target) { console.error('could not reach Chrome'); done(3); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
let errors = 0;
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (p) m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    const t = m.params.type, text = m.params.args.map(a => a.value ?? a.description ?? '').join(' ');
    if (t === 'error' || t === 'warning') errors++;
    console.log(`[console.${t}] ${text}`);
  } else if (m.method === 'Runtime.exceptionThrown') {
    errors++; const d = m.params.exceptionDetails;
    console.log(`[exception] ${d.exception?.description || d.text} @${d.url || ''}:${d.lineNumber}`);
  } else if (m.method === 'Log.entryAdded') {
    const e = m.params.entry; if (e.level === 'error' || e.level === 'warning') errors++;
    console.log(`[log.${e.level}] ${e.text} ${e.url || ''}`);
  }
};
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DPR, mobile: TOUCH });
if (TOUCH) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url });
const t0 = Date.now();
let ready = false;
while (Date.now() - t0 < TIMEOUT) {
  await sleep(200);
  const r = await send('Runtime.evaluate', { expression: 'window.__ready === true || String(window.__error || "")', returnByValue: true });
  if (r.result.value === true) { ready = true; break; }
  if (r.result.value) { console.log('[page error] ' + r.result.value); break; }
}
if (ready) await sleep(WAIT);
if (ready && EVAL) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${EVAL} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) { errors++; console.log('[eval error] ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); } else if (r.result.value !== undefined) console.log('[eval] ' + JSON.stringify(r.result.value));
  await sleep(WAIT2);
}
const info = await send('Runtime.evaluate', { expression: 'document.title + " | " + (window.__info || "")', returnByValue: true });
console.log('[page] ' + info.result.value);
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(`${ready ? 'ok' : 'NOT READY'}: ${out} (${errors} console errors/warnings, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
done(ready && !errors ? 0 : 1);
