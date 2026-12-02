import assert from 'node:assert/strict';
import { Renderer } from '../src/gpu/renderer.js';
import { groundCover, SCENERY_SHAPE } from '../src/gpu/ground-detail.js';
import { DEAD, OK, RULES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MC } from '../src/sim/nav.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { bakeMapTerrain } from '../src/ui/minimap.js';
import { F } from '../src/world/terrain.js';

const scenario = 'mill-crossing';
const setup = SCENARIOS.get(scenario);
const newBattle = () => new Game({ scenario, seed: setup.seed });
const game = newBattle(), T = game.T;
const ford = [451, 224], roadBridge = [505, 500], footbridge = [544, 776], river = [484, 400];
assert.deepEqual([game.map.name, T.w, T.h], ['Mill Crossing', 1000, 1000]);
assert.equal(game.map.railway.length > 2, true);
assert.deepEqual(game.flags.map(flag => [flag.name, flag.owner]), [['Gravel Ford', -1], ['Mill Bridge', -1], ['Rail Footbridge', -1]]);
assert.ok(game.flags.every(flag => !(T.flagsAt(flag.x, flag.y) & (F.WATER | F.BRIDGE | F.FOOT_ONLY))), 'capture rings are centred on the banks');

const scenery = game.map.scenery;
const riverRow = y => scenery.riverRows.subarray(y * 4, y * 4 + 4);
assert.equal(scenery.riverRows.length, game.map.h * 4);
for (const y of [99, 399, 674, 901]) {
  const [west, east, rail] = riverRow(y);
  assert.ok(west < east && east < rail && (T.flagsAt(500 + (west + east) / 2, y + 0.5) & F.WATER));
}
const reeds = [...groundCover(game.map).values()].flat().filter(p => p.type === 4);
assert.ok(reeds.length > 50, 'the river has clustered reeds');
for (const { x, y } of reeds) {
  const [west, east] = riverRow(Math.floor(y));
  const bankDistance = Math.max(west + 500 - x, x - east - 500);
  assert.ok(bankDistance > 0 && bankDistance < 10);
  assert.equal(T.flagsAt(x, y) & (F.WATER | F.ROAD | F.FOOT_ONLY | F.BRIDGE), 0);
}
assert.ok(scenery.props.every(p => Object.hasOwn(SCENERY_SHAPE, p.kind) && !(T.flagsAt(p.x, p.y) & (F.BUILDING | F.ROAD | F.WATER | F.WALL | F.BRIDGE))));

for (const cls of Object.values(MC)) {
  assert.equal(game.nav.passable(cls, ...river), false);
  assert.equal(game.nav.passable(cls, ...roadBridge), true);
  assert.equal(game.nav.passable(cls, ...ford), cls === MC.INF);
  assert.equal(game.nav.passable(cls, ...footbridge), cls === MC.INF);
}
for (const cls of [MC.TRACK, MC.WHEEL]) {
  const route = game.nav.find(cls, 325, ford[1], 665, ford[1]);
  assert.ok(route?.length && !route.partial);
  assert.ok(route.slice(1).some(([x, y], i) => {
    const [ax, ay] = route[i], across = (roadBridge[0] - ax) / (x - ax);
    return across >= 0 && across <= 1 && Math.abs(ay + (y - ay) * across - roadBridge[1]) < 12;
  }),
    'a vehicle sent across at the ford detours to the road bridge');
}

const openings = [0, 1].map(side => [
  ...game.men.filter(m => m.side === side).map(m => [m.x, m.y, 1.8]),
  ...game.vehicles.filter(u => u.side === side).map(u => [u.x, u.y, 2.4]),
  ...game.flags.map(f => [...f.staging[side], 1.8]),
]);
for (const side of [0, 1]) for (const [x, y, height] of openings[side]) {
  for (const [tx, ty, targetHeight] of openings[1 - side]) {
    const base = T.groundAt(tx, ty);
    const ray = T.los(x, y, T.groundAt(x, y) + height, tx, ty, base, base + targetHeight);
    assert.equal(ray.frac, 0, 'the opposite bank cannot see into deployment or staging');
  }
}

const orderAt = ([x, y], type = 'move', form) => ({ type, x, y, form });
assert.match(game.order(0, 'R1', orderAt(river)).why, /deep water/);
assert.match(game.plan(0, 'P1', orderAt(ford)).why, /infantry crossing/);
assert.match(game.order(0, 'P1', orderAt(footbridge)).why, /infantry crossing/);

let mapPixels;
const canvas = { getContext: () => ({
  createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
  putImageData: ({ data }) => { mapPixels = data; },
}) };
bakeMapTerrain(T, canvas);
const pixel = ([x, y]) => {
  const i = 4 * (canvas.width * Math.floor(y / 4) + Math.floor(x / 4));
  return [...mapPixels.slice(i, i + 3)];
};
assert.ok(pixel(river)[2] > pixel(river)[0]);
assert.notDeepEqual(pixel(ford), pixel(roadBridge));
assert.notDeepEqual(pixel(footbridge), pixel(roadBridge));

const uploadedSurface = point => {
  const k = T.idx(...point), x = k % T.nx, y = Math.floor(k / T.nx);
  let surface;
  const renderer = { device: { queue: { writeTexture: (_, values) => { surface = values[2]; } } } };
  Renderer.prototype.uploadTerrain.call(renderer, T, x, y, x, y);
  return surface;
};
assert.ok(uploadedSurface(river) > uploadedSurface(ford) && uploadedSurface(ford) >= 0x8000);
assert.ok([roadBridge, footbridge].every(point => uploadedSurface(point) < 0x8000));

const uncontested = newBattle();
for (const m of uncontested.men) if (m.side === 1) m.state = DEAD;
const scout = uncontested.unit(0, 'R3'), apc = uncontested.unit(0, 'P1');
assert.ok(uncontested.order(0, 'P1', { type: 'load', squad: 'R4' }).ok);
assert.ok(uncontested.order(0, 'P1', orderAt([uncontested.flags[1].x, uncontested.flags[1].y])).ok);
// Crossing in a wide formation exercises the individual rejoin path on both bends.
assert.ok(uncontested.order(0, 'R3', orderAt([607, 760], 'rush', 'line')).ok);
let droveOnDeck = false, crossedOnFoot = false;
while (uncontested.t < 150) {
  uncontested.step();
  uncontested.events.length = 0;
  const flags = uncontested.T.flagsAt(apc.x, apc.y);
  assert.equal(flags & (F.WATER | F.FOOT_ONLY), 0);
  droveOnDeck ||= !!(flags & F.BRIDGE);
  for (const man of scout.men) {
    const foot = uncontested.T.flagsAt(man.x, man.y);
    assert.equal(foot & F.WATER, 0);
    crossedOnFoot ||= (foot & (F.BRIDGE | F.FOOT_ONLY)) === (F.BRIDGE | F.FOOT_ONLY);
  }
}
assert.ok(droveOnDeck && apc.x > roadBridge[0] && !apc.path);
assert.ok(crossedOnFoot && !scout.path && scout.men.every(m => m.x > footbridge[0] + 30), 'the whole formation reaches the far bank');
assert.equal(uncontested.flags[1].owner, -1, 'an APC with infantry aboard cannot capture');
assert.ok(uncontested.order(0, 'P1', { type: 'unload' }).ok);
while (uncontested.t < 162) uncontested.step();
assert.equal(uncontested.flags[1].owner, 0);

const commanders = [0, 1].map(side => new ScriptedCommander(game, side));
let first = null;
while (!game.over && game.t < setup.matchTime + 1) {
  for (const commander of commanders) commander.tick(RULES.dt);
  game.step();
  if (first === null && (game.contacts(0).length || game.contacts(1).length)) first = game.t;
  game.events.length = 0;
  assert.ok(game.men.every(m => m.state !== OK || !(T.flagsAt(m.x, m.y) & F.WATER)));
}
assert.ok(first >= 85 && first <= 190, `first scripted contact after the covered opening, got ${first}`);
assert.ok(game.over && Math.abs(game.over.t - setup.matchTime) < RULES.dt);
assert.ok(game.flags.every(flag => flag.owner >= 0));
assert.ok([0, 1].every(side => game.log.some(e => e.side === side && e.type === 'transport' && e.text.includes('unloaded'))));
console.log(`Mill Crossing passed: screened approaches, ford and footbridge access, bridge transport, dismount and captures. First scripted contact at ${first.toFixed(1)} s.`);
