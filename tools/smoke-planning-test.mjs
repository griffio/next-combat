import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from '../src/sim/game.js';
import { RULES, OK, DOWN, W } from '../src/sim/data.js';
import { smokeThrowPlan } from '../src/sim/smoke.js';
import { stepShells, stepSmoke } from '../src/sim/combat.js';
import { Overlay } from '../src/ui/overlay.js';
import { worldProjection, anchorCamera } from '../src/ui/camera.js';
import { clamp, dist } from '../src/util.js';
const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
const g = new Game({ blueRole: 'attack' }), u = g.unit(0, 'R1');
u.x = 100; u.y = 200; u.bld = -1;
u.order = { type: 'sneak', x: 100, y: 300 }; u.path = [[100, 200], [100, 300]]; u.low = true; u.fireMode = 'hold';
u.men.forEach((m, i) => Object.assign(m, { x: 100 + i * 2, y: 200, inB: false, state: OK }));
const hash = g.hash(), order = u.order, path = u.path, ammo = u.smokes;
let randomCalls = 0; const gauss = g.rng.gauss; g.rng.gauss = () => { randomCalls++; return 0; };
const p = smokeThrowPlan(g, u, 200, 200);
assert.ok(p.ok && p.clipped); assert.equal(p.m, u.men.at(-1), 'thrower is the nearest fit man, not the squad centre');
near(p.x, 147); near(p.y, 200); near(p.shortfall, 53);
near(p.readyIn, RULES.grenade.smokeRange / W.smoke.proj + RULES.grenade.smokeGrow);
assert.equal(g.hash(), hash); assert.equal(randomCalls, 0); assert.equal(u.smokes, ammo, 'planning consumes no ammo or randomness');
const close = smokeThrowPlan(g, u, 120, 200); assert.ok(!close.clipped); near(close.x, 120);
const boundary = smokeThrowPlan(g, u, 147, 200); assert.ok(!boundary.clipped, 'exactly 35 m is in range');
u.men.at(-1).state = DOWN;
assert.equal(smokeThrowPlan(g, u, 200, 200).m, u.men.at(-2), 'the next fit man takes the throw'); u.men.at(-1).state = OK;
u.state = 'pinned'; assert.ok(smokeThrowPlan(g, u, 200, 200).ok, 'pinned teams may still throw smoke');
u.state = 'broken'; assert.match(smokeThrowPlan(g, u, 200, 200).why, /broken/); u.state = 'steady';
u.grenT = 3; assert.match(smokeThrowPlan(g, u, 200, 200).why, /last grenade/); u.grenT = 0;
u.smokes = 0; assert.match(smokeThrowPlan(g, u, 200, 200).why, /no smoke/); u.smokes = ammo;
assert.equal(smokeThrowPlan(g, u, NaN, null).ok, false);
const isolated = { t: 0, get units() { throw Error('enemy state read'); }, get rng() { throw Error('random state read'); } };
assert.ok(smokeThrowPlan(isolated, u, 200, 200).ok);
const result = g.throwSmoke(0, u.id, 200, 200), shell = g.shells.at(-1);
assert.ok(result.ok); near(shell.tx, p.x); near(shell.ty, p.y);
near(result.aim.readyIn, p.readyIn); assert.equal(u.smokes, ammo - 1); assert.equal(randomCalls, 2);
assert.equal(u.order, order); assert.equal(u.path, path); assert.ok(u.low); assert.equal(u.fireMode, 'hold');
for (let i = 0; i < 200 && !g.smokes.length; i++) { g.t += RULES.dt; stepShells(g, RULES.dt); }
assert.equal(g.smokes.length, 1); const cloud = g.smokes[0];
const landed = g.t;
for (let i = 0; i < Math.ceil(RULES.grenade.smokeGrow / RULES.dt); i++) { g.t += RULES.dt; stepSmoke(g, RULES.dt); }
near(cloud.r, p.radius); near(cloud.x, p.fullX); near(cloud.y, p.fullY);
near(g.t, p.readyIn, RULES.dt + .001); assert.ok(landed > 0, 'growth time includes flight'); g.rng.gauss = gauss;

// Exercise the real overlay with both world projections.
for (const sign of [1, -1]) {
  const calls = [], ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? text => ({ width: text.length * 6 }) : (...args) => calls.push([k, ...args]) });
  const overlay = new Overlay({ getContext: () => ctx }); overlay.w = 800; overlay.h = 600;
  const { X, Y } = worldProjection({ x: 150, y: 200, zoom: 3 }, 800, 600, sign);
  u.grenT = 0;
  overlay.drawSmokePreview({ game: g, side: 0, selected: new Set([u.uid]) }, X, Y, 3, [200, 200]);
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('SHORT 53 m')));
  const outer = calls.find(c => c[0] === 'arc' && c[3] === p.radius * 3);
  near(outer[1], X(p.fullX)); near(outer[2], Y(p.fullY));
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('full size ~8 s')));
  calls.length = 0; u.smokes = 0;
  overlay.drawSmokePreview({ game: g, side: 0, selected: new Set([u.uid]) }, X, Y, 3, [200, 200]);
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('no smoke grenades'))); u.smokes = ammo;
}

// Load the actual input class without running browser/GPU bootstrap. The handlers below are App.bindInput().
const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const App = new Function('clamp', 'dist', 'anchorCamera', `${source.slice(source.indexOf('class App {'), source.indexOf('\nconst app = new App();'))}; return App;`)(clamp, dist, anchorCamera);
const oldWindow = globalThis.window, oldDocument = globalThis.document;
globalThis.window = { addEventListener() {} }; globalThis.document = { addEventListener() {} };
try {
  const handlers = {}, taps = [], surface = { addEventListener: (type, fn) => { handlers[type] = fn; }, setPointerCapture() {} };
  const app = Object.assign(Object.create(App.prototype), { ov: surface, screen: 'battle', armed: 'smoke', selected: new Set([0]),
    cam: { x: 400, y: 300, zoom: 2 }, viewSign: 1, viewW: 800, viewH: 600, keys: new Set(), hud: {},
    s2w: (x, y) => [x, y], tap: (x, y) => taps.push([x, y]), context: () => taps.push(['context']), minZoom: () => 1 });
  app.bindInput();
  const event = (pointerId, x, y, pointerType = 'touch', type = 'pointerup') => ({ pointerId, clientX: x, clientY: y, pointerType, type, button: 0 });
  const camera = { ...app.cam };
  handlers.pointerdown(event(1, 120, 240)); handlers.pointermove(event(1, 170, 270));
  assert.deepEqual(app.cursor, { x: 170, y: 270 }); assert.deepEqual(app.cam, camera, 'aiming smoke does not pan');
  assert.equal(taps.length, 0, 'dragging does not throw early'); handlers.pointerup(event(1, 170, 270));
  assert.deepEqual(taps.pop(), [170, 270]); assert.equal(app.cursor, null);
  handlers.pointerdown(event(2, 120, 240)); handlers.pointermove(event(2, 180, 270)); handlers.pointercancel(event(2, 180, 270, 'touch', 'pointercancel'));
  assert.equal(taps.length, 0, 'cancelling does not issue an order'); assert.equal(app.cursor, null);
  handlers.pointerdown(event(3, 120, 240)); handlers.pointerdown(event(4, 240, 240));
  handlers.pointerup(event(3, 120, 240)); handlers.pointerup(event(4, 240, 240));
  assert.equal(taps.length, 0, 'two-finger gestures never throw smoke');
  handlers.pointerdown(event(5, 100, 200, 'mouse')); handlers.pointermove(event(5, 160, 260, 'mouse')); handlers.pointerup(event(5, 160, 260, 'mouse'));
  assert.deepEqual(taps.pop(), [160, 260], 'mouse dragging aims and throws too');
} finally { globalThis.window = oldWindow; globalThis.document = oldDocument; }
console.log('PASS: shared smoke aim, closest fit thrower, clipping, scatter, growth/flight/drift, order preservation, both views, touch/mouse aim, cancel and pinch');
