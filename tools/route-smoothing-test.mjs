import assert from 'node:assert/strict';
import { Terrain, F } from '../src/world/terrain.js';
import { Nav, MC } from '../src/sim/nav.js';
import { Game } from '../src/sim/game.js';
import { formationInfo } from '../src/ui/formation-info.js';
import { Overlay } from '../src/ui/overlay.js';
import { worldProjection } from '../src/ui/camera.js';
import { OK } from '../src/sim/data.js';

const transforms = [
  (x, y) => [x, y], (x, y) => [48 - x, y], (x, y) => [x, 48 - y], (x, y) => [48 - x, 48 - y],
  (x, y) => [y, x], (x, y) => [48 - y, x], (x, y) => [y, 48 - x], (x, y) => [48 - y, 48 - x],
];
for (const transform of transforms) for (const cls of [MC.INF, MC.TRACK]) {
  const T = new Terrain(48, 48), start = transform(14, 14), end = transform(38, 38), blocked = transform(18, 14);
  T.stampRect(...blocked, 3.9, 3.9, 0, k => { T.flags[k] = F.WRECK; });
  const nav = new Nav(T), path = nav.find(cls, ...start, ...end);
  assert.ok(path && !path.partial && path.length > 2, 'a long diagonal cannot smooth back across the blocked corner');
  // Independently sample a tiny footprint around the world segment, including its exact cell-boundary crossings.
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.ceil(length * 100);
    for (let j = 0; j <= steps; j++) for (const dx of [-.001, .001]) for (const dy of [-.001, .001]) {
      const x = a[0] + (b[0] - a[0]) * j / steps + dx, y = a[1] + (b[1] - a[1]) * j / steps + dy;
      assert.equal(T.flagsAt(x, y) & F.WRECK, 0, 'smoothed world segment clips a wreck');
    }
  }
  T.flags.fill(0); nav.build();
  assert.ok(Number.isFinite(nav.lineCost(cls, nav.idx(...start), nav.idx(...end), {})), 'an opened corner becomes usable');
}
for (const kind of ['building', 'wood']) {
  const T = new Terrain(48, 48);
  T.stampRect(18, 14, 3.9, 3.9, 0, k => { if (kind === 'building') T.flags[k] = F.BUILDING; else T.veg[k] = 1; });
  const nav = new Nav(T), a = nav.idx(14, 14), b = nav.idx(38, 38);
  assert.equal(nav.lineCost(MC.TRACK, a, b, {}), Infinity, `tank shortcut clips ${kind}`);
  assert.ok(Number.isFinite(nav.lineCost(MC.INF, a, b, {})), `infantry can traverse ${kind}`);
}

const g = new Game({ blueRole: 'attack' }), u = g.unit(0, 'R1'), hash = g.hash();
const arrow = formationInfo(u), line = formationInfo(u, 'line'), file = formationInfo(u, 'file');
assert.ok(arrow.wide && line.wide); assert.ok(line.width > arrow.width); assert.equal(file.width, 0); assert.equal(file.wide, false);
assert.ok(arrow.text.includes('File (I)')); assert.equal(file.text, 'Single file · follows the route');
assert.equal(formationInfo(g.unit(0, 'T1')), null);
const lone = { ...u, men: u.men.map((m, i) => ({ ...m, state: i ? 1 : OK })) };
assert.equal(formationInfo(lone).width, 0); assert.equal(formationInfo(lone).wide, false, 'spread uses surviving men');
const plan = g.plan(0, u.id, { type: 'sneak', x: 400, y: 820, form: 'file' });
assert.ok(plan.ok); assert.equal(plan.form, 'file'); assert.equal(u.form, 'wedge'); assert.equal(g.hash(), hash, 'preview formation leaves the team unchanged');
assert.ok(g.order(0, u.id, { type: 'sneak', x: 400, y: 820, form: 'file' }).ok);
assert.deepEqual(u.path.slice(1), plan.path.slice(1), 'issued route agrees with preview');

for (const sign of [1, -1]) {
  const calls = [], ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === 'measureText' ? s => ({ width: s.length * 6 }) : (...args) => calls.push([k, ...args]) });
  const overlay = new Overlay({ getContext: () => ctx }), { X, Y } = worldProjection({ x: 400, y: 820, zoom: 2 }, 1000, 800, sign);
  const app = { game: g, viewSign: sign, preview: { kind: 'sneak', x: 400, y: 820, items: [{ u, ...plan, form: 'line' }] } };
  overlay.drawPreview(app, X, Y, 2);
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1].includes('Abreast') && c[1].includes('File (I)')), 'Sneak preview describes its planned formation');
}
console.log('PASS: blocked-corner smoothing in eight directions, infantry/tank rules, reopened corners, surviving formation spread, preview/order agreement and both views');
