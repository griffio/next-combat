import assert from 'node:assert/strict';
import { DEAD, RULES, WADI_OBJECTIVE, WADI_WAVES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { lightAt } from '../src/sim/light.js';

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
near(objective.overrunLeft, beforeContest - 120 * dt);
g.placeUnit(marine, ...reserve, Math.PI / 2);
holdFire();
g.step();
near(objective.overrunLeft, beforeContest - 121 * dt);
g.placeUnit(assailants, 550, toc.y, -Math.PI / 2);
holdFire();
g.step();
assert.deepEqual(toc.n, [0, 0]);
near(objective.overrunLeft, beforeContest - 122 * dt);

g.placeUnit(marine, toc.x, toc.y, Math.PI / 2);
holdFire();
ticks(g, 2);
near(objective.overrunLeft, beforeContest - 124 * dt);
waitFor(g, () => toc.owner === g.defender, flag.capture + dt);
assert.equal(objective.overrunLeft, null);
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
  game.t = time - dt;
  game.wave.index = WADI_WAVES.schedule.length - 2;
  game.wave.nextAt = game.t;
  return game;
}

const { dawnAt, firstLight, fade } = fresh().lighting.fixedLights;
const live = pendingFinalWave(dawnAt);
live.step();
assert.equal(live.wave.current.number, WADI_WAVES.schedule.length);
assert.ok(live.wadiObjective.dawnStarted, 'dawn begins on schedule during the final wave');
assert.ok(live.units.some(u => u.side === live.attacker && u.alive), 'the final assault is still active');
near(live.ambientLight, 0.04);
ticks(live, Math.round(fade / dt / 2));
near(live.ambientLight, (0.04 + 0.55) / 2);
assert.ok(lightAt(500, 500, live.t, live) >= live.ambientLight);
waitFor(live, () => live.over !== null, fade);
near(live.over.t, firstLight);
assert.equal(live.over.winner, live.defender);
assert.equal(live.log.filter(e => e.type === 'wadi-dawn').length, 1);
assert.equal(live.log.filter(e => e.type === 'wadi-relief').length, 1);

const recover = pendingFinalWave(firstLight);
recover.flags[0].owner = recover.attacker;
recover.step();
near(recover.t, firstLight);
assert.equal(recover.over, null, 'losing the post at dawn gives the remaining recapture window');
near(recover.wadiObjective.overrunLeft, WADI_OBJECTIVE.overrunTime);
assert.ok(!recover.log.some(e => e.type === 'wadi-relief'), 'relief waits while the command post is lost');
recover.flags[0].owner = recover.defender;
recover.step();
assert.equal(recover.over.winner, recover.defender, 'recapturing after dawn resolves immediately');
assert.equal(recover.log.filter(e => e.type === 'wadi-relief').length, 1);

const expire = pendingFinalWave(firstLight);
expire.flags[0].owner = expire.attacker;
expire.wadiObjective.overrunLeft = dt;
expire.step();
assert.equal(expire.wadiObjective.overrunLeft, 0);
assert.equal(expire.over.winner, expire.attacker, 'dawn cannot save a lost post');
assert.ok(!expire.log.some(e => e.type === 'wadi-relief'));

console.log('Hold the Wadi objective passed: capture and recapture, continuous recovery clock, force break, and a fixed dawn.');
