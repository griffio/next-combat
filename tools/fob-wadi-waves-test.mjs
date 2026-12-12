import assert from 'node:assert/strict';
import { DEAD, DOWN, OK, RULES, WADI_LIGHT, WADI_WAVES, WADI_WIRE, WITHDRAWN } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MC } from '../src/sim/nav.js';
import { stepWadiWaves, wadiWaveSummaries } from '../src/sim/wadi-waves.js';
import { BattleReview, restoreDeployment, saveDeployment } from '../src/ui/battle-review.js';
import { dist } from '../src/util.js';

const seed = 41, scenario = 'fob-wadi';
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
const advance = (g, predicate, seconds) => {
  for (let i = 0; i < Math.ceil(seconds / RULES.dt) && !predicate(g) && !g.over; i++) g.step();
  assert.ok(predicate(g), `condition not reached at t=${g.t.toFixed(2)}`);
};

const a = new Game({ scenario, seed });
const b = new Game({ scenario, seed });
const gate = a.map.positions.find(p => p.name === 'Gate nest');
const gun = a.unit(a.defender, 'G1');
assert.ok(a.deploy(a.defender, gun.id, gate.x, gate.y).ok);
restoreDeployment(b, saveDeployment(a));
const review = new BattleReview(a.defender);
const firstRoster = a.rosterI;
assert.equal(a.wave.phase, 'ready');
assert.equal(a.units.some(u => u.side === a.attacker), false, 'deployment has no attackers');
assert.equal(new Game().wave, null, 'the normal scenario has no director');

let current;
const plan = [];
const lulls = [];
while (!a.over && a.t < WADI_WAVES.firstLight + RULES.dt) {
  const wasLull = a.wave.phase === 'lull';
  a.step();
  b.step();
  review.record(a);
  if (a.wave.current !== current) {
    current = a.wave.current;
    const spec = WADI_WAVES.schedule[current.number - 1];
    assert.ok(current.startsAt >= spec.start);
    assert.equal(current.finalRush, !!spec.finalRush);
    const counts = {};
    const lanesUsed = new Set(current.arrivals.map(e => e.lane));
    assert.deepEqual([...lanesUsed].sort(), [...spec.lanes].sort());
    const starts = new Map();
    for (const entry of current.arrivals) {
      const lane = a.map.entryLanes.find(candidate => candidate.id === entry.lane);
      assert.ok(lane, 'arrival names an authored sector');
      if (!starts.has(entry.lane)) starts.set(entry.lane, entry.at);
      const packet = entry.depth / WADI_WAVES.stagingDepth;
      close(entry.at, starts.get(entry.lane) + packet * (spec.arrivalEvery ?? WADI_WAVES.arrivalEvery));
      close(entry.x, lane.spawn[0] + lane.outward[0] * entry.depth);
      close(entry.y, lane.spawn[1] + lane.outward[1] * entry.depth);
      assert.ok(a.nav.passable(entry.kind === 'technical' ? MC.WHEEL : MC.INF, entry.x, entry.y));
      counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
    }
    assert.deepEqual(counts, spec.force);
    if (spec.stagger) close(Math.max(...starts.values()) - Math.min(...starts.values()), spec.stagger);
    plan.push([...lanesUsed]);
    assert.equal(a.lullUntil, null);
  }
  if (!wasLull && a.wave.phase === 'lull') {
    lulls.push(a.t);
    const next = WADI_WAVES.schedule[a.wave.index + 1];
    close(a.lullUntil, Math.max(next.start, a.t + WADI_WAVES.lull));
    const { stock, refill, cap } = WADI_LIGHT.flares.illumination;
    assert.equal(a.illumination.left, Math.min(cap, stock + refill * lulls.length));
    assert.equal(a.unit(0, 'R1').flares, WADI_LIGHT.flares.flare.stock);
  }
  if (a.tickN === 1) {
    const rifle = a.unit(0, 'R1');
    assert.ok(a.order(0, rifle.id, { type: 'flare', x: rifle.x, y: rifle.y + 55 }).ok);
    const twin = b.unit(0, 'R1');
    assert.ok(b.order(0, twin.id, { type: 'flare', x: twin.x, y: twin.y + 55 }).ok);
  }
  if (a.tickN % 20 === 0) {
    assert.equal(a.hash(), b.hash());
    assert.deepEqual(a.wave.current, b.wave.current);
  }
  a.events.length = 0;     // browser event draining must not affect simulation
}
close(a.over.t, WADI_WAVES.firstLight);
assert.deepEqual(a.over, b.over);
assert.deepEqual(a.wave.history, b.wave.history);
assert.deepEqual(a.log, b.log);
assert.equal(a.rosterI, firstRoster, 'arrivals never consume Marine names');
assert.equal(lulls.length, WADI_WAVES.schedule.length - 1);
assert.equal(a.wave.history.length, WADI_WAVES.schedule.length);
assert.equal(new Set(plan.flat()).size, a.map.entryLanes.length, 'all four sectors occur across the match');
assert.deepEqual(wadiWaveSummaries(a), a.wave.history, 'the last cleared wave appears only once');
assert.deepEqual(a.wave.history.map(w => w.withdrew), WADI_WAVES.schedule.map(s => Object.values(s.force).reduce((sum, n) => sum + n, 0)));
assert.deepEqual(a.wave.history.map(w => w.flares), [1, 0, 0]);
assert.ok(a.log.some(e => e.type === 'flare-up' && e.side === a.defender && e.text === 'Flares up'));
assert.ok(a.wave.history.every(w => w.timedOut && w.losses.every(n => n === 0)));
assert.equal(review.events.filter(e => e.type === 'wave-clear').length, WADI_WAVES.schedule.length, 'wave summaries are paired with review milestones');
const attackers = a.units.filter(u => u.side === a.attacker);
const expectedAttackers = WADI_WAVES.schedule.reduce((sum, s) => sum + Object.values(s.force).reduce((n, count) => n + count, 0), 0);
assert.equal(new Set(attackers.map(u => u.id)).size, expectedAttackers);
assert.ok(a.units.every((u, uid) => uid === u.uid));
assert.ok(a.men.every((m, id) => id === m.id));
assert.ok(attackers.every(u => !u.alive && u.withdrawnAt !== undefined && u.men.every(m => m.state !== OK)));
assert.ok(a.contacts(a.defender).every(c => c.age > 0), 'withdrawals leave only historical sightings');

const leadLanes = new Set();
for (const seed of [41, 42, 43, 44, 45, 46, 47, 48]) {
  const changed = new Game({ scenario, seed, wadiVariants: true });
  changed.wave.index = WADI_WAVES.schedule.length - 2;
  changed.wave.nextAt = changed.t = WADI_WAVES.schedule.at(-1).start;
  changed.step();
  leadLanes.add(changed.wave.current.arrivals[0].lane);
}
assert.equal(leadLanes.size, 2, 'the final wave alternates which approach leads across seeds');
const variant = new Game({ scenario, seed: 42, wadiVariants: true });
const variantRetry = new Game({ scenario, seed: 42 });
assert.notDeepEqual(variantRetry.wave.finale, variant.wave.finale);
restoreDeployment(variantRetry, saveDeployment(variant));
for (const game of [variant, variantRetry]) {
  game.wave.index = WADI_WAVES.schedule.length - 2;
  game.wave.nextAt = game.t = WADI_WAVES.schedule.at(-1).start;
  game.step();
}
assert.deepEqual(variant.wave.current.arrivals, variantRetry.wave.current.arrivals, 'saved deployment restores the exact variant schedule');

const radio = new Game({ scenario, seed });
radio.step();
const arrival = radio.units[radio.wave.current.arrivals[0].uid], sentryTarget = arrival.men[0];
const radioLane = radio.map.entryLanes.find(entry => entry.id === arrival.entryLane);
const [ox, oy] = radioLane.outward, radioToc = radio.flags[0];
const pointAt = radius => ({ x: radioToc.x + ox * radius, y: radioToc.y + oy * radius });
const inner = WADI_WIRE.innerRadius, outer = WADI_WIRE.outerRadius;
Object.assign(sentryTarget, pointAt(inner - WADI_WIRE.width));
arrival.firedAt = radio.t;
stepWadiWaves(radio);
assert.ok(!radio.log.some(e => e.type === 'wadi-wire' || e.type === 'wave-contact'), 'hidden movement and firing do not report a contact or breach');
arrival.roughContact = { ...pointAt(outer), t: radio.t };
stepWadiWaves(radio);
assert.ok(!radio.log.some(e => e.type === 'wave-contact'), 'a rough contact does not give a confirmed report');
arrival.lastSeen = { ...pointAt(outer), t: radio.t };
arrival.visT = radio.t + RULES.spot.hold;
stepWadiWaves(radio);
assert.ok(radio.log.some(e => e.type === 'wave-contact' && e.side === radio.defender && e.text === `Contact near ${radioLane.name}.`));
sentryTarget.visT = radio.t + RULES.spot.hold;
Object.assign(sentryTarget, pointAt((inner + outer) / 2));
stepWadiWaves(radio);
assert.ok(!radio.log.some(e => e.type === 'wadi-wire'), 'a spotted enemy between the belts has not passed the wire');
Object.assign(sentryTarget, pointAt(inner - WADI_WIRE.width));
stepWadiWaves(radio);
stepWadiWaves(radio);
const warnings = radio.log.filter(e => e.type === 'wadi-wire');
assert.equal(warnings.length, 1);
assert.deepEqual(warnings[0], { t: +radio.t.toFixed(1), side: radio.defender, type: 'wadi-wire', text: `Inside the ${radioLane.id} wire.`, x: 500, y: sentryTarget.y, sector: radioLane.id });
const wireReview = new BattleReview(radio.defender);
wireReview.record(radio);
assert.deepEqual(wireReview.turningPoints().map(m => m.type), ['wadi-wire'], 'a wire breach wins over contact at the same moment');

for (const lane of a.map.entryLanes) {
  const game = new Game({ scenario, seed });
  game.wave.index = 0;
  game.wave.nextAt = game.t = WADI_WAVES.schedule[1].start;
  game.step();
  const unit = game.spawn(game.attacker, 'probe', 'fighter', ...lane.spawn, lane.facing);
  unit.wave = game.wave.current.number;
  game.wave.current.arrivals = [{ uid: unit.uid }];
  game.wave.current.nextArrival = 1;
  const toc = game.flags[0];
  const [ox, oy] = lane.outward;
  Object.assign(unit.men[0], {
    x: toc.x + ox * (WADI_WIRE.innerRadius - 5),
    y: toc.y + oy * (WADI_WIRE.innerRadius - 5),
    visT: game.t + RULES.spot.hold,
  });
  stepWadiWaves(game);
  stepWadiWaves(game);
  assert.ok(game.log.some(e => e.type === 'wadi-wire'), `${lane.id} reports a radial wire breach`);
}

const retreat = new Game({ scenario, seed });
retreat.step();
const opening = retreat.wave.current;
const first = retreat.units[opening.arrivals[0].uid];
first.men.forEach(m => { m.state = DEAD; });
retreat.step();
assert.equal(retreat.wave.history.length, 0, 'clearing the current units cannot skip pending arrivals');
advance(retreat, g => g.wave.current.nextArrival === opening.arrivals.length,
  Math.max(5, opening.arrivals.at(-1).at - retreat.t + 1));
const [broken, ...others] = opening.arrivals.slice(1).map(e => retreat.units[e.uid]);
const lane = retreat.map.entryLanes.find(l => l.id === broken.entryLane);
retreat.placeUnit(broken, ...lane.waypoints[1], lane.facing);
const departure = { x: broken.x, y: broken.y };
broken.lastSeen = { t: retreat.t, x: broken.x, y: broken.y, men: broken.fit };
for (const m of broken.men) if (m.state === OK) m.visT = retreat.t + RULES.spot.hold;
broken.state = broken.mstate = 'broken';
broken.morale = 0;
others.forEach(u => u.men.forEach(m => { m.state = DEAD; }));
retreat.step();
assert.equal(retreat.wave.phase, 'engaged');
assert.ok(broken.wadiExit && broken.alive, 'breaking starts a routed retreat');
assert.ok(dist(broken.x, broken.y, departure.x, departure.y) < 2, 'withdrawal moves at simulation speed');
advance(retreat, () => !broken.alive, 70);
const toc = retreat.flags[0];
assert.ok(dist(broken.x, broken.y, toc.x, toc.y) > dist(departure.x, departure.y, toc.x, toc.y) + 50,
  'men travel back behind the crest before leaving');
assert.ok(broken.men.every(m => m.state === WITHDRAWN));
assert.equal(retreat.wave.history[0].timedOut, false);
assert.equal(retreat.wave.history[0].withdrew, 1);
assert.ok(retreat.wave.history[0].firstContactAt < retreat.wave.history[0].clearedAt);
assert.equal(retreat.wave.phase, 'lull');
const nextWaveAt = retreat.lullUntil;
advance(retreat, g => g.wave.index === 1, nextWaveAt - retreat.t + 1);
assert.equal(retreat.lullUntil, null);

advance(retreat, g => g.vehicles.length === 1, 25);
const [truck] = retreat.vehicles;
const truckLane = retreat.map.entryLanes.find(l => l.id === truck.entryLane);
const [x, y] = truckLane.waypoints[1];
assert.ok(retreat.order(truck.side, truck.id, { type: 'rush', x, y }).ok);
advance(retreat, () => dist(truck.x, truck.y, x, y) <= 3, 40);
retreat.wave.current.timeoutAt = retreat.t + RULES.dt;
retreat.step();
assert.ok(truck.alive && truck.path && retreat.wave.current.timedOut, 'timeout orders a moving vehicle to withdraw');
advance(retreat, () => !truck.alive, 40);
assert.ok(dist(truck.x, truck.y, toc.x, toc.y) > dist(x, y, toc.x, toc.y) + 50,
  'the withdrawing vehicle drives back over the crest');
advance(retreat, g => g.wave.history.length >= 2, 80);
assert.equal(retreat.wave.history[1].withdrew, Object.values(WADI_WAVES.schedule[1].force).reduce((sum, n) => sum + n, 0));

advance(retreat, g => g.vehicles.length >= 2, WADI_WAVES.schedule[2].start - retreat.t + WADI_WAVES.lull + 45);
const disabled = retreat.vehicles[1];
const loss = retreat.sides[retreat.attacker].lost;
disabled.crew.driver.state = DOWN;
disabled.immob = true;
retreat.wave.current.timeoutAt = retreat.t + RULES.dt;
retreat.step();
assert.ok(disabled.wreck && !disabled.alive, 'a disabled vehicle remains on the map as abandoned cover');
assert.equal(retreat.sides[retreat.attacker].lost, loss, 'abandoning a hull does not count as a combat loss');
assert.equal(retreat.fires.length, 0, 'abandoning a hull does not ignite it');

const marine = retreat.unit(retreat.defender, 'R1');
marine.men[0].state = DOWN;
assert.ok(retreat.order(retreat.defender, marine.id, { type: 'flare', x: marine.x, y: marine.y + 25 }).ok);
const wave = retreat.wave.current;
for (const unit of retreat.units.filter(u => u.side === retreat.defender)) unit.state = 'broken';
retreat.checkEnd();
assert.equal(retreat.over.winner, retreat.attacker);
const summaries = wadiWaveSummaries(retreat);
assert.equal(summaries.length, 3, 'include the incomplete wave');
const partial = summaries.at(-1);
assert.equal(partial.number, wave.number);
assert.equal(partial.clearedAt, null);
assert.deepEqual(partial.casualties, [1, 1], 'count wounded infantry and driver without counting the abandoned hull or earlier waves');
assert.equal(partial.flares, 1);
assert.equal(retreat.wave.history.length, 2, 'reading the debrief does not change the wave director');

console.log('Hold the Wadi waves passed: three waves at night, staggered fronts, screened withdrawal, resupply and exact deployment retry.');
