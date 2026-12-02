import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_BYTES = 32 * 1024;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isLabel = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const isMetric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isSize = value => Array.isArray(value) && value.length === 2
  && value.every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768);

function validReport(report) {
  if (!isObject(report) || report.version !== 1 || typeof report.completedAt !== 'string'
    || report.completedAt.length > 32 || !Number.isFinite(Date.parse(report.completedAt))) return false;
  const { meta, results } = report;
  if (!isObject(meta) || !isLabel(meta.map) || !isSize(meta.render) || !isSize(meta.screen)
    || !isMetric(meta.dpr) || !isMetric(meta.render_scale)) return false;
  if (!Array.isArray(results) || results.length < 2 || results.length > 32 || results.length % 2) return false;
  return results.every((row, i) => isObject(row) && isLabel(row.view) && isMetric(row.zoom)
    && Number.isSafeInteger(row.frames) && row.frames >= 0
    && (row.fps === null || isMetric(row.fps)) && (row.frame_p95 === null || isMetric(row.frame_p95))
    && row.mode === (i % 2 ? 'enhanced' : 'baseline')
    && (i % 2 === 0 || row.view === results[i - 1].view));
}

function reply(res, status, body, headers) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function saveReport(directory, report) {
  const id = createHash('sha256').update(JSON.stringify(report)).digest('hex').slice(0, 16);
  const destination = join(directory, id + '.json');
  const staged = join(directory, '.' + randomUUID() + '.tmp');
  const contents = JSON.stringify({ id, receivedAt: new Date().toISOString(), ...report }, null, 2) + '\n';
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(staged, contents, { flag: 'wx', mode: 0o600 });
    await link(staged, destination);
  } catch (error) {
    // Publishing a completed file this way gives simultaneous retries the same receipt.
    if (error.code !== 'EEXIST') throw error;
  } finally {
    await unlink(staged).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  return id;
}

export async function handlePerfReport(req, res, directory) {
  if (req.method !== 'POST') return reply(res, 405, { error: 'Use POST.' }, { Allow: 'POST' });
  const { origin, host } = req.headers;
  const serverOrigin = (req.socket.encrypted ? 'https://' : 'http://') + host;
  if ((origin && origin !== serverOrigin) || req.headers['sec-fetch-site'] === 'cross-site') {
    return reply(res, 403, { error: 'Open the comparison on this server to send a report.' });
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply(res, 415, { error: 'Send a JSON report.' });
  }
  if (Number(req.headers['content-length']) > MAX_BYTES) return reply(res, 413, { error: 'Report is too large.' });

  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      req.resume();
      return reply(res, 413, { error: 'Report is too large.' });
    }
    chunks.push(chunk);
  }
  let report;
  try { report = JSON.parse(Buffer.concat(chunks)); } catch { return reply(res, 400, { error: 'Invalid JSON.' }); }
  if (!validReport(report)) return reply(res, 400, { error: 'Invalid performance report.' });
  try {
    const { version, completedAt, meta, results } = report;
    const id = await saveReport(directory, { version, completedAt, meta, results });
    return reply(res, 200, { id });
  } catch (error) {
    console.error('Could not save performance report', error);
    return reply(res, 500, { error: 'Could not save performance report.' });
  }
}
