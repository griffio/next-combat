import assert from 'node:assert/strict';
import { explode } from '../src/sim/combat.js';
import { CROUCH, DEAD, PRONE, RULES, STANCE_H, W, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { flarePoseAt } from '../src/sim/flares.js';
import { lightAt } from '../src/sim/light.js';
import { MC } from '../src/sim/nav.js';
import { builtinNames } from '../src/sim/names.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { sightLine, viewshedTerrainUpdate } from '../src/ui/viewshed.js';
import { deploymentPreview } from '../src/ui/deployment-preview.js';
import { fireLanes, fireLaneSources } from '../src/ui/fire-lanes.js';
import { mapCoordinate, viewSignForRole, worldProjection } from '../src/ui/camera.js';
import { F, Terrain } from '../src/world/terrain.js';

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

const terrainLayers = ['ground', 'splat', 'flags', 'veg'];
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
const corridor = [[500, 190], gate, dip, throat, landmarkPoint('Gravel Bed'), northPass];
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

const crop = [464, 414];
assert.ok(T.flagsAt(...crop) & F.CANE);
assert.equal(T.flagsAt(503, 414) & F.CANE, 0, 'cane leaves the irrigation track clear');
assert.equal(T.flagsAt(...ditch) & F.CANE, 0, 'cross ditch stays clear');
const sight = sightLine(T, 464, 442, 1.6, 464, 415, 1.2, STANCE_H[PRONE]);
assert.equal(sight.state, 'concealed', 'the Sight ruler reports cane concealment');
assert.equal(sight.frac, 1, 'cane adds no solid obstruction');
const cropCell = nav.idx(...crop), cropCost = nav.cost(MC.INF, cropCell);
assert.ok(nav.passable(MC.WHEEL, ...crop), 'vehicles can enter cane');
const revision = T.revision;
explode(game, ...crop, W.frag, null);
assert.equal(T.vegAt(...crop), 0, 'a blast flattens nearby cane');
assert.ok(viewshedTerrainUpdate(T, revision).patches.length, 'flattening invalidates the Sight overlay');
game.step();
assert.ok(nav.cost(MC.INF, cropCell) < cropCost, 'flattening removes the movement penalty');
assert.ok(replay.T.vegAt(...crop) > 0, 'flattening stays in this match');

replay.roster.push({ first: 'Alex', last: 'Hill' });
const apc = replay.spawn(0, 'A1', 'apc', 464, 394, Math.PI / 2);
replay.startBattle();
assert.ok(replay.order(0, apc.id, { type: 'move', x: 464, y: 436 }).ok);
assert.ok(replay.T.flagsAt(464, 409) & F.CANE);
for (let i = 0; i < 800 && apc.y < 411; i++) replay.step();
assert.ok(apc.y >= 411, 'the APC moves through the cane');
assert.equal(replay.T.flagsAt(464, 409) & F.CANE, 0, 'the vehicle leaves a flattened trail');

const base = new Game({ scenario, seed: setup.seed });
const placements = [...base.map.positions, ...base.buildings.filter(b => b.capacity)];
base.roster.push(...builtinNames(setup.seed, placements.reduce((sum, p) => sum + p.capacity, 2)));
for (const p of placements) {
  const kind = p.capacity === 7 ? 'rifle' : p.kind === 'nest' ? 'mg' : 'sniper';
  const u = base.spawn(0, `test${base.units.length}`, kind, 505, 180, 0);
  const check = base.deployCheck(0, u.id, p.x, p.y);
  assert.ok(check.ok, `${p.name} permits deployment: ${check.why ?? ''}`);
  const slot = p.slots[0].length === 2 ? 'position' : 'bld';
  const preview = deploymentPreview(base, { u, x: p.x, y: p.y, check }, 0);
  assert.equal(preview[slot], p.id, `${p.name} appears in the deployment preview`);
  assert.ok(base.deploy(0, u.id, p.x, p.y).ok);
  assert.equal(u[slot], p.id, `${p.name} accepts the team`);
  assert.equal(u.men.length, p.capacity);
  if (p.kind === 'tower') {
    assert.ok(base.T.groundAt(p.x, p.y) > base.T.groundAt(p.x, p.y - 10) + 2.5);
  }
  if (['tower', 'nest', 'trench'].includes(p.kind)) {
    u.fireMode = 'free';
    const lanes = fireLanes(base.T, fireLaneSources(base.T, [u], 0, true));
    const visibleIn = (minY, maxY) => lanes.counts.some((n, i) => {
      const y = Math.floor(i / lanes.nx) * lanes.cell;
      return y >= minY && y < maxY && n + lanes.screened[i] > 0;
    });
    assert.ok(visibleIn(288, 330), `${p.name} has a Fire Lanes overlay on the apron`);
    assert.ok(visibleIn(330, 450), `${p.name} has a Fire Lanes overlay in the field bands`);
  }
}
const reserve = base.spawn(0, 'overflow', 'sniper', 505, 180, 0);
const tower = base.buildings.find(b => b.kind === 'tower');
assert.equal(base.deployCheck(0, reserve.id, tower.x, tower.y).ok, false, 'a full tower rejects another team');
const wall = base.buildings.find(b => b.kind === 'bastion' && b.y === 282 && b.x > 440);
assert.ok(Object.values(MC).every(cls => !base.nav.passable(cls, wall.x, wall.y)), 'wall blocks all movers');
assert.ok(base.T.objAt(wall.x, wall.y) > 1, 'wall has an occluding footprint');
while (wall.state < 2 && wall.hp > 0) {
  const hp = wall.hp;
  explode(base, wall.x, wall.y, W.rocket, null);
  assert.ok(wall.hp < hp, 'a hit damages the wall through the normal structure path');
}
base.nav.build(base.T.navRect);
assert.equal(base.T.bldAt(wall.x, wall.y), -1);
assert.ok(base.nav.passable(MC.INF, wall.x, wall.y), 'the destroyed bay opens a traversable breach');

function gateFixture(kind) {
  const game = new Game({ scenario, seed: setup.seed });
  game.roster.push(...builtinNames(setup.seed, 7));
  const unit = game.spawn(0, 'gate-test', kind, 448, 331, -Math.PI / 2);
  game.startBattle();
  return { game, unit };
}

const outerBelt = WADI_WIRE.belts.at(-1)[0];
const onWire = { type: 'move', x: 448, y: outerBelt };
for (const [y, centre] of WADI_WIRE.belts) {
  for (const cls of [MC.WHEEL, MC.TRACK]) {
    assert.ok(nav.passable(cls, centre, y), 'each belt has a clear gate opening');
    for (let col = 0; col < nav.nx; col++) {
      const x = (col + 0.5) * nav.cell;
      if (nav.passable(cls, x, y)) assert.ok(Math.abs(x - centre) < WADI_WIRE.halfOpening, 'vehicles cross a belt only at its opening');
    }
  }
}
for (const kind of ['apc', 'tank']) {
  const { game, unit } = gateFixture(kind);
  assert.match(game.plan(0, unit.id, onWire).why, /use the gate/);
  assert.equal(game.order(0, unit.id, onWire).ok, false, 'the order validator refuses a vehicle destination on wire');
  const opening = { type: 'move', x: 500, y: 257 };
  const preview = game.plan(0, unit.id, opening);
  assert.ok(preview.ok && !preview.path.partial);
  assert.ok(game.order(0, unit.id, opening).ok);
  for (let tick = 0; tick < 1600 && unit.path; tick++) {
    game.step();
    assert.equal(game.T.flagsAt(unit.x, unit.y) & F.WIRE, 0, 'the driving simulation keeps vehicles off wire');
  }
  assert.ok(Math.hypot(unit.x - opening.x, unit.y - opening.y) < 2, `${kind} drove through the gate`);
}

const crossingTime = clear => {
  const { game, unit } = gateFixture('rifle');
  if (clear) {
    for (let i = 0; i < game.T.flags.length; i++) game.T.flags[i] &= ~F.WIRE;
    game.nav.build();
  }
  const destination = { type: 'move', x: 448, y: 300 };
  assert.ok(game.order(0, unit.id, destination).ok);
  let crossedWire = false;
  for (let tick = 0; tick < 1600 && unit.y > outerBelt - 3; tick++) {
    game.step();
    crossedWire ||= !!(game.T.flagsAt(unit.x, unit.y) & F.WIRE);
  }
  assert.ok(unit.y <= outerBelt - 3, 'infantry complete the crossing');
  assert.equal(crossedWire, !clear, 'the wire trial uses a belt instead of detouring to the gate');
  return game.t;
};
assert.ok(crossingTime(false) > 1.2 * crossingTime(true), 'wire noticeably slows the same infantry crossing');

const entries = new Game({ scenario, seed: setup.seed });
const lanes = entries.map.entryLanes;
assert.deepEqual(lanes.map(lane => lane.id), ['west', 'centre', 'east']);
assert.notEqual(lanes[0].spawn, replay.map.entryLanes[0].spawn, 'entry data belongs to each match');
const view = viewSignForRole(entries.sides[0].role);
assert.equal(view, -1, 'Wadi uses the existing defender view');
const { Y } = worldProjection({ x: 500, y: 505, zoom: 1 }, 1400, 1000, view);
entries.roster.push(...builtinNames(setup.seed, 25));
for (const tower of entries.buildings.filter(b => b.kind === 'tower')) {
  const observer = entries.spawn(0, tower.name, 'sniper', 505, 180, 0);
  assert.ok(entries.deploy(0, observer.id, tower.x, tower.y).ok);
}
for (const lane of lanes) {
  assert.ok(Y(lane.spawn[1]) < Y(toc.y));
  assert.ok(mapCoordinate(lane.spawn[1], T.h, 160, view) < mapCoordinate(toc.y, T.h, 160, view));
  const landmark = entries.map.landmarks.find(l => l.name === lane.name);
  assert.ok(landmark?.minimap, 'each entry lane has a public minimap landmark');
  for (const cls of Object.values(MC)) {
    let start = lane.spawn;
    for (const end of lane.waypoints) {
      assert.ok(entries.nav.passable(cls, ...start) && entries.nav.passable(cls, ...end));
      const route = entries.nav.find(cls, ...start, ...end);
      assert.ok(route && !route.partial, `${lane.name} has a connected route`);
      start = end;
    }
  }
  const [x, y] = lane.spawn;
  const lip = sightLine(entries.T, x, 701, 2.5, x, y, 1.2, 3);
  assert.equal(lip.state, 'blocked', 'the crest hides the opening from the near side');
  assert.ok(lip.blockD > 20 && lip.blockD < y - 701, 'the crest blocks the ray between its endpoints');
  entries.spawn(1, lane.id, 'rifle', x, y, -Math.PI / 2);
}
entries.startBattle();
for (let i = 0; i < RULES.spot.interval * 30 / RULES.dt; i++) entries.step();
assert.deepEqual(entries.contacts(0), [], 'the defender has no confirmed contacts at entry');
assert.deepEqual(entries.roughContacts(0), [], 'the defender has no rough contacts at entry');

const daylight = new Game({ forces: [{}, {}] });
daylight.ev({ type: 'shot', x: 500, y: 500 });
assert.equal(daylight.ambientLight, 1);
assert.equal(lightAt(500, 500, 1140, daylight), 1, 'scenarios without lighting remain in full gameplay daylight');
assert.equal(daylight.lightFlashes.length, 0);

const dark = new Game({ scenario, seed: setup.seed });
const twin = new Game({ scenario, seed: setup.seed });
const ambient = [[0, 0.55], [110, 0.475], [220, 0.4], [440, 0.28], [660, 0.18], [880, 0.10], [1140, 0.04], [1200, 0.55]];
for (const [time, level] of ambient) {
  while (dark.tickN < Math.round(time / RULES.dt)) {
    dark.step();
    twin.step();
  }
  assert.ok(Math.abs(dark.ambientLight - level) < 1e-7, `ambient at ${time} seconds`);
  assert.equal(dark.ambientLight, twin.ambientLight, 'equal ticks produce equal ambient light');
}
const night = () => {
  const game = new Game({ scenario, seed: setup.seed });
  game.t = 1140;
  game.fires.push({ x: 500, y: 500, start: game.t - 5, until: game.t + 1 });
  game.ev({ type: 'shot', x: 500, y: 500 });
  game.events.length = 0; // the UI draining events must not remove the light
  return game;
};
const first = night(), second = night();
const random = first.rng.clone()();
assert.equal(lightAt(500, 500, first.t, first), 0.72, 'overlapping light uses the brighter source');
assert.ok(lightAt(509, 500, first.t, first) < 0.72, 'the light falls off with distance');
assert.equal(lightAt(600, 500, first.t, first), 0.04, 'distant terrain stays at ambient');
assert.equal(first.rng.clone()(), random, 'light queries leave the RNG untouched');
for (let i = 0; i < 30; i++) {
  assert.equal(lightAt(500, 500, first.t, first), lightAt(500, 500, second.t, second));
  first.step();
  second.step();
  if (i === 5) {
    assert.equal(first.lightFlashes.length, 0, 'the flash expires on the simulation clock');
    assert.equal(lightAt(500, 500, first.t, first), 0.64, 'the wreck still lights the area');
  }
}
assert.equal(first.fires.length, 0);
assert.equal(lightAt(500, 500, first.t, first), first.ambientLight);

function spottingFixture(distance, time, scoped = false) {
  const game = new Game({ scenario, seed: setup.seed });
  game.T = new Terrain(1000, 200);
  game.t = time;
  game.roster.push(...builtinNames(setup.seed, 14));
  for (const side of [0, 1]) {
    const x = 100 + side * distance;
    const unit = game.spawn(side, 'probe', scoped ? 'sniper' : 'rifle', x, 100, 0);
    unit.fireMode = 'free';
    for (const m of unit.men) {
      Object.assign(m, { x, y: 100, stance: CROUCH });
      if (!m.leader) m.state = DEAD;
    }
  }
  return game;
}
function bodyChance(game, observerSide = 0) {
  const { x, y, stance } = game.units[1 - observerSide].men[0];
  return game.spotChance(game.eyes(observerSide), x, y, 0, STANCE_H[stance], 1, 1.2, true, null);
}
const dusk = spottingFixture(120, 0);
const midnight = spottingFixture(120, 1140);
const bright = spottingFixture(120, 0);
bright.lighting = { ...bright.lighting, ambient: [[0, 1]] };
assert.ok(bodyChance(bright) > bodyChance(dusk) && bodyChance(dusk) > bodyChance(midnight));
assert.equal(bodyChance(midnight), 0);
assert.ok(bodyChance(spottingFixture(30, 1140)) > 0, 'an unscoped observer can still see a nearby silhouette');
assert.equal(bodyChance(spottingFixture(41, 1140)), 0, 'unlit infantry at the darkest point fade out beyond 40 m');
assert.ok(bodyChance(spottingFixture(24, 1140)) >= 0.8, 'close-range detection still works at night');
const scoped = spottingFixture(120, 1140, true), scopedDark = bodyChance(scoped);
scoped.lighting = bright.lighting;
assert.ok(Math.abs(scopedDark / bodyChance(scoped) - 0.54) < 1e-8, 'a scope recovers half the lost body-spotting chance');

const lamp = midnight.units[1];
midnight.lighting = { ...midnight.lighting, wreck: { ...midnight.lighting.wreck, strength: 0.7 } };
midnight.fires.push({ x: lamp.x, y: lamp.y, start: 1140, until: 1145 });
assert.equal(bodyChance(midnight), bodyChance(bright), 'a sustained local light of 0.7 restores the full spotting response');
assert.equal(bodyChance(midnight, 1), 0, 'light at the observer does not light the other side of the field');
midnight.fires[0].x = midnight.units[0].x;
assert.equal(bodyChance(midnight, 1), bodyChance(bright), 'the same local light reveals a target on either side');

const flashes = spottingFixture(250, 1140);
flashes.rng = () => 0.15;
const shooter = flashes.units[1].men[0];
for (let i = 0; i < 2; i++) {
  shooter.firedT = flashes.t;
  flashes.ev({ type: 'shot', x: shooter.x, y: shooter.y });
  flashes.stepSpotting();
  assert.equal(flashes.roughContacts(0).length, 1, 'firing gives an unconfirmed cue at 250 m');
  assert.equal(flashes.roughContacts(1).length, 0, 'the cue stays private');
  assert.equal(flashes.contacts(0).length, 0, 'repeated firing cues alone never confirm the shooter');
  flashes.t += RULES.spot.interval;
}
const screenedShot = spottingFixture(250, 1140);
screenedShot.rng = () => 0;
screenedShot.T.stampRect(225, 100, 4, 8, 0, k => { screenedShot.T.obj[k] = 5; });
screenedShot.units[1].men[0].firedT = screenedShot.t;
screenedShot.stepSpotting();
assert.deepEqual(screenedShot.roughContacts(0), [], 'solid cover prevents a firing cue');

const flareOrder = { type: 'flare', x: 460, y: 340 };
const missionOrder = { type: 'illumination', x: 515, y: 400 };
function startFlares() {
  const game = new Game({ scenario, seed: setup.seed });
  game.roster.push(...builtinNames(setup.seed, 21));
  const squad = game.spawn(0, 'F1', 'rifle', 460, 210, 0);
  game.spawn(1, 'F1', 'rifle', 750, 800, 0);
  const sniper = game.spawn(0, 'S1', 'sniper', 530, 195, 0);
  for (const u of game.units) u.fireMode = 'hold';
  assert.equal(game.illumination.left, 4);
  assert.equal(squad.flares, 3);
  assert.equal(game.plan(0, squad.id, flareOrder).ok, false, 'the deployment clock cannot consume flares');
  game.t = 1000;
  game.startBattle();
  const before = game.hash(), random = game.rng.clone()();
  const handPlan = game.plan(0, squad.id, flareOrder);
  assert.equal(handPlan.distance, 100);
  assert.ok(handPlan.clipped);
  assert.equal(handPlan.readyIn, 1.2);
  assert.equal(handPlan.scatter, 8);
  assert.equal(handPlan.radius, 40);
  assert.ok(game.plan(0, null, missionOrder).ok);
  assert.equal(game.hash(), before);
  assert.equal(game.rng.clone()(), random, 'aim preview is read-only');
  assert.equal(game.order(1, 'F1', flareOrder).ok, false);
  assert.equal(game.order(0, sniper.id, flareOrder).ok, false, 'hand flares are issued to the defending rifle squads');
  assert.equal(game.order(0, squad.id, { ...flareOrder, x: NaN }).ok, false);
  assert.equal(game.order(0, null, { ...missionOrder, y: 230 }).ok, false, 'support has a minimum range');
  assert.equal(game.order(0, null, { ...missionOrder, y: 620 }).ok, false, 'support has a maximum range');
  assert.equal(squad.flares, 3);
  assert.equal(game.illumination.left, 4);
  assert.equal(game.rng.clone()(), random, 'refused requests do not advance the RNG');
  const oldOrder = squad.order;
  const launch = game.order(0, squad.id, flareOrder);
  const support = game.order(0, null, missionOrder);
  assert.ok(launch.ok && support.ok);
  assert.deepEqual(launch.aim, { x: handPlan.x, y: handPlan.y, clipped: true, readyIn: 1.2 });
  assert.equal(squad.order, oldOrder, 'using a hand flare preserves the standing order');
  assert.equal(squad.flares, 2);
  assert.equal(game.illumination.left, 3);
  assert.equal(game.plan(0, null, missionOrder).wait, 12);
  return game;
}
const litGame = startFlares(), litTwin = startFlares();
assert.equal(daylight.order(0, null, missionOrder).ok, false);
const [hand, mission] = litGame.flares, flareRules = litGame.lighting.flares;
assert.equal(hand.start, litGame.t + 1.2);
assert.equal(mission.start, litGame.t + 8);
assert.ok(Math.hypot(hand.x - 460, hand.y - 310) < 12, 'hand flare scatters near the clipped point');
assert.equal(lightAt(hand.x, hand.y, litGame.t, litGame), litGame.ambientLight, 'no light in flight');
const startPose = flarePoseAt(hand, hand.start, flareRules);
const midPose = flarePoseAt(hand, hand.start + 10, flareRules);
const endPose = flarePoseAt(hand, hand.until - 1, flareRules);
assert.equal(startPose.radius, 40);
assert.ok(midPose.radius < startPose.radius && midPose.x > startPose.x && midPose.y > startPose.y);
assert.ok(endPose.strength < midPose.strength);
assert.ok(lightAt(startPose.x, startPose.y, hand.start, litGame) >= 0.7, 'flare bright zone restores spotting light');
assert.ok(lightAt(mission.x, mission.y, mission.start, litGame) >= 0.7);
assert.equal(flarePoseAt(mission, mission.start, flareRules).radius, 85);
for (let i = 0; i < 1100; i++) {
  assert.equal(litGame.hash(), litTwin.hash());
  assert.equal(lightAt(460, 320, litGame.t, litGame), lightAt(460, 320, litTwin.t, litTwin));
  litGame.step();
  litTwin.step();
}
assert.equal(litGame.flares.length, 0);
assert.equal(litGame.log.filter(e => e.type === 'flare-up').length, 2);
litGame.resupplyFlares();
assert.equal(litGame.unit(0, 'F1').flares, 3);
assert.equal(litGame.illumination.left, 4);
for (let i = 0; i < 7; i++) litGame.resupplyFlares();
assert.equal(litGame.illumination.left, 8);
assert.ok(litGame.order(0, null, missionOrder).ok, 'another mission is available after cooldown');

const litSpotting = spottingFixture(120, 1140);
litSpotting.startBattle();
assert.ok(litSpotting.order(0, null, { type: 'illumination', x: 220, y: 100 }).ok);
litSpotting.t += 9;
assert.ok(bodyChance(litSpotting, 0) > 0, 'illumination lets Blue spot a target inside the lit area');
assert.equal(bodyChance(litSpotting, 1), 0, 'the unlit target remains hard to spot');
assert.ok(litSpotting.order(0, 'probe', { type: 'flare', x: 100, y: 100 }).ok);
litSpotting.t += 2;
assert.ok(bodyChance(litSpotting, 1) > 0, 'Red can spot a Blue target in its own flare light');
console.log('Hold the Wadi passed: terrain, deployment, entry and gate movement, night spotting and deterministic flares.');
