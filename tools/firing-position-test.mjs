import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { Terrain, F } from '../src/world/terrain.js';
import { STAND, PRONE, OK, RULES } from '../src/sim/data.js';
import { firingPositionTargets, firingPositionQuality } from '../src/sim/firing-position.js';

function fixture(type = 'defend', mode = 'free') {
  const g = new Game({ seed: 3, blueRole: 'attack', forces: [{ sniper: 1 }, { rifle: 1 }] });
  g.T = new Terrain(240, 180); g.map.w = 240; g.map.h = 180; g.map.positions = []; g.buildings = [];
  for (const q of g.units) { q.bld = -1; for (const m of q.men) m.inB = false; }
  const u = g.unit(0, 'S1');
  Object.assign(u, { x: 60, y: 90, bld: -1, path: null, fireMode: mode,
    order: { type, x: 60, y: 90, fx: 220, fy: 90 } });
  u.men.forEach(m => Object.assign(m, { x: 60, y: 90, inB: false, supp: 0, stance: STAND }));
  return { g, u };
}
const places = u => u.men.map(m => [m.sx, m.sy]);
const lane = (g, u) => u.men.map(m => firingPositionQuality(g.T, m, m.sx, m.sy, [{ x: 180, y: 90 }]));
const wall = T => {
  T.stampLine(64, 0, 64, 180, 2.2, k => { T.obj[k] = 1.15; T.flags[k] = F.WALL; });
  T.stampLine(64, 0, 64, 87, 2.2, k => { T.obj[k] = 3; });
};

const defend = fixture(), hold = fixture('hold'), silent = fixture('defend', 'hold');
for (const { g, u } of [defend, hold, silent]) { wall(g.T); g.settle(u); }
assert.ok(lane(defend.g, defend.u).every(q => q > .9), 'Defend chooses the low wall with a useful field of fire');
assert.ok(lane(hold.g, hold.u).some(q => q === 0), 'cover-only choice can favour the taller blind wall');
assert.deepEqual(places(silent.u), places(hold.u), 'Hold fire retains its cover-first choice');
for (const m of defend.u.men) {
  assert.ok(defend.g.T.coverToward(m.sx, m.sy, 220, 90) >= 1, 'clearer firing places still retain physical cover');
  assert.equal(defend.g.T.flagsAt(m.sx, m.sy) & F.WALL, 0, 'men settle behind the wall, not inside it');
  const slot = defend.g.slot(defend.u, m.si, defend.u.men.length);
  assert.ok(Math.hypot(m.sx - slot[0], m.sy - slot[1]) <= RULES.form.reach, 'firing preference stays inside the normal cover-search radius');
}
// With no firing opening, defenders stay protected; the bonus must not pull them through the wall.
const blind = fixture(); blind.g.T.stampLine(64, 0, 64, 180, 2.2, k => { blind.g.T.obj[k] = 3; blind.g.T.flags[k] = F.WALL; });
blind.g.settle(blind.u);
assert.ok(blind.u.men.every(m => m.sx < 62)); assert.ok(lane(blind.g, blind.u).every(q => q === 0));

// Pinned shooters cannot select a position on the assumption they can stand up.
const pinned = fixture(), pinnedHold = fixture('hold');
for (const { g, u } of [pinned, pinnedHold]) {
  wall(g.T); u.state = 'pinned'; u.men.forEach(m => { m.supp = 80; m.stance = PRONE; }); g.settle(u);
}
assert.deepEqual(places(pinned.u), places(pinnedHold.u));
assert.ok(lane(pinned.g, pinned.u).every(q => q === 0));

// A vegetation edge provides concealment with a clearer outgoing lane than the deeper part of the same wood.
const wood = fixture(), woodHold = fixture('hold');
for (const { g, u } of [wood, woodHold]) { g.T.stampRect(30, 90, 68, 140, 0, k => { g.T.veg[k] = 1; }); g.settle(u); }
const quality = ({ g, u }) => lane(g, u).reduce((a, b) => a + b, 0);
assert.ok(quality(wood) > quality(woodHold) + .1, 'Defend favours the concealed wood edge over a deeper blind place');
assert.ok(wood.u.men.every(m => wood.g.T.vegAt(m.sx, m.sy) >= .25), 'the team does not abandon concealment for bare ground');

// Several equally forward-facing windows, half masked by a separate building/wall outside.
const building = fixture();
const b = { id: 0, x: 60, y: 90, w: 10, h: 14, rot: 0, r: 10, state: 0,
  slots: [[63.7, 86, 1, 0], [63.7, 88, 1, 0], [63.7, 92, 1, 0], [63.7, 94, 1, 0]] };
building.g.buildings = [b];
building.g.T.stampRect(b.x, b.y, b.w, b.h, 0, k => { building.g.T.obj[k] = 4; building.g.T.bld[k] = 0; building.g.T.flags[k] = F.BUILDING; });
building.g.T.stampLine(72, 0, 72, 89, 2.2, k => { building.g.T.obj[k] = 4; building.g.T.flags[k] |= F.WALL; });
building.g.settle(building.u);
assert.equal(building.u.bld, 0);
assert.ok(building.u.men.every(m => m.sy > 90), 'both men take the unmasked forward windows');

// No new fire, orders or random draws are needed to assess a place; only the shared terrain is queried.
const { g, u } = fixture(), m = u.men[0], targets = firingPositionTargets(g.T, u, { x: 220, y: 90 });
const state = g.hash(), next = g.rng.clone()();
assert.equal(targets.length, 3);
assert.equal(firingPositionQuality(g.T, m, 60, 90, targets), 1);
g.T.smokes.push({ x: 90, y: 90, r: 18, k: .2 });
assert.ok(firingPositionQuality(g.T, m, 60, 90, targets) < .05, 'smoke masks an outgoing lane too');
assert.equal(g.hash(), state); assert.equal(g.rng.clone()(), next); assert.equal(g.events.length, 0);
const original = [...targets];
for (const enemy of g.units.filter(q => q.side === 1)) { enemy.x = 60; enemy.y = 90; enemy.visT = -1; }
assert.deepEqual(firingPositionTargets(g.T, u, { x: 220, y: 90 }), original, 'hidden enemy movement cannot change the target samples');
for (const [type, mode, low] of [['sneak', 'hold', true], ['hold', 'free', false], ['defend', 'hold', false], ['defend', 'free', true]]) {
  const q = { ...u, low, fireMode: mode, order: { ...u.order, type } };
  assert.deepEqual(firingPositionTargets(g.T, q, { x: 220, y: 90 }), [], 'silent/low orders do not acquire a firing-position preference');
}
u.fireMode = 'ambush'; u.sprung = false; u.ambushRange = 60;
assert.ok(firingPositionTargets(g.T, u, { x: 220, y: 90 }).every(p => Math.hypot(p.x - u.x, p.y - u.y) <= 60), 'waiting ambushes assess their trigger range');
assert.ok(u.men.every(m => m.state === OK));
console.log('PASS: covered firing places, wood edges, clear forward windows, pinned posture, silent orders, smoke, trigger range and read-only terrain estimates');
