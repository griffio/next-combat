import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Game } from '../src/sim/game.js';
import { LightMap } from '../src/gpu/light-map.js';
import { lightAt } from '../src/sim/light.js';
import { runBalanceMatch } from './fob-wadi-balance.mjs';

const stats = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    mean: +(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4),
    p95: +(sorted[Math.ceil(sorted.length * 0.95) - 1]).toFixed(4),
    max: +Math.max(...values).toFixed(4),
  };
};

const fixedGame = new Game({ scenario: 'fob-wadi', seed: 41 });
const ambientGame = new Game({ scenario: 'fob-wadi', seed: 41 });
const night = 50;
ambientGame.fixedLights = [];
const fixedMap = new LightMap(fixedGame.map, fixedGame.lighting.localLight.cell);
const ambientMap = new LightMap(ambientGame.map, ambientGame.lighting.localLight.cell);
const fixedSamples = [], ambientSamples = [];
for (let i = 0; i < 600; i++) {
  const t = night + (i % 200) * 0.01;
  fixedGame.t = t;
  ambientGame.t = t;
  let start = performance.now();
  fixedMap.sample(fixedGame);
  fixedSamples.push(performance.now() - start);
  start = performance.now();
  ambientMap.sample(ambientGame);
  ambientSamples.push(performance.now() - start);
}

let checksum = 0;
const queries = 200000;
let start = performance.now();
for (let i = 0; i < queries; i++) checksum += lightAt((i * 37) % 1000, (i * 61) % 1000, night, fixedGame, false);
const fixedQueryMs = performance.now() - start;
start = performance.now();
for (let i = 0; i < queries; i++) checksum += lightAt((i * 37) % 1000, (i * 61) % 1000, night, ambientGame, false);
const ambientQueryMs = performance.now() - start;

const first = runBalanceMatch(41, 'standard');
const second = runBalanceMatch(41, 'standard');
const report = {
  environment: {
    runtime: process.version,
    platform: process.platform,
    gpu: 'CPU probe. Use ?scenario=fob-wadi&perf=1 to measure rendered frames.',
  },
  lightMapSamples: 600,
  fixedLightMapMs: stats(fixedSamples),
  ambientOnlyLightMapMs: stats(ambientSamples),
  lightAtQueries: queries,
  fixedLightAtMicroseconds: +(fixedQueryMs * 1000 / queries).toFixed(4),
  ambientLightAtMicroseconds: +(ambientQueryMs * 1000 / queries).toFixed(4),
  fixedLightMapAtFob: lightAt(500, 500, night, fixedGame),
  ambientAtFob: lightAt(500, 500, night, ambientGame),
  approachLight: lightAt(500, 610, night, fixedGame),
  deterministicReplay: first.hash === second.hash && first.time === second.time,
  checksum: +checksum.toFixed(3),
};
const json = JSON.stringify(report, null, 2) + '\n';
const out = process.argv.find(arg => arg.startsWith('--out='))?.slice('--out='.length);
if (out) writeFileSync(out, json);
console.log(json);
