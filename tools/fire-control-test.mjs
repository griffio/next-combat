import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { Terrain, F } from '../src/world/terrain.js';
import { Nav } from '../src/sim/nav.js';
import { stepCombat, suppress, casualty, explode } from '../src/sim/combat.js';
import { springAmbush } from '../src/sim/fire-control.js';
import { RULES, OK, DOWN } from '../src/sim/data.js';
import { Overlay } from '../src/ui/overlay.js';
import { ContactAlerts } from '../src/ui/contact-alerts.js';
import { validateOrders, applyOrders } from '../src/ai/orders.js';
import { buildSitrep } from '../src/ai/sitrep.js';

function fixture(kind = 'rifle') {
  const g = new Game({ seed: 3, blueRole: 'attack', forces: [{ [kind]: 1 }, { rifle: 1, tank: 1 }] });
  g.T = new Terrain(1000, 1000); g.T.ground.fill(5); g.map.terrain = g.T; g.nav = new Nav(g.T); g.routeOpts = () => ({}); g.t = 10;
  const u = g.units.find(u => u.side === 0), enemy = g.units.find(u => u.side === 1 && u.kind === 'rifle'), tank = g.units.find(u => u.kind === 'tank');
  function place(q, x, y) {
    q.x = q.px = x; q.y = q.py = y; q.bld = -1; q.position = -1; q.path = null; q.facing = -Math.PI / 2; q.settled = true; q.visT = 1e9;
    for (const [i, m] of q.men.entries()) Object.assign(m, { x: x + i * .1, px: x + i * .1, sx: x + i * .1, y, py: y, sy: y, inB: false, moving: false, stance: 1, cd: q.side ? 1e9 : 0, aimT: 0, pickT: 0, target: null, visT: 1e9, state: OK });
  }
  place(u, 500, 800); place(enemy, 500, 650); place(tank, 800, 650);
  g.setFireMode(1, enemy.id, 'hold');
  const reports = [];
  function tick(seconds = 4) {
    const events = [];
    for (let i = 0; i < seconds / RULES.dt; i++) { g.t += RULES.dt; stepCombat(g, RULES.dt, true); events.push(...g.events.filter(e => e.side === 0 && (e.type === 'shot' || e.type === 'launch'))); reports.push(...g.events.filter(e => e.type === 'ambush' && e.side === 0)); g.events.length = 0; }
    return events;
  }
  return { g, u, enemy, tank, place, tick, reports };
}
{
  const { g, u, enemy, tick, reports } = fixture();
  assert.ok(g.setFireMode(0, u.id, 'ambush', 100).ok);
  assert.equal(tick().length, 0, 'an enemy outside the trigger range must not draw fire');
  suppress(g, u.men[0], 2, enemy.x, enemy.y);
  assert.equal(u.sprung, false, 'a stray burst must not cancel the ambush');
  assert.equal(tick(1).length, 0);
  assert.equal(reports.length, 0, 'an ambush that stays silent sends no activation report');
  enemy.y = 750; for (const m of enemy.men) m.y = m.sy = m.py = 750;
  assert.ok(tick().length > 0 && u.sprung, 'a visible target entering the sector springs the ambush');
  assert.equal(reports.length, 1, 'several men firing report one activation');
  assert.equal(reports[0].reason, 'target'); assert.equal(reports[0].forced, false);
  assert.ok(g.order(0, u.id, { type: 'hold' }).ok && u.sprung, 'Stop must not silently rearm an engaged team');
  g.setFireMode(0, u.id, 'ambush'); assert.equal(u.sprung, false, 'explicit Ambush rearms the team');
  assert.equal(u.ambushReport, null, 'rearming clears the old explanation');
  suppress(g, u.men[0], 100, enemy.x, enemy.y); assert.ok(u.sprung, 'heavy incoming fire releases ambush discipline');
  assert.equal(u.ambushReport.reason, 'suppression');
  g.setFireMode(0, u.id, 'ambush'); casualty(g, u.men[1], 1, enemy); assert.ok(u.sprung, 'a casualty releases ambush discipline');
  assert.equal(u.ambushReport.reason, 'casualty');
}
{
  const { g, u, enemy, place, tick, reports } = fixture();
  g.setFireMode(0, u.id, 'ambush', 100); place(enemy, 550, 800);
  assert.equal(tick().length, 0, 'a flank contact outside the sector does not spring the ambush');
  place(enemy, 510, 800);
  assert.ok(tick().length > 0, 'a visible immediate threat permits self defence outside the sector');
  assert.equal(reports.length, 1); assert.equal(reports[0].reason, 'close');
}
{
  const { g, u, enemy, place, tick } = fixture();
  g.setFireMode(0, u.id, 'ambush', 100); place(enemy, 500, 750);
  g.T.stampLine(480, 775, 520, 775, 4, k => { g.T.flags[k] |= F.WALL; g.T.obj[k] = 2; });
  assert.equal(tick().length, 0, 'a remembered contact behind cover cannot spring an ambush');
  assert.equal(u.sprung, false);
}
for (const kind of ['rifle', 'rocket']) {
  const { g, u, tick } = fixture(kind);
  g.order(0, u.id, { type: 'fire', x: 500, y: 650 });
  g.setFireMode(0, u.id, 'ambush', 60);
  assert.equal(tick().length, 0, `${kind}: arming an ambush silences an existing area-fire order`);
  g.setFireMode(0, u.id, 'hold'); assert.equal(tick().length, 0);
}
for (const kind of ['rifle', 'sniper', 'rocket']) {
  const { g, u, enemy, tank, place, tick } = fixture(kind);
  place(enemy, 500, 780); place(tank, 500, 750); g.setFireMode(0, u.id, 'hold');
  suppress(g, u.men[0], 100, enemy.x, enemy.y);
  const ammo = [u.rockets, u.frags];
  assert.equal(tick(8).length, 0, `${kind}: Hold fire must suppress guns, launchers and automatic grenades`);
  assert.deepEqual([u.rockets, u.frags], ammo);
  assert.equal(u.ambushReport, null, 'Hold fire never produces a false ambush report');
}
{
  const { g, u, enemy } = fixture();
  g.setFireMode(0, u.id, 'ambush');
  const before = g.hash(); let rolls = 0; const random = g.rng;
  g.rng = () => { rolls++; return .99; };
  assert.ok(springAmbush(g, u, 'casualty'));
  assert.equal(g.hash(), before, 'notification itself changes no combat outcome'); assert.equal(rolls, 0);
  const report = g.events.find(e => e.type === 'ambush');
  assert.equal(report.side, u.side); assert.equal(report.uid, u.uid);
  assert.deepEqual([report.x, report.y], [u.x, u.y], 'incoming fire reports only the friendly position');
  assert.ok(!('tx' in report) && !('target' in report), 'no hidden attacker location is attached');
  assert.equal(springAmbush(g, u, 'blast'), false);
  assert.equal(g.events.filter(e => e.type === 'ambush').length, 1, 'repeated pressure cannot spam the report');
  assert.ok(buildSitrep(g, 0, {}).events.some(e => e.includes('ambush disrupted')));
  assert.ok(!buildSitrep(g, 1, {}).events.some(e => e.includes('ambush disrupted')), 'enemy commander cannot read the private report');
  g.setFireMode(0, u.id, 'ambush'); g.events.length = 0;
  explode(g, u.x, u.y, { name: 'test blast', he: { r: 5, power: 1 } }, enemy);
  assert.equal(u.ambushReport.reason, 'blast');
  assert.equal(g.events.filter(e => e.type === 'ambush').length, 1, 'one blast affecting several men reports once');
  g.setFireMode(0, u.id, 'hold'); assert.equal(springAmbush(g, u, 'suppression'), false); assert.equal(u.ambushReport, null);
  g.rng = random;
}
{
  const { g, u, tank, place, tick, reports } = fixture('rocket');
  place(tank, 500, 750); g.setFireMode(0, u.id, 'ambush', 90);
  assert.ok(tick(8).some(e => e.type === 'launch'));
  assert.equal(reports.length, 1); assert.equal(reports[0].reason, 'target', 'launcher ambushes report too');
}
{
  const { g, u, enemy, place, tick } = fixture('sniper');
  assert.ok(g.order(0, u.id, { type: 'sneak', x: 500, y: 780 }).ok);
  assert.equal(u.fireMode, 'hold');
  for (let i = 0; i < 1600 && u.path; i++) { g.t += RULES.dt; g.stepUnit(u, RULES.dt); }
  assert.ok(!u.path && u.low && u.fireMode === 'hold', 'Sneak arrives low and silent');
  assert.equal(tick().length, 0, 'a sniper must not automatically fire on arrival');
  assert.ok(g.order(0, u.id, { type: 'move', x: 520, y: 780 }).ok);
  const path = u.path;
  assert.equal(u.fireMode, 'hold', 'later moves preserve strict silence');
  g.setFireMode(0, u.id, 'free'); assert.equal(u.path, path, 'weapons free does not stop movement');
  g.order(0, u.id, { type: 'hold' });
  for (let i = 0; i < 200; i++) { g.t += RULES.dt; g.stepUnit(u, RULES.dt); }
  place(enemy, 500, 650);
  assert.ok(tick(8).length > 0, 'release permits a sniper to shoot');
  g.setFireMode(0, u.id, 'hold');
  assert.ok(g.order(0, u.id, { type: 'fire', x: enemy.x, y: enemy.y }).ok && u.fireMode === 'free', 'explicit Fire releases discipline');
  assert.equal(buildSitrep(g, 0, {}).units.find(x => x.id === u.id).fireMode, 'free');
}
{
  const g = new Game({ blueRole: 'defend' });
  assert.ok(g.units.filter(u => u.side === 0 && !['tank', 'mortar'].includes(u.kind)).every(u => u.fireMode === 'ambush'));
  g.setFireMode(0, 'S1', 'hold'); assert.ok(g.deploy(0, 'S1', 844, 398).ok);
  assert.equal(g.unit(0, 'S1').fireMode, 'hold', 'redeployment preserves the chosen discipline');
  assert.ok(!g.setFireMode(0, 'T1', 'hold').ok && !g.setFireMode(0, 'M1', 'hold').ok);
  assert.ok(!g.setFireMode(0, 'S1', 'invalid').ok && !g.setFireMode(0, 'S1', 'ambush', NaN).ok);
  const p = validateOrders({ orders: [{ unit: 'S1', order: 'weaponsfree', at: '' }], artillery: '' }, { units: ['S1'], landmarks: [], contacts: [] });
  assert.ok(applyOrders(g, 0, p)[0].ok && g.unit(0, 'S1').fireMode === 'free');
}
{
  const { g, u, enemy, place } = fixture();
  g.setFireMode(0, u.id, 'hold'); place(enemy, 500, 750); g.rng = () => 0;
  enemy.men.forEach(m => { m.visT = -1; }); enemy.visT = -1; enemy.lastSeen = null;
  g.stepSpotting();
  const first = g.events.filter(e => e.type === 'spotted' && e.side === 0 && e.uid === enemy.uid);
  assert.equal(first.length, 1, 'silent observers report a first contact');
  assert.ok(g.log.some(e => e.side === 0 && e.type === 'spotted' && e.text.startsWith('Enemy infantry spotted at ')));
  g.events.length = 0; g.t += 1; g.stepSpotting();
  assert.ok(!g.events.some(e => e.type === 'spotted' && e.uid === enemy.uid), 'continuous sightings do not spam alerts');
  enemy.men.forEach(m => { m.visT = -1; }); enemy.visT = -1;
  g.T.stampLine(480, 775, 520, 775, 4, k => { g.T.obj[k] = 2; });
  g.t += 25; g.stepSpotting();
  assert.ok(!g.events.some(e => e.type === 'spotted' && e.uid === enemy.uid), 'terrain masks new sightings');
  g.T.obj.fill(0); g.stepSpotting();
  assert.ok(g.events.some(e => e.type === 'spotted' && e.side === 0 && e.uid === enemy.uid), 'a reacquired contact is reported after a long absence');
}
{
  const alerts = new ContactAlerts(0), contact = { type: 'spotted', side: 0, uid: 1, kind: 'rifle', at: 'Farm', x: 250, y: 450 };
  alerts.push({ ...contact, side: 1 }, 0); assert.equal(alerts.pending.length, 0, 'enemy observations remain private');
  alerts.push(contact, 0); alerts.push({ ...contact, uid: 2 }, .1); alerts.push(contact, .2);
  contact.x = 900;
  assert.equal(alerts.flush(.4).alerts.length, 0);
  const batch = alerts.flush(.7); assert.equal(batch.alerts.length, 1); assert.ok(batch.alerts[0].text.includes('2 infantry teams'));
  assert.equal(batch.alerts[0].x, 250, 'click targets and pulses retain the sighting snapshot'); assert.ok(batch.tone);
  alerts.push({ ...contact, uid: 3, kind: 'tank' }, 1);
  const second = alerts.flush(2); assert.ok(second.alerts[0].text.includes('tank')); assert.equal(second.tone, false, 'radio cues are rate limited');
  assert.equal(alerts.active(7).length, 0, 'pulses expire in real time');
}
{
  const alerts = new ContactAlerts(0);
  const report = { type: 'ambush', side: 0, uid: 4, id: 'R1', x: 100, y: 200, at: 'Farm', forced: false, text: 'R1 ambush sprung near Farm' };
  alerts.push({ ...report, side: 1 }, 0); assert.equal(alerts.active(0).length, 0, 'enemy ambushes remain private');
  alerts.push(report, 0);
  alerts.push({ type: 'spotted', side: 0, uid: 4, kind: 'rifle', at: 'Farm', x: 120, y: 220 }, 0);
  report.x = 900;
  assert.equal(alerts.flush(.1).alerts.length, 0);
  const batch = alerts.flush(.2);
  assert.equal(batch.alerts.length, 2, 'a contact and friendly team with the same uid remain separate reports');
  assert.equal(batch.alerts[1].cls, 'ambush'); assert.equal(batch.alerts[1].uid, 4);
  assert.equal(batch.alerts[1].x, 100, 'the friendly report stores a snapshot too');
  assert.equal(alerts.active(.3).find(p => p.type === 'ambush').colour, '#6fb1e6');
  alerts.push({ ...report, forced: true, text: 'R1 ambush disrupted' }, 1);
  const disrupted = alerts.flush(1.2);
  assert.equal(disrupted.alerts[0].cls, 'ambush-disrupted'); assert.equal(disrupted.tone, false, 'contacts and ambushes share the radio rate limit');
  assert.equal(alerts.active(1.3).findLast(p => p.type === 'ambush').colour, '#e8705a');
  assert.equal(alerts.active(7).length, 0);
}
// The visible trigger cone must point toward the enemy in both map orientations.
for (const sign of [1, -1]) {
  const arcs = [], ctx = new Proxy({}, { get: (_, key) => (...args) => { if (key === 'arc') arcs.push(args); } });
  const overlay = new Overlay({ getContext: () => ctx });
  overlay.ambushSector({ viewSign: sign, cam: { zoom: 2 } }, { ambushRange: 100 }, 300, 400, sign * -Math.PI / 2);
  assert.equal(arcs[0][2], 200);
  assert.ok(Math.sin((arcs[0][3] + arcs[0][4]) / 2) < -0.99);
  assert.ok(Math.abs(arcs[0][4] - arcs[0][3] - 2 * RULES.ambushArc) < 1e-9);
}
console.log('PASS: persistent discipline, stealth arrival, sector/range and LOS triggers, self defence, weapons, ambush reasons, rearming, private batched reports and shared radio limit');
