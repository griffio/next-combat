import assert from 'node:assert/strict';
import { DEAD, RULES, WADI_WAVES, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { BattleReview, restoreDeployment, saveDeployment } from '../src/ui/battle-review.js';
import { dist } from '../src/util.js';
import { F } from '../src/world/terrain.js';

const { dt } = RULES;
const fresh = seed => new Game({ scenario: 'fob-wadi', seed });
const wire = WADI_WIRE.belts.at(-1)[0] + WADI_WIRE.width / 2;
const tick = (game, commander) => { commander.tick(dt); game.step(); };

// Isolate the approach at each scheduled light level so defending fire cannot obscure a broken route.
for (const [index, spec] of WADI_WAVES.schedule.entries()) {
  const game = fresh(41);
  const commander = new ScriptedCommander(game, game.attacker);
  game.wave.index = index - 1;
  game.wave.nextAt = game.t = spec.start;
  for (const u of game.units) game.setFireMode(u.side, u.id, 'hold');
  for (let i = 0; i < 10; i++) commander.tick(dt);
  assert.equal(game.wave.current, null, 'the script leaves deployment alone');
  let front = Infinity;
  while (!game.over && !game.wave.current?.timedOut && game.t < spec.start + spec.limit + dt) {
    tick(game, commander);
    for (const u of game.units) if (u.wave && u.kind === 'fighter' && u.alive) front = Math.min(front, u.y);
    if (front <= wire) break;
  }
  assert.ok(front <= wire, `wave ${index + 1} reaches the outer wire in its own light level, got y=${front.toFixed(1)}`);
}

const blocked = fresh(41);
const fallback = new ScriptedCommander(blocked, blocked.attacker);
blocked.step();
const first = blocked.units[blocked.wave.current.arrivals[0].uid];
const lane = blocked.map.entryLanes.find(entry => entry.id === first.entryLane);
const primary = lane.waypoints.at(-1);
blocked.T.stampCircle(...primary, 18, k => { blocked.T.flags[k] |= F.ROCK; });
blocked.nav.build();
fallback.tick(dt);
assert.ok(first.path && !first.refused, 'the script tries another authored lane when the first destination is blocked');
assert.ok(dist(first.order.x, first.order.y, ...primary) > 18);
first.men.forEach(m => { m.state = DEAD; });
for (let i = 0; i < 12 / dt; i++) tick(blocked, fallback);
assert.ok(blocked.units.some(u => u.wave === 1 && u !== first && u.alive && u.path), 'a missing group does not stall the others');

function play(game) {
  const commander = new ScriptedCommander(game, game.attacker);
  const health = new Map();
  const review = new BattleReview(game.defender);
  let launches = 0, technicalFire = 0, screened = 0;
  while (!game.over && game.t < WADI_WAVES.firstLight + 180) {
    tick(game, commander);
    review.record(game);
    for (const event of game.events) {
      if (event.side !== game.attacker) continue;
      if (event.type === 'launch') launches++;
      if (event.type === 'shot' && event.w === 'heavy machine gun') technicalFire++;
    }
    game.events.length = 0;
    for (const u of game.units) {
      if (!u.wave) continue;
      const previous = health.get(u.uid);
      if (previous?.alive && u.alive) {
        assert.ok(dist(u.x, u.y, previous.x, previous.y) < 12, 'live units traverse the game map without teleporting');
      }
      if (previous?.alive && !u.alive && u.withdrawnAt !== undefined && !u.wreck &&
          game.map.waveWaypoints.withdrawal.some(point => dist(u.x, u.y, ...point) <= WADI_WAVES.screenedExitRadius)) {
        assert.ok(u.wadiExit && u.visT <= game.t, 'a group withdraws through a screened exit');
        screened++;
      }
      if (u.alive || previous?.alive) health.set(u.uid, { alive: u.alive, x: u.x, y: u.y });
    }
  }
  assert.ok(game.over, 'the active match ends');
  assert.equal(game.wave.history.length, WADI_WAVES.schedule.length);
  assert.ok(game.wave.history.every(w => w.firstContactAt != null && w.clearedAt > w.firstContactAt));
  assert.ok(screened > 0 && launches > 0 && technicalFire > 0, 'the active battle includes screened retreats and both support weapons');
  return { result: game.over, history: game.wave.history, hash: game.hash(), launches, technicalFire, screened,
    moments: review.turningPoints().map(e => e.type) };
}

const game = fresh(41), retry = fresh(41);
restoreDeployment(retry, saveDeployment(game));
const run = play(game);
assert.deepEqual(play(retry), run, 'retry runs the same simulation through all five waves');
console.log(`Hold the Wadi scripted waves passed: five wire approaches, blocked-route recovery, support fire, visible withdrawal and exact retry (${Math.round(run.result.t)} s active match).`);
