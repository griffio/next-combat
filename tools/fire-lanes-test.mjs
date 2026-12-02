import assert from 'node:assert/strict';
import { Terrain } from '../src/world/terrain.js';
import { Game } from '../src/sim/game.js';
import { OK, DEAD, PRONE, CROUCH, STAND } from '../src/sim/data.js';
import { firingPosture } from '../src/sim/sight.js';
import { FireLaneCache, fireLaneSources, fireLanes } from '../src/ui/fire-lanes.js';
import { Overlay } from '../src/ui/overlay.js';
import { worldProjection } from '../src/ui/camera.js';

const T = new Terrain(160, 160);
const unit = (uid, x, y) => {
  const u = { uid, id: `R${uid}`, x, y, side: 0, kind: 'rifle', alive: true, state: 'steady', fireMode: 'ambush', sprung: false, ambushRange: 100, facing: 0 };
  u.men = [0, 1].map(i => ({ x, y: y + i * 2, leader: !i, state: OK, stance: PRONE, supp: 0, inB: false, w: 'rifle', unit: u }));
  return u;
};
const a = unit(1, 28, 84), b = unit(2, 28, 100), cache = new FireLaneCache();
const sample = (field, x = 92, y = 84, channel = 'counts') => field[channel][Math.floor(y / field.cell) * field.nx + Math.floor(x / field.cell)];
let field = cache.get(T, [a, b], 0);
assert.equal(sample(field), 2, 'overlap counts teams, not soldiers');
assert.equal(sample(cache.get(T, [a, a], 0)), 1, 'duplicate selections cannot create overlap');
assert.equal(sample(field, 132, 84), 0, 'ambush trigger limits range');
assert.equal(sample(field, 4, 84), 0, 'no lane behind a waiting ambush');
a.facing = Math.PI; assert.equal(sample(cache.get(T, [a, b], 0)), 1, 'turning changes the sector'); a.facing = 0;
a.fireMode = 'hold'; assert.equal(sample(cache.get(T, [a, b], 0)), 1, 'Hold fire is excluded'); a.fireMode = 'ambush';
a.path = [[28, 84], [80, 84]]; assert.equal(sample(cache.get(T, [a, b], 0)), 1, 'unsettled movement orders are excluded'); a.path = null;
a.men[1].moving = true; assert.equal(sample(cache.get(T, [a, b], 0)), 1, 'a team still settling its men is excluded'); a.men[1].moving = false;
a.state = 'broken'; assert.equal(sample(cache.get(T, [a, b], 0)), 1); a.state = 'steady';
for (const kind of ['rocket', 'tank', 'mortar']) { a.kind = kind; assert.equal(sample(cache.get(T, [a, b], 0)), 1); } a.kind = 'rifle';
assert.equal(fireLaneSources(T, [{ side: 1, get men() { throw Error('enemy inspected'); } }, a], 0).length, 1);
a.men[0].state = DEAD; assert.equal(fireLaneSources(T, [a], 0)[0].y, 86, 'survivor replaces lost lead observer'); a.men[0].state = OK;
assert.equal(firingPosture(a.men[0]), STAND, 'ready men can rise to shoot');
a.men[0].supp = 40; assert.equal(firingPosture(a.men[0]), CROUCH);
a.men[0].supp = 80; assert.equal(firingPosture(a.men[0]), PRONE); a.men[0].supp = 0;

const dirty = () => T.markDirty(0, 0, T.nx - 1, T.ny - 1);
T.stampLine(64, 0, 64, 160, 4, k => { T.obj[k] = 3; }); dirty();
assert.equal(sample(cache.get(T, [a, b], 0)), 0, 'high walls cut both fire lanes');
T.obj.fill(0); dirty(); assert.equal(sample(cache.get(T, [a, b], 0)), 2, 'a breach invalidates cached geometry');
T.stampLine(64, 0, 64, 160, 4, k => { T.obj[k] = 1.35; }); dirty();
assert.equal(sample(cache.get(T, [a], 0)), 1, 'ready observer can fire over a hedge');
assert.equal(sample(cache.get(T, [a], 0, PRONE)), 0, 'the same hedge masks a prone target');
a.state = 'pinned'; assert.equal(sample(cache.get(T, [a], 0)), 0, 'pinned shooters cannot stand above the hedge'); a.state = 'steady';
T.obj.fill(0); dirty();
T.smokes.push({ x: 64, y: 84, r: 18, k: .2 });
field = cache.get(T, [a], 0);
assert.equal(sample(field), 0); assert.equal(sample(field, 92, 84, 'screened'), 1, 'smoke is concealed, not clear overlap');
T.smokes[0].k = .001; assert.equal(sample(cache.get(T, [a], 0)), 1, 'smoke density invalidates the cache'); T.smokes.length = 0;
T.veg.fill(1); dirty(); assert.equal(sample(cache.get(T, [a], 0)), 0); T.veg.fill(0); dirty();
const cached = cache.get(T, [a, b], 0); assert.equal(cache.get(T, [a, b], 0), cached, 'unchanged fields are reused');
a.sprung = true; assert.equal(sample(cache.get(T, [a], 0), 4, 84), 1, 'a sprung ambush can fire outside its sector'); a.sprung = false;
assert.equal(sample(cache.get(T, [a], 1)), 0, 'the other side cannot read this friendly field');
const other = new Terrain(160, 160); other.obj.fill(4);
assert.equal(sample(cache.get(other, [a, b], 0)), 0, 'new games cannot reuse old terrain');
const paced = new FireLaneCache(); paced.get(T, [a], 0, 0, 0);
T.smokes.push({ x: 64, y: 84, r: 18, k: .2 });
const newSmoke = paced.get(T, [a], 0, 0, .01);
assert.equal(sample(newSmoke), 0, 'new smoke updates immediately');
T.smokes[0].k = .001;
assert.equal(paced.get(T, [a], 0, 0, .1), newSmoke, 'continuous smoke updates are paced');
const faded = paced.get(T, [a], 0, 0, .3);
assert.equal(sample(faded), 1, 'smoke refreshes within a quarter second');
T.smokes.length = 0;
assert.notEqual(paced.get(T, [a], 0, 0, .31), faded, 'expired smoke refreshes immediately');
for (const state of ['steady', 'shaken', 'pinned', 'broken']) for (let supp = 0; supp <= 100; supp++) {
  const m = { supp, unit: { state } };
  assert.equal(firingPosture(m), supp >= 62 || state === 'pinned' ? PRONE : supp >= 32 ? CROUCH : STAND, 'shared firing posture preserves combat behaviour');
}

// Field drawing uses the same world projection for both views, with positive rectangle dimensions.
const draw = sign => {
  const rectangles = [], ctx = { save() {}, restore() {}, fillRect: (...rect) => rectangles.push(rect) };
  const overlay = Object.assign(Object.create(Overlay.prototype), { ctx, w: 400, h: 400 });
  const { X, Y } = worldProjection({ x: 80, y: 80, zoom: 2 }, 400, 400, sign);
  overlay.drawFireLanes({ lanes: fireLanes(T, fireLaneSources(T, [a, b], 0)), game: { T } }, X, Y);
  assert.ok(rectangles.length && rectangles.every(r => r[2] > 0 && r[3] > 0));
  return rectangles;
};
const normal = draw(1), rotated = draw(-1); assert.equal(normal.length, rotated.length);
assert.ok(Math.abs(normal[0][0] + normal[0][2] + rotated[0][0] - 400) < 1e-8);

const g = new Game({ blueRole: 'defend' }), hash = g.hash();
const start = performance.now(); new FireLaneCache().get(g.T, g.units.filter(u => u.side === 0), 0);
assert.equal(g.hash(), hash, 'planning changes no simulation state or random sequence');
console.log(`PASS: terrain-clipped overlap, discipline, posture, smoke, cache, both views, read-only planning (${Math.round(performance.now() - start)} ms for standard defence)`);
