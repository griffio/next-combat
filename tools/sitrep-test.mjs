// The LLM commander's inputs and outputs, checked without calling a model.
//   node tools/sitrep-test.mjs
// 1. Fog of war: through a whole scripted match, Red's sitrep never mentions a Blue unit Red has not spotted.
// 2. Size: the sitrep stays small enough to send every few seconds.
// 3. The validator drops unknown units, unknown places and unknown orders, and clamps the rest.
// 4. A stub commander's orders go through the remote commander and are carried out.
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES } from '../src/sim/data.js';
import { buildSitrep, briefing, landmarks } from '../src/ai/sitrep.js';
import { validateOrders, ORDERS_SCHEMA } from '../src/ai/orders.js';
import { RemoteCommander } from '../src/ai/remote.js';

let failed = 0;
const ok = (cond, what) => { if (!cond) { failed++; console.log('FAIL', what); } };

// 1 + 2
{
  const g = new Game({ seed: 4, blueRole: 'attack' }), cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
  let maxLen = 0, checks = 0, contactsSeen = 0, next = 5;
  while (!g.over) {
    cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g.step(); g.events.length = 0;
    if (g.t < next) continue;
    next += 5; checks++;
    for (const side of [0, 1]) {
      const s = buildSitrep(g, side, { notes: 'x'.repeat(300), plans: [{ t: 1, intent: 'y'.repeat(300), men: 22, flags: 3 }] }), text = JSON.stringify(s);
      maxLen = Math.max(maxLen, text.length);
      const known = new Map(g.contacts(side).map(c => [c.id, c]));
      for (const c of s.contacts) {
        contactsSeen++;
        const u = g.units[+c.id.slice(1)];
        ok(known.has(c.id) && u && u.side !== side, `side ${side} sitrep lists ${c.id} it should not know`);
        ok(u.visT > g.t || (u.lastSeen && g.t - u.lastSeen.t <= RULES.spot.lastSeen + 1), `contact ${c.id} is neither in sight nor seen lately`);
        if (u.visT <= g.t) ok(c.at[0] === Math.round(u.lastSeen.x) && c.at[1] === Math.round(u.lastSeen.y), `contact ${c.id} out of sight but reported at its true position`);
      }
      // nothing else of the enemy's: no unit of theirs outside contacts, and no enemy position anywhere in the text
      for (const u of g.units) if (u.side !== side && u.alive && !known.has('c' + u.uid)) ok(!text.includes(`[${Math.round(u.x)},${Math.round(u.y)}]`), `unspotted enemy ${u.id} position leaks at t=${g.t.toFixed(0)}`);
      ok(s.units.every(u => g.unit(side, u.id)), 'sitrep lists a unit that is not ours');
    }
  }
  console.log(`fog of war: ${checks} checks, ${contactsSeen} contacts reported, none unknown`);
  const tokens = Math.round(maxLen / 3.3);
  console.log(`largest sitrep ${maxLen} chars (about ${tokens} tokens); briefing ${briefing('attack').length} chars`);
  ok(tokens < 2500, `sitrep too large: about ${tokens} tokens`);
}

// 3
{
  const ctx = { units: ['R1', 'R2', 'T1'], landmarks: landmarks(), contacts: [{ id: 'c9', x: 300, y: 400 }], w: 1000, h: 1000 };
  ok(validateOrders(null, ctx) === null && validateOrders({ intent: 'x' }, ctx) === null && validateOrders('nonsense', ctx) === null, 'garbage must give null');
  const p = validateOrders({ intent: 'i', radio: 'r'.repeat(500), notes: 7, nextReviewIn: 999, artillery: 'Nowhere', orders: [
    { unit: 'r1', order: 'move', at: 'church', face: '' },               // case-insensitive unit and landmark
    { unit: 'R2', order: 'defend', at: '5000,-20', face: 'c9' },         // clamped coordinates, contact to face
    { unit: 'R9', order: 'move', at: 'Farm', face: '' },                 // not ours
    { unit: 'T1', order: 'teleport', at: 'Farm', face: '' },             // not an order
    { unit: 'T1', order: 'fire', at: 'Atlantis', face: '' },             // not a place
    { unit: 'R1', order: 'hold', at: '', face: '' },                     // second order for the same unit
  ] }, ctx);
  ok(p && p.orders.length === 2, 'two orders should survive, got ' + (p && p.orders.length));
  ok(p.orders[0].unit === 'R1' && p.orders[0].at === 'Church' && p.orders[0].x === 508, 'landmark resolved');
  ok(p.orders[1].x === 996 && p.orders[1].y === 4 && p.orders[1].fx === 300, 'coordinates clamped and contact resolved');
  ok(p.dropped.length === 3 && p.artillery === null && p.radio.length === 140 && p.notes === '' && p.nextReviewIn === 45, 'drops, limits and defaults');
  ok(ORDERS_SCHEMA.required.every(k => k in ORDERS_SCHEMA.properties), 'schema lists what it requires');
  console.log('validator: ok');
}

// 4
{
  const g = new Game({ seed: 2, blueRole: 'attack' });
  let calls = 0;
  const rc = new RemoteCommander(g, 1, { ask: async ({ sitrep }) => { calls++; return { model: 'stub', ms: 1, plan: { intent: 'hold the church', orders: [{ unit: 'R4', order: 'move', at: 'Church', face: '' }, { unit: 'K1', order: 'ambush', at: 'Village South', face: 'South Road' }], artillery: sitrep.clock.elapsed > 30 ? 'South Road' : '', radio: 'Hold fast.', notes: 'n', nextReviewIn: 10 } }; } });
  while (g.t < 60) { rc.tick(RULES.dt); g.step(); g.events.length = 0; await null; }
  ok(calls >= 4 && rc.history.length >= 4 && !rc.standIn, `stub commander consulted ${calls} times`);
  ok(g.unit(1, 'K1').order.ambush === true, 'ambush order applied');
  ok(g.sides[1].arty.left === 2, 'one fire mission called');
  ok(rc.history.some(h => h.results.some(r => r.unit === 'R4' && r.ok)), 'move order carried out');
  // a commander that fails is noticed and the scripted one stands in
  const bad = new RemoteCommander(g, 1, { ask: async () => { throw new Error('boom'); }, interval: 5 });
  let down = '';
  bad.onDown = (why) => { down = why; };
  const t0 = g.t; while (g.t < t0 + 20) { bad.tick(RULES.dt); g.step(); g.events.length = 0; await null; }
  ok(bad.down && down === 'boom' && bad.standIn, 'two failures mark the commander down');
  console.log('remote commander: ok');
}

// 5: the cases a code review found
{
  const ctx = { units: ['R1', 'R2', 'T1'], landmarks: landmarks(), contacts: [{ id: 'c9', x: 300, y: 400 }], w: 1000, h: 1000 };
  const raw = { intent: 'i', radio: 'r', notes: 'n', nextReviewIn: 20, artillery: 'Gully', orders: [{ unit: 'R1', order: 'defend', at: 'Farm', face: 'Hill 112' }, { unit: 'R2', order: 'move', at: 'c9', face: '' }, { unit: 'T1', order: 'fire', at: '610,700', face: '' }] };
  // the server validates and the page validates again: the second pass must not lose the artillery or the facings
  const once = validateOrders(raw, ctx), twice = validateOrders(once, ctx);
  ok(JSON.stringify(once) === JSON.stringify(twice), 'validating a validated plan changes it');
  ok(twice.artillery && twice.artillery.x === 408 && twice.orders[0].fx === 236 && twice.orders[0].fy === 742, 'artillery and facing survive a second validation');
  // through the remote commander, with the server's (already validated) plan as the transport's answer
  const g = new Game({ seed: 6, blueRole: 'attack' });
  const rc = new RemoteCommander(g, 1, { ask: async ({ sitrep }) => ({ model: 'stub', ms: 1, plan: validateOrders({ intent: 'i', radio: '', notes: '', nextReviewIn: 45, artillery: 'South Road', orders: [{ unit: 'R4', order: 'defend', at: 'Church', face: 'Village South' }, { unit: 'R1', order: 'hold', at: '', face: '' }] }, { units: sitrep.units.map(u => u.id), landmarks: landmarks(), contacts: [], w: 1000, h: 1000 }) }) });
  while (g.t < 10) { rc.tick(RULES.dt); g.step(); g.events.length = 0; await null; }
  const r4 = g.unit(1, 'R4'), r1 = g.unit(1, 'R1');
  ok(g.sides[1].arty.left === 2 && g.missions.length === 1, 'the commander\'s fire mission is called');
  ok(r4.order.fx === 500 && r4.order.fy === 570, 'the commander\'s facing reaches the unit');
  ok(r1.order.fx === null && r1.order.fy === null, 'an order with no facing has none (not the map corner)');
  ok(g.order(1, 'R2', { type: 'defend', x: null, y: null, fx: null, fy: null }).ok && g.unit(1, 'R2').order.fx === null && Math.abs(g.unit(1, 'R2').order.x - g.unit(1, 'R2').x) < 1, 'null coordinates are not zero');
  ok(!g.callArtillery(1, null, null).ok, 'a fire mission with no target is refused');
  // a slow answer is not a dead commander: the script stands in only once the next plan is overdue by the grace
  rc.interval = 45; rc.planAt = g.t; const t0 = g.t;
  ok(!rc.standIn, 'fresh plan: no stand-in'); g.t = t0 + 100; ok(!rc.standIn, '100 s after a 45 s review: still the model\'s battle'); g.t = t0 + 106; ok(rc.standIn, 'overdue: the script stands in'); g.t = t0;
  // a stopped commander says nothing more
  const g2 = new Game({ seed: 6, blueRole: 'attack' });
  let release, told = 0; const gate = new Promise(res => { release = res; });
  const rc2 = new RemoteCommander(g2, 1, { ask: async () => { await gate; return { plan: raw }; } });
  rc2.onPlan = () => told++; rc2.onDown = () => told++;
  while (g2.t < 3) { rc2.tick(RULES.dt); g2.step(); g2.events.length = 0; }
  ok(rc2.pending, 'request in flight'); rc2.stop(); release(); await new Promise(res => setTimeout(res, 5));
  ok(told === 0 && rc2.history.length === 0 && g2.sides[1].arty.left === 3, 'a stopped commander\'s late answer is dropped');
  // a team in sight stays in sight between spotting passes; and the script gives an order again once it has been replaced
  const g3 = new Game({ seed: 4, blueRole: 'attack' }), cmd = [new ScriptedCommander(g3, 0), new ScriptedCommander(g3, 1)];
  let both = 0, menOnly = 0;
  while (g3.t < 400) {
    cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g3.step(); g3.events.length = 0;
    for (const u of g3.units) if (u.alive && u.kind !== 'tank') { const men = u.men.some(m => m.state === 0 && m.visT > g3.t); if (men && u.visT > g3.t) both++; else if (men) menOnly++; }
  }
  ok(both > 1000 && menOnly / (both + menOnly) < 0.02, `a visible team reads as in sight (${both} unit-ticks agree, ${menOnly} do not)`);
  const s1 = g3.unit(1, 'S1'), before = s1.order;
  if (s1.alive && s1.state !== 'broken') {
    s1.order = { type: 'hold', x: s1.x, y: s1.y, fx: null, fy: null, ambush: false, t: g3.t };      // as a rally leaves it
    for (let i = 0; i < 120; i++) { cmd[1].tick(RULES.dt); g3.step(); g3.events.length = 0; }
    ok(s1.state === 'broken' || !s1.alive || s1.order.type === 'defend', 'the script gives its order again after something replaced it');
  }
  void before;
  console.log('review regressions: ok');
}

console.log(failed ? `${failed} FAILED` : 'PASS');
process.exit(failed ? 1 : 0);
