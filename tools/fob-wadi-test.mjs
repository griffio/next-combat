import assert from 'node:assert/strict';
import { Sound } from '../src/audio/audio.js';
import { explode } from '../src/sim/combat.js';
import { checkForce, checkMarineForce, DEAD, forceCost, forceUnits, KINDS, OK, PRONE, RULES, STANCE_H, UNITS, VEHICLES, W, WADI_MARINES, WADI_WAVES, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MC, Nav } from '../src/sim/nav.js';
import { lightAt } from '../src/sim/light.js';
import { builtinNames } from '../src/sim/names.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { saveDeployment, restoreDeployment } from '../src/ui/battle-review.js';
import { sightLine, viewshedTerrainUpdate } from '../src/ui/viewshed.js';
import { deploymentPreview, wadiPostAt, wadiPosts } from '../src/ui/deployment-preview.js';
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
assert.equal(toc.name, 'Command post');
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
assert.deepEqual(replay.map.approachSectors, game.map.approachSectors);
assert.notEqual(replay.map.approachSectors[0], game.map.approachSectors[0]);
assert.notEqual(replay.map.approachSectors[0].spawn, game.map.approachSectors[0].spawn);
assert.deepEqual(replay.map.fixedLights, game.map.fixedLights);
assert.notEqual(replay.map.fixedLights[0], game.map.fixedLights[0], 'fixed light records belong to each match');
assert.notEqual(replay.map.fixedLights[0].tint, game.map.fixedLights[0].tint, 'fixed light colour arrays are cloned');
assert.notEqual(replay.fixedLights[0], game.fixedLights[0], 'simulation fixed-light state is separate from map data');

assert.deepEqual([toc.x, toc.y], [500, 500], 'the TOC is at the centre of the map');
assert.deepEqual(game.map.zones.defend, [400, 400, 600, 600], 'the defender zone is centred on the FOB');
const { T, nav } = game;
const landmarkPoint = name => {
  const landmark = game.map.landmarks.find(landmark => landmark.name === name);
  assert.ok(landmark && T.inBounds(landmark.x, landmark.y), `${name} is on the map`);
  return [landmark.x, landmark.y];
};
assert.deepEqual(landmarkPoint('East Gate'), [575, 500]);
assert.deepEqual(landmarkPoint('South Gate'), [500, 575]);
const land = [[182, 340], [211, 683], [837, 334]];
assert.ok(land.every(point => T.groundAt(...point) > T.groundAt(500, 500) + 9 && (T.flagsAt(...point) & F.ROCK)),
  'separate rock shoulders rise above the farm floor');

const canal = [690, 640], lateral = [743, 607], ditch = landmarkPoint('South Drain');
assert.ok(Number.isFinite(T.water), 'the canal has a water surface');
for (const wet of [canal, lateral]) {
  assert.ok(T.flagsAt(...wet) & F.WATER, 'the canal and its branch contain water');
  assert.ok(T.groundAt(...wet) < T.water, 'the channel bed is below the water surface');
}
for (const bank of [[672, canal[1]], [708, canal[1]]]) {
  assert.equal(T.flagsAt(...bank) & F.WATER, 0, 'the canal has dry banks');
  assert.ok(T.groundAt(...bank) > T.water, 'the banks rise above the water surface');
}
assert.equal(T.flagsAt(...ditch) & F.WATER, 0, 'the field drain is dry');
assert.ok(T.groundAt(...ditch) < T.groundAt(ditch[0], ditch[1] - 8) - 0.4, 'the drain is cut into the ground');

const sectorRoutes = game.map.approachSectors.map(sector => ({
  ...sector,
  route: [sector.spawn, ...sector.waypoints, sector.breach, [toc.x, toc.y]],
}));
assert.deepEqual(sectorRoutes.map(sector => sector.id), ['north', 'east', 'south', 'west']);
for (const sector of sectorRoutes) {
  for (const cls of Object.values(MC)) {
    const points = cls === MC.INF ? sector.route : sector.route.slice(0, -1);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      assert.ok(nav.passable(cls, ...a) && nav.passable(cls, ...b), `${sector.id} route point is passable`);
      const route = nav.find(cls, ...a, ...b);
      assert.ok(route?.length && !route.partial, `${sector.id} has a connected ${cls} approach`);
    }
    const withdrawal = [sector.breach, ...[...sector.waypoints].reverse(), sector.spawn];
    for (let i = 1; i < withdrawal.length; i++) {
      const a = withdrawal[i - 1], b = withdrawal[i];
      const route = nav.find(cls, ...a, ...b);
      assert.ok(route?.length && !route.partial, `${sector.id} has a connected ${cls} withdrawal`);
    }
    const inside = [sector.breach[0] - sector.outward[0] * 20, sector.breach[1] - sector.outward[1] * 20];
    const breach = nav.find(cls, ...sector.breach, ...inside);
    assert.ok(breach?.length && !breach.partial, `${sector.id} gate admits ${cls} through the wall`);
  }
}
for (const cls of Object.values(MC)) {
  assert.ok(land.every(point => !nav.passable(cls, ...point)), 'rock shoulders stop navigation');
  assert.equal(nav.passable(cls, ...canal), false, 'deep canal water stops navigation');
  assert.ok(T.flagsAt(646, 500) & F.BRIDGE);
  const route = nav.find(cls, 617, 500, 675, 500);
  assert.ok(route?.length && !route.partial && nav.passable(cls, 646, 500),
    'the road bridge connects both canal banks');
}
const qalat = landmarkPoint('Old Qalat');
const qalatBuilding = game.buildingNear(...qalat);
assert.equal(qalatBuilding?.name, 'Old Qalat', 'the simulation recognizes Old Qalat as a standing building');
assert.equal(qalatBuilding.state, 1, 'Old Qalat starts damaged');
assert.ok(qalatBuilding.slots.length > 0 && nav.passable(MC.INF, ...qalat), 'Old Qalat remains enterable');

for (const name of ['Rations container', 'Engineering stores', 'North yard barrier', 'Motor pool sandbags', 'West yard Humvee']) {
  const b = game.buildings.find(b => b.name === name);
  assert.ok(b?.solid && b.slots.length === 0, `${name} is solid cover`);
  assert.ok(Object.values(MC).every(cls => !nav.passable(cls, b.x, b.y)), `${name} blocks movement through it`);
  const across = d => [b.x - Math.sin(b.rot) * d, b.y + Math.cos(b.rot) * d];
  for (const side of [-1, 1]) {
    const near = across(side * (b.h / 2 + 2.5));
    const threat = across(-side * (b.h / 2 + 8));
    const rear = across(side * (b.h / 2 + 8));
    const path = nav.find(MC.INF, toc.x, toc.y, ...near);
    assert.ok(nav.passable(MC.INF, ...near) && path?.length && !path.partial, `${name} has reachable ground beside it`);
    assert.ok(T.coverToward(...near, ...threat) > T.coverToward(...near, ...rear) + 0.5, `${name} gives directional cover`);
    const ground = T.groundAt(...near), eye = T.groundAt(...threat) + STANCE_H[0];
    const targetHeight = b.kind === 'container' ? STANCE_H[0] : STANCE_H[PRONE];
    assert.equal(T.los(...threat, eye, ...near, ground, ground + targetHeight).frac, 0, `${name} blocks sight to sheltered infantry`);
  }
}

const expectedDefenders = forceUnits(WADI_MARINES.force);
assert.equal(game.units.length, expectedDefenders.length);
assert.equal(game.men.length, expectedDefenders.reduce((sum, [, kind]) => sum + UNITS[kind].men.length, 0));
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
const arrived = game.wave.current.arrivals.filter(a => a.at <= game.t + 1e-8).length;
assert.equal(game.units.filter(unit => unit.side === game.attacker).length, arrived, 'arrivals enter on their scheduled stagger after deployment');

const crop = [320, 345];
assert.ok(T.flagsAt(...crop) & F.CANE);
const sight = sightLine(T, 320, 380, 1.6, 320, 345, 1.2, STANCE_H[PRONE]);
assert.equal(sight.state, 'concealed', 'the Sight ruler reports cane concealment');
assert.equal(sight.blockD, -1, 'cane adds concealment without blocking the sightline');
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
const apc = replay.spawn(0, 'A1', 'apc', 320, 320, Math.PI / 2);
replay.startBattle();
assert.ok(replay.order(0, apc.id, { type: 'move', x: 320, y: 380 }).ok);
assert.ok(replay.T.flagsAt(320, 345) & F.CANE);
for (let i = 0; i < 800 && apc.y < 365; i++) replay.step();
assert.ok(apc.y >= 365, 'the APC moves through the cane');
assert.equal(replay.T.flagsAt(320, 345) & F.CANE, 0, 'the vehicle leaves a flattened trail');

const base = emptyWadi(setup.seed);
const wallPosts = base.map.positions.filter(p => p.kind === 'wall');
const nests = base.map.positions.filter(p => p.kind === 'nest');
assert.equal(base.map.positions.length, wallPosts.length + nests.length, 'the compound uses wall walks and sandbag nests');
for (const sector of base.map.approachSectors) {
  const [dx, dy] = sector.outward;
  const facing = p => Math.cos(p.facing) * dx + Math.sin(p.facing) * dy > 0.99;
  const sectorPosts = wallPosts.filter(facing), sectorNests = nests.filter(facing);
  assert.equal(sectorPosts.length, 2, `${sector.id} has a wall post on each side of the gate`);
  assert.equal(sectorNests.length, 1, `${sector.id} has one outward-facing nest`);
  for (const p of [...sectorPosts, ...sectorNests]) {
    const front = p.slots.map(([x, y]) => base.T.coverToward(x, y, x + dx * 12, y + dy * 12));
    const rear = p.slots.map(([x, y]) => base.T.coverToward(x, y, x - dx * 12, y - dy * 12));
    assert.ok(front.every((cover, i) => cover > rear[i] + 0.25), `${p.name} gives cover from outside the compound`);
    assert.ok(p.slots.every(s => base.T.position[base.T.idx(...s)] === p.id && base.nav.passable(MC.INF, ...s)),
      `${p.name} slots stand on reachable prepared ground`);
    if (p.kind === 'wall') {
      assert.ok(base.T.groundAt(p.x, p.y) > base.T.groundAt(p.x - dx * 20, p.y - dy * 20) + 0.8, `${p.name} is raised above the yard`);
      assert.ok([MC.TRACK, MC.WHEEL].every(cls => !base.nav.passable(cls, p.x, p.y)), `${p.name} is infantry only`);
      const wallFace = [p.x + dx * 6, p.y + dy * 6];
      assert.equal(wadiPostAt(wadiPosts(base.map, base.buildings), ...wallFace, 3), p, `${p.name} can be selected at the parapet`);
      const clear = p.slots.filter(([x, y]) => {
        const tx = x + dx * 40, ty = y + dy * 40, h = base.T.groundAt(tx, ty);
        return base.T.los(x, y, base.T.groundAt(x, y) + STANCE_H[0], tx, ty, h, h + 1.75).frac > 0.5;
      });
      assert.ok(clear.length >= 3, `${p.name} has firing gaps in the parapet`);
    }
  }
}
const placements = [...base.map.positions, ...base.buildings.filter(b => b.capacity)];
base.roster.push(...builtinNames(setup.seed, placements.reduce((sum, p) => sum + p.capacity, 2)));
for (const p of placements) {
  const kind = p.capacity === 7 ? 'rifle' : p.kind === 'nest' ? 'mg' : 'sniper';
  const u = base.spawn(0, `test${base.units.length}`, kind, 500, 500, 0);
  const check = base.deployCheck(0, u.id, p.x, p.y);
  assert.ok(check.ok, `${p.name} permits deployment: ${check.why ?? ''}`);
  const slot = p.slots[0].length === 2 ? 'position' : 'bld';
  const preview = deploymentPreview(base, { u, x: p.x, y: p.y, check }, 0);
  assert.equal(preview[slot], p.id, `${p.name} appears in the deployment preview`);
  assert.ok(base.deploy(0, u.id, p.x, p.y).ok);
  assert.equal(u[slot], p.id, `${p.name} accepts the team`);
  assert.equal(u.men.length, p.capacity);
  assert.equal(preview.facing, u.facing, `${p.name} previews the team's facing`);
  if (p.kind === 'wall') assert.match(unitFeedback(base, u).cover, /Parapet 7\/7/);
  if (p.kind === 'tower') {
    const towardYard = Math.sign(toc.x - p.x) * 10;
    assert.ok(base.T.groundAt(p.x, p.y) > base.T.groundAt(p.x + towardYard, p.y + towardYard) + 2.5);
  }
  if (['tower', 'nest', 'wall'].includes(p.kind)) {
    u.fireMode = 'free';
    const lanes = fireLanes(base.T, fireLaneSources(base.T, [u], 0, true));
    assert.ok(lanes.counts.some((n, i) => n + lanes.screened[i] > 0), `${p.name} has a Fire Lanes overlay`);
  }
}
const reserve = base.spawn(0, 'overflow', 'sniper', 500, 500, 0);
const tower = base.buildings.find(b => b.kind === 'tower');
assert.equal(base.deployCheck(0, reserve.id, tower.x, tower.y).ok, false, 'a full tower rejects another team');
const wallPost = wallPosts[0];
assert.match(base.deployCheck(0, reserve.id, wallPost.x, wallPost.y).why, /0 places free/);
const wall = base.buildings.find(b => b.kind === 'bastion');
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

const wallMovement = emptyWadi(setup.seed);
wallMovement.roster.push(...builtinNames(setup.seed, 7));
const movingRifles = wallMovement.spawn(0, 'R1', 'rifle', 475, 520, 0);
assert.ok(wallMovement.deploy(0, movingRifles.id, movingRifles.x, movingRifles.y).ok);
wallMovement.startBattle();
for (const p of [wallPosts[4], wallPosts[5]]) {
  const order = { type: 'defend', x: p.x, y: p.y };
  const plan = wallMovement.plan(0, movingRifles.id, order);
  assert.ok(plan.ok && !plan.path.partial && plan.position === p.id, `the preview routes to ${p.name}`);
  assert.ok(wallMovement.order(0, movingRifles.id, order).ok);
  for (let i = 0; i < 2400 && movingRifles.path; i++) wallMovement.step();
  assert.equal(movingRifles.position, p.id, `the squad climbs and takes ${p.name}`);
  assert.equal(movingRifles.facing, p.facing);
}

function gateFixture(kind) {
  const game = emptyWadi(setup.seed);
  game.roster.push(...builtinNames(setup.seed, 7));
  const unit = game.spawn(0, 'gate-test', kind, 500, 650, Math.PI / 2);
  game.startBattle();
  return { game, unit };
}

for (const sector of WADI_WIRE.sectors) {
  for (const cls of [MC.WHEEL, MC.TRACK]) {
    if (sector.axis === 'y') {
      assert.ok(nav.passable(cls, sector.gate, sector.at), 'each belt has a clear gate opening');
      for (let x = sector.from + nav.cell / 2; x < sector.to; x += nav.cell) {
        if (nav.passable(cls, x, sector.at)) {
          assert.ok(Math.abs(x - sector.gate) <= WADI_WIRE.halfOpening + nav.cell,
            'vehicles cross a horizontal belt only at its opening');
        }
      }
    } else {
      assert.ok(nav.passable(cls, sector.at, sector.gate), 'each belt has a clear gate opening');
      for (let y = sector.from + nav.cell / 2; y < sector.to; y += nav.cell) {
        if (nav.passable(cls, sector.at, y)) {
          assert.ok(Math.abs(y - sector.gate) <= WADI_WIRE.halfOpening + nav.cell,
            'vehicles cross a vertical belt only at its opening');
        }
      }
    }
  }
}
for (const kind of ['apc', 'tank']) {
  const { game, unit } = gateFixture(kind);
  assert.match(game.plan(0, unit.id, { type: 'move', x: 470, y: 605 }).why, /use the gate/);
  assert.equal(game.order(0, unit.id, { type: 'move', x: 470, y: 605 }).ok, false,
    'the order validator refuses a vehicle destination on wire');
  const opening = { type: 'move', x: 500, y: 550 };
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
  game.placeUnit(unit, 470, 630, Math.PI / 2);
  const destination = { type: 'move', x: 470, y: 580 };
  assert.ok(game.order(0, unit.id, destination).ok);
  let crossedWire = false;
  for (let tick = 0; tick < 1600 && unit.y > 585; tick++) {
    game.step();
    crossedWire ||= !!(game.T.flagsAt(unit.x, unit.y) & F.WIRE);
  }
  assert.ok(unit.y <= 585, 'infantry complete the crossing');
  assert.equal(crossedWire, !clear, 'the wire trial uses a belt instead of detouring to the gate');
  return game.t;
};
assert.ok(crossingTime(false) > 1.2 * crossingTime(true), 'wire noticeably slows the same infantry crossing');

const entries = emptyWadi(setup.seed);
const lanes = entries.map.entryLanes;
assert.deepEqual(lanes.map(lane => lane.id), ['north', 'east', 'south', 'west']);
assert.notEqual(lanes[0].spawn, replay.map.entryLanes[0].spawn, 'entry data belongs to each match');
const view = viewSignForRole(entries.sides[0].role);
assert.equal(view, -1, 'Wadi uses the existing defender view');
const projection = worldProjection({ x: 500, y: 500, zoom: 1 }, 1400, 1000, view);
const { X, Y } = projection;
entries.roster.push(...builtinNames(setup.seed, 50));
for (const tower of entries.buildings.filter(b => b.kind === 'tower')) {
  const observer = entries.spawn(0, tower.name, 'sniper', 500, 500, 0);
  assert.ok(entries.deploy(0, observer.id, tower.x, tower.y).ok);
}
for (const lane of lanes) {
  const [sx, sy] = lane.spawn, [ox, oy] = lane.outward;
  if (ox) assert.equal(Math.sign(X(sx) - X(toc.x)), -ox, `${lane.id} projects to the correct screen side`);
  if (oy) assert.equal(Math.sign(Y(sy) - Y(toc.y)), -oy, `${lane.id} projects to the correct screen end`);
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
  entries.spawn(1, lane.id, 'rifle', x, y, lane.facing);
}
for (const sector of entries.map.approachSectors) {
  const [sx, sy] = sector.spawn, [ox, oy] = sector.outward;
  if (ox) assert.equal(Math.sign(X(sx) - X(toc.x)), -ox, `${sector.id} projects to the correct screen side`);
  if (oy) assert.equal(Math.sign(Y(sy) - Y(toc.y)), -oy, `${sector.id} projects to the correct screen end`);
  assert.ok(entries.T.inBounds(...sector.spawn) && entries.T.inBounds(...sector.breach));
}
entries.startBattle();
for (let i = 0; i < RULES.spot.interval * 30 / RULES.dt; i++) entries.step();
assert.deepEqual(entries.contacts(0), [], 'the defender has no confirmed contacts at entry');
assert.deepEqual(entries.roughContacts(0), [], 'the defender has no rough contacts at entry');

const reinforcements = emptyWadi(setup.seed);
const otherMap = new Game({ seed: setup.seed });
const northLane = reinforcements.map.entryLanes.find(lane => lane.id === 'north');
const kinds = ['fighter', 'rpg', 'technical'];
const [fighters, rpg, technical] = kinds.map((kind, i) => {
  const id = `${UNITS[kind].letter}1`, [x, y] = northLane.spawn;
  assert.ok(!KINDS.includes(kind), `${kind} is excluded from the force builder`);
  assert.match(checkForce({ rifle: 1, [kind]: 1 }, 'attack'), /scripted reinforcements only/);
  assert.deepEqual(forceUnits({ rifle: 1, [kind]: 1 }), [['R1', 'rifle']]);
  assert.throws(() => otherMap.spawn(otherMap.attacker, id, kind, x, y, 0), /reserved/);
  assert.throws(() => reinforcements.spawn(reinforcements.defender, id, kind, x, y, 0), /reserved/);
  return reinforcements.spawn(reinforcements.attacker, id, kind, x, y, northLane.facing);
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
const [tx, ty] = northLane.waypoints[0];
const oldY = technical.y;
assert.ok(reinforcements.order(technical.side, technical.id, { type: 'move', x: tx, y: ty }).ok);
assert.ok(reinforcements.order(rpg.side, rpg.id, { type: 'fire', x: rpg.x, y: rpg.y - 40 }).ok);
let rpgLaunch = false;
for (let i = 0; i < 6 / RULES.dt; i++) {
  reinforcements.step();
  if (reinforcements.shells.some(shell => shell.by === rpg && shell.w === 'rpg')) rpgLaunch = true;
}
assert.ok(technical.y > oldY + 5 && technical.alive, 'the technical drives as a wheeled vehicle');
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
const armoured = reinforcements.spawn(reinforcements.defender, 'T1', 'tank', 505, 550, 0);
const hull = armoured.hp;
explode(reinforcements, armoured.x, armoured.y, W.rpg, rpg);
assert.equal(armoured.hp, hull, 'the RPG round does not damage armour');
const bastion = reinforcements.buildings.find(b => b.kind === 'bastion');
const bastionHP = bastion.hp;
explode(reinforcements, bastion.x, bastion.y, W.rpg, rpg);
assert.ok(bastion.hp < bastionHP, 'the RPG round damages fortifications');

const defense = new Game({ scenario, seed: setup.seed });
assert.ok(forceCost(defense.sides[0].force) <= WADI_MARINES.budget, 'the standard force fits the budget');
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
assert.match(defense.deployCheck(0, gun.id, 480, 520).why, /deploy the MG team in a nest/);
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
