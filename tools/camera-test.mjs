import assert from 'node:assert/strict';
import { viewSignForRole, worldProjection, screenToWorld, anchorCamera, mapCoordinate, mapWorldCoordinate } from '../src/ui/camera.js';
import { Overlay } from '../src/ui/overlay.js';
import { bakeMapTerrain, Minimap } from '../src/ui/minimap.js';
import { Sound } from '../src/audio/audio.js';
import { Game } from '../src/sim/game.js';
import { F } from '../src/world/terrain.js';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
function canvas() {
  const calls = [], events = {};
  const ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? s => ({ width: s.length * 6 }) : (...args) => calls.push([k, ...args]) });
  return { calls, events, ctx, width: 200, height: 200, clientWidth: 200, offsetParent: {}, style: {},
    getContext: () => ctx, addEventListener: (k, f) => { events[k] = f; }, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 200 }) };
}
globalThis.document = { createElement: () => canvas() };
globalThis.window = { devicePixelRatio: 1 };
for (const role of ['attack', 'defend']) {
  const sign = viewSignForRole(role), cam = { x: 420, y: 380, zoom: 1.7 }, width = 1440, height = 900;
  const { X, Y } = worldProjection(cam, width, height, sign);
  // The world point toward the enemy must lie above the camera in either role.
  assert.ok(Y(cam.y + (role === 'defend' ? 100 : -100)) < height / 2);
  for (const [x, y] of [[250, 424], [508, 470], [762, 384], [8, 994]]) {
    const point = screenToWorld(cam, width, height, X(x), Y(y), sign);
    near(point[0], x); near(point[1], y);
  }
  // Wheel zoom, then a pinch which both moves and zooms its midpoint.
  for (const [sx, sy, ex, ey, zoom] of [[240, 610, 240, 610, 3.4], [240, 610, 400, 550, 5.1]]) {
    const world = screenToWorld(cam, width, height, sx, sy, sign);
    cam.zoom = zoom; anchorCamera(cam, width, height, ex, ey, ...world, sign);
    const after = screenToWorld(cam, width, height, ex, ey, sign);
    near(after[0], world[0]); near(after[1], world[1]);
  }
  const g = new Game({ seed: 7, blueRole: role });
  const app = { game: g, side: 0, cam: { x: 500, y: 500, zoom: 1 }, viewSign: sign, viewW: 1440, viewH: 900,
    selected: new Set(), deploying: true, k: 1, time: 0, screen: 'battle', reveal: false, tactics: true,
    s2w(x, y) { return screenToWorld(this.cam, this.viewW, this.viewH, x, y, this.viewSign); } };
  const before = g.hash(), mini = canvas(), map = new Minimap(mini, app);
  map.setGame(g); map.bake = () => {}; map.draw(1);
  const flag = g.flags[0], label = mini.calls.find(c => c[0] === 'fillText' && c[1] === flag.id);
  near(label[2], mapCoordinate(flag.x, g.map.w, 200, sign));
  near(label[3], mapCoordinate(flag.y, g.map.h, 200, sign) + 0.5);
  assert.ok(mini.calls.some(c => c[0] === 'fillText' && c[1] === (sign === -1 ? 'S ↑' : 'N ↑')));
  assert.equal(mini.calls.some(c => c[0] === 'rotate'), sign === -1);
  mini.events.pointerdown({ clientX: 60, clientY: 170, preventDefault() {} });
  near(app.cam.x, sign === -1 ? 750 : 250); near(app.cam.y, sign === -1 ? 250 : 750);
  for (const x of [0, 100, 250, 1000]) near(mapWorldCoordinate(mapCoordinate(x, 1000, 200, sign), 200, 1000, sign), x);
  const surface = canvas(), overlay = new Overlay(surface);
  overlay.resize(1440, 900, 1); overlay.draw(app);
  const zone = surface.calls.find(c => c[0] === 'strokeRect');
  assert.ok(zone[3] > 0 && zone[4] > 0, 'deployment rectangle must have positive screen dimensions');
  const zoneLabel = surface.calls.find(c => c[0] === 'fillText' && c[1] === 'YOUR DEPLOYMENT ZONE');
  if (zoneLabel) assert.ok(zoneLabel[2] >= zone[1] && zoneLabel[2] <= zone[1] + zone[3]);
  const enemy = g.units.find(u => u.side === 1);
  const rough = enemy.roughContact = { x: 340, y: 460, t: g.t };
  overlay.draw(app);
  assert.ok(surface.calls.some(c => c[0] === 'fillText' && c[1] === 'UNCONFIRMED'));
  mini.calls.length = 0;
  map.draw(1);
  assert.ok(mini.calls.some(c => c[0] === 'arc' && c[1] === mapCoordinate(rough.x, g.map.w, 200, sign)
    && c[2] === mapCoordinate(rough.y, g.map.h, 200, sign)));
  enemy.roughContact = null;
  const u = g.units.find(u => u.side === 0 && u.kind === 'rifle');
  const plan = g.plan(0, u.id, { type: 'defend', x: u.x, y: u.y, fx: u.x, fy: u.y + sign * -100 });
  app.preview = { kind: 'defend', x: u.x, y: u.y, items: [{ u, ...plan, facing: sign * -Math.PI / 2, bld: -1, places: [[u.x, u.y]] }] };
  const projection = worldProjection(app.cam, 1440, 900, sign);
  surface.calls.length = 0; overlay.drawPreview(app, projection.X, projection.Y, 1);
  const arc = surface.calls.find(c => c[0] === 'arc' && c[3] >= 20);
  const facing = (arc[4] + arc[5]) / 2;
  assert.ok(Math.sin(facing) < -0.9, 'facing arc must point up-screen toward the enemy');
  const sound = new Sound(); sound.frame({ cam: app.cam, viewSign: sign, viewW: 1440, viewH: 900 });
  assert.ok(sound.spatial(app.cam.x + 100 * sign, app.cam.y).pan > 0, 'screen-right sound must pan right');
  assert.equal(g.hash(), before, 'view changes must not change the simulation');
}

function raster() {
  const pixels = new Uint8ClampedArray(250 * 250 * 4), updates = [];
  const ctx = {
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData(img, x, y) {
      updates.push(img.width * img.height);
      for (let row = 0; row < img.height; row++) {
        const offset = row * img.width * 4;
        pixels.set(img.data.subarray(offset, offset + img.width * 4), ((y + row) * 250 + x) * 4);
      }
    },
  };
  return { pixels, updates, getContext: () => ctx };
}
const game = new Game({ seed: 4 });
const map = new Minimap(canvas(), { side: 0, selected: new Set(), cam: { x: 500, y: 500, zoom: 2 }, viewW: 900, viewH: 600, viewSign: 1 });
map.base = raster();
map.setGame(game); map.draw(.12);
const { T } = game, i = T.flags.findIndex(f => f & (F.HEDGE | F.WALL));
const x = (i % T.nx + .5) * T.cell, y = (Math.floor(i / T.nx) + .5) * T.cell;
T.addCrater(x, y, 7, 1); T.dirty = null;
assert.equal(T.flags[i] & (F.HEDGE | F.WALL), 0);
map.draw(.12);
const fresh = raster();
bakeMapTerrain(T, fresh);
assert.deepEqual(map.base.pixels, fresh.pixels, 'incremental terrain refresh matches a full rebuild');
assert.ok(map.base.updates[1] < 250 * 250 / 10, 'a crater only updates a small region of the minimap');

const small = canvas();
small.clientWidth = 128;
const wadiMap = new Minimap(small, { ...map.app, viewSign: -1 });
wadiMap.setGame(new Game({ scenario: 'fob-wadi', seed: 41 }));
wadiMap.bake = () => {};
wadiMap.draw(1);
const label = name => small.calls.find(call => call[0] === 'fillText' && call[1] === name);
assert.ok(label('Canal Road')[2] >= small.ctx.measureText('Canal Road').width + 2);
assert.ok(label('West Farm')[2] + small.ctx.measureText('West Farm').width <= small.clientWidth - 2);
assert.ok(label('South Drain')[3] < label('North Cut')[3], 'Wadi labels agree with the south-up compass');

console.log('PASS: both orientations, mouse/touch zoom anchors, minimap terrain updates and clicks, deployment overlay, facing arcs and positional sound');
