import assert from 'node:assert/strict';
import { RULES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { SCENARIOS } from '../src/sim/scenarios.js';

for (const [scenario, { seed }] of SCENARIOS) {
  const game = new Game({ scenario, seed });
  const defender = new ScriptedCommander(game, game.defender);
  while (game.t < 15) {
    defender.tick(RULES.dt);
    game.step();
    assert.ok(!game.events.some(e => e.type === 'shot' || e.type === 'casualty'), `${scenario} begins in cover`);
    game.events.length = 0;
  }
}
for (const seed of [6, 7, 8, 11]) {
  const game = new Game({ seed, blueRole: 'attack' });
  while (game.t < 10) {
    game.step();
    assert.ok(!game.events.some(e => e.type === 'shot' || e.type === 'casualty'), `Crossroads seed ${seed} avoids opening fire on a distant glimpse`);
    game.events.length = 0;
  }
}

function play(waypoint) {
  const g = new Game({ scenario: 'farm', seed: 17 });
  const defenders = new ScriptedCommander(g, g.defender);
  const teams = g.units.filter(u => u.side === g.attacker);
  assert.equal(teams.length, 3);
  assert.deepEqual(g.flags.map(f => f.name), ['Farm']);
  assert.equal(g.mines.length, 0);
  const move = (u, x, y) => g.order(g.attacker, u.id, { type: 'move', x, y });
  const approaching = new Set();
  if (waypoint) teams.forEach((u, i) => {
    assert.ok(move(u, waypoint[0] + i * 3, waypoint[1]).ok);
    approaching.add(u);
  });
  while (!g.over && g.t < 301) {
    defenders.tick(RULES.dt);
    for (const u of approaching) {
      if (Math.hypot(u.x - waypoint[0], u.y - waypoint[1]) < 16 && move(u, g.flags[0].x, g.flags[0].y).ok) approaching.delete(u);
    }
    g.step();
    g.events.length = 0;
  }
  return g.over;
}

for (const waypoint of [[250, 469], [182, 474]]) {
  const end = play(waypoint);
  assert.equal(end.reason, 'Farm captured');
  assert.ok(end.t < 300);
}
const timeout = play(null);
assert.equal(timeout.winner, 1);
assert.ok(Math.abs(timeout.t - 300) < RULES.dt);
const fullBattle = new Game();
assert.equal(fullBattle.flags.length, 3);
assert.equal(fullBattle.matchTime, RULES.matchTime);
console.log('The Farm: both approaches capture and the five-minute timeout holds. Sheltered openings and Crossroads setup passed.');
