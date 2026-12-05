import assert from 'node:assert/strict';
import { Sound } from '../src/audio/audio.js';
import { explode } from '../src/sim/combat.js';
import { checkForce, checkMarineForce, DEAD, forceCost, forceUnits, KINDS, OK, PRONE, RULES, STANCE_H, UNITS, VEHICLES, W, WADI_MARINES, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MC, Nav } from '../src/sim/nav.js';
import { lightAt } from '../src/sim/light.js';
import { builtinNames } from '../src/sim/names.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { saveDeployment, restoreDeployment } from '../src/ui/battle-review.js';
import { sightLine, viewshedTerrainUpdate } from '../src/ui/viewshed.js';
import { deploymentPreview } from '../src/ui/deployment-preview.js';
import { fireLanes, fireLaneSources } from '../src/ui/fire-lanes.js';
import { unitFeedback } from '../src/ui/unit-feedback.js';
import { mapCoordinate, viewSignForRole, worldProjection } from '../src/ui/camera.js';
import { F, Terrain } from '../src/world/terrain.js';
import { emptyWadi } from './fob-wadi-fixture.mjs';

const scenario = 'fob-wadi';
const setup = SCENARIOS.get(scenario);
assert.ok(setup, 'Hold the Wadi is registered');
assert.equal(setup.commanderTier, 'recruit');
assert.ok([...SCENARIOS].every(([id, entry]) => id === scenario || !entry.commanderTier), 'the fixed commander tier belongs to Wadi');
const game = new Game({ scenario, seed: setup.seed, blueRole: 'attack', forces: [{ rifle: 1 }, { rifle: 1 }] });
assert.equal(game.scenario, scenario);
assert.deepEqual(game.sides.map(({ name, role, force }) => [name, role, force]), [
  ['US Marines', 'defend', WADI_MARINES.force],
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

assert.equal(game.units.length, 7);
assert.equal(game.men.length, 29);
assert.deepEqual(game.vehicles, []);
game.startBattle();
const ticks = Math.ceil(6 / RULES.dt);
for (let i = 0; i < ticks; i++) {
  game.step();
  assert.equal(game.over, null, `Wadi match ended at tick ${game.tickN}`);
}
assert.ok(game.t > 5);
assert.equal(toc.owner, 0);
assert.ok(game.units.filter(unit => unit.side === game.defender).every(unit => unit.alive));
assert.equal(game.units.filter(unit => unit.side === game.attacker).length, 3, 'the first arrivals enter only after deployment');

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

const base = emptyWadi(setup.seed);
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
  const game = emptyWadi(setup.seed);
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

const entries = emptyWadi(setup.seed);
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

const reinforcements = emptyWadi(setup.seed);
const otherMap = new Game({ seed: setup.seed });
const kinds = ['fighter', 'rpg', 'technical'];
const [fighters, rpg, technical] = kinds.map((kind, i) => {
  const id = `${UNITS[kind].letter}1`, [x, y] = reinforcements.map.entryLanes[i].spawn;
  assert.ok(!KINDS.includes(kind), `${kind} is excluded from the force builder`);
  assert.match(checkForce({ rifle: 1, [kind]: 1 }, 'attack'), /scripted reinforcements only/);
  assert.deepEqual(forceUnits({ rifle: 1, [kind]: 1 }), [['R1', 'rifle']]);
  assert.throws(() => otherMap.spawn(otherMap.attacker, id, kind, x, y, 0), /reserved/);
  assert.throws(() => reinforcements.spawn(reinforcements.defender, id, kind, x, y, 0), /reserved/);
  return reinforcements.spawn(reinforcements.attacker, id, kind, x, y, -Math.PI / 2);
});
assert.equal(reinforcements.rosterI, 0, 'unnamed arrivals do not need or consume roster names');
assert.deepEqual(fighters.men.map(man => man.w), Array(5).fill('rifle'));
assert.ok(fighters.men.every(man => !man.first && man.name.startsWith('Fighter I1-')));
assert.deepEqual([fighters.frags, fighters.smokes], [2, 0]);
assert.deepEqual(rpg.men.map(man => man.w), ['rocket', 'rifle']);
assert.equal(rpg.rockets, 3);
assert.deepEqual(reinforcements.vehicles, [technical]);
assert.equal(technical.hp, VEHICLES.technical.hp);
assert.ok(technical.hp < VEHICLES.humvee.hp);
assert.deepEqual(VEHICLES.technical.crew, ['driver', 'gunner']);
assert.equal(VEHICLES.technical.weapon, 'hmg');
assert.equal(technical.cmdr, 'Technical 1');

reinforcements.startBattle();
const [tx, ty] = reinforcements.map.entryLanes[2].waypoints[0];
const oldY = technical.y;
assert.ok(reinforcements.order(technical.side, technical.id, { type: 'move', x: tx, y: ty }).ok);
assert.ok(reinforcements.order(rpg.side, rpg.id, { type: 'fire', x: rpg.x, y: rpg.y - 40 }).ok);
let rpgLaunch = false;
for (let i = 0; i < 6 / RULES.dt; i++) {
  reinforcements.step();
  if (reinforcements.shells.some(shell => shell.by === rpg && shell.w === 'rpg')) rpgLaunch = true;
}
assert.ok(technical.y < oldY - 5 && technical.alive, 'the technical drives as a wheeled vehicle');
assert.equal(rpg.rockets, 2, 'the RPG team can fire through the ordinary order and combat paths');
assert.ok(rpgLaunch);
{
  const sound = new Sound(), played = [], engines = [];
  sound.ctx = { state: 'running', currentTime: 1 };
  sound.play = (id, x, y, options) => played.push({ id, x, y, ...options });
  sound.loop = (key, id, vol, options) => { if (key.startsWith('eng')) engines.push({ id, ...options }); };
  sound.snd.engine_humvee = { bufs: [{}] };
  for (const type of ['launch', 'explosion']) {
    const event = reinforcements.events.find(e => e.type === type && e.w === W.rpg.name);
    assert.ok(event, `RPG identity reaches the ${type} audio event`);
    sound.event(event, reinforcements);
  }
  assert.deepEqual(played.map(e => e.id), ['rocket_launch', 'explosion_small']);
  assert.ok(played[0].rate > 1.1 && played[1].rate < 0.9);

  const shot = { type: 'shot', w: W.rifle.name, side: reinforcements.attacker, x: 500, y: 350, n: 3 };
  sound.event(shot, reinforcements);
  sound.event(shot, { ...reinforcements, scenario: null });
  assert.ok(played[2].rate < played[3].rate, 'the Wadi attacker uses a lower rifle pitch');
  sound.event({ type: 'flare-call', kind: 'flare', x: 500, y: 350 }, reinforcements);
  assert.equal(played.length, 4, 'an order alone does not make the ignition sound');
  sound.event({ type: 'flare-up', kind: 'flare', x: 501, y: 351 }, reinforcements);
  assert.deepEqual(played.slice(4).map(({ id, x, y }) => [id, x, y]), [['mk19_fire', 501, 351], ['flame_burst', 501, 351]]);
  assert.ok(played[5].delay > 0, 'the hiss follows the pop at the ignition position');

  const frame = () => {
    sound.ctx.currentTime += 0.25;
    sound.frame({ cam: { x: technical.x, y: technical.y, zoom: 4 }, game: reinforcements });
  };
  const visT = technical.visT;
  technical.visT = reinforcements.t;
  frame();
  assert.equal(engines.length, 0, 'a hidden technical has no engine loop');
  technical.visT = reinforcements.t + 1;
  frame();
  assert.equal(engines[0].id, 'engine_humvee');
  assert.ok(engines[0].rate > 0.78 + 0.5 * technical.speed / VEHICLES.technical.road);
  sound.snd.engine_humvee.bufs.length = 0;
  frame();
  assert.equal(engines[1].id, 'engine_tank', 'a missing loop falls back to the tank engine');
  technical.visT = visT;
}
reinforcements.roster.push(...builtinNames(setup.seed, 1));
const armoured = reinforcements.spawn(reinforcements.defender, 'T1', 'tank', 505, 230, 0);
const hull = armoured.hp;
explode(reinforcements, armoured.x, armoured.y, W.rpg, rpg);
assert.equal(armoured.hp, hull, 'the RPG round does not damage armour');
const bastion = reinforcements.buildings.find(b => b.kind === 'bastion');
const bastionHP = bastion.hp;
explode(reinforcements, bastion.x, bastion.y, W.rpg, rpg);
assert.ok(bastion.hp < bastionHP, 'the RPG round damages fortifications');

const defense = new Game({ scenario, seed: setup.seed });
assert.equal(forceCost(defense.sides[0].force), WADI_MARINES.budget);
assert.equal(checkMarineForce(WADI_MARINES.force), null);
assert.match(checkMarineForce({ rifle: 3, sniper: 2, mg: 3 }), /points over/);
assert.match(checkMarineForce({ rifle: 1, mg: 4 }), /no more than/);
assert.match(checkMarineForce({ rifle: 1, rocket: 1 }), /unavailable/);
assert.match(checkMarineForce({ sniper: 1 }), /needs a rifle/);
assert.match(checkMarineForce({ rifle: 1.5 }), /whole number/);
assert.match(checkMarineForce({ rifle: 1, mg: -1 }), /whole number/);
const adjusted = { rifle: 2, sniper: 2, mg: 3 };
const custom = new Game({ scenario, seed: setup.seed, marineForce: adjusted });
assert.deepEqual(custom.sides[0].force, adjusted);
assert.deepEqual(custom.sides[1].force, {});
assert.deepEqual(new Game({ scenario, marineForce: { rifle: 1, tank: 1 } }).sides[0].force, WADI_MARINES.force);
const [westNest, eastNest, gateNest] = defense.map.positions.filter(p => p.kind === 'nest');
const gun = defense.unit(0, 'G1'), otherGun = defense.unit(0, 'G2');
assert.deepEqual([gun.position, otherGun.position], [westNest.id, eastNest.id]);
assert.deepEqual(gun.men.map(man => man.w), ['hmg', 'rifle']);
assert.ok(defense.units.filter(u => u.kind === 'rifle').every(u => u.frags === 4 && u.flares === 3 && u.fit === 7));
assert.ok(defense.units.filter(u => u.kind === 'sniper').every(u => defense.buildings[u.bld].kind === 'tower'));
assert.match(defense.deployCheck(0, gun.id, 480, 240).why, /deploy the MG team in a nest/);
assert.ok(defense.deploy(0, gun.id, gateNest.x, gateNest.y).ok);
const saved = saveDeployment(defense);
const retried = new Game({ scenario, seed: setup.seed });
restoreDeployment(retried, saved);
assert.equal(retried.unit(0, gun.id).position, gateNest.id);
assert.equal(retried.unit(0, 'R1').flares, 3);
assert.equal(retried.hash(), defense.hash());

const toWest = { type: 'move', x: westNest.x, y: westNest.y };
assert.match(defense.plan(0, gun.id, toWest).why, /during a lull/);
defense.wave = null; // this test drives the lull clock directly
defense.startBattle();
assert.match(defense.order(0, gun.id, toWest).why, /during a lull/);
defense.setWadiLull(defense.t + WADI_MARINES.resiteTime - RULES.dt);
assert.match(defense.plan(0, gun.id, toWest).why, /not enough time/);
defense.setWadiLull(defense.t + 45);
assert.match(defense.plan(0, gun.id, { type: 'resite', x: eastNest.x, y: eastNest.y }).why, /occupied/);
assert.match(defense.plan(0, 'R1', { ...toWest, type: 'resite' }).why, /Marine MG teams/);
const beforePlan = defense.hash(), beforeRng = defense.rng.clone()();
const plan = defense.plan(0, gun.id, toWest);
assert.equal(plan.eta, WADI_MARINES.resiteTime);
assert.deepEqual(plan.end, [westNest.x, westNest.y]);
assert.equal(defense.hash(), beforePlan);
assert.equal(defense.rng.clone()(), beforeRng);
assert.ok(defense.order(0, gun.id, toWest).ok);
assert.match(unitFeedback(defense, gun).task, /West nest · 15 s/);
assert.match(defense.order(0, otherGun.id, toWest).why, /reserved/);
assert.match(defense.positionPlan(defense.unit(0, 'S1'), westNest.x, westNest.y).why, /reserved/);
assert.equal(gun.position, gateNest.id);
assert.equal(fireLaneSources(defense.T, [gun], 0, true).length, 0);
defense.step();
assert.equal(defense.order(0, gun.id, toWest).readyAt, plan.readyAt, 'repeated orders keep their deadline');
assert.ok(defense.order(0, gun.id, { type: 'hold' }).ok);
assert.equal(gun.resite, null);
assert.ok(defense.plan(0, otherGun.id, toWest).ok, 'Stop frees the reservation');
assert.ok(defense.order(0, gun.id, toWest).ok);
gun.hitAt = defense.t;
defense.step();
assert.equal(gun.resite, null, 'taking a hit interrupts re-siting');
assert.equal(gun.position, gateNest.id);
assert.ok(defense.order(0, gun.id, toWest).ok);
defense.setWadiLull();
assert.equal(gun.resite, null, 'an early end to the lull clears the reservation');
defense.setWadiLull(defense.t + WADI_MARINES.resiteTime);
assert.ok(defense.order(0, gun.id, { ...toWest, type: 'defend' }).ok);
for (let i = 1; i < WADI_MARINES.resiteTime / RULES.dt; i++) defense.step();
assert.equal(gun.position, gateNest.id, 'the team still occupies its original nest during setup');
defense.step();
assert.equal(gun.position, westNest.id);
assert.equal(gun.resite, null);
assert.deepEqual([gun.x, gun.y], [westNest.x, westNest.y]);
assert.ok(gun.men.every(man => westNest.slots.some(([x, y]) => man.x === x && man.y === y)));
assert.deepEqual(gun.home, { x: gateNest.x, y: gateNest.y }, 'live moves preserve the initial deployment');

function technicalFixture(seed, kind) {
  const game = emptyWadi(seed), terrain = new Terrain(200, 200);
  game.T = terrain;
  Object.assign(game.map, { terrain, w: terrain.w, h: terrain.h, buildings: [], positions: [], trees: [] });
  game.buildings = game.map.buildings;
  game.nav = new Nav(terrain);
  game.roster.push(...builtinNames(seed, 7));
  game.t = 1140;
  game.startBattle();
  const infantry = game.spawn(0, 'test', kind, 60, 100, 0);
  infantry.settled = true;
  infantry.fireMode = 'free';
  const truck = game.spawn(1, 'V1', 'technical', 120, 100, Math.PI);
  // Control the contacts directly so the damage comparison uses the same view in both cases.
  truck.visT = Infinity;
  game.stepSpotting = () => {};
  return { game, truck, infantry };
}

const outcomes = {};
let rifleWound = false;
for (const kind of ['mg', 'rifle']) {
  outcomes[kind] = [];
  for (let seed = 1; seed <= 10; seed++) {
    const { game, truck } = technicalFixture(seed, kind);
    for (let i = 0; i < 6 / RULES.dt && truck.alive; i++) game.step();
    outcomes[kind].push(truck);
    if (kind === 'rifle' && game.log.some(event => event.type === 'casualty' && event.text.endsWith(' wounded'))) rifleWound = true;
  }
}
assert.ok(outcomes.mg.filter(truck => truck.wreck).length >= 8, 'the MG usually knocks out the technical in the short fixture');
assert.ok(outcomes.rifle.filter(truck => truck.wreck).length <= 3, 'rifles usually leave the technical operational in the same fixture');
assert.ok(outcomes.rifle.filter(truck => truck.alive).every(truck => truck.hp === VEHICLES.technical.hp));
assert.ok(outcomes.rifle.some(truck => Object.values(truck.crew).some(member => member.supp > 0)));
assert.ok(rifleWound, 'rifles can wound crew before the vehicle is written off');

const mounted = technicalFixture(10, 'rifle');
const { game: gunGame, truck: gunTruck, infantry } = mounted;
infantry.fireMode = 'hold';
for (const man of infantry.men) man.visT = Infinity;
for (let i = 0; i < 3 / RULES.dt; i++) gunGame.step();
const mountedShot = event => event.type === 'shot' && event.side === gunTruck.side && event.w === W.hmg.name;
assert.ok(gunGame.events.some(mountedShot), 'a fit gunner fires the mounted gun at a known contact');
gunGame.events.length = 0;
const aim = { type: 'fire', x: 70, y: 120 };
assert.ok(gunGame.order(gunTruck.side, gunTruck.id, aim).ok);
for (let i = 0; i < 3 / RULES.dt; i++) gunGame.step();
assert.ok(gunGame.events.some(event => mountedShot(event) && event.tx === aim.x && event.ty === aim.y));

const silenced = technicalFixture(10, 'rifle');
const repeated = technicalFixture(10, 'rifle');
for (let i = 0; i < 6 / RULES.dt; i++) { silenced.game.step(); repeated.game.step(); }
assert.equal(silenced.game.hash(), repeated.game.hash());
assert.deepEqual(silenced.game.events, repeated.game.events);
assert.equal(silenced.truck.crew.gunner.state, DEAD);
assert.equal(silenced.truck.crew.driver.state, OK);
assert.ok(silenced.truck.alive);
silenced.infantry.fireMode = 'hold';
for (const man of silenced.infantry.men) man.visT = Infinity;
silenced.game.events.length = 0;
const fire = { type: 'fire', x: silenced.infantry.x, y: silenced.infantry.y };
assert.match(silenced.game.plan(1, silenced.truck.id, fire).why, /gunner/);
assert.match(silenced.game.order(1, silenced.truck.id, fire).why, /gunner/);
for (let i = 0; i < 3 / RULES.dt; i++) silenced.game.step();
assert.ok(!silenced.game.events.some(mountedShot), 'the killed gunner silences the gun');

function embarkFighters(game, carrier) {
  const party = game.spawn(carrier.side, 'I1', 'fighter', 126, 100, Math.PI);
  assert.ok(game.order(carrier.side, carrier.id, { type: 'load', squad: party.id }).ok);
  assert.equal(party.carrierUid, carrier.uid);
  assert.ok(party.men.every(man => man.x === carrier.x && man.y === carrier.y));
  return party;
}
const disabled = technicalFixture(5, 'rifle');
const evacuated = embarkFighters(disabled.game, disabled.truck);
for (let i = 0; i < 6 / RULES.dt && disabled.truck.crew.driver.state === OK; i++) disabled.game.step();
assert.ok(disabled.truck.alive && disabled.truck.immob && disabled.truck.crew.gunner.state === OK);
assert.equal(evacuated.carrierUid, null, 'driver loss dismounts passengers from the disabled technical');

const bailout = technicalFixture(8, 'rifle');
const { game: bailoutGame, truck: carrier } = bailout;
const party = embarkFighters(bailoutGame, carrier);
assert.equal(lightAt(carrier.x, carrier.y, bailoutGame.t, bailoutGame), bailoutGame.ambientLight);
explode(bailoutGame, carrier.x, carrier.y, W.rpg, bailout.infantry);
assert.ok(carrier.wreck && !carrier.alive && carrier.hp === 0);
assert.equal(party.carrierUid, null);
assert.equal(carrier.passengerUid, null);
assert.ok(party.fit > 0 && party.state === 'pinned');
assert.ok(party.men.some(man => man.state === OK && Math.hypot(man.x - carrier.x, man.y - carrier.y) > 4));
assert.ok(bailoutGame.T.flagsAt(carrier.x, carrier.y) & F.WRECK);
assert.equal(lightAt(carrier.x, carrier.y, bailoutGame.t, bailoutGame), bailoutGame.lighting.wreck.strength);
bailoutGame.step();
assert.ok(!bailoutGame.nav.passable(MC.WHEEL, carrier.x, carrier.y), 'the wreck obstructs vehicle pathing');

console.log('Hold the Wadi passed: terrain, deployment, entry and gate movement, opening fog, Marine MG re-siting, technical combat and audio.');
