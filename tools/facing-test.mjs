import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/sim/game.js';
import { ambushWaiting, mayEngage, springAmbush } from '../src/sim/fire-control.js';
import { RULES } from '../src/sim/data.js';
import { Overlay } from '../src/ui/overlay.js';
import { anchorCamera, screenToWorld } from '../src/ui/camera.js';
import { clamp, dist } from '../src/util.js';

const game = new Game({ scenario: 'fob-wadi', seed: 41 });
const side = game.defender, sniper = game.unit(side, 'S1'), man = sniper.men[0];
const tower = game.buildings[sniper.bld], order = sniper.order;
assert.equal(tower.kind, 'tower');
assert.equal(sniper.fireMode, 'ambush');
assert.ok(game.faceUnit(side, sniper.id, 0).ok);
assert.ok(man.x > tower.x && man.inB, 'deployment puts the observer at the east window');
assert.equal(sniper.order, order);

game.startBattle();
const [x, y] = [man.x, man.y];
assert.ok(game.faceUnit(side, sniper.id, Math.PI).ok);
assert.deepEqual([man.x, man.y], [x, y], 'an active garrison walks to the new window');
assert.ok(man.sx < tower.x);
assert.equal(sniper.bld, tower.id);
assert.equal(sniper.path, null);
assert.equal(sniper.order, order);
assert.equal(sniper.fireMode, 'ambush');
assert.ok(mayEngage(sniper, x - 40, y, x, y));
assert.ok(!mayEngage(sniper, x + 40, y, x, y));
for (let i = 0; i < 50; i++) game.step();
assert.ok(man.x < tower.x && man.inB);
assert.ok(!game.faceUnit(side, sniper.id, 0, 251).ok);
assert.equal(sniper.facing, Math.PI, 'an invalid range does not partially apply the new direction');
assert.equal(sniper.ambushRange, 180);

const rifle = game.unit(side, 'R3'), building = game.buildings[rifle.bld];
assert.ok(building && building.kind !== 'tower');
assert.ok(game.setFireMode(side, rifle.id, 'hold').ok);
assert.ok(game.faceUnit(side, rifle.id, Math.PI / 2).ok);
assert.equal(rifle.bld, building.id);
assert.equal(rifle.fireMode, 'hold');
assert.ok(rifle.men[0].sy > building.y);

const ordinary = new Game({ seed: 1 });
ordinary.startBattle();
const team = ordinary.unit(0, 'R1');
const placements = team.men.map(m => [m.sx, m.sy]);
assert.equal(team.bld, -1);
assert.ok(ordinary.faceUnit(0, team.id, 0).ok);
assert.deepEqual(team.men.map(m => [m.sx, m.sy]), placements, 'turning in open cover keeps the occupied places');
assert.ok(ordinary.order(0, team.id, { type: 'move', x: team.x, y: team.y - 50 }).ok);
assert.ok(team.path);
assert.equal(team.heldFacing, null, 'a new route replaces the held direction');
const route = team.path;
assert.match(ordinary.faceUnit(0, team.id, Math.PI).why, /stop the unit/);
assert.equal(team.path, route);

// Exercise the browser's pointer handlers with a south-up camera and the simulation above.
const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const keys = source.slice(source.indexOf('const FORM_KEYS'), source.indexOf('// an intercepted'));
const code = source.slice(source.indexOf('class App {'), source.indexOf('\nconst app = new App();'));
const App = new Function('clamp', 'dist', 'anchorCamera', 'screenToWorld', 'ambushWaiting', 'RULES',
  `${keys}\n${code}\nreturn App;`)(clamp, dist, anchorCamera, screenToWorld, ambushWaiting, RULES);
const handlers = {}, globalHandlers = {};
const oldWindow = globalThis.window, oldDocument = globalThis.document;
globalThis.window = { addEventListener: (type, fn) => { globalHandlers[type] = fn; } };
globalThis.document = { addEventListener() {} };
try {
  const arcs = [], labels = [];
  const ctx = new Proxy({
    arc: (...args) => arcs.push(args),
    fillText: (...args) => labels.push(args),
    measureText: s => ({ width: s.length * 6 }),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const ov = { addEventListener: (type, fn) => { handlers[type] = fn; }, setPointerCapture() {}, style: {}, getContext: () => ctx };
  const app = Object.assign(Object.create(App.prototype), {
    game, ov, side, screen: 'battle', armed: null, selected: new Set([sniper.uid]), keys: new Set(), k: 1, time: 0,
    viewSign: -1, viewW: 800, viewH: 600, cam: { x: sniper.x, y: sniper.y, zoom: 2 },
    hud: { update() {}, hint() {} }, overlay: new Overlay(ov),
  });
  app.overlay.resize(app.viewW, app.viewH, 1);
  app.bindInput();
  const key = code => globalHandlers.keydown({ code, preventDefault() {} });
  const point = (type, pointerId, [clientX, clientY], pointerType = 'touch', button = 0) =>
    handlers[type]({ type, pointerId, clientX, clientY, pointerType, button });

  key('KeyQ');
  assert.equal(app.armed, null, 'the former shortcut does not arm an order');

  const handle = () => { app.overlay.draw(app); return app.overlay.facingHandle; };
  app.selected.clear();
  assert.equal(handle(), null);
  sniper.heldFacing = null;
  app.select(sniper.uid, false);
  let arrow = handle();
  assert.equal(arrow.u, sniper, 'selecting the unit shows a facing handle');
  assert.ok(arrow.tx > arrow.x, 'the west-facing arrow points right on the defender map');
  const tip = () => [arrow.tx, arrow.ty];
  const radius = () => dist(arrow.x, arrow.y, ...tip());

  point('pointerdown', 7, tip(), 'mouse');
  point('pointerup', 7, tip(), 'mouse');
  assert.equal(sniper.heldFacing, null, 'a click on the arrow does not give an order');
  point('pointermove', 7, tip(), 'mouse');
  assert.equal(ov.style.cursor, 'grab');
  point('pointerdown', 7, tip(), 'mouse');
  const left = [arrow.x - radius(), arrow.y];
  point('pointermove', 7, left, 'mouse');
  assert.ok(handle().tx < arrow.x, 'the arrow follows the mouse while dragging');
  assert.equal(sniper.facing, Math.PI, 'drag previews without changing actual facing');
  point('pointerup', 7, left, 'mouse');
  assert.ok(Math.abs(sniper.facing) < 1e-8, 'releasing applies the displayed bearing');
  assert.ok(man.sx > tower.x);
  assert.equal(sniper.bld, tower.id);
  assert.equal(sniper.order, order);
  assert.equal(sniper.ambushRange, 180, 'sweeping around the unit keeps the range at the same radius');

  arrow = handle();
  const touchTip = [arrow.tx - 19, arrow.ty];
  const right = [arrow.x + radius(), arrow.y];
  assert.equal(app.facingHandleAt(...touchTip, 'mouse'), null);
  point('pointerdown', 8, touchTip);
  assert.equal(app.turnDrag.u, sniper, 'touch can grab just outside the drawn handle');
  point('pointermove', 8, right);
  point('pointercancel', 8, right);
  assert.ok(Math.abs(sniper.facing) < 1e-8);
  arrow = handle();
  point('pointerdown', 9, tip());
  point('pointermove', 9, right);
  point('pointerdown', 10, [arrow.x, arrow.y + 80]);
  point('pointerup', 9, right);
  point('pointerup', 10, [arrow.x, arrow.y + 80]);
  assert.equal(app.turnDrag, null, 'a second finger hands the gesture over to pinch');
  assert.ok(Math.abs(sniper.facing) < 1e-8);
  point('pointerdown', 11, tip());
  point('pointermove', 11, right);
  const camera = { ...app.cam };
  point('pointerup', 11, right);
  assert.ok(Math.abs(Math.abs(sniper.facing) - Math.PI) < 1e-8);
  assert.deepEqual(app.cam, camera);
  assert.equal(app.armed, null, 'direct dragging never arms an order');

  arrow = handle();
  const initialSlots = [man.sx, man.sy], initialFacing = sniper.facing;
  const farther = [arrow.tx + 40 * arrow.rangeScale, arrow.ty];
  point('pointerdown', 15, tip(), 'mouse');
  point('pointermove', 15, farther, 'mouse');
  arcs.length = 0;
  const preview = handle();
  assert.equal(preview.range, 220);
  assert.ok(arcs.some(([x, y, r]) => x === arrow.x && y === arrow.y && r === 220 * app.cam.zoom), 'the wedge shows the pending range');
  assert.equal(sniper.ambushRange, 180, 'dragging previews the range until release');
  point('pointerup', 15, farther, 'mouse');
  assert.equal(sniper.ambushRange, 220);
  assert.equal(sniper.order, order);
  assert.deepEqual([man.sx, man.sy], initialSlots, 'resizing the ambush keeps the current windows');
  assert.equal(sniper.facing, initialFacing);
  assert.ok(ambushWaiting(sniper));

  arrow = handle();
  const shorter = [arrow.tx - 70 * arrow.rangeScale, arrow.ty];
  point('pointerdown', 16, tip());
  point('pointermove', 16, shorter);
  point('pointerup', 16, shorter);
  assert.equal(sniper.ambushRange, 150);
  assert.ok(!mayEngage(sniper, sniper.x - 160, sniper.y));

  arrow = handle();
  const nextStep = [arrow.tx + 10 * arrow.rangeScale, arrow.ty];
  point('pointerdown', 20, tip());
  point('pointerup', 20, nextStep);
  assert.equal(sniper.ambushRange, 160, 'one 10 m step can be set with a short radial drag');
  arrow = handle();
  point('pointerdown', 17, tip());
  point('pointermove', 17, [arrow.x + 300, arrow.y]);
  assert.equal(handle().range, RULES.ambushRangeLimits.max);
  point('pointerup', 17, [arrow.x + 300, arrow.y]);
  assert.equal(sniper.ambushRange, 250);
  arrow = handle();
  point('pointerdown', 18, tip());
  point('pointermove', 18, [arrow.x + 20, arrow.y]);
  assert.equal(handle().range, RULES.ambushRangeLimits.min);
  point('pointerup', 18, [arrow.x + 20, arrow.y]);
  assert.equal(sniper.ambushRange, 30);

  arrow = handle();
  point('pointerdown', 19, tip());
  point('pointermove', 19, [arrow.tx + 32, arrow.ty]);
  assert.ok(springAmbush(game, sniper, 'target'));
  const report = sniper.ambushReport;
  point('pointerup', 19, [arrow.tx + 32, arrow.ty]);
  assert.equal(sniper.ambushRange, 30);
  assert.equal(sniper.ambushReport, report, 'dragging does not rearm an ambush that sprang');
  arcs.length = labels.length = 0;
  const spent = handle();
  assert.equal(spent.range, null, 'a sprung ambush has a turn-only handle');
  assert.ok(labels.some(([text]) => text === 'Trigger 30 m · Sprung'));
  assert.ok(arcs.some(([x, y, r]) => x === spent.x && y === spent.y && r === 30 * app.cam.zoom));
  sniper.path = [[sniper.x, sniper.y], [sniper.x - 50, sniper.y]];
  labels.length = 0;
  assert.equal(handle(), null);
  assert.ok(labels.some(([text]) => text === 'Trigger 30 m · Sprung'), 'range stays visible without a facing handle');
  sniper.path = null;
  assert.ok(sniper.sprung);
  assert.equal(sniper.ambushReport, report);

  arrow = handle();
  point('pointerdown', 12, tip(), 'mouse');
  point('pointermove', 12, left, 'mouse');
  key('Escape');
  point('pointerup', 12, left, 'mouse');
  assert.ok(Math.abs(Math.abs(sniper.facing) - Math.PI) < 1e-8);
  assert.ok(app.selected.has(sniper.uid));
  point('pointerdown', 13, [200, 180], 'mouse');
  point('pointermove', 13, [225, 180], 'mouse');
  point('pointerup', 13, [225, 180], 'mouse');
  assert.notEqual(app.cam.x, camera.x, 'dragging the map away from the handle still pans');

  const setup = new Game({ scenario: 'fob-wadi', seed: 41 });
  const overwatch = setup.unit(side, 'S1');
  const post = setup.buildings[overwatch.bld];
  Object.assign(app, { game: setup, deploying: true, cam: { x: overwatch.x, y: overwatch.y, zoom: 3 } });
  app.select(overwatch.uid, false);
  arrow = handle();
  assert.equal(arrow.u, overwatch);
  const east = [arrow.x - radius() - 20 * arrow.rangeScale, arrow.y];
  point('pointerdown', 14, tip());
  point('pointermove', 14, east);
  point('pointerup', 14, east);
  assert.ok(overwatch.men[0].x > post.x && overwatch.men[0].inB, 'dragging the arrow during deployment turns the unit inside its tower');
  assert.equal(overwatch.ambushRange, 200, 'the same deployment drag sets direction and range');
  assert.equal(app.dragUnit, undefined);
  app.cam.x = overwatch.x - (app.viewW / 2 - 20) / app.cam.zoom;
  labels.length = 0;
  assert.ok(handle().tx < 0);
  assert.ok(labels.some(([text, x]) => text === 'Trigger 200 m' && x >= 0 && x <= app.viewW), 'a visible unit shows its range when the arrow tip is off-screen');
} finally {
  globalThis.window = oldWindow;
  globalThis.document = oldDocument;
}
console.log('Facing passed for window placement, ambush sectors, orders, and mouse and touch dragging.');
