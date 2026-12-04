import assert from 'node:assert/strict';
import { RULES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MC } from '../src/sim/nav.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { sightLine } from '../src/ui/viewshed.js';
import { F } from '../src/world/terrain.js';

const scenario = 'fob-wadi';
const setup = SCENARIOS.get(scenario);
assert.ok(setup, 'Hold the Wadi is registered');
const game = new Game({ scenario, seed: setup.seed, blueRole: 'attack', forces: [{ rifle: 1 }, { rifle: 1 }] });
assert.equal(game.scenario, scenario);
assert.deepEqual(game.sides.map(({ name, role, force }) => [name, role, force]), [
  ['US Marines', 'defend', {}],
  ['Insurgents', 'attack', {}],
]);
assert.deepEqual([game.attacker, game.defender], [1, 0]);
assert.equal(game.started, false);
assert.equal(game.t, 0);
assert.equal(game.flags.length, 1);
const [toc] = game.flags;
assert.equal(toc.name, 'The TOC');
assert.ok(game.T.inBounds(toc.x, toc.y));
assert.equal(toc.owner, 0);

const terrainLayers = ['ground', 'splat', 'flags'];
const terrainSamples = terrainLayers.map(layer => game.T[layer][0]);
for (const layer of terrainLayers) game.T[layer][0] += 1;
const replay = new Game({ scenario, seed: setup.seed });
assert.notEqual(replay.map, game.map);
assert.notEqual(replay.map.flags[0], game.map.flags[0]);
for (const [index, layer] of terrainLayers.entries()) {
  assert.equal(replay.T[layer][0], terrainSamples[index], `${layer} edits stay in the match that made them`);
  game.T[layer][0] = terrainSamples[index];
  assert.deepEqual(replay.T[layer], game.T[layer], `${layer} repeats at the same map seed`);
}
assert.equal(replay.T.water, game.T.water);
assert.deepEqual(replay.map.landmarks, game.map.landmarks);
assert.notEqual(replay.map.landmarks[0], game.map.landmarks[0]);

const { T, nav } = game;
const landmarkPoint = name => {
  const landmark = game.map.landmarks.find(landmark => landmark.name === name);
  assert.ok(landmark && T.inBounds(landmark.x, landmark.y), `${name} is on the map`);
  return [landmark.x, landmark.y];
};
const gate = landmarkPoint('The Gate');
const dip = landmarkPoint('The Dip');
const throat = landmarkPoint('The Throat');
const northPass = landmarkPoint('North Pass');
const corridor = [[toc.x, toc.y], gate, dip, throat, landmarkPoint('Gravel Bed'), northPass];
const ridges = ['West Ridge', 'East Ridge'].map(landmarkPoint);
const benchRise = T.groundAt(...gate) - T.groundAt(...throat);
assert.ok(Math.abs(benchRise - 5) < 1, 'the gate bench stands about five metres above The Throat');
for (const offset of [-26, 26]) {
  assert.ok(T.groundAt(...dip) + 2 < T.groundAt(dip[0], dip[1] + offset), 'The Dip is lower than both shoulders');
}
assert.equal(sightLine(T, 500, 420, 1.6, 500, 450).state, 'clear', 'Sight ruler reads the open field margin');
assert.equal(sightLine(T, 500, 420, 1.6, ...dip).state, 'blocked', 'Sight ruler reads the depression in the heightfield');
for (const ridge of ridges) {
  assert.ok(T.groundAt(...ridge) > T.groundAt(...throat) + 10, 'each scree ridge rises above the valley floor');
  assert.ok(T.flagsAt(...ridge) & F.ROCK, 'the ridge uses the rock surface flag');
}

const canal = [488, 355];
const ditch = landmarkPoint('Cross Ditch');
assert.ok(Number.isFinite(T.water), 'the canal has a water surface');
assert.ok(T.flagsAt(...canal) & F.WATER, 'the canal contains water');
assert.ok(T.groundAt(...canal) < T.water, 'the canal bed is below the water surface');
for (const bank of [[470, canal[1]], [506, canal[1]]]) {
  assert.equal(T.flagsAt(...bank) & F.WATER, 0, 'the canal has dry banks');
  assert.ok(T.groundAt(...bank) > T.water, 'the canal banks rise above the water surface');
}
assert.equal(T.flagsAt(...ditch) & F.WATER, 0, 'the cross ditch is dry');
assert.ok(T.groundAt(...ditch) < T.groundAt(ditch[0], ditch[1] - 6) - 0.4, 'the cross ditch is cut into the ground');

for (const cls of Object.values(MC)) {
  assert.ok(ridges.every(point => !nav.passable(cls, ...point)), 'rock crests stop navigation');
  assert.equal(nav.passable(cls, ...canal), false, 'deep canal water stops navigation');
  assert.ok(corridor.every(point => nav.passable(cls, ...point)), 'the valley landmarks are walkable or driveable');
  const route = nav.find(cls, ...corridor[0], ...northPass);
  assert.ok(route?.length && !route.partial, 'the valley connects The TOC to North Pass');
  assert.deepEqual(route.at(-1), northPass);
}
const corridorWidth = ([x, y]) => {
  const center = Math.floor(x / nav.cell), row = Math.floor(y / nav.cell) * nav.nx;
  let left = center, right = center;
  while (left > 0 && nav.cost(MC.INF, row + left - 1)) left--;
  while (right + 1 < nav.nx && nav.cost(MC.INF, row + right + 1)) right++;
  return (right - left + 1) * nav.cell;
};
assert.ok(corridorWidth(throat) < corridorWidth(northPass), 'The Throat narrows before North Pass');

const qalat = landmarkPoint('Old Qalat');
const qalatBuilding = game.buildingNear(...qalat);
assert.equal(qalatBuilding?.name, 'Old Qalat', 'the simulation recognizes Old Qalat as a standing building');
assert.equal(qalatBuilding.state, 1, 'Old Qalat starts damaged');
assert.ok(qalatBuilding.slots.length > 0 && nav.passable(MC.INF, ...qalat), 'Old Qalat remains enterable');

assert.deepEqual([game.units, game.men, game.vehicles], [[], [], []]);
const commanders = [0, 1].map(side => new ScriptedCommander(game, side));
game.startBattle();
const ticks = Math.ceil(6 / RULES.dt);
for (let i = 0; i < ticks; i++) {
  for (const commander of commanders) commander.tick(RULES.dt);
  game.step();
  assert.equal(game.over, null, `empty Wadi match ended at tick ${game.tickN}`);
}
assert.ok(game.t > 5);
assert.equal(toc.owner, 0);
assert.deepEqual([game.units, game.men, game.vehicles], [[], [], []]);
console.log('Hold the Wadi passed: empty defender opening, Blue-held TOC, valley terrain, isolated maps, and scripted ticks.');
