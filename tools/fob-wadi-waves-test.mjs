import assert from 'node:assert/strict';
import { DEAD, DOWN, OK, RULES, WADI_LIGHT, WADI_WAVES, WADI_WIRE, WITHDRAWN } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MC } from '../src/sim/nav.js';
import { stepWadiWaves, wadiWaveSummaries } from '../src/sim/wadi-waves.js';
import { BattleReview, restoreDeployment, saveDeployment } from '../src/ui/battle-review.js';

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
    close(current.startsAt, spec.start);
    assert.equal(current.finalRush, !!spec.finalRush);
    const counts = {};
    for (const [i, entry] of current.arrivals.entries()) {
      const laneCount = a.map.entryLanes.length;
      close(entry.at, spec.start + Math.floor(i / laneCount) * (spec.arrivalEvery ?? WADI_WAVES.arrivalEvery) + (i % laneCount) * WADI_WAVES.arrivalGap);
      assert.ok(a.nav.passable(entry.kind === 'technical' ? MC.WHEEL : MC.INF, entry.x, entry.y));
      counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
    }
    assert.deepEqual(counts, spec.force);
    assert.equal(new Set(current.arrivals.map(e => e.lane)).size, a.map.entryLanes.length);
    plan.push(current.arrivals.map(e => e.lane));
    assert.equal(a.lullUntil, null);
  }
  if (!wasLull && a.wave.phase === 'lull') {
    lulls.push(a.t);
    close(a.lullUntil - a.t, WADI_WAVES.lull);
    assert.equal(a.illumination.left, WADI_LIGHT.flares.illumination.stock + lulls.length);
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
assert.equal(lulls.length, 4);
assert.equal(a.wave.history.length, 5);
assert.deepEqual(wadiWaveSummaries(a), a.wave.history, 'the last cleared wave appears only once');
assert.deepEqual(a.wave.history.map(w => w.withdrew), [3, 5, 7, 9, 11]);
assert.deepEqual(a.wave.history.map(w => w.flares), [1, 0, 0, 0, 0]);
assert.ok(a.log.some(e => e.type === 'flare-up' && e.side === a.defender && e.text === 'Flares up'));
assert.ok(a.wave.history.every(w => w.timedOut && w.losses.every(n => n === 0)));
assert.ok(a.wave.history.every(w => w.casualties.every(n => n === 0)), 'withdrawn troops are not casualties');
assert.equal(review.events.filter(e => e.type === 'wave-clear').length, 5, 'wave summaries are paired with review milestones');
const attackers = a.units.filter(u => u.side === a.attacker);
assert.equal(new Set(attackers.map(u => u.id)).size, 35);
assert.ok(a.units.every((u, uid) => uid === u.uid));
assert.ok(a.men.every((m, id) => id === m.id));
assert.ok(attackers.every(u => !u.alive && u.men.every(m => m.state === WITHDRAWN)));
assert.deepEqual(a.contacts(a.defender), []);

const changed = new Game({ scenario, seed: 8 });
changed.step();
assert.notDeepEqual(changed.wave.current.arrivals.map(e => e.lane), plan[0]);

const radio = new Game({ scenario, seed });
radio.step();
const arrival = radio.units[radio.wave.current.arrivals[0].uid], sentryTarget = arrival.men[0];
const [inner, outer] = WADI_WIRE.belts.map(([y]) => y);
Object.assign(sentryTarget, { x: 500, y: inner - WADI_WIRE.width });
arrival.firedAt = radio.t;
stepWadiWaves(radio);
assert.ok(!radio.log.some(e => e.type === 'wadi-wire' || e.type === 'wave-contact'), 'hidden movement and firing do not report a contact or breach');
arrival.roughContact = { x: 500, y: outer, t: radio.t };
stepWadiWaves(radio);
assert.ok(radio.log.some(e => e.type === 'wave-contact' && e.side === radio.defender && e.text === 'Contact front'));
sentryTarget.visT = radio.t + RULES.spot.hold;
sentryTarget.y = (inner + outer) / 2;
stepWadiWaves(radio);
assert.ok(!radio.log.some(e => e.type === 'wadi-wire'), 'a spotted enemy between the belts has not passed the wire');
sentryTarget.y = inner - WADI_WIRE.width;
stepWadiWaves(radio);
stepWadiWaves(radio);
const warnings = radio.log.filter(e => e.type === 'wadi-wire');
assert.equal(warnings.length, 1);
assert.deepEqual(warnings[0], { t: +radio.t.toFixed(1), side: radio.defender, type: 'wadi-wire', text: 'Wire breached', x: 500, y: sentryTarget.y });
const wireReview = new BattleReview(radio.defender);
wireReview.record(radio);
assert.deepEqual(wireReview.turningPoints().map(m => m.type), ['wadi-wire'], 'a wire breach wins over contact at the same moment');

const retreat = new Game({ scenario, seed });
retreat.step();
const opening = retreat.wave.current;
const first = retreat.units[opening.arrivals[0].uid];
first.men.forEach(m => { m.state = DEAD; });
retreat.step();
assert.equal(retreat.wave.history.length, 0, 'clearing the current units cannot skip pending arrivals');
advance(retreat, g => g.wave.current.nextArrival === opening.arrivals.length, 5);
const [broken, last] = opening.arrivals.slice(1).map(e => retreat.units[e.uid]);
const lane = retreat.map.entryLanes.find(l => l.id === broken.entryLane);
retreat.placeUnit(broken, ...lane.waypoints[1], retreat.map.spawns.attack.face);
const departureY = broken.y;
broken.lastSeen = { t: retreat.t, x: broken.x, y: broken.y, men: broken.fit };
for (const m of broken.men) if (m.state === OK) m.visT = retreat.t + RULES.spot.hold;
broken.state = broken.mstate = 'broken';
broken.morale = 0;
last.men.forEach(m => { m.state = DEAD; });
retreat.step();
assert.equal(retreat.wave.phase, 'engaged');
assert.ok(broken.wadiExit && broken.alive, 'breaking starts a routed retreat');
assert.ok(broken.y - departureY < 2, 'withdrawal moves at simulation speed');
advance(retreat, () => !broken.alive, 70);
assert.ok(broken.y - departureY > 50, 'men travel back behind the crest before leaving');
assert.ok(broken.men.every(m => m.state === WITHDRAWN));
assert.equal(retreat.wave.history[0].timedOut, false);
assert.equal(retreat.wave.history[0].withdrew, 1);
assert.ok(retreat.wave.history[0].firstContactAt < retreat.wave.history[0].clearedAt);
assert.equal(retreat.wave.phase, 'cleared');
advance(retreat, g => g.t + RULES.dt >= 175 - 1e-8, 175);
retreat.flags[0].owner = retreat.attacker;
retreat.step();
assert.equal(retreat.wave.phase, 'cleared', 'the lull waits for Marine control of the TOC');
retreat.flags[0].owner = retreat.defender;
retreat.step();
assert.equal(retreat.wave.phase, 'lull');
close(retreat.lullUntil - retreat.t, WADI_WAVES.lull);
advance(retreat, g => g.wave.index === 1, WADI_WAVES.lull + 1);
assert.equal(retreat.lullUntil, null);

advance(retreat, g => g.vehicles.length === 1, 25);
const [truck] = retreat.vehicles;
const truckLane = retreat.map.entryLanes.find(l => l.id === truck.entryLane);
const [x, y] = truckLane.waypoints[1];
assert.ok(retreat.order(truck.side, truck.id, { type: 'rush', x, y }).ok);
advance(retreat, () => truck.y < y + 3, 40);
retreat.wave.current.timeoutAt = retreat.t + RULES.dt;
retreat.step();
assert.ok(truck.alive && truck.path && retreat.wave.current.timedOut, 'timeout orders a moving vehicle to withdraw');
advance(retreat, () => !truck.alive, 40);
assert.ok(truck.y > y + 50 && !truck.wreck, 'the withdrawing vehicle drives back over the crest');
assert.equal(retreat.wave.history[1].withdrew, 5);

advance(retreat, g => g.vehicles.length === 2, WADI_WAVES.schedule[2].start - retreat.t + 25);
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

console.log('Hold the Wadi waves passed: five waves in 20 minutes, seeded stagger, withdrawal, TOC-gated lulls, resupply and exact deployment retry.');
