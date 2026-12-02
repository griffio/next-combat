import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { suppress, explode } from '../src/sim/combat.js';
import { noteIncomingFire, incomingFire } from '../src/sim/incoming-fire.js';
import { unitFeedback, selectionFeedback } from '../src/ui/unit-feedback.js';
import { Overlay } from '../src/ui/overlay.js';
import { RULES } from '../src/sim/data.js';

const team = () => ({ alive: true, facing: 0 });
const u = team();
noteIncomingFire(u, 0, 100, 100, 200, 100, 18);
let report = incomingFire(u, 0);
assert.equal(report.bearings, 'E'); assert.equal(report.crossfire, false); assert.equal(report.flanked, false);
noteIncomingFire(u, 0, 100, 100, 200, 200, 18);
assert.equal(incomingFire(u, 0).crossfire, false, 'adjacent bearings from a single firing area are not crossfire');
noteIncomingFire(u, 0, 100, 100, 0, 100, 18);
report = incomingFire(u, 0); assert.ok(report.crossfire && report.flanked);
assert.equal(report.bearings, 'E / SE / W');
assert.ok(incomingFire(u, 3).crossfire, 'a significant recent warning stays readable while the bearings fade');
assert.equal(incomingFire(u, RULES.incomingFire.life).sectors.length, 0, 'stale directions disappear');
const wrap = team();
noteIncomingFire(wrap, 1, 100, 100, 200, 0, 18); noteIncomingFire(wrap, 1, 100, 100, 200, 100, 18);
assert.equal(incomingFire(wrap, 1).crossfire, false, 'NE/E wraparound remains adjacent');
const north = team();
noteIncomingFire(north, 2, 100, 100, 0, 0, 18); noteIncomingFire(north, 2, 100, 100, 200, 0, 18);
assert.equal(incomingFire(north, 2).crossfire, true, 'NW/NE are separated by 90 degrees');
const faint = team(); noteIncomingFire(faint, 0, 100, 100, 0, 100, 1);
assert.equal(incomingFire(faint, 0).sectors.length, 0, 'negligible pressure does not clutter the display');
const unknown = team(); noteIncomingFire(unknown, 0, 100, 100, NaN, 100, 18); noteIncomingFire(unknown, 0, 100, 100, 100, 100, 18);
assert.equal(unknown.incomingFire, undefined, 'invalid or point-blank origins cannot invent a bearing');
const long = team(); for (let i = 0; i < 200; i++) noteIncomingFire(long, i / 20, 100, 100, 200, 100, 6);
assert.equal(long.incomingFire.length, 8); assert.ok(long.incomingFire.every(p => !p || p.pressure <= 100));
assert.deepEqual(Object.keys(long.incomingFire[0]).sort(), ['pressure', 't'], 'records contain no source coordinates, distance, identity or live references');
assert.ok(!JSON.stringify(long.incomingFire).includes('200'));

const g = new Game({ blueRole: 'attack' }), squad = g.unit(0, 'R1'), m = squad.men[0];
m.inB = false; m.supp = 0; squad.facing = 0;
const next = g.rng.clone()(), order = squad.order, mode = squad.fireMode, before = g.hash(), log = g.log.length, events = g.events.length;
noteIncomingFire(squad, g.t, m.x, m.y, m.x + 100, m.y, 18);
assert.equal(g.hash(), before); assert.equal(g.rng.clone()(), next); assert.equal(squad.order, order); assert.equal(squad.fireMode, mode);
assert.equal(g.log.length, log); assert.equal(g.events.length, events, 'direction samples generate no per-round reports');
suppress(g, m, 6, m.x + 100, m.y); assert.equal(m.supp, 6, 'front suppression keeps its normal amount');
suppress(g, m, 6, m.x - 100, m.y); assert.equal(m.supp, 15, 'existing flank multiplier remains unchanged');
assert.equal(incomingFire(squad, g.t).flanked, false, 'one light flank burst does not trigger the warning');
noteIncomingFire(squad, g.t, m.x, m.y, m.x - 100, m.y, 18);
assert.ok(incomingFire(squad, g.t).flanked);
assert.equal(unitFeedback(g, squad).primary, 'Crossfire');
assert.ok(unitFeedback(g, squad).detail.includes('Approx. incoming fire: E / W'));
squad.state = 'pinned'; squad.fireMode = 'hold';
let feedback = unitFeedback(g, squad);
assert.equal(feedback.primary, 'Pinned'); assert.ok(feedback.task.includes('Crossfire') && feedback.task.includes('Hold fire'));
squad.state = 'broken'; assert.equal(unitFeedback(g, squad).primary, 'Broken');
assert.ok(selectionFeedback(g, [squad, g.unit(0, 'R2')]).detail.includes('1 crossfire warning'));
squad.alive = false; assert.equal(incomingFire(squad, g.t).sectors.length, 0); assert.equal(unitFeedback(g, squad).primary, 'Lost');
squad.alive = true; g.t = RULES.incomingFire.life + 1;
assert.equal(unitFeedback(g, squad).incoming.sectors.length, 0);

// A blast alone has no reliable shooter bearing. It must not produce a cue toward the explosion.
const h = new Game({ blueRole: 'attack' }), hit = h.unit(0, 'R1').men[0];
explode(h, hit.x + 1, hit.y, { name: 'test burst', he: { r: 4, power: .1 } }, null);
assert.equal(h.unit(0, 'R1').incomingFire, undefined);

// Draw the actual coarse arcs in both map orientations; no drawing may read enemy fire records.
for (const sign of [1, -1]) {
  const calls = [], ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : (...args) => calls.push([k, ...args]) });
  const overlay = new Overlay({ getContext: () => ctx }), friendly = { ...team(), side: 0 };
  noteIncomingFire(friendly, 0, 100, 100, 200, 100, 18);
  const app = { side: 0, cam: { zoom: 2 }, game: { t: 0 }, viewSign: sign };
  overlay.drawIncomingFire(app, friendly, 400, 300);
  const arc = calls.find(c => c[0] === 'arc'), angle = (arc[4] + arc[5]) / 2;
  assert.ok(Math.cos(angle) * sign > .99, 'east appears on the correct screen side');
  assert.ok(calls.some(c => c[0] === 'fillText' && c[1] === 'RECENT FIRE · E'), 'compass labels stay in world bearings');
  calls.length = 0; app.deploying = true; overlay.drawIncomingFire(app, friendly, 400, 300); assert.equal(calls.length, 0);
  app.deploying = false;
  overlay.drawIncomingFire(app, { side: 1, get incomingFire() { throw Error('enemy record inspected'); } }, 400, 300);
  assert.equal(calls.length, 0);
  app.game.t = 9; overlay.drawIncomingFire(app, friendly, 400, 300); assert.equal(calls.length, 0);
}
console.log('PASS: coarse bearings, crossfire/flank warnings, adjacent directions, fading, bounded private records, unchanged suppression/orders/RNG, urgency and both views');
