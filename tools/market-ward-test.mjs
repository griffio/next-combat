import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IFLOATS } from '../src/gpu/renderer.js';
import { surfaceTones, SCENERY_SHAPE } from '../src/gpu/ground-detail.js';
import { tramSections } from '../src/gpu/road-index.js';
import { Scene } from '../src/gpu/scene.js';
import { MAT_LAYERS, MAX_ROADS } from '../src/gpu/shaders.js';
import { K } from '../src/kinds.js';
import { Game } from '../src/sim/game.js';
import { MC } from '../src/sim/nav.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { F } from '../src/world/terrain.js';

const scenario = 'market-ward';
const setup = SCENARIOS.get(scenario);
const g = new Game({ scenario, seed: setup.seed });
const { map, T } = g;
assert.deepEqual([map.name, map.w, map.h], ['Market Ward', 1000, 1000]);
assert.deepEqual(g.flags.map(f => [f.name, f.owner]), [['Tram Gate', -1], ['Market Court', -1], ['Laundry Yard', -1]]);
assert.ok(map.urban && map.buildings.length >= 80);
assert.ok(map.roads.reduce((sum, road) => sum + road.pts.length - 1, 0) <= MAX_ROADS);

const sight = ([x, y, height], [tx, ty, targetHeight]) => {
  const base = T.groundAt(tx, ty);
  return T.los(x, y, T.groundAt(x, y) + height, tx, ty, base, base + targetHeight).frac;
};
const opening = [0, 1].map(side => [
  ...g.men.filter(m => m.side === side).map(m => [m.x, m.y, 1.8]),
  ...g.vehicles.filter(u => u.side === side).map(u => [u.x, u.y, 2.4]),
  ...g.flags.map(f => [...f.staging[side], 1.8]),
]);
for (const side of [0, 1]) for (const a of opening[side]) for (const b of opening[1 - side]) {
  assert.equal(sight(a, b), 0, 'deployment and staging are screened even from vehicles');
}
for (const f of g.flags) for (const spot of f.staging) {
  assert.equal(sight([...spot, 1.8], [f.x, f.y, 1.8]), 0, 'a corner masks the last leg to the capture point');
}
const tramStreet = map.tramways[0].pts;
const rails = tramSections(map.tramways);
assert.equal(rails.length, map.tramways.length);
assert.deepEqual(rails.map(r => r.profile), [1, 2, 2, 2]);
for (const [i, { pts }] of rails.entries()) {
  assert.deepEqual(pts[0], map.tramways[i].pts[0]);
  assert.deepEqual(pts.at(-1), map.tramways[i].pts.at(-1));
}
assert.ok(rails[0].pts.length > tramStreet.length, 'the tram route has rounded bends');
assert.ok(rails[0].pts.every(([x, y]) => (T.flagsAt(x, y) & F.ROAD) && g.nav.passable(MC.WHEEL, x, y)), 'the rails follow the authored carriageway');
const { nx, data } = surfaceTones(map);
const courtTone = ({ x, y }) => data[Math.floor(y / 4) * nx + Math.floor(x / 4)];
assert.ok(courtTone(g.flags[1]) > courtTone(g.flags[0]), 'warm market stone differs from the tram yard');
for (let i = 1; i < tramStreet.length; i++) {
  const [ax, ay] = tramStreet[i - 1], [bx, by] = tramStreet[i];
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 2);
  for (let j = 0; j <= n; j++) {
    assert.ok(g.nav.passable(MC.WHEEL, ax + (bx - ax) * j / n, ay + (by - ay) * j / n), 'the tram street is open to APCs');
  }
}
for (const tram of map.buildings.filter(b => b.kind === 'tram')) {
  assert.ok(T.flagsAt(tram.x, tram.y) & F.BUILDING, 'a parked tram has a physical footprint');
}

const read = path => readFileSync(new URL(path, import.meta.url));
const manifest = JSON.parse(read('../assets/tex/manifest.json'));
const names = ['ward_setts', 'ward_flagstones', 'market_stall', 'ward_tram'];
assert.equal(manifest.materials.length <= MAT_LAYERS, true);
assert.deepEqual(manifest.materials.slice(16, 20).map(m => m.name), names);
for (const name of names) for (const suffix of ['d', 'n']) {
  assert.equal(read(`../assets/tex/${name}_${suffix}.webp`).toString('ascii', 8, 12), 'WEBP');
}
const scene = new Scene({ spriteMan: JSON.parse(read('../assets/atlas/manifest.json')), materials: manifest.materials.map(m => m.name) });
scene.setMap(map);
scene.build(g, { cam: { x: 500, y: 500, zoom: 1 }, side: 0 }, [0, 0, 1000, 1000]);
const layers = new Map();
for (let i = 0; i < scene.alpha.n * IFLOATS; i += IFLOATS) {
  if (scene.alpha.data[i + 5] !== K.MATERIAL_SPRITE) continue;
  const layer = scene.alpha.data[i + 6];
  layers.set(layer, (layers.get(layer) || 0) + 1);
}
assert.equal(layers.get(18), map.props.filter(p => p.kind === 'market_stall').length);
assert.equal(layers.get(19), 2);
const gate = { cam: { x: 625, y: 648, zoom: 22 }, side: 0 };
const gateRect = [597, 622, 652, 675];
const gateScenery = () => Array.from({ length: scene.alpha.n }, (_, i) => scene.alpha.data.subarray(i * IFLOATS, (i + 1) * IFLOATS))
  .filter(sprite => sprite[5] === K.SCENERY_PROP);
scene.build(g, gate, gateRect);
assert.ok(gateScenery().some(sprite => sprite[6] === SCENERY_SHAPE.drain));
assert.ok(map.scenery.props.filter(p => p.height > 0).every(p => !(T.flagsAt(p.x, p.y) & (F.ROAD | F.WALL | F.BUILDING))));
scene.build(g, { ...gate, terrainDetail: false }, gateRect);
assert.equal(gateScenery().length, 0, 'the benchmark baseline omits the new props');

const commanders = [0, 1].map(side => new ScriptedCommander(g, side));
let first = null;
while (!g.over && g.t < setup.matchTime + 1) {
  for (const commander of commanders) commander.tick(0.05);
  g.step();
  if (first === null && (g.contacts(0).length || g.contacts(1).length)) first = g.t;
  g.events.length = 0;
}
assert.ok(first >= 105 && first <= 175, `expected contact after staging, got ${first}`);
assert.ok(g.flags.every(flag => flag.owner >= 0));
assert.ok([0, 1].every(side => g.log.some(e => e.side === side && e.type === 'transport' && e.text.includes('unloaded'))));
assert.ok(g.over && Math.abs(g.over.t - setup.matchTime) < 0.05);
console.log(`Market Ward passed: screened staging, driveable tram street, loaded art, and all captures. First contact at ${first.toFixed(1)} s.`);
