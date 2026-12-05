import assert from 'node:assert/strict';
import { DEAD, RULES, WADI_OBJECTIVE, WADI_WAVES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { lightAt } from '../src/sim/light.js';
import { countWadiCasualties } from '../src/sim/wadi-waves.js';

const { dt, flag } = RULES;
const fresh = () => new Game({ scenario: 'fob-wadi', seed: 41 });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
function ticks(game, count) {
  for (let i = 0; i < count; i++) game.step();
}
function waitFor(game, condition, seconds) {
  for (let i = 0; !condition() && !game.over && i < Math.ceil(seconds / dt); i++) game.step();
  assert.ok(condition(), `condition not reached at t=${game.t.toFixed(2)}`);
}

const g = fresh(), toc = g.flags[0], objective = g.wadiObjective;
const marine = g.unit(g.defender, 'R3');
const reserve = [450, toc.y];
g.placeUnit(marine, ...reserve, Math.PI / 2);
const assailants = g.spawn(g.attacker, 'I99', 'fighter', toc.x, toc.y, -Math.PI / 2);
const holdFire = () => {
  for (const u of g.units) if (u.alive) g.setFireMode(u.side, u.id, 'hold');
};
holdFire();
assert.equal(toc.r, flag.r);
ticks(g, Math.round(flag.capture / dt) - 1);
assert.equal(toc.owner, g.defender, 'capture takes the full flag capture interval');
assert.equal(objective.overrunLeft, null);
waitFor(g, () => toc.owner === g.attacker, 2 * dt);
near(objective.overrunLeft, WADI_OBJECTIVE.overrunTime);
assert.equal(g.over, null, 'taking the TOC starts a countdown');
ticks(g, 40);
near(objective.overrunLeft, WADI_OBJECTIVE.overrunTime - 40 * dt);

g.placeUnit(marine, toc.x, toc.y, Math.PI / 2);
holdFire();
const beforeContest = objective.overrunLeft;
ticks(g, 120);
assert.ok(toc.n.every(n => n > 0));
assert.equal(objective.contested, true);
near(objective.overrunLeft, beforeContest);
g.placeUnit(marine, ...reserve, Math.PI / 2);
holdFire();
g.step();
assert.equal(objective.contested, false);
near(objective.overrunLeft, beforeContest - dt);
g.placeUnit(assailants, 550, toc.y, -Math.PI / 2);
holdFire();
g.step();
assert.deepEqual(toc.n, [0, 0]);
near(objective.overrunLeft, beforeContest - 2 * dt);

g.placeUnit(marine, toc.x, toc.y, Math.PI / 2);
holdFire();
ticks(g, 2);
assert.equal(objective.contested, true, 'Marine infantry pauses overrun while attempting a recapture');
near(objective.overrunLeft, beforeContest - 2 * dt);
waitFor(g, () => toc.owner === g.defender, flag.capture + dt);
assert.equal(objective.overrunLeft, null);
assert.equal(objective.contested, false);
g.placeUnit(marine, ...reserve, Math.PI / 2);
g.placeUnit(assailants, toc.x, toc.y, -Math.PI / 2);
holdFire();
waitFor(g, () => toc.owner === g.attacker, flag.capture + dt);
near(objective.overrunLeft, WADI_OBJECTIVE.overrunTime);
const recapturedAt = g.t;
g.placeUnit(assailants, 550, toc.y, -Math.PI / 2);
holdFire();
ticks(g, Math.round(WADI_OBJECTIVE.overrunTime / dt) - 1);
assert.equal(g.over, null);
g.step();
near(g.over.t - recapturedAt, WADI_OBJECTIVE.overrunTime);
assert.equal(g.over.winner, g.attacker);
assert.equal(objective.overrunLeft, 0);
assert.equal(g.log.filter(e => e.type === 'wadi-overrun').length, 2);
assert.equal(g.log.filter(e => e.type === 'wadi-recapture').length, 1);

const broken = fresh(), teams = broken.units.filter(u => u.side === broken.defender);
const breakCount = Math.ceil(teams.length * RULES.breakShare);
for (const team of teams.slice(1, breakCount)) {
  team.state = team.mstate = 'broken';
  team.morale = 0;
}
broken.step();
assert.equal(broken.over, null, 'a force below the break threshold still fights');
teams[0].men.forEach(m => { m.state = DEAD; });
broken.step();
assert.equal(broken.over.winner, broken.attacker);
assert.match(broken.over.reason, /force broke/);

function pendingFinalWave(time) {
  const game = fresh();
  game.startBattle();
  game.t = time;
  const { wave } = game, rules = wave.rules;
  wave.index = rules.schedule.length - 1;
  wave.history = rules.schedule.slice(0, -1).map((_, index) => ({ number: index + 1 }));
  const last = game.spawn(game.attacker, 'I99', 'fighter', ...game.map.entryLanes[0].spawn, -Math.PI / 2);
  wave.phase = 'inbound';
  wave.current = { number: rules.schedule.length, startsAt: rules.schedule.at(-1).start,
    timeoutAt: time + rules.schedule.at(-1).limit, arrivals: [{ uid: last.uid }], nextArrival: 1,
    firstContactAt: null, timedOut: false, lostAtStart: [0, 0],
    casualtiesAtStart: countWadiCasualties(game), flaresAtStart: 0 };
  return { game, last };
}

const { game: late, last } = pendingFinalWave(WADI_WAVES.firstLight);
late.step();
assert.equal(late.over, null, 'the clock alone cannot win an active final wave');
near(late.ambientLight, 0.04);
last.men.forEach(m => { m.state = DEAD; });
late.step();
const dawnStart = late.t;
near(late.wadiObjective.dawnUntil - dawnStart, WADI_OBJECTIVE.dawnDuration);
assert.equal(late.over, null, 'clearing the last wave starts dawn');
near(late.ambientLight, 0.04);
ticks(late, Math.round(WADI_OBJECTIVE.dawnDuration / dt / 2));
near(late.ambientLight, (0.04 + 0.55) / 2);
near(lightAt(late.flags[0].x, late.flags[0].y, late.t, late), late.ambientLight);
waitFor(late, () => late.over !== null, WADI_OBJECTIVE.dawnDuration);
near(late.over.t - dawnStart, WADI_OBJECTIVE.dawnDuration);
near(late.ambientLight, 0.55);
assert.equal(late.over.winner, late.defender);

const { game: tie, last: finalTeam } = pendingFinalWave(WADI_WAVES.firstLight);
tie.placeUnit(tie.unit(tie.defender, 'R3'), ...reserve, Math.PI / 2);
tie.flags[0].owner = tie.attacker;
tie.wadiObjective.overrunLeft = dt;
finalTeam.men.forEach(m => { m.state = DEAD; });
tie.step();
assert.equal(tie.over.winner, tie.attacker);
assert.equal(tie.wadiObjective.overrunLeft, 0);
assert.equal(tie.wadiObjective.dawnUntil, null);
assert.equal(tie.wave.history.length, WADI_WAVES.schedule.length - 1, 'overrun resolves before wave clearance on the same tick');

const { game: recover, last: lastBeforeRecovery } = pendingFinalWave(WADI_WAVES.firstLight);
const relief = recover.unit(recover.defender, 'R3');
recover.placeUnit(relief, ...reserve, Math.PI / 2);
recover.flags[0].owner = recover.attacker;
lastBeforeRecovery.men.forEach(m => { m.state = DEAD; });
recover.step();
assert.equal(recover.wave.phase, 'cleared');
assert.equal(recover.wadiObjective.dawnUntil, null, 'clearing the last wave while Red owns the TOC does not start dawn');
recover.placeUnit(relief, recover.flags[0].x, recover.flags[0].y, Math.PI / 2);
waitFor(recover, () => recover.flags[0].owner === recover.defender, flag.capture + dt);
near(recover.wadiObjective.dawnUntil - recover.t, WADI_OBJECTIVE.dawnDuration);

console.log('Hold the Wadi objective passed: capture, contest, empty TOC, recapture and reset, force break, delayed dawn, and same-tick loss precedence.');
