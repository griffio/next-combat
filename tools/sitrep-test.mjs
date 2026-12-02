// The LLM commander's inputs and outputs, checked without calling a model.
//   node tools/sitrep-test.mjs
// 1. Fog of war: through a whole scripted match, Red's sitrep never mentions a Blue unit Red has not spotted.
// 2. Size: the sitrep stays small enough to send every few seconds.
// 3. The validator drops unknown units, unknown places and unknown orders, and clamps the rest.
// 4. A stub commander's orders go through the remote commander and are carried out.
// 5 to 15. Review regressions, grenades, the sneak order, the mortar, artillery, forces and unit kinds, formations,
// names, the roster above a unit's card, the order preview, deployment.
// 16. What a battle against the LLM showed (the gateway's log of 6 November 2026): a defend order at a flag keeps a
// garrison in its building, the report and the briefing say what they must, the launchers start out of sight.
// 17. What the next battle showed: a tank halts to fight an enemy tank and turns its hull to him or to its order's facing, the
// defender's launchers start in ambush, a contact carries how long it has stood, the report says whether our tank has
// a line to his and where it could get one, and a tank is not fired at a place it cannot see.
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES, UNITS, W, BUDGET, MAX_UNITS, DEFAULT_FORCE, PRESETS, OK, checkForce, forceCost, forceUnits } from '../src/sim/data.js';
import { buildSitrep, briefing, landmarks } from '../src/ai/sitrep.js';
import { validateOrders, applyOrders, ORDERS_SCHEMA } from '../src/ai/orders.js';
import { RemoteCommander } from '../src/ai/remote.js';
import { MC } from '../src/sim/nav.js';

// The first test runs the standard forces. The rest name units, so they use one fixed force: six rifle squads, a
// sniper team, two rocket teams, a mortar and a tank attacking; the same with four rifle squads defending.
const FIXED = { attack: { rifle: 6, sniper: 1, rocket: 2, mortar: 1, tank: 1 }, defend: { rifle: 4, sniper: 1, rocket: 2, mortar: 1, tank: 1 } };
const fixed = (seed, blueRole) => new Game({ seed, blueRole, forces: blueRole === 'attack' ? [FIXED.attack, FIXED.defend] : [FIXED.defend, FIXED.attack] });

let failed = 0;
const ok = (cond, what) => { if (!cond) { failed++; console.log('FAIL', what); } };

// 1 + 2
{
  const g = new Game({ seed: 4, blueRole: 'attack' }), cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
  let maxLen = 0, checks = 0, contactsSeen = 0, next = 5;
  const fired = new Set();
  while (!g.over) {
    cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g.step(); for (const e of g.events) if (e.type === 'shot' || e.type === 'launch') fired.add(e.w); g.events.length = 0;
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
  ok(['rifle', 'lmg', 'sniper'].every(k => fired.has(W[k].name)), `the standard forces fire rifles, machine guns and sniper rifles (${[...fired].join(', ')})`);
  ok([0, 1].every(side => g.log.some(e => e.side === side && e.type === 'spotted' && /^Enemy tank spotted at /.test(e.text))), 'each side calls the enemy tank when it is sighted');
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
  const g = fixed(2, 'attack');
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
  const g = fixed(6, 'attack');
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
  const g2 = fixed(6, 'attack');
  let release, told = 0; const gate = new Promise(res => { release = res; });
  const rc2 = new RemoteCommander(g2, 1, { ask: async () => { await gate; return { plan: raw }; } });
  rc2.onPlan = () => told++; rc2.onDown = () => told++;
  while (g2.t < 3) { rc2.tick(RULES.dt); g2.step(); g2.events.length = 0; }
  ok(rc2.pending, 'request in flight'); rc2.stop(); release(); await new Promise(res => setTimeout(res, 5));
  ok(told === 0 && rc2.history.length === 0 && g2.sides[1].arty.left === 3, 'a stopped commander\'s late answer is dropped');
  // a team in sight stays in sight between spotting passes; and the script gives an order again once it has been replaced
  const g3 = fixed(4, 'attack'), cmd = [new ScriptedCommander(g3, 0), new ScriptedCommander(g3, 1)];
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

// 6: grenades
{
  const place = (g, u, x, y) => { u.x = u.px = x; u.y = u.py = y; u.path = null; u.bld = -1; u.settled = true; u.men.forEach((m, i) => { m.x = m.px = m.sx = x + (i % 2) * 2.5; m.y = m.py = m.sy = y + (i >> 1) * 2.5; m.inB = false; }); };
  // smoke: only rifle teams carry it; it is thrown no farther than a man can throw; the cloud hides what is behind it and then clears
  const g = fixed(3, 'attack'), T = g.T, u = g.unit(0, 'R2'), G = RULES.grenade;
  const RF = UNITS.rifle.frags, RS = UNITS.rifle.smokes;
  ok(u.frags === RF && u.smokes === RS && RF > 0 && RS > 1 && g.unit(0, 'S1').smokes === 0 && g.unit(0, 'T1').frags === 0, 'rifle squads carry frags and smokes; snipers and the tank none');
  ok(!g.throwSmoke(0, 'S1', u.x, u.y - 30).ok && !g.throwSmoke(0, 'R2', null, null).ok, 'smoke refused without grenades or a place');
  const eye = [{ x: u.x, y: u.y, z: T.groundAt(u.x, u.y) + 1.6, q: 1, R: 800, ig: 1.2 }], tx = u.x, ty = u.y - 60, b = T.groundAt(tx, ty);
  const clear = g.spotChance(eye, tx, ty, b, b + 1.75, 1.6, 1.2, false);
  ok(g.throwSmoke(0, 'R2', u.x, u.y - 200).ok && u.smokes === RS - 1, 'smoke thrown, one fewer');
  ok(!g.throwSmoke(0, 'R2', u.x, u.y - 30).ok, 'not two grenades at once');
  for (let i = 0; i < 200; i++) { g.step(); g.events.length = 0; }
  const c = g.smokes[0];
  ok(g.smokes.length === 1 && Math.hypot(c.x - u.x, c.y - u.y) < G.smokeRange + 12 && Math.abs(c.r - G.smokeR) < 0.5, 'a cloud where it could be thrown, grown to size');
  const L = T.los(u.x, u.y, eye[0].z, c.x, c.y - 30, b, b + 1.75);
  ok(L.frac > 0.5 && L.smoke > 2 && L.conceal >= L.smoke, `the cloud conceals what is behind it (${L.smoke.toFixed(1)})`);
  const hidden = g.spotChance(eye, c.x, c.y - 30, b, b + 1.75, 1.6, 1.2, false), near = g.spotChance([{ ...eye[0], x: c.x, y: c.y + 10, z: T.groundAt(c.x, c.y + 10) + 1.6 }], c.x, c.y - 9, b, b + 1.75, 1.6, 1.2, false);
  ok(clear > 0.5 && hidden < 0.05 && near < 0.2, `seen ${clear.toFixed(2)} in the clear, ${hidden.toFixed(3)} through smoke, ${near.toFixed(2)} at 19 m through it`);
  for (let i = 0; i < 1000; i++) { g.step(); g.events.length = 0; }
  ok(g.smokes.length === 0, 'the cloud clears');
  // frags: thrown without orders at an enemy close by who is in a building
  const g2 = fixed(5, 'attack'), red = g2.unit(1, 'R2'), blue = g2.unit(0, 'R1');
  const rm = red.men[0];
  place(g2, blue, rm.x - 2, rm.y + 22);
  let throws = 0, bangs = 0;
  for (let i = 0; i < 600 && throws < 3; i++) { g2.step(); for (const e of g2.events) { if (e.type === 'throw' && e.kind === 'frag') throws++; if (e.type === 'explosion' && e.w === 'frag grenade') bangs++; } g2.events.length = 0; }
  ok(throws >= 1 && bangs >= 1 && blue.frags + red.frags < 2 * RF, `frags thrown at close quarters (${throws} thrown, ${bangs} burst, ${blue.frags} + ${red.frags} left)`);
  const { explode } = await import('../src/sim/combat.js'), { W } = await import('../src/sim/data.js');
  const g4 = fixed(5, 'attack'), church = g4.buildings[4], tk = g4.unit(1, 'T1'), gx = g4.T.groundAt(300, 900), trees = g4.map.trees.filter(t => t.state).length;
  explode(g4, church.x, church.y, W.frag, null); explode(g4, tk.x + 1, tk.y, W.frag, null); explode(g4, 300, 900, W.frag, null); explode(g4, g4.map.trees[0].x, g4.map.trees[0].y, W.frag, null);
  ok(church.hp === church.hp0 && tk.hp === 300 && !tk.immob && g4.T.groundAt(300, 900) === gx && g4.map.trees.filter(t => t.state).length === trees, 'a hand grenade harms no building, tank, ground or tree');
  // the commander's smoke order: kept alongside another order for the same unit, and carried out
  const g3 = fixed(3, 'attack');
  const ctx = { units: ['R1', 'R2', 'S1'], landmarks: landmarks(), contacts: [], w: 1000, h: 1000 };
  const p = validateOrders({ intent: '', radio: '', notes: '', nextReviewIn: 20, artillery: '', orders: [{ unit: 'R1', order: 'move', at: 'Gully', face: '' }, { unit: 'R1', order: 'smoke', at: 'Gully', face: '' }, { unit: 'R1', order: 'smoke', at: 'Farm', face: '' }, { unit: 'S1', order: 'smoke', at: 'Gully', face: '' }] }, ctx);
  ok(p.orders.length === 3 && p.orders.filter(o => o.unit === 'R1').length === 2, 'smoke rides alongside a unit\'s other order, once');
  const { applyOrders } = await import('../src/ai/orders.js');
  const res = applyOrders(g3, 0, p);
  ok(res[0].ok && res[1].ok && !res[2].ok && g3.unit(0, 'R1').smokes === RS - 1 && g3.unit(0, 'R1').order.type === 'move', 'smoke thrown, the move order stands, the sniper team refuses');
  const sr = buildSitrep(g3, 0, {});
  ok(sr.units.find(x => x.id === 'R1').smoke === RS - 1 && sr.units.find(x => x.id === 'R2').frags === RF && sr.units.find(x => x.id === 'S1').frags === undefined, 'the sitrep counts grenades for rifle teams');
  ok(/smoke/.test(briefing('attack')) && ORDERS_SCHEMA.properties.orders.items.properties.order.enum.includes('smoke'), 'the commander is told about smoke');
  console.log('grenades: ok');
}

// 7: the sneak order
{
  const run = (g, secs, each) => { const n = Math.round(secs / RULES.dt); for (let i = 0; i < n; i++) { g.step(); if (each) each(); g.events.length = 0; } };
  // it crawls: slow, flat on the ground all the way, and still flat where it stops
  const g = fixed(3, 'attack'), u = g.unit(0, 'R3'), x0 = u.x, y0 = u.y;
  ok(g.order(0, 'R3', { type: 'sneak', x: u.x, y: u.y - 60 }).ok && u.order.type === 'sneak' && u.low, 'sneak order taken');
  let upright = 0, fired = 0;
  run(g, 30, () => { for (const m of u.men) { if (m.moving && m.stance !== 2) upright++; if (g.t - m.firedT < 0.06) fired++; } });
  const went = Math.hypot(u.x - x0, u.y - y0);
  ok(went > 8 && went < RULES.speed.sneak * 30 * 1.3 && upright === 0 && fired === 0, `crawled ${went.toFixed(1)} m in 30 s, never upright (${upright}), no firing (${fired})`);
  const g1 = fixed(3, 'attack'), w = g1.unit(0, 'R3');
  g1.order(0, 'R3', { type: 'move', x: w.x, y: w.y - 60 }); run(g1, 30);
  ok(Math.hypot(w.x - x0, w.y - y0) > went * 1.8, 'a move covers far more ground in the same time');
  run(g, 120);
  ok(!u.path && u.order.type === 'hold' && u.low && u.men.every(m => m.state !== 0 || m.stance === 2), 'arrived, and lying low');
  g.order(0, 'R3', { type: 'move', x: u.x + 30, y: u.y }); ok(!u.low, 'the next order gets it up');
  // harder to see than men walking the same ground: seconds in the enemy's sight over the first two minutes
  const seen = (type) => { const gg = fixed(9, 'attack'), ids = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6']; for (const id of ids) { const q = gg.unit(0, id); gg.order(0, id, { type, x: q.x, y: q.y - 150 }); }
    let n = 0; run(gg, 120, () => { for (const id of ids) if (gg.unit(0, id).visT > gg.t) n++; }); return n * RULES.dt; };
  const walk = seen('move'), crawl = seen('sneak');
  ok(walk > 20 && crawl < walk * 0.5, `in sight ${walk.toFixed(0)} team-seconds walking, ${crawl.toFixed(0)} crawling`);
  // a pinned team can crawl away from the enemy, not toward him; a plain move does not budge it
  const mk = () => { const gg = fixed(3, 'attack'), q = gg.unit(0, 'R2'); q.state = 'pinned'; q.mstate = 'pinned'; q.morale = 40; q.threat = { x: q.x, y: q.y - 150, d: 150 }; q.threatT = 0; for (const m of q.men) m.supp = 90; return [gg, q]; };
  const hold = (gg, q) => { q.state = 'pinned'; q.morale = 40; q.threat = { x: q.x, y: q.y - 150, d: 150 }; q.threatT = gg.t; for (const m of q.men) m.supp = Math.max(m.supp, 80); };
  let [ga, qa] = mk(); const ya = qa.y;
  ok(!ga.order(0, 'R2', { type: 'sneak', x: qa.x, y: qa.y - 40 }).ok, 'pinned: will not crawl toward the enemy');
  ok(ga.order(0, 'R2', { type: 'sneak', x: qa.x + 30, y: qa.y + 6 }).ok, 'pinned: may crawl away');
  const xa = qa.x; run(ga, 20, () => hold(ga, qa));
  ok(qa.x - xa > 4, `pinned and crawling: moved ${(qa.x - xa).toFixed(1)} m in 20 s`);
  let [gb, qb] = mk(); const xb = qb.x; gb.order(0, 'R2', { type: 'move', x: qb.x + 30, y: qb.y + 6 }); run(gb, 20, () => hold(gb, qb));
  ok(qb.x - xb < 1, 'pinned and told to move: stays put'); void ya;
  // the commander can order it
  const p = validateOrders({ intent: '', radio: '', notes: '', nextReviewIn: 20, artillery: '', orders: [{ unit: 'R1', order: 'sneak', at: 'Gully', face: '' }] }, { units: ['R1'], landmarks: landmarks(), contacts: [], w: 1000, h: 1000 });
  const { applyOrders } = await import('../src/ai/orders.js'); const g5 = fixed(3, 'attack');
  ok(p.orders.length === 1 && applyOrders(g5, 0, p)[0].ok && g5.unit(0, 'R1').order.type === 'sneak' && /sneak/.test(briefing('defend')), 'the commander\'s sneak order is carried out');
  console.log('sneak: ok');
}

// 8: the mortar
{
  const { watch } = await import('../src/sim/mortar.js'), { W } = await import('../src/sim/data.js'), M = RULES.mortar;
  const run = (g, secs, each) => { const n = Math.round(secs / RULES.dt); for (let i = 0; i < n; i++) { g.step(); if (each) each(); g.events.length = 0; } };
  // a place in the mortar's reach that the crew can see, and one that nobody on its side can
  const find = (g, u, want) => { for (let r = 150; r <= 600; r += 30) for (let a = 0; a < 6.28; a += 0.2) { const x = u.x + Math.cos(a) * r, y = u.y + Math.sin(a) * r; if (x > 20 && y > 20 && x < 980 && y < 980 && watch(g, u.side, x, y, u) === want) return [x, y]; } return null; };
  const mission = (g, u, x, y) => { const hits = [], states = [], launches = [], whats = [];
    run(g, 200, () => { for (const e of g.events) { if (e.type === 'explosion' && e.w === 'mortar') { hits.push(Math.hypot(e.x - x, e.y - y)); states.push(u.mission ? u.mission.state : 'done'); } if (e.type === 'launch' && e.w === 'mortar') launches.push(g.t); if (e.type === 'mortar' && e.side === u.side) whats.push(e.what); } if (!u.mission && hits.length) return; });
    return { hits, states, launches, whats }; };
  const said = (g, type) => g.log.filter(e => e.side === 0 && e.type === type).map(e => e.text);
  // These are tests of how the mortar ranges in, not of whether it lives: the enemy is taken out of the fight, or
  // whether his tank happens to shell the crew, and whether a man stands up to shoot and so sees farther, decide them.
  const noEnemy = (g) => { g.checkEnd = () => {}; for (const e of g.units) if (e.side === 1) { e.alive = false; for (const m of e.men) m.state = 1; } };
  const g = fixed(11, 'defend'), u = g.unit(0, 'M1'); noEnemy(g);
  ok(u && u.he === 18 && u.smk === 6 && u.bld < 0 && g.unit(1, 'M1') && g.units.filter(q => q.side === 0).length === 9 && g.units.filter(q => q.side === 1).length === 11, 'each side has a mortar team with 18 HE and 6 smoke rounds');
  ok(!g.order(0, 'M1', { type: 'fire', x: u.x + 20, y: u.y }).ok && !g.order(0, 'M1', { type: 'fire', x: u.x + 500, y: u.y + 480 }).ok && u.refused && /range/.test(u.refused.why) && !u.mission, 'refuses targets under its minimum and over its maximum range');
  // seen by the crew: a small first error, corrected round by round to fire for effect, and the spot registered
  const seenAt = find(g, u, 'direct'), blindAt = find(g, u, 'blind');
  ok(seenAt && blindAt, 'the test found a seen and an unseen target');
  const d1 = Math.hypot(seenAt[0] - u.x, seenAt[1] - u.y);
  ok(g.order(0, 'M1', { type: 'fire', x: seenAt[0], y: seenAt[1] }).ok && u.mission.see === 'direct' && Math.abs(u.mission.sigma - (M.aim.direct[0] + M.aim.direct[1] * d1)) < 1e-6 && u.mission.state === 'ranging', 'a seen target: small aiming error, ranging');
  const s0 = u.mission.sigma, a = mission(g, u, seenAt[0], seenAt[1]);
  ok(a.hits.length === M.rounds && u.he === 18 - M.rounds && !u.mission && u.order.type === 'hold', `the mission is ${M.rounds} rounds, then the team holds`);
  ok(a.states.includes('ffe') && u.reg.length === 1, `it ranged in and registered the spot (${a.states.join(' ')})`);
  ok(a.launches[1] - a.launches[0] >= M.flight[0] + d1 / M.flight[1] + M.adjust - 0.2, 'a ranging round is watched down before the next is fired');
  const last = a.launches.length - 1; ok(a.launches[last] - a.launches[last - 1] < M.gap + 0.3, 'firing for effect it keeps up its rate');
  // the team's word on it: the mission as called, a shot and a splash for each ranging round, ranged in, the end with its score
  ok(said(g, 'mortar').some(s => /^Mortar 1: fire mission on .+, 6 HE rounds, the crew sees the target: ranging; first round lands in \d+ s$/.test(s)), `the mission is announced (${said(g, 'mortar')[0]})`);
  ok(a.whats[0] === 'mission_obs' && a.whats[1] === 'shot' && a.whats.some(w => ['short', 'long', 'left', 'right', 'on_target'].includes(w)) && a.whats.includes('ffe') && a.whats[a.whats.length - 1] === 'complete', `the net hears the mission through (${a.whats.join(' ')})`);
  ok(said(g, 'round').some(s => /^Mortar 1: round (\d+ m [NESW]+ of .+(, correcting)?|on target at .+)$/.test(s)), `ranging rounds are reported (${said(g, 'round').join(' / ')})`);      // (one correction can range it in: then no "correcting")
  ok(said(g, 'mortar').some(s => /^Mortar 1: mission on .+ complete: 6 rounds, no hits seen$/.test(s)), `the end of the mission is reported (${said(g, 'mortar').join(' / ')})`);
  // the same place again, seen or not: registered, so it fires for effect from the first round
  ok(g.order(0, 'M1', { type: 'fire', x: seenAt[0] + 10, y: seenAt[1] }).ok && u.mission.registered && u.mission.state === 'ffe' && u.mission.sigma < s0 && u.mission.sigma <= M.ranged, 'a registered spot: fire for effect at once');
  const b = mission(g, u, seenAt[0] + 10, seenAt[1]);
  // nobody sees it: a large error that no round corrects
  const d2 = Math.hypot(blindAt[0] - u.x, blindAt[1] - u.y);
  ok(g.order(0, 'M1', { type: 'fire', x: blindAt[0], y: blindAt[1] }).ok && u.mission.see === 'blind' && Math.abs(u.mission.sigma - (M.aim.blind[0] + M.aim.blind[1] * d2)) < 1e-6, 'an unseen target: a large aiming error');
  run(g, 100);      // (a stray round of this one may still fall where someone sees it, and be corrected: that is the rule working)
  // with truly no eyes anywhere (everyone else out of the fight, the crew wrapped in smoke) no round corrects anything
  const g5 = fixed(11, 'defend'), z = g5.unit(0, 'M1');
  for (const m of g5.men) if (m.side === 0 && m.unit !== z) m.state = 1;
  g5.checkEnd = () => {};      // (a side with one team left has lost: keep the match running for the test)
  g5.smokes.push({ x: z.x, y: z.y, r: 40, R: 40, k: 1, t0: 0, until: 1e9 });
  ok(g5.order(0, 'M1', { type: 'fire', x: z.x + 60, y: z.y + 300 }).ok && z.mission.see === 'blind', 'no eyes: blind');
  const mb = z.mission, sb = mb.sigma, wb = []; run(g5, 80, () => { for (const e of g5.events) if (e.type === 'mortar' && e.side === 0) wb.push(e.what); });
  ok(mb.fired === M.rounds && mb.sigma === sb && mb.state === 'blind' && z.reg.length === 0 && !z.mission, `unobserved rounds correct nothing (still ±${mb.sigma.toFixed(0)} m, ${mb.state}, ${mb.fired} fired)`);
  ok(wb[0] === 'mission_blind' && wb.filter(w => w === 'shot').length === 1 && wb.includes('unobserved') && !wb.some(w => /short|long|left|right|on_target|hit|ffe/.test(w)) && wb[wb.length - 1] === 'complete' && /unobserved; first round/.test(said(g5, 'mortar')[0]), `a blind mission says little (${wb.join(' ')})`);
  // over many missions: registered fire lands far closer than blind fire (the dice are seeded, so this is exact)
  const mean = (v) => v.reduce((q, w) => q + w, 0) / v.length;
  ok(mean(b.hits) < 14, `registered rounds land ${mean(b.hits).toFixed(1)} m off on average`);
  // moving loses the registrations and it must set up again before it fires
  const g2 = fixed(11, 'defend'), v = g2.unit(0, 'M1'); v.reg.push({ x: 1, y: 1 });
  g2.checkEnd = () => {}; for (const e of g2.units) if (e.side === 1) { e.alive = false; for (const m of e.men) m.state = 1; }      // nobody to shell it on the way
  ok(g2.order(0, 'M1', { type: 'move', x: v.x + 20, y: v.y - 6 }).ok, 'mortar moves'); run(g2, 30);
  ok(!v.path && v.reg.length === 0, 'arrived; registrations gone');
  const t0 = g2.t; let first = -1; const tgt = find(g2, v, 'direct') || [v.x, v.y - 200];
  g2.order(0, 'M1', { type: 'hold' }); g2.order(0, 'M1', { type: 'move', x: v.x + 12, y: v.y }); run(g2, 12); const stopped = g2.t;
  ok(g2.order(0, 'M1', { type: 'fire', x: tgt[0], y: tgt[1] }).ok, 'fire mission after a move'); run(g2, 20, () => { for (const e of g2.events) if (e.type === 'launch' && e.w === 'mortar' && first < 0) first = g2.t; });
  ok(first > 0 && first - stopped > 1 && first >= v.readyAt - 0.1, `it sets up before the first round (${(first - stopped).toFixed(1)} s after the order)`); void t0;
  // smoke by tube: rounds used, big clouds; and a broken or building-bound mortar does not fire
  const g3 = fixed(11, 'defend'), q = g3.unit(0, 'M1'), sp = find(g3, q, 'direct');
  ok(g3.throwSmoke(0, 'M1', sp[0], sp[1]).ok && q.mission.kind === 'smoke', 'smoke mission'); run(g3, 60);
  ok(q.smk === 6 - M.smokeRounds && g3.smokes.length >= 1 && g3.smokes.every(c => c.R === M.smokeR) && q.he === 18, `smoke rounds fired, ${g3.smokes.length} clouds of ${M.smokeR} m`);
  // a mission that hits: a registered target with an enemy squad on it, nobody else on the field (the squad may not
  // shoot back); the hits are reported round by round and summed up at the end, and the side under the fire is told
  const g6 = fixed(11, 'defend'), u6 = g6.unit(0, 'M1'), foe = g6.units.find(q => q.side === 1 && q.kind === 'rifle'); g6.checkEnd = () => {};
  for (const e of g6.units) if (e !== foe && e !== u6) { e.alive = false; for (const m of e.men) m.state = 1; }
  const at6 = find(g6, u6, 'direct');
  foe.x = at6[0]; foe.y = at6[1]; foe.men.forEach((m, i) => { m.x = m.sx = at6[0] + (i % 3) * 2.5; m.y = m.sy = at6[1] + Math.floor(i / 3) * 2.5; m.cd = 1e9; });
  u6.reg.push({ x: at6[0], y: at6[1] });
  const w6 = [];
  ok(g6.order(0, 'M1', { type: 'fire', x: at6[0], y: at6[1] }).ok && u6.mission.state === 'ffe', 'a registered mission on the squad');
  run(g6, 90, () => { for (const e of g6.events) if (e.type === 'mortar' && e.side === 0) w6.push(e.what); });
  const hits6 = foe.men.filter(m => m.state !== OK).length, done6 = said(g6, 'mortar').find(s => /complete/.test(s));
  ok(hits6 > 0 && w6[0] === 'mission_reg' && w6.includes('hit') && said(g6, 'round').some(s => /^Mortar 1: round on .+: \d+ enemy m(a|e)n hit$/.test(s)) && done6 && /\d+ enemy m(a|e)n hit$/.test(done6), `hits are reported round by round and summed up (${hits6} hit; ${w6.join(' ')}; ${done6})`);
  ok(g6.log.some(e => e.side === 1 && e.type === 'shelling' && /^Mortar fire falling on /.test(e.text)) && !buildSitrep(g6, 0, {}).events.some(s => /: round /.test(s)), 'the side under the fire is told; the LLM report leaves the rounds out');
  // the commander: fire and smoke orders reach the mortar, and the sitrep says what it is doing
  const g4 = fixed(11, 'attack'), ctx = { units: ['M1'], landmarks: landmarks(), contacts: [], w: 1000, h: 1000 };
  const { applyOrders } = await import('../src/ai/orders.js');
  const res = applyOrders(g4, 0, validateOrders({ intent: '', radio: '', notes: '', nextReviewIn: 20, artillery: '', orders: [{ unit: 'M1', order: 'fire', at: 'Mid Hedge', face: '' }] }, ctx));
  const sr = buildSitrep(g4, 0, {}).units.find(x => x.id === 'M1');
  ok(res[0].ok && sr.he === 18 && sr.smoke === 6 && sr.mission && sr.mission.on.startsWith('Mid Hedge') && sr.mission.expectedError > 5 && /mortar/i.test(briefing('attack')), 'the commander can use the mortar and sees its mission');
  ok(W.mortar.min === 60 && W.mortar.range === 650, 'range as documented');
  console.log('mortar: ok');
}

// 9: the off-map artillery ranges in by observation, as the mortar does
{
  const { watch } = await import('../src/sim/mortar.js'), A = RULES.arty;
  const run = (g, secs, each) => { const n = Math.round(secs / RULES.dt); for (let i = 0; i < n; i++) { g.step(); if (each) each(); g.events.length = 0; } };
  // clear: a place to keep well away from (the unseen target must not be within reach of the spot the seen one registers)
  const find = (g, side, blind, clear = null) => { for (let r = 80; r <= 420; r += 25) for (let a = 0; a < 6.28; a += 0.15) { const x = 500 + Math.cos(a) * r, y = 520 + Math.sin(a) * r; if (g.units.some(u => u.side === side && Math.hypot(u.x - x, u.y - y) < 110)) continue; if (clear && Math.hypot(clear[0] - x, clear[1] - y) < A.reg[0] + 40) continue; if ((watch(g, side, x, y) === 'blind') === blind) return [x, y]; } return null; };
  const shoot = (g, p) => { const times = [], t0 = g.t; run(g, 80, () => { for (const e of g.events) if (e.type === 'explosion' && e.w === 'artillery') times.push(g.t - t0); }); return times; };
  // seen: ranging shells one at a time, then the rest together; the spot is registered
  const g = fixed(4, 'defend');
  g.checkEnd = () => {}; for (const e of g.units) if (e.side === 1) { e.alive = false; for (const m of e.men) m.state = 1; }      // as for the mortar: no enemy to change who sees what
  const seenAt = find(g, 0, false), blindAt = find(g, 0, true, seenAt);
  ok(seenAt && blindAt, 'the test found a seen and an unseen target');
  ok(g.callArtillery(0, seenAt[0], seenAt[1]).ok && g.missions[0].see === 'observed' && g.missions[0].state === 'ranging' && g.missions[0].sigma === A.aim.observed, 'a seen target: ranging, the smaller aiming error');
  const ms = g.missions[0], ta = shoot(g, seenAt);
  ok(ta.length === A.shells && Math.abs(ta[0] - A.delay) < 0.2 && ta[1] - ta[0] >= A.adjust - 0.2, `six shells, the first at ${A.delay} s, the next only after it was watched down (${(ta[1] - ta[0]).toFixed(1)} s later)`);
  ok(ms.state === 'ffe' && ms.sigma <= A.ranged && g.sides[0].arty.reg.length === 1 && ta[5] - ta[4] < A.gap * 1.4, 'ranged in: the rest fall together and the spot is registered');
  // the same place again: registered, so quicker and on target from the first shell
  g.t += 0; g.sides[0].arty.readyAt = 0;
  ok(g.callArtillery(0, seenAt[0] + 15, seenAt[1]).ok && g.missions[0].registered && g.missions[0].state === 'ffe' && g.missions[0].sigma < A.ranged, 'a registered spot: fire for effect at once');
  const tb = shoot(g, seenAt); ok(Math.abs(tb[0] - A.regDelay) < 0.2 && tb[5] - tb[0] < A.shells * A.gap * 1.4, `and it arrives in ${A.regDelay} s`);
  // unseen: the whole mission at once, with the large error, nothing registered
  g.sides[0].arty.readyAt = 0;
  ok(g.callArtillery(0, blindAt[0], blindAt[1]).ok && g.missions[0].see === 'blind' && g.missions[0].state === 'blind' && g.missions[0].sigma === A.aim.blind, 'an unseen target: the large aiming error, no ranging');
  const tc = shoot(g, blindAt); ok(tc.length === A.shells && tc[5] - tc[0] < A.shells * A.gap * 1.4 && g.sides[0].arty.reg.length === 1, 'it falls all at once and registers nothing');
  // the sitrep tells the commander what its artillery is doing and what it has registered
  g.sides[0].arty.readyAt = 0; g.sides[0].arty.left = 1;      // (the defender's three missions are spent)
  ok(g.callArtillery(0, seenAt[0], seenAt[1] + 200).ok, 'a fourth mission for the test');
  const sa = buildSitrep(g, 0, {}).artillery;
  ok(sa.incoming.length === 1 && typeof sa.incoming[0].expectedError === 'number' && sa.incoming[0].state && sa.registered && sa.registered.length === 1 && /ranging shells/.test(briefing('defend')), 'the sitrep and the briefing carry the artillery\'s state');
  console.log('artillery: ok');
}

// 10. Forces and the kinds of unit: the points rules, a force of any shape takes the field, commandos are faster,
// harder to suppress and steadier, and a rocket team down to one man fires at half the rate.
{
  const { suppress, casualty } = await import('../src/sim/combat.js');
  // the rules of the builder
  ok(['attack', 'defend'].every(r => checkForce(DEFAULT_FORCE[r], r) === null && PRESETS[r].every(f => checkForce(f, r) === null && forceCost(f) > BUDGET[r] * 0.85)), 'the standard and computer forces are legal and spend most of their points');
  ok(/over/.test(checkForce({ rifle: 8, commando: 4 }, 'defend')) && /no more than/.test(checkForce({ rifle: 1, tank: 2 }, 'attack')) && /rifle squad or commandos/.test(checkForce({ sniper: 2, tank: 1 }, 'attack'))
    && checkForce({ rifle: 1.5 }, 'attack') !== null && checkForce({ rifle: -1, commando: 1 }, 'attack') !== null && /units/.test(checkForce({ rifle: 8, sniper: 3, rocket: 4, mortar: 1 }, 'attack') || '') && checkForce({ commando: 1 }, 'defend') === null,
    'over budget, over the unit cap, no infantry, fractions and negatives are refused; one unit is a force');
  ok(JSON.stringify(forceUnits({ rifle: 2, commando: 1, tank: 1 })) === '[["R1","rifle"],["R2","rifle"],["C1","commando"],["T1","tank"]]', 'ids are the kind\'s letter and a number');
  // a full force of every kind, in both roles: everyone on the map, nobody on top of anybody
  const big = { rifle: 8, commando: 4 }, odd = { rifle: 1, commando: 1, sniper: 3, rocket: 4, mortar: 2, tank: 1 };
  for (const [fa, fd] of [[big, odd], [odd, big]]) {
    const g = new Game({ seed: 8, blueRole: 'attack', forces: [fa, fd] });
    let close = 1e9; for (const a of g.units) for (const b of g.units) if (a !== b && a.side === b.side) close = Math.min(close, Math.hypot(a.x - b.x, a.y - b.y));
    ok(g.units.filter(u => u.side === 0).length === 12 && g.units.filter(u => u.side === 1).length === 12 && close > 8 && g.units.every(u => u.x > 5 && u.x < 995 && u.y > 5 && u.y < 995 && u.home.x === u.x), `twelve units a side take the field apart (closest ${close.toFixed(0)} m)`);
    ok(g.units.every(u => u.men.length === UNITS[u.kind].men.length && u.men.every((m, i) => m.w === UNITS[u.kind].men[i]) && u.id[0] === UNITS[u.kind].letter), 'every unit has its kind\'s men and weapons');
  }
  ok(UNITS.rifle.men.length === 7 && UNITS.commando.men.length === 4 && UNITS.commando.men.every(w => w === 'lmg') && UNITS.sniper.men.length === 2 && UNITS.rocket.men.length === 2 && UNITS.rocket.men.filter(w => w === 'rocket').length === 1 && UNITS.tank.max === 1 && UNITS.commando.frags > 0,
    'seven riflemen; four commandos with machine guns and grenades; two snipers; a launcher and its loader; one tank');
  // commandos against a rifle squad, side by side in the open with nobody shooting
  const quiet = (g) => { g.checkEnd = () => {}; for (const u of g.units) if (u.side === 1) { u.alive = false; for (const m of u.men) m.state = 1; } };
  const place = (u, x, y) => { u.x = u.px = x; u.y = u.py = y; u.path = null; u.bld = -1; u.settled = true; u.men.forEach((m, i) => { m.x = m.px = m.sx = x + (i % 2) * 2.5; m.y = m.py = m.sy = y + (i >> 1) * 2.5; m.inB = false; m.supp = 0; }); };
  const run = (g, sec) => { for (let i = 0; i < sec * 20; i++) { g.step(); g.events.length = 0; } };
  const g = new Game({ seed: 12, blueRole: 'attack' }); quiet(g);
  const c = g.unit(0, 'C1'), r = g.unit(0, 'R1');
  place(c, 470, 930); place(r, 530, 930);
  for (const kind of ['rush', 'move']) {
    place(c, 470, 930); place(r, 530, 930); c.settled = r.settled = false; g.order(0, 'C1', { type: 'hold' }); g.order(0, 'R1', { type: 'hold' }); run(g, 8);      // time to fall in
    const yc = c.y, yr = r.y;
    g.order(0, 'C1', { type: kind, x: 470, y: 760 }); g.order(0, 'R1', { type: kind, x: 530, y: 760 }); run(g, 14);
    const dc = yc - c.y, dr = yr - r.y;
    ok(dr > 12 && dc > dr * 1.18 && dc < dr * 1.45, `commandos ${kind} about ${Math.round((UNITS.commando.speed - 1) * 100)}% faster (${dc.toFixed(0)} m against ${dr.toFixed(0)} m in 14 s)`);
  }
  g.order(0, 'C1', { type: 'hold' }); g.order(0, 'R1', { type: 'hold' }); run(g, 3);
  const cm = c.men[1], rm = r.men[1];
  for (const u of [c, r]) { u.facing = -Math.PI / 2; for (const m of u.men) m.supp = 0; }
  suppress(g, cm, 30, cm.x, cm.y - 100); suppress(g, rm, 30, rm.x, rm.y - 100);
  ok(Math.abs(rm.supp - 30) < 0.01 && Math.abs(cm.supp - 30 * UNITS.commando.suppTaken) < 0.01, `the same fire suppresses a commando less (${cm.supp.toFixed(0)} against ${rm.supp.toFixed(0)})`);
  for (const m of [...c.men, ...r.men]) m.supp = 60;
  run(g, 2);
  ok(cm.supp < rm.supp - 2, `and he shakes it off sooner (${cm.supp.toFixed(0)} against ${rm.supp.toFixed(0)} after 2 s)`);
  c.morale = r.morale = 100;
  casualty(g, c.men[3], 1, null); const lostC = 100 - c.morale; r.morale = 100;
  casualty(g, r.men[6], 1, null); const lostR = 100 - r.morale, K = RULES.morale.killed;
  ok(Math.abs(lostC - K * UNITS.commando.moraleLoss) < 0.01 && Math.abs(lostR - K * 4 / 7) < 0.01, `a man killed costs commandos ${lostC.toFixed(1)} morale, a seven-man squad ${lostR.toFixed(1)}`);
  c.morale = r.morale = 100; casualty(g, c.men[2], 1, null); for (const i of [5, 4, 3]) casualty(g, r.men[i], 1, null);
  ok(c.morale > r.morale + 5, `half its men gone, commandos hold up better (${c.morale.toFixed(0)} against ${r.morale.toFixed(0)})`);
  // the rocket team: a launch, then how long before the next. Both men; the loader gone; the gunner gone.
  const reload = (lose) => {
    const gg = fixed(12, 'attack'); quiet(gg);
    const k = gg.unit(0, 'K1'); place(k, 500, 900);
    if (lose !== null) { casualty(gg, k.men[lose], 1, null); k.morale = 100; k.state = k.mstate = 'steady'; }
    const man = k.men.find(m => m.state === OK);
    if (lose !== null && man.w !== 'rocket') return { took: false };
    gg.order(0, 'K1', { type: 'fire', x: 500, y: 800 });
    for (let i = 0; i < 400; i++) { gg.step(); const shot = gg.events.some(e => e.type === 'launch' && e.w === W.rocket.name); gg.events.length = 0; if (shot) return { took: true, cd: k.men.find(m => m.w === 'rocket' && m.state === OK).cd, rockets: k.rockets }; }
    return { took: true, cd: null };
  };
  const both = reload(null), noLoader = reload(1), noGunner = reload(0), rate = W.rocket.rate;
  ok(both.cd !== null && Math.abs(both.cd - rate) < 0.11 && both.rockets === UNITS.rocket.rockets - 1, `a rocket team of two reloads in ${rate} s (${both.cd})`);
  ok(noLoader.cd !== null && Math.abs(noLoader.cd - 2 * rate) < 0.11, `without its loader it fires half as often (${noLoader.cd})`);
  ok(noGunner.took && noGunner.cd !== null && Math.abs(noGunner.cd - 2 * rate) < 0.11, `the loader takes up the launcher and fires at the same half rate (${noGunner.cd})`);
  // a side breaks on the share of the units it brought, whatever their number
  const g6 = new Game({ seed: 12, blueRole: 'attack', forces: [{ rifle: 2, commando: 1 }, { rifle: 3 }] });
  g6.unit(0, 'R1').alive = false; g6.checkEnd(); const one = g6.over;
  g6.unit(0, 'R2').alive = false; g6.checkEnd();
  ok(!one && g6.over && g6.over.winner === 1, 'a force of three fights on with one unit gone and is broken with two gone');
  // what the commander is told
  const g7 = new Game({ seed: 12, blueRole: 'attack' }), sr = buildSitrep(g7, 1, {}), sb = buildSitrep(g7, 0, {}), br = briefing('defend');
  ok(sr.units.length === forceUnits(DEFAULT_FORCE.defend).length && sb.units.length === forceUnits(DEFAULT_FORCE.attack).length && sr.units.some(u => u.kind === 'mg') && sb.units.filter(u => u.kind === 'commando').length === 2 && sb.units.find(u => u.id === 'C1').frags === UNITS.commando.frags && sb.units.find(u => u.id === 'R1').of === 7, 'the report lists the force that was picked, commandos with their grenades');
  ok(/Commandos \(C1, C2/.test(br) && br.includes(`${BUDGET.attack} points`) && br.includes(`${BUDGET.defend} points`) && Object.values(MAX_UNITS).every(n => br.includes(`up to ${n} units`)) && /not told what the enemy picked/.test(br) && !/The enemy (attack|defend)s with:/.test(br) && /half as often/.test(br), 'the briefing describes the kinds of unit and the budgets, not the enemy\'s force');
  console.log('forces: ok');
}

// 11. Formations: the three shapes, men keeping them on the move and when halted in the open, the windows of a
// building whatever the formation, no creeping, and the commander's formation field.
{
  const { FORMS, formSlots } = await import('../src/sim/data.js'), { applyOrders } = await import('../src/ai/orders.js');
  const span = (a) => Math.max(...a) - Math.min(...a), R = RULES.form;
  for (const n of [2, 4, 7]) {
    const w = formSlots('wedge', n), l = formSlots('line', n), f = formSlots('file', n), zero = (ps) => Math.abs(ps.reduce((q, p) => q + p[0], 0)) < 1e-9 && Math.abs(ps.reduce((q, p) => q + p[1], 0)) < 1e-9;
    ok(zero(w) && zero(l) && zero(f), `the places of ${n} men are about the middle of the formation`);
    ok(span(l.map(p => p[0])) === 0 && span(l.map(p => p[1])) === n - 1 && new Set(l.map(p => p[1])).size === n, `${n} abreast: one rank, a place each`);
    ok(span(f.map(p => p[1])) === 0 && span(f.map(p => p[0])) === n - 1 && f.every((p, i) => !i || p[0] < f[i - 1][0]), `${n} in file: one behind another`);
    ok(w.every((p, i) => Math.abs((p[0] - w[0][0]) + Math.abs(p[1] - w[0][1])) < 1e-9) && w.every((p, i) => !i || p[0] < w[0][0]), `${n} in a wedge: one place at the point, every other as far back as it is out to the side`);
  }
  const quiet = (g) => { g.checkEnd = () => {}; for (const u of g.units) if (u.side === 1) { u.alive = false; for (const m of u.men) m.state = 1; } };
  const place = (u, x, y) => { u.x = u.px = x; u.y = u.py = y; u.path = null; u.bld = -1; u.settled = true; u.men.forEach((m, i) => { m.x = m.px = m.sx = x + (i % 2) * 2.5; m.y = m.py = m.sy = y + (i >> 1) * 2.5; m.inB = false; m.supp = 0; }); };
  const run = (g, sec) => { for (let i = 0; i < sec * 20; i++) { g.step(); g.events.length = 0; } };
  // the men's spread along the way the unit faces, and across it
  const shape = (u) => { const ca = Math.cos(u.facing), sa = Math.sin(u.facing), fit = u.men.filter(m => m.state === OK), al = fit.map(m => (m.x - u.x) * ca + (m.y - u.y) * sa), ac = fit.map(m => -(m.x - u.x) * sa + (m.y - u.y) * ca), top = Math.max(...al);
    return { along: span(al), across: span(ac), point: al.filter(v => v > top - 1).length === 1 && Math.abs(ac[al.indexOf(top)]) < 1.5, mid: Math.hypot(al.reduce((q, v) => q + v, 0), ac.reduce((q, v) => q + v, 0)) / fit.length }; };
  const g = new Game({ seed: 12, blueRole: 'attack' }); quiet(g);
  const u = g.unit(0, 'R1');
  ok(u.form === 'wedge' && !g.setFormation(0, 'R1', 'blob').ok && !g.setFormation(0, 'T1', 'line').ok && !g.setFormation(0, 'R99', 'line').ok && g.setFormation(0, 'S1', 'file').ok, 'a wedge to start with; an unknown formation, a tank and an unknown unit are refused; a two-man team may form too');
  const seen = {};
  for (const form of FORMS) {
    place(u, 500, 940); ok(g.setFormation(0, 'R1', form).ok && u.form === form, `${form} set`); run(g, 8);      // time to fall in
    const before = { x: u.x, y: u.y };
    g.order(0, 'R1', { type: 'move', x: 500, y: 800 }); const jump = Math.hypot(u.x - before.x, u.y - before.y); run(g, 16);
    const mv = shape(u), moving = !!u.path, went = before.y - u.y;
    while (u.path) run(g, 1); run(g, 8);
    const head = Math.min(...u.men.map(m => Math.hypot(m.x - 500, m.y - 800)));
    g.settle(u); const near = u.men.every(m => Math.hypot(m.sx - g.slot(u, m.si, 7)[0], m.sy - g.slot(u, m.si, 7)[1]) <= R.reach + 0.01) && new Set(u.men.map(m => m.si)).size === 7;
    run(g, 4); seen[form] = { mv, moving, went, jump, head, halt: shape(u), near };
  }
  const { wedge: W7, line: L7, file: F7 } = seen, fmt = (q) => `${q.along.toFixed(0)} m deep, ${q.across.toFixed(0)} m wide`;
  ok(L7.moving && L7.mv.along < 2.5 && L7.mv.across > 5.5 * R.gap.line, `on the move, abreast is one rank (${fmt(L7.mv)})`);
  ok(F7.moving && F7.mv.across < 2.5 && F7.mv.along > 5.5 * R.gap.file, `on the move, a file is one behind another (${fmt(F7.mv)})`);
  ok(W7.moving && W7.mv.point && W7.mv.along > 2.5 * R.gap.wedge && W7.mv.across > 5 * R.gap.wedge, `on the move, a wedge has one man at the point and its wings back (${fmt(W7.mv)})`);
  ok([W7, L7, F7].every(q => q.jump < 0.01 && q.mv.mid < 1.5 && q.went > 20), `a team that has fallen in sets off at once, and the unit's position is the middle of its men (${[W7, L7, F7].map(q => q.went.toFixed(0)).join(', ')} m in 16 s)`);
  ok([W7, L7, F7].every(q => q.head < R.reach + 2.5), `the foremost man ends at the place ordered, in any formation (${[W7, L7, F7].map(q => q.head.toFixed(1)).join(', ')} m from it)`);
  ok(L7.near && F7.near && W7.near, `halted in the open, each man is within ${R.reach} m of his place`);
  ok(L7.halt.across > 12 && L7.halt.across > L7.halt.along * 1.5 && F7.halt.along > 12 && F7.halt.along > F7.halt.across * 1.5, `halted, abreast is still wide (${fmt(L7.halt)}) and a file still long (${fmt(F7.halt)})`);
  // Check marching cadence without tactical detours whose bends depend on the map layout.
  // Covered routes and their sightlines are exercised by the terrain tests.
  g.routeOpts = () => ({});
  // on the march the men keep step: nobody stops and starts, or bobs up and down
  for (const [kind, form] of [['move', 'wedge'], ['rush', 'line'], ['sneak', 'file']]) {
    place(u, 500, 940); g.setFormation(0, 'R1', form); g.order(0, 'R1', { type: 'hold' }); run(g, 8);
    g.order(0, 'R1', { type: kind, x: 520, y: 700 }); run(g, 6);
    let flips = 0, lo = 1e9, hi = 0, ticks = 0; const was = u.men.map(m => [m.moving, m.stance]);
    for (let i = 0; i < 160 && u.path; i++) { g.step(); g.events.length = 0; ticks++; u.men.forEach((m, k) => { if (m.moving !== was[k][0] || m.stance !== was[k][1]) flips++; was[k] = [m.moving, m.stance]; const v = Math.hypot(m.x - m.px, m.y - m.py) * 20; lo = Math.min(lo, v); hi = Math.max(hi, v); }); }
    // (a man's speed does vary as the formation wheels on a bend: the inside of the turn slows, the outside hurries)
    ok(ticks > 100 && flips === 0 && lo > 0.3, `a ${form} on the ${kind}: every man keeps moving (${flips} stops, starts or changes of stance in ${ticks} ticks; ${lo.toFixed(2)} to ${hi.toFixed(2)} m/s)`);
  }
  // a file follows its path round a corner: no man is ever far off the path
  place(u, 500, 940); g.setFormation(0, 'R1', 'file'); g.order(0, 'R1', { type: 'hold' }); run(g, 8);      // hold: on its feet again after the crawl above
  u.path = [[u.x, u.y], [u.x, u.y - 40], [u.x + 60, u.y - 40]]; u.pathI = 1; u.order = { type: 'move', x: u.x + 60, y: u.y - 40, fx: null, fy: null, ambush: false, t: g.t }; u.settled = false;
  const P = u.path.map(q => [q[0], q[1]]), off = (m) => Math.min(...[0, 1].map(k => { const a = P[k], b = P[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = Math.max(-0.3, Math.min(1.3, ((m.x - a[0]) * (b[0] - a[0]) + (m.y - a[1]) * (b[1] - a[1])) / (L * L))); return Math.hypot(m.x - a[0] - (b[0] - a[0]) * t, m.y - a[1] - (b[1] - a[1]) * t); }));
  let worst = 0, turned = false; for (let i = 0; i < 20 * 45 && u.path; i++) { g.step(); g.events.length = 0; if (i > 100) for (const m of u.men) worst = Math.max(worst, off(m)); if (u.pathI === 2) turned = true; }
  ok(turned && worst < 2.5, `a file keeps to its path round a right-angle corner (worst ${worst.toFixed(1)} m off it)`);
  // told again and again to defend where it stands, a team stays where it stands
  place(u, 500, 900); g.setFormation(0, 'R1', 'wedge'); g.order(0, 'R1', { type: 'defend', x: 500, y: 900 }); run(g, 5);
  const x0 = u.x, y0 = u.y; for (let i = 0; i < 8; i++) { g.order(0, 'R1', { type: 'defend', x: u.x, y: u.y, fx: 500, fy: 200 }); run(g, 4); }
  ok(Math.hypot(u.x - x0, u.y - y0) < 5, `a wedge told eight times to defend where it stands does not creep (${Math.hypot(u.x - x0, u.y - y0).toFixed(1)} m)`);
  // an order may carry the formation; one that is not a formation is ignored
  ok(g.order(0, 'R2', { type: 'move', x: 420, y: 880, form: 'file' }).ok && g.unit(0, 'R2').form === 'file' && g.order(0, 'R2', { type: 'move', x: 420, y: 870, form: 'heap' }).ok && g.unit(0, 'R2').form === 'file', 'an order carries a formation, and ignores one it does not know');
  // in a building the men take the windows whatever the formation; it is theirs again when they come out
  const g2 = new Game({ seed: 12, blueRole: 'defend' }), d = g2.unit(0, 'R1'), bld = d.bld;
  ok(bld >= 0 && g2.setFormation(0, 'R1', 'line').ok, 'a garrison may be told its formation'); run(g2, 3);
  ok(d.bld === bld && d.men.every(m => m.inB) && d.form === 'line', 'and stays at its windows');
  // the commander: the field is kept, an unknown value dropped, the answer validates twice the same
  const g3 = new Game({ seed: 12, blueRole: 'attack' }), ctx = { units: ['R1', 'R2', 'T1'], landmarks: landmarks(), contacts: [], w: 1000, h: 1000 };
  const item = ORDERS_SCHEMA.properties.orders.items;
  const p = validateOrders({ intent: '', radio: '', notes: '', nextReviewIn: 20, artillery: '', orders: [{ unit: 'R1', order: 'move', at: 'Gully', face: '', formation: 'file' }, { unit: 'R2', order: 'defend', at: 'Mid Hedge', face: 'Church', formation: 'sideways' }, { unit: 'T1', order: 'move', at: 'South Road', face: '', formation: 'line' }] }, ctx);
  const again = validateOrders(p, ctx), res = applyOrders(g3, 0, again);
  ok(item.required.includes('formation') && FORMS.every(f => item.properties.formation.enum.includes(f)) && item.properties.formation.enum.includes(''), 'the schema has the formation field');
  ok(p.orders.length === 3 && p.orders[0].form === 'file' && p.orders[1].form === '' && again.orders[0].form === 'file' && again.orders[2].form === 'line', 'the validator keeps a formation, drops one it does not know, and reads its own output');
  ok(res.every(r => r.ok) && g3.unit(0, 'R1').form === 'file' && g3.unit(0, 'R2').form === 'wedge', 'the orders are carried out with their formations');
  const sr = buildSitrep(g3, 0, {});
  ok(sr.units.find(x => x.id === 'R1').formation === 'file' && sr.units.find(x => x.id === 'R2').formation === undefined && /single file/.test(briefing('attack')) && /abreast/.test(briefing('defend')), 'the report shows a formation that is not a wedge, and the briefing explains them');
  console.log('formations: ok');
}

// 12. Names: a roster is cleaned before it is used, the game names every man and gives him a rank, the names
// make no difference to the fighting, and the messages carry them.
{
  const { cleanNames, builtinNames } = await import('../src/sim/names.js'), { handleNames } = await import('../server/commander.js');
  const c = cleanNames(['John Smith', 'Jan van der Berg', "Sean O'Neill", 'José  García-López', '<script>alert(1)</script> Evil', 'Mononym', 'Bob Smith', { first: 'Zed', last: 'Zimmer' }, { first: 'X', last: 'Short' }, 42, null, 'Max Mustermann99', 'A'.repeat(40) + ' ' + 'B'.repeat(40)]);
  ok(c.map(n => n.first + '|' + n.last).join(',') === "John|Smith,Jan|van der Berg,Sean|O'Neill,José|García-López,scriptalertscr|Evil,Zed|Zimmer,Max|Mustermann", `a roster is cleaned (markup and digits stripped; one-word, one-letter, repeated-surname, non-string and overlong entries dropped): ${c.map(n => n.first + ' ' + n.last).join(', ')}`);
  ok(c.every(n => /^[\p{L}' -]+$/u.test(n.first + n.last)) && cleanNames('nope').length === 0 && cleanNames(['A B', 'C D', 'E F'].map(x => x + 'x y'), 2).length <= 2, 'nothing but letters, spaces, hyphens and apostrophes gets through, and no more than asked');
  const b1 = builtinNames(7, 150), b2 = builtinNames(7, 150), b3 = builtinNames(8, 150);
  ok(b1.length === 150 && new Set(b1.map(n => n.last)).size === 150 && JSON.stringify(b1) === JSON.stringify(b2) && JSON.stringify(b1) !== JSON.stringify(b3), 'the built-in names: as many as asked, no surname twice, the same for the same seed');
  ok(builtinNames(7, 30, new Set(['smith', 'baker'])).every(n => !['Smith', 'Baker'].includes(n.last)), 'and none of the surnames already taken');
  // in a game
  const given = ['Alan Jeffries', 'Bob Marsh', 'Carl Carter', 'Dai Evans', 'Ed Dupont'];
  const g = new Game({ seed: 4, blueRole: 'attack', names: given }), plain = new Game({ seed: 4, blueRole: 'attack' });
  const r1 = g.unit(0, 'R1'), need = g.men.length + g.units.filter(u => u.kind === 'tank').length;
  ok(r1.men.slice(0, 5).map(m => `${m.first} ${m.last}`).join(',') === given.join(',') && r1.men[0].name === 'Capt Jeffries' && r1.men[1].rank === 'Cpl' && r1.men[2].name === 'Pvt Carter', `the roster is handed out in order, with ranks: ${r1.men.slice(0, 3).map(m => m.name).join(', ')}`);
  ok(new Set([...g.men.map(m => m.last.toLowerCase()), ...g.units.filter(u => u.cmdr).map(u => u.cmdr.split(' ').slice(1).join(' ').toLowerCase())]).size === need && g.men.every(m => m.first && m.last && m.rank && m.name === `${m.rank} ${m.last}`), `every man has a name, and no surname is used twice (${need} of them)`);
  ok(g.unit(0, 'R2').men[0].rank === 'Sgt' && g.unit(0, 'C1').men[0].rank === 'Lt' && g.unit(0, 'S1').men[0].rank === 'Sgt' && g.unit(0, 'K1').men[1].rank === 'Pvt' && g.unit(1, 'R1').men[0].rank === 'Capt' && /^Lt /.test(g.unit(0, 'T1').cmdr)
    && g.men.filter(m => m.rank === 'Capt').length === 2, 'one captain a side, the leader of its first squad; sergeants, lieutenants and a tank commander where they belong');
  ok(r1.label === 'Rifle Sq 1' && g.unit(0, 'C2').label === 'Commando 2' && g.unit(0, 'K1').label === 'Rocket 1' && g.unit(0, 'T1').label === 'Tank', 'units are labelled for messages');
  const play = (q) => { const cmd = [new ScriptedCommander(q, 0), new ScriptedCommander(q, 1)]; while (!q.over && q.t < 420) { cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); q.step(); q.events.length = 0; } return q; };
  play(g); play(plain);
  ok(g.hash() === plain.hash() && g.log.length === plain.log.length, 'the same battle is fought whatever the men are called');
  const cas = g.log.filter(e => e.type === 'casualty'), st = g.log.filter(e => e.type === 'state'), RANK = '(Capt|Lt|Sgt|Cpl|Pvt)', UNIT = '(Rifle Sq|Commando|Sniper|Rocket|Mortar|MG Team) \\d+';
  ok(cas.length > 3 && cas.every(e => new RegExp(`^${RANK} [\\p{L}' -]+ \\(${UNIT}\\) (killed|wounded) (by|in) `, 'u').test(e.text)), `a casualty is reported by name: "${cas[0] && cas[0].text}"`);
  ok(st.length > 0 && st.every(e => new RegExp(`^${UNIT} \\(${RANK} [\\p{L}' -]+\\) is (steady|shaken|pinned|broken)$`, 'u').test(e.text)) && st.filter(e => / broken$/.test(e.text)).length === st.filter(e => /broken/.test(e.text)).length, `a unit's state is reported with its leader: "${st[0] && st[0].text}"`);
  ok(cas.some(e => cas.filter(o => o.text.split(' (')[0] === e.text.split(' (')[0]).length === 1), 'a man is a casualty once');
  // the leader is the senior man still fit
  const q = new Game({ seed: 4, blueRole: 'attack' }), u = q.unit(0, 'R2'); const before = q.leaderName(u); u.men[0].state = 2;
  ok(before === u.men[0].name && q.leaderName(u) === u.men[1].name && /^Cpl /.test(q.leaderName(u)), 'with its sergeant down the corporal speaks for the squad');
  // what the commander is told, and the endpoint's refusals (no model is called here)
  const sr = buildSitrep(q, 0, {});
  ok(sr.units.find(x => x.id === 'R2').leader === u.men[1].name && sr.units.find(x => x.id === 'T1').leader === q.unit(0, 'T1').cmdr && /by name/.test(briefing('attack')), 'the report names each unit\'s leader');
  const post = (body, method = 'POST') => handleNames(new Request('http://local/names', { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? body : undefined }), {});
  const bad = await Promise.all([post('{"count":0}'), post('{"count":999}'), post('{"count":"7"}'), post('not json'), post(undefined, 'GET'), post('{"count":5}')]);
  ok(bad.slice(0, 4).every(r => r.status === 400) && bad[4].status === 405 && bad[5].status === 502 && /GATEWAY/.test((await bad[5].json()).error), 'the names endpoint refuses a bad count, a bad body and a GET, and says what it lacks when it has no gateway');
  console.log('names: ok');
}

// 13. The roster above a unit's card: markup for every kind of unit in every state, built without a browser.
{
  const { rosterHtml } = await import('../src/ui/roster.js');
  const g = new Game({ seed: 4, blueRole: 'attack' }), cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
  let threw = null, built = 0;
  const all = () => { for (const u of g.units) { try { const h = rosterHtml(g, u, 'hold'); built++; if (!h.includes(u.label) || (u.kind !== 'tank' && !u.men.every(m => h.includes(m.last.replace(/&/g, '&amp;'))))) threw = `${u.id} is missing its men`; } catch (e) { threw = `${u.id}: ${e.message}`; } } };
  all(); while (!g.over && g.t < 600) { cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g.step(); g.events.length = 0; if (Math.round(g.t * 20) % 400 === 0) all(); } all();
  ok(!threw && built > 100, `a roster can be drawn for every unit all through a battle (${built} drawn${threw ? '; ' + threw : ''})`);
  const hurt = g.units.find(u => u.kind !== 'tank' && u.men.some(m => m.state === 2) && u.men.some(m => m.state === OK)) || g.units.find(u => u.kind !== 'tank' && u.men.some(m => m.state !== OK));
  const h = hurt ? rosterHtml(g, hurt, 'defend') : '';
  ok(hurt && /Killed|Wounded/.test(h) && new RegExp(`${hurt.men.filter(m => m.state === OK).length} of ${hurt.men.length} fit`).test(h) && (h.match(/class="ro-man /g) || []).length === hurt.men.length, 'it counts the fit and shows the fallen, one row to a man');
  const scorer = g.units.filter(u => u.kills > 0).sort((a, b) => b.kills - a.kills)[0], total = g.units.reduce((n, u) => n + u.kills, 0);
  ok(scorer && rosterHtml(g, scorer, 'hold').includes(`Enemy hit: ${scorer.kills}`) && total > 0 && total <= g.sides[0].kills + g.sides[1].kills, `a unit's hits are counted and shown (${scorer ? scorer.label + ': ' + scorer.kills : 'none'})`);
  const k = new Game({ seed: 4, blueRole: 'attack' }).unit(0, 'K1'); const { casualty } = await import('../src/sim/combat.js');
  const g9 = new Game({ seed: 4, blueRole: 'attack' }), k9 = g9.unit(0, 'K1'); casualty(g9, k9.men[0], 1, null); const hk = rosterHtml(g9, k9, 'hold'); void k;
  ok(k9.men[1].w === 'rocket' && (hk.match(/Launcher/g) || []).length === 2 && !/Loader/.test(hk.split('ro-man')[2]), 'a fallen man is shown with the weapon he carried, and the man who took it up with it now');
  const tank = rosterHtml(g, g.unit(0, 'T1'), 'hold');
  ok(/Tank commander/.test(tank) && /Hull/.test(tank) && /Tracks/.test(tank) && /Armour/.test(tank) && !/undefined|NaN/.test(tank + h), 'a tank shows its commander, hull, tracks and armour');
  console.log('roster: ok');
}

// 14. The order preview: Game.plan() says what an order would do, changes nothing, and agrees with order().
{
  const quiet = (g) => { g.checkEnd = () => {}; for (const u of g.units) if (u.side === 1) { u.alive = false; for (const m of u.men) m.state = 1; } };
  const g = new Game({ seed: 12, blueRole: 'attack' }); quiet(g);
  const u = g.unit(0, 'R1'), before = g.hash(), ord0 = u.order;
  const p = g.plan(0, 'R1', { type: 'move', x: u.x + 30, y: u.y - 160 });
  ok(p.ok && p.path.length >= 2 && p.places.length === 7 && p.bld === -1 && p.eta > 30 && p.eta < 400 && g.hash() === before && u.order === ord0 && !u.path, `a plan changes nothing and gives the way, the places and the time (${p.path.length} points, ${Math.round(p.eta)} s)`);
  const mid = p.places.reduce((q, w) => [q[0] + w[0] / 7, q[1] + w[1] / 7], [0, 0]);
  ok(Math.hypot(mid[0] - p.end[0], mid[1] - p.end[1]) < 0.01 && Math.hypot(p.path[0][0] - u.x, p.path[0][1] - u.y) < 0.01, 'the places are about where the unit would end, and the way starts where it is');
  ok(g.order(0, 'R1', { type: 'move', x: u.x + 30, y: u.y - 160 }).ok && u.path.length === p.path.length && Math.hypot(u.path[u.path.length - 1][0] - p.end[0], u.path[u.path.length - 1][1] - p.end[1]) < 0.01, 'the order, given, takes the way the plan showed');
  // the same refusals as the order itself
  const r2 = g.unit(0, 'R2'); r2.state = 'pinned'; r2.threat = { x: r2.x, y: r2.y - 200, d: 200 };
  const toward = { type: 'move', x: r2.x, y: r2.y - 120 }, pl = g.plan(0, 'R2', toward), od = g.order(0, 'R2', toward);
  const r3 = g.unit(0, 'R3'); r3.state = 'broken';
  ok(!pl.ok && !od.ok && pl.why === od.why && !g.plan(0, 'R3', { type: 'move', x: 500, y: 800 }).ok && !g.plan(0, 'R1', { type: 'teleport', x: 1, y: 1 }).ok && !g.plan(0, 'R99', { type: 'move', x: 1, y: 1 }).ok, `a plan refuses what the order would, for the same reason ("${pl.why}")`);
  // told to go where it is: no way to show, and the facing asked for
  const c = g.unit(0, 'C1'), st = g.plan(0, 'C1', { type: 'defend', x: c.x + 2, y: c.y, fx: c.x + 300, fy: c.y });
  ok(st.ok && st.path.length === 0 && Math.abs(st.facing) < 0.05 && st.places.length === 4, 'a unit told to defend where it stands shows no way, and faces as asked');
  const ln = g.plan(0, 'C1', { type: 'defend', x: c.x, y: c.y - 120, fx: c.x + 400, fy: c.y - 120, form: 'line' }), ys = ln.places.map(w => w[1]), xs = ln.places.map(w => w[0]);
  ok(ln.ok && Math.max(...xs) - Math.min(...xs) < 0.5 && Math.max(...ys) - Math.min(...ys) > 8 && c.form === 'wedge', 'a plan may try a formation: abreast and facing east the men stand north and south, and the unit keeps its own');
  // a building at the far end: its windows, not places in the open
  const farm = g.buildings.find(b => b.name === 'Barn'), pb = g.plan(0, 'R4', { type: 'defend', x: farm.x, y: farm.y });
  ok(pb.ok && pb.bld === farm.id && pb.places.length === 0, 'sent to a building, the plan names the building');
  // the tank: a way, no places; immobilised, none
  const tk = g.unit(0, 'T1'), pt = g.plan(0, 'T1', { type: 'move', x: tk.x, y: tk.y - 150 }); tk.immob = true;
  ok(pt.ok && pt.path.length >= 2 && pt.places.length === 0 && pt.eta > 5 && !g.plan(0, 'T1', { type: 'move', x: tk.x, y: tk.y - 150 }).ok, 'a tank\'s plan is its way; an immobilised tank has none');
  console.log('order preview: ok');
}

// 15. Deployment: before the first step a side's units may be put anywhere in its zone, and nowhere else.
{
  const { F } = await import('../src/world/terrain.js');
  for (const role of ['attack', 'defend']) {
    const g = new Game({ seed: 12, blueRole: role }), z = g.zone(0);
    ok(g.units.every(u => { const q = g.zone(u.side); return u.x >= q[0] && u.x <= q[2] && u.y >= q[1] && u.y <= q[3]; }), `${role}: the game's own starting places are inside the zones`);
    const u = g.unit(0, 'R1'), x = (z[0] + z[2]) / 2 + 37, y = role === 'attack' ? z[1] + 12 : z[3] - 14, h0 = g.hash();
    const c = g.deployCheck(0, 'R1', x, y);
    ok(c.ok && g.hash() === h0 && (c.bld >= 0 || c.places.length === 7), `${role}: a check says how the unit would stand, and moves nothing`);
    ok(g.deploy(0, 'R1', x, y).ok && Math.hypot(u.x - x, u.y - y) < 0.01 && u.home.x === x && !u.path && u.order.type === (role === 'defend' ? 'defend' : 'hold')
      && u.men.every(m => Math.hypot(m.x - x, m.y - y) < 16 && m.x === m.sx && m.px === m.x), `${role}: the unit is put there, its men in their places at once`);
    const th = g.defaultThreat(0), toward = Math.atan2(th.y - y, th.x - x);
    ok(Math.abs(Math.atan2(Math.sin(u.facing - toward), Math.cos(u.facing - toward))) < 0.01, `${role}: it faces where the enemy is expected`);
    // the rules: inside the zone, on ground it can stand on, not on top of another unit, and not once the battle has begun
    const out = role === 'attack' ? [x, z[1] - 30] : [x, z[3] + 30];
    ok(/zone/.test(g.deployCheck(0, 'R2', out[0], out[1]).why) && /zone/.test(g.deployCheck(0, 'R2', -5, y).why) && /too close to R1/.test(g.deployCheck(0, 'R2', x + 2, y + 1).why)
      && !g.deployCheck(0, 'R9', x, y).ok && !g.deployCheck(0, 'R2', null, y).ok && !g.deployCheck(1, 'R1', x, y + 60 * (role === 'attack' ? 1 : -1)).ok, `${role}: outside the zone, on another unit, an unknown unit, no place, and the enemy's zone are refused`);
    let wood = null; for (let k = 0; k < g.T.nx * g.T.ny && !wood; k++) { const wx = (k % g.T.nx + 0.5) * g.T.cell, wy = (((k / g.T.nx) | 0) + 0.5) * g.T.cell; if (g.T.veg[k] > 0.7 && !(g.T.flags[k] & (F.BUILDING | F.HEDGE)) && wx > z[0] && wx < z[2] && wy > z[1] && wy < z[3] && g.nav.cost(1, g.nav.idx(wx, wy)) <= 0 && g.nav.cost(0, g.nav.idx(wx, wy)) > 0) wood = [wx, wy]; }
    if (wood) ok(/tank cannot/.test(g.deployCheck(0, 'T1', wood[0], wood[1]).why) && g.deployCheck(0, 'S1', wood[0], wood[1]).ok, `${role}: a tank may not start in a wood; a sniper team may`);
    const tk = g.unit(0, 'T1'), tx = tk.x + 14, ty = tk.y;
    ok(g.deployCheck(0, 'T1', tx, ty).ok ? g.deploy(0, 'T1', tx, ty).ok && tk.x === tx && Math.abs(tk.dir - tk.facing) < 1e-9 : true, `${role}: the tank is moved and turned to face the enemy`);
    g.step();
    ok(/begun/.test(g.deploy(0, 'R1', x + 30, y).why) && /begun/.test(g.deployCheck(0, 'R1', x + 30, y).why), `${role}: no deploying once the battle has begun`);
  }
  // a building: its windows, shared while they last
  const g = new Game({ seed: 12, blueRole: 'defend' }), church = g.buildings.find(b => b.name === 'Church'), k1 = g.unit(0, 'K1'), s1 = g.unit(0, 'S1');
  const was = g.units.find(u => u.side === 0 && u.bld === church.id);
  ok(g.deployCheck(0, 'K1', church.x, church.y).bld === church.id && g.deploy(0, 'K1', church.x, church.y).ok && k1.bld === church.id && k1.men.every(m => m.inB)
    && g.deploy(0, 'S1', church.x + 3, church.y).ok && s1.bld === church.id, `two more teams may start in the Church${was ? ' beside ' + was.id : ''}, at its windows`);
  const taken = new Set(g.men.filter(m => m.unit.bld === church.id).map(m => Math.round(m.x * 10) + ',' + Math.round(m.y * 10)));
  ok(taken.size === g.men.filter(m => m.unit.bld === church.id).length, 'no two men at one window');
  // deployed, the battle plays through: the men are where they were put, and nothing is broken by it
  const g2 = new Game({ seed: 12, blueRole: 'attack' }); const zz = g2.zone(0);
  g2.units.filter(u => u.side === 0).forEach((u, i) => g2.deploy(0, u.id, zz[0] + 60 + i * 70, zz[1] + 8 + (i % 3) * 12));
  const placed = g2.units.filter(u => u.side === 0 && u.y < zz[1] + 40).length, cmd = [new ScriptedCommander(g2, 0), new ScriptedCommander(g2, 1)];
  while (!g2.over && g2.t < 300) { cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g2.step(); g2.events.length = 0; }
  ok(placed >= 9 && g2.units.every(u => Number.isFinite(u.x) && Number.isFinite(u.y)) && g2.men.every(m => Number.isFinite(m.x)), `a force deployed along the front of its zone (${placed} units moved) fights on from there`);
  console.log('deployment: ok');
}

// 16
{
  const quiet = (g) => { g.checkEnd = () => {}; for (const u of g.units) if (u.side === 1) { u.alive = false; for (const m of u.men) m.state = 1; } };
  // Blue defends: R1 in the Farm, R2 in the Church, R3 on Orchard Hill, R4 in a house north of the Church
  const g = fixed(21, 'defend'); quiet(g);
  const U = (id) => g.unit(0, id), flag = (n) => g.flags.find(f => f.name === n), far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const run = (orders) => applyOrders(g, 0, validateOrders({ orders, artillery: '', intent: '', radio: '', notes: '', nextReviewIn: 20 }, { units: g.units.filter(u => u.side === 0 && u.alive).map(u => u.id), landmarks: g.map.landmarks, contacts: [], w: g.map.w, h: g.map.h }));
  const o = (unit, order, at, face = '') => ({ unit, order, at, face, formation: '' });
  const was = ['R1', 'R2', 'R3'].map(id => ({ bld: U(id).bld, facing: U(id).facing }));
  g.step();
  const rep = buildSitrep(g, 0, {});
  ok(rep.flags.every(f => f.ourMenNear >= 6 && f.ourMen <= f.ourMenNear) && rep.flags.some(f => f.ourMen < f.ourMenNear), 'the report counts the men near each flag as well as the men on it');
  let res = run([o('R1', 'defend', 'Farm', 'Hill 112'), o('R2', 'defend', 'Church', 'Village South'), o('R3', 'ambush', 'Orchard Hill', 'Knoll'), o('R4', 'defend', 'Church', 'South Road'), o('K2', 'defend', 'Church', 'South Road'),
    o('M1', 'defend', 'Church'), o('T1', 'defend', 'Church', 'South Road'), o('S1', 'defend', '770,400'), o('K1', 'defend', 'Knoll')]);
  const by = (id) => res.find(r => r.unit === id);
  ok(['R1', 'R2', 'R3'].every((id, i) => by(id).ok && by(id).note === 'stays in its building' && was[i].bld >= 0 && U(id).bld === was[i].bld && !U(id).path) && U('R3').order.ambush && U('R1').facing !== was[0].facing,
    'garrisons told to defend at the flags they hold stay in their buildings and turn to face');
  ok(by('R4').note === 'into a building there' && by('K2').note === 'into a building there' && !by('M1').note && !by('T1').note && !by('S1').note && !by('K1').note && res.every(r => r.ok),
    'a team from elsewhere is sent to a building at the flag; the mortar, the tank, an exact place and a hill are left as ordered');
  for (let i = 0; i < 260 / RULES.dt; i++) { g.step(); g.events.length = 0; }
  const church = flag('Church');
  ok([U('R4'), U('K2')].every(u => u.bld >= 0 && !u.path && far(g.buildings[u.bld], church) <= 60), `they man buildings within 60 m of the flag (R4 ${U('R4').bld}, K2 ${U('K2').bld})`);
  ok(U('M1').bld < 0 && far(U('M1'), church) < 12, 'the mortar stands at the flag, in the open');
  // a flag the enemy holds or is taking is not defended from a house: the men must stand on it
  church.owner = 1; res = run([o('R2', 'defend', 'Church')]);
  ok(res[0].ok && !res[0].note && U('R2').path && far(U('R2').order, church) < 10, 'a flag the enemy holds: the men go onto the flag itself');
  church.owner = 0; flag('Farm').capBy = 1; res = run([o('R1', 'defend', 'Farm')]);
  ok(res[0].ok && !res[0].note && U('R1').path && far(U('R1').order, flag('Farm')) < 10, 'a flag the enemy is taking: likewise');
  flag('Farm').capBy = -1;
  // a part of the village means its houses too
  const vs = g.map.landmarks.find(l => l.name === 'Village South'), g3 = fixed(21, 'defend'); quiet(g3);
  // (first: a launcher in its house 70 m from the Church flag, the landmark its report names, told to ambush "at Church": it stays)
  const c3 = { units: ['K1'], landmarks: g3.map.landmarks, contacts: [] }, k0 = g3.unit(0, 'K1'), kb = k0.bld;
  const r0 = applyOrders(g3, 0, validateOrders({ orders: [o('K1', 'ambush', 'Church', 'South Road')], artillery: '' }, c3));
  ok(kb >= 0 && far(g3.buildings[kb], flag('Church')) > 60 && g3.nearestLandmark(k0.x, k0.y).name === 'Church' && r0[0].note === 'stays in its building' && k0.bld === kb && !k0.path && k0.order.ambush, 'a team in a house whose nearest landmark is the one named stays in it');
  const r3 = applyOrders(g3, 0, validateOrders({ orders: [o('K1', 'ambush', 'Village South', 'South Road')], artillery: '' }, c3));
  for (let i = 0; i < 150 / RULES.dt; i++) { g3.step(); g3.events.length = 0; }
  const k1 = g3.unit(0, 'K1');
  ok(r3[0].note === 'into a building there' && k1.bld >= 0 && far(g3.buildings[k1.bld], vs) <= 60 && k1.order.ambush, 'an ambush at Village South is set in a house there, not on its street');

  // the briefing: a flag is held without standing on it; what hurts a tank; an idle tank; artillery is scarce
  for (const role of ['attack', 'defend']) {
    const b = briefing(role);
    ok(/stays yours with nobody standing on it/.test(b) && /is taken to mean the buildings there/.test(b) && /Village North, Village South or South Barn/.test(b), `${role} briefing: holding a flag, and defend orders at named places`);
    ok(/front about 70% of the time/.test(b) && /front about 50% of the time/.test(b) && /cannot get through its armour/.test(b) && /sees nothing does nothing/.test(b) && new RegExp(`reaches only ${W.rocket.range} m`).test(b) && !/front armour stops rockets/i.test(b),
      `${role} briefing: what hurts a tank, and that an idle one is wasted`);
    ok(new RegExp(`You have only ${RULES.arty[role]} missions`).test(b) && /Name a target in "artillery" only in the review where you want a new mission/.test(b) && /Not for a tank/.test(b) && /Do not hoard them either/.test(b), `${role} briefing: artillery is scarce, and is to be used`);
    ok(!/undefined|NaN/.test(b) && b.length < 18000, `${role} briefing: complete, ${b.length} characters`);
  }
  ok(/at most reviews/.test(ORDERS_SCHEMA.properties.artillery.description), 'the answer\'s artillery field says "" is the usual answer');

  // the defender's launchers start where no place the attacker starts from can see them, the first of them within
  // a rocket's effective range of the road into the village and with a line to it
  const g4 = new Game({ seed: 5, blueRole: 'attack', forces: [FIXED.attack, { rifle: 2, rocket: 4, tank: 1 }] }), T = g4.T, sp = g4.map.spawns.attack;
  const eyes = [...sp.inf, ...sp.sniper, ...sp.rocket, ...sp.mortar, ...sp.tank];
  const seenFrom = (u) => eyes.filter(e => u.men.some(m => { const gb = T.groundAt(m.x, m.y), L = T.los(e[0], e[1], T.groundAt(e[0], e[1]) + 2.1, m.x, m.y, gb, gb + 1.6, 1.2, u.bld >= 0 ? RULES.building.ignore : 1.2); return L.frac > 0.2 && L.conceal < 1.6; })).length;
  const ks = g4.units.filter(u => u.side === 1 && u.kind === 'rocket'), seen = ks.map(seenFrom);
  ok(ks.length === 4 && seen[0] === 0 && seen[1] === 0 && seen.every(n => n <= 1), `the defender's launchers are out of sight of the attacker's start line (seen from ${seen.join(', ')} of ${eyes.length} places)`);
  const road = [500, 600], rb = T.groundAt(road[0], road[1]), k = ks[0];
  ok(k.bld >= 0 && Math.hypot(k.x - road[0], k.y - road[1]) <= W.rocket.eff && k.men.some(m => T.los(m.x, m.y, T.groundAt(m.x, m.y) + 1.5, road[0], road[1], rb, rb + 2.5, RULES.building.ignore, 3).frac > 0.5), 'the first of them covers the road into the village from a house');
  console.log('the commander at named places, its briefing, the launchers\' start: ok');
}

// 17
{
  const run = (g, secs) => { for (let i = 0; i < Math.round(secs / RULES.dt); i++) { g.step(); g.events.length = 0; } };
  const off = (a, b) => Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI);      // the angle between two directions
  const noRed = (g) => { g.checkEnd = () => {}; for (const u of g.units) if (u.side === 1) { u.alive = false; for (const m of u.men) m.state = 1; } };
  const cmd = (g, side, unit, order, at, face = '') => applyOrders(g, side, validateOrders({ orders: [{ unit, order, at, face, formation: '' }], artillery: '' }, { units: [unit], landmarks: g.map.landmarks, contacts: [] }))[0];

  // the hull of a halted tank
  const g = fixed(5, 'defend'); noRed(g);
  const t = g.unit(0, 'T1'), e = g.unit(1, 'T1');
  g.order(0, 'T1', { type: 'defend', x: t.x, y: t.y, fx: t.x + 300, fy: t.y }); run(g, 5);
  ok(off(t.dir, 0) < 0.05, 'a halted tank turns its hull to the facing of its defend order');
  g.order(0, 'T1', { type: 'defend', x: 500, y: 400, fx: 640, fy: 636 }); run(g, 40);
  ok(!t.path && Math.hypot(t.x - 500, t.y - 400) < 8 && off(t.dir, Math.atan2(636 - t.y, 640 - t.x)) < 0.05, 'sent somewhere to face a place, it turns to it on arriving');
  g.order(0, 'T1', { type: 'fire', x: 300, y: 300 }); run(g, 5);
  ok(off(t.dir, Math.atan2(300 - t.y, 300 - t.x)) < 0.05, 'it turns to the place a fire order shells');
  g.order(0, 'T1', { type: 'hold' }); const d0 = t.dir; run(g, 4);
  ok(t.dir === d0, 'on a plain hold it stays as it stands');
  e.alive = true; e.hp = 1e9; e.cdMain = 1e9; e.x = e.px = 300; e.y = e.py = 420; e.visT = 1e9; run(g, 6);      // (his tank: in sight, unable to fire)
  ok(off(t.dir, Math.atan2(e.y - t.y, e.x - t.x)) < 0.05, 'it turns to an enemy tank its side can see, whatever its order');
  t.immob = true; e.x = e.px = 700; const d1 = t.dir; run(g, 5);
  ok(t.dir === d1, 'a tank that has lost a track cannot turn');

  // on its way somewhere a tank halts to fight an enemy tank it has in its sights, and goes on when he is gone
  const duel = (type) => { const gg = fixed(5, 'defend'); noRed(gg); const a = gg.unit(0, 'T1'), b = gg.unit(1, 'T1');
    a.x = a.px = 500; a.y = a.py = 700; b.alive = true; b.hp = 1e9; b.cdMain = 1e9; b.x = b.px = 500; b.y = b.py = 900;      // both on the South Road, his 200 m down it and unable to fire
    const keep = (secs) => { for (let i = 0; i < Math.round(secs / RULES.dt); i++) { if (b.alive) b.visT = 1e9; gg.step(); gg.events.length = 0; } };
    const given = gg.order(0, 'T1', { type, x: 500, y: 560, fx: 640, fy: 636 }).ok; keep(10);
    return { gg, a, b, keep, given, moved: Math.hypot(a.x - 500, a.y - 700), halts: gg.log.filter(l => l.type === 'tankhalt').length }; };
  const dm = duel('move');
  ok(dm.given && dm.moved < 6 && dm.a.speed < 0.3 && dm.a.path && dm.a.target && dm.a.target.tank === dm.b && off(dm.a.dir, Math.atan2(dm.b.y - dm.a.y, dm.b.x - dm.a.x)) < 0.1 && dm.halts === 1,
    `told to move away up the road with his tank in its sights, it halts and turns its front to him (moved ${dm.moved.toFixed(1)} m, said so ${dm.halts} time)`);
  dm.b.alive = false; dm.keep(70);
  ok(!dm.a.path && Math.hypot(dm.a.x - 500, dm.a.y - 560) < 8, 'with him destroyed it drives on to where it was sent');
  const dd = duel('defend'); dd.b.alive = false; dd.keep(70);
  ok(dd.moved < 6 && !dd.a.path && off(dd.a.dir, Math.atan2(636 - dd.a.y, 640 - dd.a.x)) < 0.05, 'a defend order likewise, and on arriving it faces as ordered');
  const dr = duel('rush');
  ok(dr.given && dr.moved > 25 && dr.halts === 0, `on a rush it presses on (${dr.moved.toFixed(0)} m in 10 s)`);

  // the defender's rocket teams start in ambush
  const gd = fixed(5, 'defend'), mine = gd.units.filter(u => u.side === 0), k = gd.unit(0, 'K1');
  ok(mine.filter(u => u.kind === 'rocket').length === 2 && mine.every(u => u.kind !== 'tank' && u.kind !== 'mortar' ? u.order.type === 'defend' && u.order.ambush : u.order.type === 'hold' && !u.order.ambush)
    && gd.units.filter(u => u.side === 1).every(u => u.order.type === 'hold'), 'the defender\'s infantry starts in ambush; tank, mortar and attacking units hold');
  ok(buildSitrep(gd, 0, {}).units.find(u => u.id === 'K1').order === 'ambush' && gd.deploy(0, 'K1', 470, 420).ok && k.order.ambush && k.order.type === 'defend', 'the report says so, and a team placed in the deployment phase is still in ambush');
  // (why: with an enemy in plain view 115 m off, the team in ambush keeps silent; told to hold, its rifleman opens fire)
  const quietFoe = (gq) => { gq.checkEnd = () => {}; const foe = gq.unit(1, 'R1'); for (const u of gq.units) if (u.side === 1 && u !== foe) { u.alive = false; for (const m of u.men) m.state = 1; }
    foe.x = foe.px = 500; foe.y = foe.py = 600; foe.order = { type: 'hold', x: 500, y: 600, fx: null, fy: null, ambush: false, t: 0 };
    foe.men.forEach((m, i) => { m.x = m.px = m.sx = 494 + i * 2; m.y = m.py = m.sy = 600; m.cd = 1e9; m.visT = 1e9; }); return gq.unit(0, 'K1'); };
  const gq1 = fixed(5, 'defend'), ka = quietFoe(gq1); run(gq1, 20);
  const gq2 = fixed(5, 'defend'), kh = quietFoe(gq2); gq2.order(0, 'K1', { type: 'hold' }); gq2.setFireMode(0, 'K1', 'free'); run(gq2, 20);
  ok(ka.firedAt < 0 && kh.firedAt > 0, `in ambush the team holds its fire at 115 m (fired: ${ka.firedAt > 0}); after weapons free it does not (fired: ${kh.firedAt > 0})`);

  // a contact carries how long it has stood where it is
  const gs = fixed(5, 'attack'); noRed(gs);
  const r1 = gs.unit(0, 'R1'); for (const m of r1.men) m.visT = 1e9;
  const seen = () => { const c = gs.contacts(1).find(q => q.uid === r1.uid); return [c, buildSitrep(gs, 1, {}).contacts.find(q => q.id === c.id)]; };
  run(gs, 31); let [c, sc] = seen();
  ok(c.still >= 29 && c.still <= 32 && sc.still === c.still && !c.moving, `a unit seen standing in one place for 31 s: still ${c.still}`);
  gs.order(0, 'R1', { type: 'rush', x: r1.x + 80, y: r1.y - 10 }); run(gs, 12); [c, sc] = seen();
  ok(c.still < 5 && c.moving && !('still' in sc), 'on the move it starts again, and the report leaves it out');
  run(gs, 40); [c, sc] = seen();
  ok(c.still >= 20 && c.still <= 40 && !c.moving && sc.still === c.still, `halted again, it counts from the halt (${c.still} s)`);

  // our tank against his: whether ours has a line to him, and where it could get one
  const gt = fixed(5, 'attack'), bt = gt.unit(0, 'T1'), rt = gt.unit(1, 'T1');
  const his = (x, y) => { bt.x = bt.px = x; bt.y = bt.py = y; bt.visT = 1e9; bt.lastSeen = { x, y, t: gt.t, men: 0 }; bt.stood = { x, y, t: gt.t }; return buildSitrep(gt, 1, {}).contacts.find(q => q.kind === 'tank'); };
  const c1 = his(500, 700), rangeOf = (s) => +/ (\d+)m$/.exec(s)[1];
  ok(c1.ourTankSeesIt === false && c1.lineFrom.length >= 2 && c1.lineFrom.length <= 4 && c1.lineFrom.every(s => gt.map.landmarks.some(l => s.startsWith(l.name + ' ')) && rangeOf(s) >= 120 && rangeOf(s) <= W.cannon.eff),
    `from behind the village our tank does not see his; the report lists where it would (${(c1.lineFrom || []).join(', ')})`);
  const lm = gt.map.landmarks.find(l => c1.lineFrom[0].startsWith(l.name + ' ')), at = gt.nav.nearestPassable(MC.TRACK, lm.x, lm.y, {}, 12);
  rt.x = rt.px = at[0]; rt.y = rt.py = at[1]; const c2 = his(500, 700);
  ok(c2.ourTankSeesIt === true && !c2.lineFrom, 'moved to the first place listed, it does');
  rt.immob = true; rt.x = rt.px = 548; rt.y = rt.py = 410; const c3 = his(500, 700);
  ok(c3.ourTankSeesIt === false && !c3.lineFrom, 'an immobilised tank is offered nowhere to go');

  // a tank is not fired at a place it has no line to
  const gb = fixed(5, 'attack'), red = gb.unit(1, 'T1');
  const blind = cmd(gb, 1, 'T1', 'fire', '500,700');
  ok(!blind.ok && /no line of fire/.test(blind.why) && red.order.type === 'hold' && /no line of fire/.test(buildSitrep(gb, 1, {}).units.find(u => u.id === 'T1').refused), 'the commander\'s fire order from behind the village is refused, and the report says why');
  ok(cmd(gb, 0, 'T1', 'fire', '500,900').ok && gb.unit(0, 'T1').order.type === 'fire', 'with a clear line it is carried out');
  const bl = gb.unit(0, 'T1'); bl.x = bl.px = 500; bl.y = bl.py = 660; const house = gb.buildings.find(b => Math.hypot(b.x - 476, b.y - 584) < 3);
  ok(house && cmd(gb, 0, 'T1', 'fire', `${house.x},${house.y}`).ok, 'a house in view is a fair target, though its own wall hides its middle');
  ok(gb.order(1, 'T1', { type: 'fire', x: 500, y: 700 }).ok, '(the player and the script may still fire a tank at anything)');

  // the briefing says these things
  for (const role of ['attack', 'defend']) {
    const b = briefing(role);
    ok(/engage it with your own tank at once/.test(b) && /"ourTankSeesIt"/.test(b) && /"lineFrom"/.test(b) && /turns its hull to the facing you give/.test(b) && /the order is refused/.test(b) && /halts of itself to fight an enemy tank/.test(b), `${role} briefing: engaging his tank`);
    ok(/"still" 40 or more/.test(b) && /a mission unused at the end was wasted/.test(b) && /carries "still"/.test(b), `${role} briefing: infantry that has not moved is the target`);
    ok(/In ambush a team holds all its fire/.test(b) && (role === 'defend') === /Yours start the battle in ambush/.test(b), `${role} briefing: launchers in ambush`);
  }
  console.log('tank facing, ambush start, standing contacts, tank against tank: ok');
}

console.log(failed ? `${failed} FAILED` : 'PASS');
process.exit(failed ? 1 : 0);
