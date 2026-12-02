import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { RULES } from '../src/sim/data.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';

const setup = SCENARIOS.get('church');
const newBattle = () => new Game({ scenario: 'church', seed: setup.seed });

function play(approach) {
  const g = newBattle();
  const red = new ScriptedCommander(g, g.defender);
  const blue = g.units.filter(u => u.side === g.attacker);
  const [farm, church, orchard] = g.flags;
  const destinations = new Map();
  function move(unit, x, y) {
    const destination = `${x}:${y}`;
    if (destinations.get(unit.id) === destination && unit.order.type === 'move') return;
    if (g.order(g.attacker, unit.id, { type: 'move', x, y }).ok) destinations.set(unit.id, destination);
  }

  while (!g.over && g.t < setup.matchTime + setup.holdTime + 1) {
    red.tick(RULES.dt);
    if (approach !== 'wait' && g.tickN % 101 === 0) {
      if (approach === 'flanks' && g.churchHoldUntil === null && (farm.owner !== g.attacker || orchard.owner !== g.attacker)) {
        [blue[0], blue[2]].forEach((u, i) => move(u, farm.x + i * 5, farm.y));
        [blue[1], blue[3]].forEach((u, i) => move(u, orchard.x - i * 5, orchard.y));
      } else if (approach === 'withdraw' && g.churchHoldUntil !== null) {
        blue.forEach((u, i) => move(u, 456 + i * 26, 700));
      } else {
        blue.forEach((u, i) => move(u, church.x + [-13, -7, 3, 10, 16][i], church.y));
      }
    }
    g.step();
    g.events.length = 0;
  }
  return g;
}

for (const [approach, flags] of [['direct', 1], ['flanks', 3], ['withdraw', 0]]) {
  const g = play(approach);
  assert.equal(g.over.winner, approach === 'withdraw' ? g.defender : g.attacker);
  assert.equal(g.held(g.attacker), flags);
  assert.ok(Math.abs(g.over.t - g.churchHoldUntil) < RULES.dt);
  assert.equal(g.log.filter(e => e.type === 'churchhold').length, 1);
}
const timeout = play('wait');
assert.equal(timeout.over.reason, 'the Church was never captured');
assert.equal(timeout.churchHoldUntil, null);
assert.ok(Math.abs(timeout.over.t - setup.matchTime) < RULES.dt);

const retake = newBattle();
const red = new ScriptedCommander(retake, retake.defender);
const farm = retake.flags.find(f => f.id === 'A');
farm.owner = retake.attacker;
retake.t = retake.matchTime - 1;
retake.church.owner = retake.attacker;
retake.checkEnd();
const holdDeadline = retake.t + setup.holdTime;
assert.equal(retake.deadline, holdDeadline);
red.tick(5);
assert.equal(retake.unit(retake.defender, 'R2').order.type, 'rush', 'the reserve joins the counterattack');
assert.equal(retake.unit(retake.defender, 'S1').order.type, 'defend', 'a guard from a captured post stays put');
assert.equal(retake.unit(retake.defender, 'S2').order.type, 'rush', 'a guard from a Red-held post joins in');
retake.t += 45;
retake.church.owner = retake.defender;
retake.checkEnd();
assert.equal(retake.over, null);
retake.church.owner = retake.attacker;
retake.checkEnd();
assert.equal(retake.deadline, holdDeadline);
retake.t = holdDeadline;
retake.checkEnd();
assert.equal(retake.over.winner, retake.attacker);
console.log('The Church: direct and flank victories, enemy recapture after withdrawal, assault timeout, and fixed hold deadline passed.');
