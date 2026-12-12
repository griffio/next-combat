import assert from 'node:assert/strict';
import { RULES, WADI_SCRIPT as R, WADI_WAVES, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { dist } from '../src/util.js';

const { dt } = RULES;
const fresh = () => new Game({ scenario: 'fob-wadi', seed: 41 });
const laneOf = (game, id) => game.map.entryLanes.find(lane => lane.id === id);
const flareAt = (game, point, life = 45) => ({
  type: 'illumination', side: game.defender, x: point[0], y: point[1],
  start: game.t, until: game.t + life, phase: 0, announced: true,
});

// A flare on the currently preferred approach leg diverts the route choice.
const routing = fresh();
routing.t = 50;
const routingCommander = new ScriptedCommander(routing, routing.attacker);
const routingScript = routingCommander.wadi;
routingScript.wave = { number: 3, finalRush: false };
const north = laneOf(routing, 'north');
const routePoints = routing.map.entryLanes.map(lane => lane.waypoints.at(-1));
const scout = routing.spawn(routing.attacker, 'X1', 'fighter', ...north.spawn, north.facing);
const route = { points: routePoints, wait: 0, action: null, kind: 'route' };
const exposedRoute = { points: [routePoints[0]], wait: 0, action: null, kind: 'route' };
assert.deepEqual(routingScript.orderedPoints(scout, route)[0], routePoints[0], 'equal dark legs keep authored order');
routing.flares.push(flareAt(routing, routePoints[0]));
const lit = routingScript.orderedPoints(scout, route);
assert.notDeepEqual(lit[0], routePoints[0], 'an illuminated leg is no longer preferred');
assert.ok(lit.indexOf(routePoints[0]) >= 2, 'the lit leg is behind the dark alternatives');

// The same public light state drives the decision even if hidden defender positions differ.
const hiddenA = fresh(), hiddenB = fresh();
hiddenA.t = hiddenB.t = 50;
for (const game of [hiddenA, hiddenB]) {
  game.flares.push(flareAt(game, routePoints[0]));
  game.spawn(game.attacker, 'X1', 'fighter', ...north.spawn, north.facing);
}
for (const unit of hiddenB.units.filter(unit => unit.side === hiddenB.defender)) {
  hiddenB.placeUnit(unit, 80, 80, 0);
}
const scriptA = new ScriptedCommander(hiddenA, hiddenA.attacker).wadi;
const scriptB = new ScriptedCommander(hiddenB, hiddenB.attacker).wadi;
scriptA.wave = scriptB.wave = { number: 3, finalRush: false };
const unitA = hiddenA.unit(hiddenA.attacker, 'X1'), unitB = hiddenB.unit(hiddenB.attacker, 'X1');
assert.deepEqual(scriptA.orderedPoints(unitA, route), scriptB.orderedPoints(unitB, route),
  'route scoring does not read hidden defender positions');
assert.equal(scriptA.shouldHold(unitA, exposedRoute, { darkWaitLeft: R.darkWaitTotal }),
  scriptB.shouldHold(unitB, exposedRoute, { darkWaitLeft: R.darkWaitTotal }),
  'wait decisions use public light, not hidden positions');
hiddenA.contacts = () => { throw new Error('hidden contacts must not be read'); };
assert.deepEqual(scriptA.orderedPoints(unitA, route), lit, 'light queries never consult contact reports');

// A bounded wait ends in a forced advance rather than a stalled group.
const waiting = fresh();
waiting.t = 50;
waiting.started = true;
const waitingCommander = new ScriptedCommander(waiting, waiting.attacker);
const waitingScript = waitingCommander.wadi;
waitingScript.wave = { number: 4, finalRush: false };
const waiter = waiting.spawn(waiting.attacker, 'X1', 'fighter', ...north.approach[0], north.facing);
const breach = { points: [north.breach], wait: 0, action: null, kind: 'approach' };
const job = {
  stages: [breach], index: 0, arrivalAt: null, retryAt: 0, progressAt: waiting.t,
  x: waiter.x, y: waiter.y, destination: null,
  darkWaitLeft: R.darkWaitTotal, waitStage: -1, darkUntil: 0,
};
assert.ok(waitingScript.shouldHold(waiter, breach, job), 'the fixed gate pool exposes the next leg');
let holdTicks = 0;
for (let i = 0; i < 40 && !job.destination; i++) {
  waitingScript.stepRoute(waiter, job);
  if (waiter.order.type === 'hold' && job.destination === null) holdTicks++;
  waiting.t += 1;
}
assert.equal(job.waitStage, 0, 'the unit waits at the exposed leg');
assert.ok(job.darkWaitLeft <= R.darkWaitTotal - R.darkWait, 'the wait spends the bounded budget');
assert.ok(holdTicks <= R.darkWait + 1, 'the wait is brief');
assert.ok(job.destination, 'the unit advances when the wait expires');

// Every wave reaches the wire within its budget with and without active flares.
function runWave(index, withFlares) {
  const spec = WADI_WAVES.schedule[index];
  const game = fresh();
  const commander = new ScriptedCommander(game, game.attacker);
  game.wave.index = index - 1;
  game.wave.nextAt = game.t = spec.start;
  for (const unit of game.units) game.setFireMode(unit.side, unit.id, 'hold');
  if (withFlares) for (const lane of game.map.entryLanes) game.flares.push(flareAt(game, lane.crossing[0]));
  const reached = new Set();
  while (!game.over && !game.wave.current?.timedOut && game.t < spec.start + spec.limit + dt) {
    commander.tick(dt);
    game.step();
    for (const unit of game.units) {
      if (!unit.wave || !unit.alive || unit.kind === 'technical') continue;
      if (dist(unit.x, unit.y, game.flags[0].x, game.flags[0].y) <= 107) reached.add(unit.entryLane);
    }
    const current = game.wave.current;
    const required = new Set(current?.arrivals.filter(a => a.kind !== 'technical').map(a => a.lane));
    if (required.size && [...required].every(lane => reached.has(lane))) break;
  }
  const current = game.wave.current;
  const required = new Set(current.arrivals.filter(a => a.kind !== 'technical').map(a => a.lane));
  assert.ok([...required].every(lane => reached.has(lane)),
    `wave ${index + 1} reaches the wire ${withFlares ? 'under flares' : 'without flares'}`);
  return { hash: game.hash(), log: game.log, reached: [...reached].sort(), time: game.t - spec.start };
}
for (let index = 0; index < WADI_WAVES.schedule.length; index++) {
  runWave(index, false);
  runWave(index, true);
}
const retryA = runWave(WADI_WAVES.schedule.length - 1, true), retryB = runWave(WADI_WAVES.schedule.length - 1, true);
assert.deepEqual(retryA, retryB, 'same-seed route choices, waits and flare fixtures repeat exactly');

function opening(useFlare) {
  const game = fresh(), commander = new ScriptedCommander(game, game.attacker);
  game.startBattle();
  let cue, contact, launched = false;
  while (game.t < 85 && !contact) {
    commander.tick(dt);
    game.step();
    cue ??= game.log.find(entry => entry.type === 'wave-cue');
    contact = game.log.find(entry => entry.type === 'wave-contact');
    if (cue && useFlare && !launched) {
      assert.ok(game.order(game.defender, null, { type: 'illumination', x: 530, y: 674 }).ok);
      launched = true;
    }
    game.events.length = 0;
  }
  assert.ok(cue && contact && contact.t > cue.t, 'movement is heard before a confirmed sighting');
  assert.equal(cue.x, null, 'a cue has no precise map position');
  return contact;
}
const seenByFlare = opening(true), seenInDark = opening(false);
assert.ok(seenByFlare.t + 10 < seenInDark.t, 'an aimed flare reveals the first wave well before an unlit opening');
assert.ok(dist(seenByFlare.x, seenByFlare.y, 500, 500) > WADI_WIRE.outerRadius + 20,
  'the flare gives warning outside the perimeter');
console.log(`Hold the Wadi darkness passed: first contact ${seenByFlare.t} s with a flare, ${seenInDark.t} s in darkness. Route, wait and replay checks passed.`);
