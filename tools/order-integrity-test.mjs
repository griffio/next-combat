import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from '../src/sim/game.js';

const g = new Game({ blueRole: 'defend' });
assert.ok(g.deploy(0, 'R1', 320, 510).ok);
const dug = g.unit(0, 'R1'), original = { form: dug.form, order: dug.order, settled: dug.settled, position: dug.position,
  places: dug.men.map(m => [m.sx, m.sy]), fireMode: dug.fireMode };
dug.state = 'pinned'; dug.threat = { x: 320, y: 300 };
const rejected = g.order(0, dug.id, { type: 'move', x: 320, y: 410, form: 'line' });
assert.equal(rejected.ok, false); assert.match(rejected.why, /pinned/);
assert.equal(dug.form, original.form); assert.equal(dug.order, original.order); assert.equal(dug.settled, original.settled);
assert.equal(dug.position, original.position); assert.equal(dug.fireMode, original.fireMode);
assert.deepEqual(dug.men.map(m => [m.sx, m.sy]), original.places, 'refused formation/movement leaves prepared cover intact');
dug.state = 'steady';
const find = g.nav.find; g.nav.find = () => null;
assert.equal(g.order(0, dug.id, { type: 'sneak', x: 350, y: 600, form: 'file' }).ok, false);
assert.equal(dug.form, original.form); assert.equal(dug.order, original.order); assert.equal(dug.position, original.position);
assert.equal(dug.fireMode, original.fireMode, 'unreachable Sneak must not change fire discipline'); g.nav.find = find;

const h = new Game({ blueRole: 'attack' }), u = h.unit(0, 'R1');
assert.ok(h.order(0, u.id, { type: 'move', x: 400, y: 820 }).ok);
u.pathRef = null; u.pathD = null; u.path[0] = [u.x - 2, u.y - 1];
const livePath = u.path, pathText = JSON.stringify(u.path), liveOrder = u.order, next = h.rng.clone()();
const state = h.hash();
for (const form of ['wedge', 'line', 'file']) {
  assert.ok(h.plan(0, u.id, { type: 'sneak', x: 450, y: 820, form }).ok);
  assert.equal(u.path, livePath); assert.equal(JSON.stringify(u.path), pathText, 'preview cannot rewrite the live route start');
  assert.equal(u.pathRef, null); assert.equal(u.pathD, null, 'preview cannot initialise a live movement cache');
  assert.equal(u.order, liveOrder); assert.equal(u.form, 'wedge'); assert.equal(h.hash(), state); assert.equal(h.rng.clone()(), next);
}
h.pathDist(u); const distances = u.pathD, cachedPath = u.pathRef, cachedText = JSON.stringify(u.path);
h.plan(0, u.id, { type: 'defend', x: 450, y: 820, form: 'file' });
assert.equal(u.pathD, distances); assert.equal(u.pathRef, cachedPath); assert.equal(JSON.stringify(u.path), cachedText);
u.state = 'pinned'; u.threat = { x: u.x, y: u.y - 200 };
assert.equal(h.order(0, u.id, { type: 'move', x: u.x, y: u.y - 80, form: 'line' }).ok, false);
assert.equal(u.path, livePath); assert.equal(u.pathD, distances); assert.equal(u.order, liveOrder); assert.equal(u.form, 'wedge');

// A requested file has a different foremost position from an arrow. Preview and issue must use that same shape.
const close = new Game({ blueRole: 'attack' }), q = close.unit(0, 'R1');
q.x = 100; q.y = 920; q.facing = 0; q.bld = -1; q.path = null;
const order = { type: 'move', x: 115, y: 920, form: 'file' }, preview = close.plan(0, q.id, order);
assert.ok(preview.ok); assert.equal(preview.path.length, 0, 'the requested file is already within stopping distance');
assert.ok(close.order(0, q.id, order).ok); assert.equal(q.path, null); assert.equal(q.form, 'file');
// A terrain edit just before pausing must invalidate the UI preview even while the battle clock stays fixed.
const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const clock = { now: () => 1000 };
const App = new Function('PREVIEWED', 'performance', `${source.slice(source.indexOf('class App {'), source.indexOf('\nconst app = new App();'))}; return App;`)(new Set(['move']), clock);
let plans = 0;
const view = Object.assign(Object.create(App.prototype), { game: { t: 0, T: { revision: 0 }, map: { w: 1000, h: 1000 }, units: [{ uid: 0, form: 'wedge', state: 'steady', alive: true }], plan: () => { plans++; return { ok: true }; } },
  screen: 'battle', side: 0, selected: new Set([0]), armed: 'move', cursor: { x: 300, y: 400 }, hud: {},
  s2w: (x, y) => [x, y], groupPlaces: () => [[300, 400]] });
view.updatePreview(); view.updatePreview(); assert.equal(plans, 1, 'unchanged previews reuse the cached plan');
view.game.T.revision++; clock.now = () => 1200;
view.updatePreview(); assert.equal(plans, 2, 'new terrain refreshes a paused preview');
view.cursor.x += 16; clock.now = () => 1230;
view.updatePreview(); assert.equal(plans, 2, 'moving the pointer respects the route preview throttle');
assert.equal(view.previewRetryAt, 1290, 'a paused preview schedules its redraw after throttling');
clock.now = () => 1290;
view.updatePreview(); assert.equal(plans, 3, 'the final cursor position gets a preview without further movement');
assert.equal(view.previewRetryAt, null);

view.game.units.push({ uid: 1, form: 'wedge', state: 'steady', alive: true });
view.selected.add(1);
view.groupPlaces = (units, x, y) => units.map((_, i) => [x + i * 5, y]);
clock.now = () => 1400;
view.updatePreview();
assert.equal(plans, 4, 'only one route is calculated per frame for a group');
assert.equal(view.preview, null);
assert.equal(view.previewRetryAt, 1400, 'a paused view completes the group on subsequent frames');
clock.now = () => 1434;
view.updatePreview();
assert.equal(plans, 5);
assert.equal(view.preview.items.length, 2);

const previous = view.preview;
view.cursor.x += 40;
clock.now = () => 1534;
view.updatePreview();
assert.equal(view.preview, previous, 'the last full group remains visible while a replacement is built');
view.cursor.x += 40;
clock.now = () => 1568;
view.updatePreview();
assert.equal(view.preview.x, view.cursor.x - 40, 'moving the mouse does not starve a pending preview');
assert.equal(view.previewRetryAt, 1658, 'the final pointer location gets a refresh');
clock.now = () => 1658;
view.updatePreview();
clock.now = () => 1692;
view.updatePreview();
assert.equal(view.preview.x, view.cursor.x);

view.hud.actionMenu = { kind: 'move', target: [320.1, 451.3] };
view.updatePreview(); view.updatePreview();
assert.deepEqual([view.preview.x, view.preview.y], view.hud.actionMenu.target, 'menu preview uses the stored world target');
view.hud.actionMenu.target = [320.2, 451.6];
view.updatePreview(); view.updatePreview();
assert.deepEqual([view.preview.x, view.preview.y], view.hud.actionMenu.target, 'nearby menu targets do not reuse the previous preview');

const adaptive = Object.assign(Object.create(App.prototype), {
  gfx: { r: {} }, gl: { width: 2000, height: 1600 }, scale: 2, dpr: 2, gpuTimingSince: 0,
  resize() {},
});
for (const t of [1, 500, 1000, 2000]) {
  adaptive.gfx.r.gpuSample = { at: t, width: 2000, height: 1600, total: 4 };
  adaptive.adapt(t + 100);
}
assert.equal(adaptive.scale, 2, 'long gaps between frames do not lower resolution when GPU passes are fast');
for (const t of [2500, 3000, 3500, 4000]) {
  adaptive.gfx.r.gpuSample = { at: t, width: 2000, height: 1600, total: 24 };
  adaptive.adapt(t + 100);
}
assert.equal(adaptive.scale, 1.75, 'sustained GPU load lowers resolution');
console.log('PASS: refused orders preserve formation/cover/discipline, group previews spread work across frames, and requested formations agree at stopping distance');
