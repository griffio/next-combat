import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Game } from '../src/sim/game.js';
import { PRONE, STAND, STANCE_H } from '../src/sim/data.js';
import { makeRng, dist, clamp } from '../src/util.js';
import { unitObserver } from '../src/sim/sight.js';
import { deploymentPreview, deploymentObserver, deploymentLaneUnits } from '../src/ui/deployment-preview.js';
import { FireLaneCache } from '../src/ui/fire-lanes.js';
import { applyViewshedPatches, viewshed, viewshedTerrainUpdate } from '../src/ui/viewshed.js';
import { worldProjection, anchorCamera } from '../src/ui/camera.js';
import { Overlay } from '../src/ui/overlay.js';

for (const seed of [0, 7, 0xffffffff]) {
  const rng = makeRng(seed); for (let i = 0; i < 37; i++) rng();
  const copy = rng.clone(), other = rng.clone();
  for (let i = 0; i < 100; i++) assert.equal(copy(), other(), 'clones start at the same current random state');
  const fresh = rng.clone(); assert.equal(rng(), fresh(), 'cloning does not advance the original');
}
const dragAt = (g, id, x, y) => ({ u: g.unit(0, id), x, y, check: g.deployCheck(0, id, x, y) });
const places = team => team.men.map(m => [m.x, m.y, m.inB, m.si]);
// Exercise real settling in open ground, earthworks, buildings and a shared trench, with several RNG states.
for (const seed of [1, 4, 19]) for (const [id, x, y] of [
  ['R1', 320, 510], ['S1', 194, 514], ['R1', 526, 592], ['C1', 340, 540], ['T1', 600, 600], ['M1', 650, 600],
]) {
  const g = new Game({ seed, blueRole: 'defend' }), drag = dragAt(g, id, x, y);
  assert.ok(drag.check.ok, `${id} at ${x},${y}: ${drag.check.why}`);
  const before = g.hash(), state = JSON.stringify(g.units.map(u => [u.uid, u.position, u.bld, u.order, places(u)]));
  const next = g.rng.clone()(), revision = g.T.revision;
  const plan = deploymentPreview(g, drag, 0);
  if (drag.check.bld >= 0) assert.equal(unitObserver(g.T, plan).eyeH, 1.5, 'building previews observe from a window');
  assert.ok(plan && plan !== drag.u); assert.equal(g.hash(), before);
  assert.equal(g.rng.clone()(), next); assert.equal(g.T.revision, revision);
  assert.equal(JSON.stringify(g.units.map(u => [u.uid, u.position, u.bld, u.order, places(u)])), state, 'preview changes no placement, reservations or orders');
  assert.equal(g.events.length, 0); assert.equal(g.log.length, 0);
  const again = deploymentPreview(g, drag, 0); assert.deepEqual(places(again), places(plan), 'repeated previews are stable');
  assert.ok(g.deploy(0, id, x, y).ok);
  assert.deepEqual(places(drag.u), places(plan), 'dropping agrees with the predicted slots/windows');
  assert.equal(drag.u.facing, plan.facing); assert.equal(drag.u.position, plan.position); assert.equal(drag.u.bld, plan.bld);
}

const attacking = new Game({ blueRole: 'attack' });
const attackDrop = [200, 350, 650, 850].map(x => dragAt(attacking, 'R1', x, 925)).find(d => d.check.ok);
assert.ok(attackDrop);
const attackPlan = deploymentPreview(attacking, attackDrop, 0);
assert.ok(attacking.deploy(0, 'R1', attackDrop.x, attackDrop.y).ok);
assert.deepEqual(places(attacking.unit(0, 'R1')), places(attackPlan), 'attacker deployment uses the same preview rules');

const g = new Game({ seed: 7, blueRole: 'defend' });
assert.ok(g.deploy(0, 'S1', 320, 510).ok);
const drag = dragAt(g, 'C1', 320, 510), preview = deploymentPreview(g, drag, 0), u = drag.u;
const reserved = new Set(g.unit(0, 'S1').men.map(m => `${m.sx},${m.sy}`));
assert.ok(preview.men.every(m => !reserved.has(`${m.x},${m.y}`)), 'shared preview avoids our existing places');
const observer = deploymentObserver(g, new Set([u.uid]), true, drag, preview);
assert.deepEqual([observer.x, observer.y], [preview.men[0].x, preview.men[0].y]);
assert.notDeepEqual([observer.x, observer.y], [u.men[0].x, u.men[0].y], 'prospective eyes do not remain at the old post');
const selected = new Set([u.uid, g.unit(0, 'S1').uid]);
let planned = deploymentLaneUnits(g, selected, true, drag, preview);
assert.equal(planned[0], preview); assert.equal(planned[1], g.unit(0, 'S1'));
assert.equal(new FireLaneCache().get(g.T, planned, 0).teams, 2, 'the dragged team and supporting team both contribute');
g.setFireMode(0, u.id, 'hold');
assert.equal(new FireLaneCache().get(g.T, deploymentLaneUnits(g, selected, true, drag, deploymentPreview(g, drag, 0)), 0).teams, 1, 'preview respects Hold fire');
g.setFireMode(0, u.id, 'ambush');
const invalid = { ...drag, check: { ok: false, why: 'outside the deployment zone' } };
assert.equal(deploymentPreview(g, invalid, 0), null);
assert.equal(deploymentObserver(g, new Set([u.uid]), true, invalid, null), null, 'invalid drops never show the old observer');
assert.deepEqual(deploymentLaneUnits(g, selected, true, invalid, null), [g.unit(0, 'S1')]);
assert.equal(deploymentObserver(g, new Set([u.uid]), false, drag, preview).x, unitObserver(g.T, u).x, 'battle view uses actual troops');
g.tickN = 1; assert.equal(deploymentPreview(g, drag, 0), null); g.tickN = 0;
assert.equal(deploymentPreview(g, drag, 1), null, 'another side cannot preview this team');

// A hidden occupant cannot change the preview or expose itself through a capacity/slot calculation.
const concealed = g.units.filter(o => o.side === 1);
g.units = g.units.map(o => o.side === 0 ? o : new Proxy(o, { get: (_, key) => { if (key === 'side') return 1; throw Error(`preview read enemy ${String(key)}`); } }));
assert.deepEqual(places(deploymentPreview(g, drag, 0)), places(preview));
g.units = g.units.map(o => o.side === 0 ? o : concealed.shift());

// Exercise the actual App observer cache and input handlers without booting the GPU/browser shell.
const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const App = new Function('deploymentObserver', 'viewshed', 'viewshedTerrainUpdate', 'STANCE_H', 'dist', 'clamp', 'anchorCamera',
  `${source.slice(source.indexOf('class App {'), source.indexOf('\nconst app = new App();'))}; return App;`)(deploymentObserver, viewshed, viewshedTerrainUpdate, STANCE_H, dist, clamp, anchorCamera);
const app = Object.assign(Object.create(App.prototype), { game: g, screen: 'battle', selected: new Set([u.uid]), deploying: true,
  dragUnit: drag, deploymentView: preview, visRev: 0, time: 0, sightTarget: 0, side: 0 });
app.updateVis(); assert.equal(app.visAt.preview, true); assert.equal(app.visAt.x, observer.x);
app.dragUnit = null; app.updateVis(); assert.equal(app.visAt.preview, false); assert.equal(app.visAt.x, unitObserver(g.T, u).x);
app.dragUnit = invalid; app.deploymentView = null; app.updateVis(); assert.equal(app.vis, null); assert.equal(app.visAt, null);

// A worker refresh may span several frames during combat. Only a change of observer or preview clears the mask.
{
  const game = new Game({ scenario: 'church' });
  const requests = [];
  const worker = { postMessage: request => requests.push(request), terminate() {} };
  const rifle = game.unit(0, 'R1'), lead = rifle.men[0];
  lead.inB = false; lead.stance = STAND;
  const live = Object.assign(Object.create(App.prototype), {
    game, screen: 'battle', selected: new Set([rifle.uid]), deploying: false,
    visRev: 0, viewRevision: 0, time: 0, sightTarget: 0, visWorker: worker,
  });
  const reply = value => {
    worker.onmessage({ data: { data: new Uint8Array([value, 255]), nx: 1, ny: 1, channels: 2 } });
    live.updateVis();
  };
  live.updateVis();
  reply(220);
  const firstMask = live.vis;
  game.smokes.push({ x: 515, y: 460, r: 5, k: 1 });
  live.updateVis();
  assert.equal(live.vis, firstMask, 'new smoke must not switch off sight shading');
  live.updateVis();
  assert.equal(requests.length, 2, 'frames keep using the old mask while one refresh is in flight');
  reply(180);
  assert.equal(live.vis.blendAt, live.time, 'small same-observer updates blend');
  live.time += .12;
  live.updateVis();
  assert.equal(live.visBlendUntil, null, 'the blend finishes even at a standstill');

  const smokeMask = live.vis;
  lead.stance = PRONE;
  live.updateVis();
  assert.equal(live.vis, smokeMask, 'going prone keeps the completed mask until its replacement arrives');
  assert.ok(requests.at(-1).args[2] < requests.at(-2).args[2]);
  const workerTerrain = structuredClone(requests[0].terrain);
  game.T.ground[game.T.nx + 1] += 1;
  game.T.markDirty(0, 0, 1, 1);
  reply(140);
  assert.equal(live.vis, smokeMask, 'an obsolete terrain result leaves the last completed mask visible');
  assert.equal(requests.at(-1).terrain, null, 'a local edit sends only the changed cells');
  assert.equal(requests.at(-1).patches[0].data.byteLength, 48);
  applyViewshedPatches(workerTerrain, requests.at(-1).patches);
  assert.deepEqual(workerTerrain.ground, game.T.ground);
  reply(120);
  assert.equal(live.vis.blendAt, null, 'a new observer posture snaps to the corrected mask');

  const proneMask = live.vis;
  game.smokes[0].r += 4;
  live.updateVis();
  const oldX = requests.at(-1).args[0];
  lead.x += 5;
  reply(110);
  assert.equal(live.vis, proneMask, 'a late result cannot replace the displayed mask after the observer moves');
  assert.equal(requests.at(-1).args[0], oldX + 5, 'the latest observer position is queued');
  reply(115);

  game.smokes[0].r += 4;
  live.updateVis();
  live.selected = new Set([game.unit(0, 'R2').uid]);
  live.updateVis();
  assert.equal(live.vis, null, 'selecting a different team clears the old view immediately');
  reply(100);
  assert.equal(live.vis, null, 'an outstanding reply cannot restore a different team’s mask');
  reply(90);
  live.sightTarget = 1;
  live.updateVis();
  assert.equal(live.vis, null, 'the previous target posture is cleared when the target changes');
  reply(80);
  const targetMask = live.vis;
  game.smokes[0].r += 4;
  live.updateVis();
  worker.onerror();
  assert.equal(live.vis, targetMask, 'worker failure keeps the last mask until the fallback computes one');
  live.updateVis();
  assert.notEqual(live.vis, targetMask);

  const oldRevision = game.T.revision;
  for (let i = 0; i < 33; i++) game.T.markDirty(i, 0, i, 0);
  assert.ok(viewshedTerrainUpdate(game.T, oldRevision).terrain, 'history overflow resynchronises the whole worker grid');
}

for (const sign of [1, -1]) {
  const calls = [], ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? s => ({ width: s.length * 6 }) : (...args) => calls.push([k, ...args]) });
  const overlay = new Overlay({ getContext: () => ctx }); overlay.w = 1000; overlay.h = 800;
  const cam = { x: 320, y: 510, zoom: 3 }, { X, Y } = worldProjection(cam, 1000, 800, sign);
  overlay.drawDeploy({ game: g, side: 0, cam, viewSign: sign, dragUnit: drag, deploymentView: preview }, X, Y, 3);
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('SIGHT PREVIEW')));
  assert.ok(calls.some(c => c[0] === 'arc' && c[1] === X(observer.x) && c[2] === Y(observer.y) && c[3] === 4));
}
const oldWindow = globalThis.window, oldDocument = globalThis.document;
globalThis.window = { addEventListener() {} }; globalThis.document = { addEventListener() {} };
try {
  const handlers = {}; app.ov = { addEventListener: (type, fn) => { handlers[type] = fn; }, setPointerCapture() {} };
  Object.assign(app, { selected, lanesOn: true, dragUnit: null, hud: { update() {} }, cam: { x: 500, y: 500, zoom: 2 }, keys: new Set(),
    pick: () => u, s2w: (x, y) => [x, y], select: uid => { app.selected.clear(); app.selected.add(uid); } });
  app.bindInput();
  const event = (type, x, y) => ({ type, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y });
  const beforeCancel = g.hash();
  handlers.pointerdown(event('pointerdown', u.x, u.y)); handlers.pointermove(event('pointermove', 320, 510));
  assert.equal(app.selected.size, 2, 'Fire lanes preserves supporting selections while dragging one team');
  handlers.pointercancel(event('pointercancel', 320, 510)); assert.equal(app.dragUnit, null); assert.equal(g.hash(), beforeCancel);
  app.lanesOn = false;
  handlers.pointerdown(event('pointerdown', u.x, u.y)); handlers.pointermove(event('pointermove', 320, 510));
  assert.equal(app.selected.size, 1, 'normal deployment keeps its single-team sight preview');
  handlers.pointercancel(event('pointercancel', 320, 510));
} finally { globalThis.window = oldWindow; globalThis.document = oldDocument; }
console.log('PASS: deployment previews, exact slots/windows, RNG isolation, both orientations, and continuous sight shading during worker refreshes');
