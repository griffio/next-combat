import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { Terrain, F } from '../src/world/terrain.js';
import { Nav, MC } from '../src/sim/nav.js';
import { TacticalRoutes } from '../src/sim/routing.js';
import { unitObserver, manObserver } from '../src/sim/sight.js';
import { STANCE_H, STANCE_EYE, PRONE, CROUCH, STAND, DOWN, RULES } from '../src/sim/data.js';
import { stepCombat } from '../src/sim/combat.js';
import { viewshed, sightLine } from '../src/ui/viewshed.js';
import { Renderer } from '../src/gpu/renderer.js';

const T = new Terrain(160, 160); T.ground.fill(5);
T.stampLine(0, 80, 160, 80, 2, k => { T.obj[k] = 1.35; T.flags[k] |= F.HEDGE; });
const stand = sightLine(T, 80, 120, 1.6, 80, 40, 1.2, 1.75);
const prone = sightLine(T, 80, 120, .36, 80, 40, 1.2, 1.75);
const lowTarget = sightLine(T, 80, 120, 1.6, 80, 40, 1.2, .42);
assert.equal(stand.state, 'partial'); assert.equal(prone.state, 'blocked'); assert.equal(lowTarget.state, 'blocked');
const direct = { ...T.los(80, 120, 6.6, 80, 40, 5, 6.75, 1.2, 1.2) };
assert.equal(stand.frac, direct.frac, 'ruler uses the simulation ray');
const sample = (v, x, y, channel) => v.data[(Math.floor(y / 4) * v.nx + Math.floor(x / 4)) * 2 + channel];
const visible = viewshed(T, 80, 120, 1.6, 1.2, 150, 1.75), hidden = viewshed(T, 80, 120, .36, 1.2, 150, 1.75);
assert.equal(visible.channels, 2); assert.equal(visible.data.length, visible.nx * visible.ny * 2);
assert.ok(sample(visible, 80, 40, 0) > 60 && sample(hidden, 80, 40, 0) < 60, 'field shading responds to eye height');
const low = viewshed(T, 80, 120, 1.6, 1.2, 150, .42);
assert.ok(sample(low, 80, 40, 0) < sample(visible, 80, 40, 0), 'field shading responds to target posture');
T.obj.fill(0); T.flags.fill(0);
T.stampRect(80, 80, 160, 36, 0, k => { T.veg[k] = 1; });
const wooded = viewshed(T, 80, 120, 1.6, 1.2, 150, 1.75);
assert.ok(sample(wooded, 80, 40, 0) > 180 && sample(wooded, 80, 40, 1) < 100, 'woods conceal without becoming a solid wall');
assert.equal(sightLine(T, 80, 120, 1.6, 80, 40).state, 'concealed');
T.veg.fill(0); T.smokes.push({ x: 80, y: 80, r: 18, k: .2 });
const smoked = viewshed(T, 80, 120, 1.6, 1.2, 150, 1.75);
assert.ok(sample(smoked, 80, 40, 0) > 180 && sample(smoked, 80, 40, 1) < 30, 'smoke has its own concealment channel');
T.smokes.length = 0;
const g = new Game({ blueRole: 'defend' }), u = g.unit(0, 'S1'), m = u.men[0];
g.T = T;
m.x = 80; m.y = 120; m.stance = PRONE; m.inB = false; u.x = 88; u.y = 114;
let observer = unitObserver(T, u);
assert.deepEqual([observer.x, observer.y, observer.eyeH], [80, 120, .36], 'preview uses a real observer, not the squad centre');
assert.ok(Math.abs(g.eyes(0).find(e => e.x === 80 && e.y === 120).z - 5 - .36) < 1e-8, 'crawling observers have crawling eyes in the sim');
m.inB = true; observer = manObserver(T, m); assert.equal(observer.eyeH, 1.5, 'window eyes match combat');

function clearRange(distance) {
  const game = new Game({ forces: [{ rifle: 1 }, { rifle: 1 }] });
  game.T = new Terrain(1000, 200);
  const [blue, red] = game.units;
  for (const u of [blue, red]) {
    u.x = u.side === 0 ? 100 : 100 + distance;
    u.y = 100;
    u.bld = -1;
    for (const m of u.men) Object.assign(m, { x: u.x, y: u.y, inB: false, stance: CROUCH });
  }
  return { game, blue, red };
}
{
  const { game, blue, red } = clearRange(310);
  game.rng = () => 0;
  game.t = .5;
  game.stepSpotting();
  assert.equal(game.contacts(0).length, 0, 'one distant look does not reveal a confirmed contact');
  assert.deepEqual(game.roughContacts(0), [{ x: 420, y: 100, t: .5, uid: red.uid }]);
  assert.ok(!game.roughContacts(1).some(c => c.uid === red.uid), 'the rough report is private to the observing side');
  const selectTargets = () => {
    for (const m of blue.men) m.pickT = 0;
    stepCombat(game, 0, true);
  };
  selectTargets();
  assert.ok(blue.men.every(m => m.target === null), 'a rough contact cannot trigger automatic fire');
  game.t += RULES.spot.confirmWithin + .5;
  game.stepSpotting();
  assert.equal(game.contacts(0).length, 0, 'a glimpse outside the confirmation window starts a fresh sighting');
  game.t += .5;
  game.stepSpotting();
  assert.equal(game.roughContacts(0).length, 0);
  assert.equal(game.contacts(0)[0].x, red.x, 'a timely second look confirms the target');
  selectTargets();
  assert.ok(blue.men.some(m => m.target?.unit === red), 'a clear confirmed target can be acquired normally');

  const near = clearRange(120).game;
  near.rng = () => 0;
  near.t = .5;
  near.stepSpotting();
  assert.equal(near.contacts(0).length, 1, 'a successful nearby sighting confirms immediately');
}
{
  const pressureAt = (distance, weapon) => {
    const { game, blue, red } = clearRange(distance);
    const [shooter] = blue.men, [target] = red.men;
    for (const m of game.men) if (m !== shooter && m !== target) m.state = DOWN;
    red.fireMode = 'hold';
    red.facing = Math.PI;
    game.rng = Object.assign(() => .99, { range: (lo, hi) => (lo + hi) / 2 });
    Object.assign(shooter, { w: weapon, cd: 0, pickT: 1, aimT: 0, target });
    target.visT = 10;
    stepCombat(game, 0, true);
    assert.ok(game.events.some(e => e.type === 'shot'));
    return target.supp;
  };
  assert.equal(pressureAt(300, 'rifle'), .5 * pressureAt(200, 'rifle'), 'standard rifle suppression tapers past effective range');
  assert.equal(pressureAt(300, 'hmg'), pressureAt(200, 'hmg'), 'the heavy machine gun keeps its suppression role');
}

const R = new Terrain(160, 120); R.ground.fill(5);
let reports = [];
const world = { T: R, nav: new Nav(R), sides: [{ role: 'defend' }], map: { flags: [] }, contacts: () => reports };
Object.defineProperty(world, 'units', { get: () => { throw new Error('routing inspected live enemy units'); } });
const routes = new TacticalRoutes(world);
const path = type => world.nav.find(MC.INF, 20, 40, 140, 40, routes.options(0, type));
const directRoute = path('sneak');
reports = [{ id: 'c1', x: 80, y: 10, age: 0, kind: 'rifle', inBuilding: false }];
R.stampLine(40, 60, 120, 60, 3, k => { R.obj[k] = 2.5; R.flags[k] |= F.WALL; }); world.nav.build();
const coveredRoute = path('sneak'), rushed = path('rush');
assert.ok(coveredRoute.some(p => p[1] > 64), 'a known firing position makes Sneak choose the masked side of the wall');
assert.ok(rushed.every(p => p[1] < 48), 'Rush still uses the direct route');
assert.ok(directRoute.every(p => p[1] < 48), 'an unknown enemy does not cause an unexplained detour');
const description = routes.describe(0, 'rush', 'rifle', rushed);
assert.ok(description.exposedM > 0 && description.parts.some(p => p.exposed));
R.stampLine(40, 60, 120, 60, 3, k => { R.obj[k] = 1.1; });
const spot = world.nav.idx(80, 92);
const standingRisk = routes.options(0, 'move').dangerAt(spot), crawlingRisk = routes.options(0, 'sneak').dangerAt(spot);
assert.ok(crawlingRisk < standingRisk, 'route risk uses the planned movement posture');
R.obj.fill(0); R.markDirty(0, 0, R.nx - 1, R.ny - 1);
const openRisk = routes.options(0, 'move').dangerAt(spot);
const los = R.los.bind(R);
let calls = 0;
R.los = (...args) => { calls++; return los(...args); };
R.markDirty(2, 2, 3, 3);
assert.equal(routes.options(0, 'move').dangerAt(spot), openRisk);
assert.equal(calls, 0, 'a distant terrain edit keeps the observer ray cached');
R.stampLine(40, 60, 120, 60, 3, k => { R.obj[k] = 2.5; });
const wallRisk = routes.options(0, 'move').dangerAt(spot);
assert.ok(wallRisk < openRisk, 'terrain edits invalidate cached sightlines');
assert.ok(calls > 0, 'the observer ray is recomputed when edited terrain can intersect it');
R.obj.fill(0); R.markDirty(0, 0, R.nx - 1, R.ny - 1);
assert.equal(routes.options(0, 'move').dangerAt(spot), openRisk);
calls = 0;
R.smokes.push({ x: 80, y: 55, r: 18, k: .2 });
assert.ok(routes.options(0, 'move').dangerAt(spot) < openRisk, 'new smoke invalidates cached risk');
assert.equal(calls, 0, 'smoke changes risk without repeating the terrain ray');
R.los = los;
R.smokes.length = 0;
reports[0].age = 31;
assert.equal(routes.options(0, 'move').dangerAt(spot), 0, 'stale reports do not remain precise firing threats forever');

const match = new Game({ seed: 7, blueRole: 'attack' }), squad = match.unit(0, 'R1'), hash = match.hash();
const preview = match.plan(0, squad.id, { type: 'sneak', x: 400, y: 680 });
assert.ok(preview.ok && preview.route && preview.route.parts.length > 0);
assert.equal(match.hash(), hash, 'route previews change no simulation state');
assert.ok(match.order(0, squad.id, { type: 'sneak', x: 400, y: 680 }).ok);
assert.deepEqual(squad.path.slice(1), preview.path.slice(1), 'preview and issued order use the same route model');

// Verify GPU packing without a graphics device, including the old developer harness's one-channel field.
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2 };
const uploads = [], textures = [];
const renderer = { device: { createTexture: spec => { textures.push(spec); return { ...spec.size, width: spec.size[0], height: spec.size[1], destroy() {} }; }, queue: { writeTexture: (...args) => uploads.push(args) } }, makeBindGroups() {} };
Renderer.prototype.setVis.call(renderer, { ...visible, rev: 1 });
assert.equal(textures[0].format, 'rg8unorm'); assert.equal(uploads[0][2].bytesPerRow, visible.nx * 2);
Renderer.prototype.setVis.call(renderer, { data: new Uint8Array(visible.nx * visible.ny).fill(255), nx: visible.nx, ny: visible.ny, rev: 2 });
assert.equal(uploads[1][1].length, visible.nx * visible.ny * 2);
assert.ok(uploads[1][1].every(value => value === 255));
console.log('PASS: observer and target posture, rough contact confirmation, rifle pressure falloff, known-contact routing, terrain/smoke invalidation, preview agreement and GPU packing');
