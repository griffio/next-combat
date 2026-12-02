import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { handlePerfReport } from '../server/perf-report.js';

const directory = await mkdtemp(join(tmpdir(), 'nc-perf-report-'));
const origin = 'https://test.local:8443';
const headers = { host: 'test.local:8443', origin, 'content-type': 'application/json' };
const sample = {
  version: 1, completedAt: '2026-11-28T17:00:00.000Z',
  meta: { map: 'Mill Crossing', render: [1882, 2298], screen: [941, 1149], dpr: 2, render_scale: 2 },
  results: ['baseline', 'enhanced'].map(mode => ({ view: 'wide', zoom: 0.84, frames: 168, fps: 60, frame_p95: 17, mode })),
};
const serialized = JSON.stringify(sample);

async function request(body = serialized, options = {}) {
  const req = Readable.from([Buffer.from(body)]);
  Object.assign(req, { method: options.method || 'POST', headers: { ...headers, ...options.headers }, socket: { encrypted: true } });
  const res = {
    writeHead(status) { this.status = status; },
    end(response) { this.body = JSON.parse(response); },
  };
  await handlePerfReport(req, res, directory);
  return res;
}

try {
  assert.equal((await request(serialized, { method: 'GET' })).status, 405);
  assert.equal((await request(serialized, { headers: { origin: 'https://elsewhere.test' } })).status, 403);
  assert.equal((await request(serialized, { headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await request('a'.repeat(33 * 1024))).status, 413);
  assert.equal((await request('{')).status, 400);
  assert.equal((await request(JSON.stringify({ ...sample, results: [] }))).status, 400);
  assert.deepEqual(await readdir(directory), []);

  const [first, retry] = await Promise.all([request(), request()]);
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  const { id } = first.body;
  assert.match(id, /^[a-f0-9]{16}$/);
  assert.equal(retry.body.id, id);
  assert.deepEqual(await readdir(directory), [id + '.json']);
  const { receivedAt, id: storedId, ...report } = JSON.parse(await readFile(join(directory, id + '.json'), 'utf8'));
  assert.ok(Number.isFinite(Date.parse(receivedAt)));
  assert.equal(storedId, id);
  assert.deepEqual(report, sample);
} finally {
  await rm(directory, { recursive: true, force: true });
}

console.log('Performance reports: same-origin upload, size and schema checks, saved receipt and concurrent retry passed.');
