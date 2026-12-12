import assert from 'node:assert/strict';
import { DEAD, RULES, WADI_WAVES, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { wadiWaveSummaries } from '../src/sim/wadi-waves.js';
import { BattleReview, restoreDeployment, saveDeployment } from '../src/ui/battle-review.js';
import { dist } from '../src/util.js';
import { F } from '../src/world/terrain.js';

const { dt } = RULES;
const fresh = seed => new Game({ scenario: 'fob-wadi', seed });
const tick = (game, commander) => { commander.tick(dt); game.step(); };

// Isolate every wave at its scheduled light level. Each lane with an infantry/RPG group must
// reach the outer wire; technical-only lanes are exercised by the vehicle push in later waves.
for (const [index, spec] of WADI_WAVES.schedule.entries()) {
  const game = fresh(41);
  const commander = new ScriptedCommander(game, game.attacker);
  game.wave.index = index - 1;
  game.wave.nextAt = game.t = spec.start;
  for (const u of game.units) game.setFireMode(u.side, u.id, 'hold');
  for (let i = 0; i < 10; i++) commander.tick(dt);
  assert.equal(game.wave.current, null, 'the script leaves deployment alone');
  const reached = new Set();
  while (!game.over && !game.wave.current?.timedOut && game.t < spec.start + spec.limit + dt) {
    tick(game, commander);
    for (const u of game.units) {
      if (!u.wave || !u.alive || u.kind === 'technical') continue;
      if (dist(u.x, u.y, game.flags[0].x, game.flags[0].y) <= WADI_WIRE.outerRadius + 2) reached.add(u.entryLane);
    }
    const required = new Set(game.wave.current?.arrivals.filter(a => a.kind !== 'technical').map(a => a.lane));
    if (required.size && [...required].every(lane => reached.has(lane))) break;
  }
  const current = game.wave.current;
  const required = new Set(current.arrivals.filter(a => a.kind !== 'technical').map(a => a.lane));
  assert.ok([...required].every(lane => reached.has(lane)),
    `wave ${index + 1} reaches the outer wire from ${[...required].join(', ')}; reached ${[...reached].join(', ')}`);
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
  const technicals = new Set(), sectors = new Set(), breached = new Set();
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
      if (u.kind === 'technical') technicals.add(u.uid);
      sectors.add(u.entryLane);
      if (u.alive && dist(u.x, u.y, game.flags[0].x, game.flags[0].y) < WADI_WIRE.innerRadius) breached.add(u.entryLane);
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
  assert.ok(game.wadiObjective.dawnStarted, 'the default deployment reaches dawn on the replay seed');
  const history = wadiWaveSummaries(game);
  assert.equal(history.length, WADI_WAVES.schedule.length);
  assert.ok(history.every(w => w.firstContactAt != null && (w.clearedAt ?? game.over.t) > w.firstContactAt));
  assert.ok(screened > 0 && launches > 0 && technicalFire > 0 && technicals.size > 0,
    `the active battle includes screened retreats and both support weapons (screened ${screened}, launches ${launches}, technicalFire ${technicalFire}, technicals ${technicals.size})`);
  assert.equal(sectors.size, 4, 'the full battle uses all four approach sectors');
  assert.ok(breached.size >= 2, 'attackers threaten the inner FOB wire from multiple sectors against live defenders');
  return { result: game.over, history, hash: game.hash(), launches, technicalFire, screened,
    moments: review.turningPoints().map(e => e.type) };
}

const replaySeed = 47; // The blackout and all four approaches run through to dawn on this seed.
const game = fresh(replaySeed), retry = fresh(replaySeed);
restoreDeployment(retry, saveDeployment(game));
const run = play(game);
assert.deepEqual(play(retry), run, 'retry runs the same simulation through all waves');
console.log(`Hold the Wadi scripted waves passed: four-axis approaches, blocked-route recovery, RPG and technical fire, screened withdrawal and exact retry (${Math.round(run.result.t)} s active match).`);
