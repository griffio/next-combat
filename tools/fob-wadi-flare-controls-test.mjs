import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/sim/game.js';
import { handFlareAim } from '../src/ui/flare-aim.js';
import { Overlay } from '../src/ui/overlay.js';
import { anchorCamera, worldProjection } from '../src/ui/camera.js';
import { clamp, dist } from '../src/util.js';

const game = new Game({ scenario: 'fob-wadi', seed: 41 });
game.startBattle();
const west = game.unit(0, 'R1'), east = game.unit(0, 'R2');
const selected = new Set([east.uid, west.uid]), side = game.defender;
const at = [west.x, west.y + 180];
const snapshot = game.hash(), next = game.rng.clone()();
const { unit, aim } = handFlareAim(game, side, selected, ...at);
assert.equal(unit, west, 'use the closest fit thrower in a mixed selection');
assert.ok(aim.ok && aim.clipped);
assert.deepEqual(aim, game.plan(side, unit.id, { type: 'flare', x: at[0], y: at[1] }));
assert.equal(game.hash(), snapshot);
assert.equal(game.rng.clone()(), next);

for (const sign of [1, -1]) {
  const calls = [], ctx = new Proxy({}, { get: (o, key) => key in o ? o[key]
    : key === 'measureText' ? text => ({ width: text.length * 6 }) : (...args) => calls.push([key, ...args]) });
  const overlay = new Overlay({ getContext: () => ctx });
  overlay.w = 800; overlay.h = 600;
  const { X, Y } = worldProjection({ x: 500, y: 320, zoom: 2 }, 800, 600, sign);
  const draw = (type, target) => {
    calls.length = 0;
    overlay.drawFlarePreview({ game, side, selected }, X, Y, 2, type, target);
  };
  const hasRing = (x, y, r) => calls.some(c => c[0] === 'arc' && c[1] === X(x) && c[2] === Y(y) && c[3] === r * 2);
  draw('flare', at);
  assert.ok(hasRing(aim.m.x, aim.m.y, game.lighting.flares.flare.range), 'range starts at the validator-selected thrower');
  assert.ok(hasRing(aim.x, aim.y, aim.scatter) && hasRing(aim.x, aim.y, aim.radius), 'scatter and coverage are drawn at the clipped aim');
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('SHORT')));
  const toc = game.flags[0], support = game.lighting.flares.illumination;
  draw('illumination', null);
  assert.ok(hasRing(toc.x, toc.y, support.range) && hasRing(toc.x, toc.y, support.minRange), 'both support limits appear as soon as aiming starts');
  draw('illumination', [toc.x, toc.y]);
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('from the command post')));
  assert.ok(!hasRing(toc.x, toc.y, support.radius));
  draw('illumination', [toc.x, toc.y + support.minRange + 10]);
  assert.ok(hasRing(toc.x, toc.y + support.minRange + 10, support.radius));
}

// Run the same event handlers used by the browser without booting the renderer.
const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const keys = source.slice(source.indexOf('const FORM_KEYS'), source.indexOf('// an intercepted'));
const code = source.slice(source.indexOf('class App {'), source.indexOf('\nconst app = new App();'));
const App = new Function('clamp', 'dist', 'anchorCamera', 'handFlareAim', `${keys}\n${code}\nreturn App;`)(clamp, dist, anchorCamera, handFlareAim);
const oldWindow = globalThis.window, oldDocument = globalThis.document;
const globalHandlers = {}, handlers = {};
globalThis.window = { addEventListener: (type, fn) => { globalHandlers[type] = fn; } };
globalThis.document = { addEventListener() {} };
try {
  const hints = [], ov = { addEventListener: (type, fn) => { handlers[type] = fn; }, setPointerCapture() {} };
  const app = Object.assign(Object.create(App.prototype), {
    game, ov, side, screen: 'battle', armed: null, selected, keys: new Set(), minZoom: () => 1,
    viewSign: 1, viewW: 800, viewH: 600, cam: { x: 500, y: 390, zoom: 1 },
    s2w: (x, y) => [x, y], ui() {}, hud: { update() {}, hint: message => hints.push(message) },
  });
  app.bindInput();
  const key = code => globalHandlers.keydown({ code, preventDefault() {} });
  const point = (type, pointerId, [x, y], pointerType = 'touch', button = 0) =>
    handlers[type]({ type, pointerId, clientX: x, clientY: y, pointerType, button });
  const hand = west.flares, other = east.flares, priorOrder = west.order;
  key('KeyY');
  assert.equal(app.armed, 'flare');
  point('pointerdown', 1, at, 'mouse'); point('pointerup', 1, at, 'mouse');
  assert.equal(west.flares, hand - 1);
  assert.equal(east.flares, other, 'one command spends just one flare');
  assert.equal(west.order, priorOrder, 'the throw leaves movement and combat orders intact');
  assert.ok(dist(game.flares[0].x, game.flares[0].y, aim.x, aim.y) <= aim.scatter);
  assert.match(hints.at(-1), /thrown short/);
  key('KeyY');
  point('pointerdown', 2, at, 'mouse', 2); point('pointerup', 2, at, 'mouse', 2);
  assert.equal(app.armed, null, 'right click cancels the pending flare');
  assert.equal(west.order, priorOrder);

  app.selected.clear();
  const stock = game.illumination.left, tof = [500, 430];
  key('KeyU');
  assert.equal(app.armed, 'illumination', 'support can be armed with no unit selected');
  const camera = { ...app.cam };
  point('pointerdown', 3, [500, 405]); point('pointermove', 3, tof);
  assert.deepEqual(app.cam, camera, 'aiming on touch does not pan');
  assert.equal(game.illumination.left, stock);
  point('pointercancel', 3, tof);
  point('pointerdown', 4, tof); point('pointerdown', 5, [510, 430]);
  point('pointerup', 4, tof); point('pointerup', 5, [510, 430]);
  assert.equal(game.illumination.left, stock, 'neither cancellation nor a two-finger gesture spends a mission');
  point('pointerdown', 6, [500, 405]); point('pointermove', 6, tof); point('pointerup', 6, tof);
  assert.equal(game.illumination.left, stock - 1);
  assert.equal(app.armed, null);
  assert.deepEqual([game.flares.at(-1).x, game.flares.at(-1).y], tof);
  key('KeyU');
  assert.equal(app.armed, null);
  assert.match(hints.at(-1), /reloading/);
  app.game = new Game();
  app.deploying = true;
  app.selected.add(0);
  const hintCount = hints.length;
  key('KeyU'); key('KeyY');
  assert.equal(app.armed, null, 'flare keys are inactive outside Wadi');
  assert.equal(hints.length, hintCount);
} finally {
  globalThis.window = oldWindow; globalThis.document = oldDocument;
}
console.log('Hold the Wadi flare controls passed: shared aim, range and coverage preview, one thrower, mouse and keyboard, touch drag and cancellation.');
