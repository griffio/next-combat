import assert from 'node:assert/strict';
import { RULES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';

const scenario = 'fob-wadi';
const setup = SCENARIOS.get(scenario);
assert.ok(setup, 'Hold the Wadi is registered');
const game = new Game({ scenario, seed: setup.seed, blueRole: 'attack', forces: [{ rifle: 1 }, { rifle: 1 }] });
assert.equal(game.scenario, scenario);
assert.deepEqual(game.sides.map(({ name, role, force }) => [name, role, force]), [
  ['US Marines', 'defend', {}],
  ['Insurgents', 'attack', {}],
]);
assert.deepEqual([game.attacker, game.defender], [1, 0]);
assert.equal(game.started, false);
assert.equal(game.t, 0);
assert.equal(game.flags.length, 1);
const [toc] = game.flags;
assert.equal(toc.name, 'The TOC');
assert.ok(game.T.inBounds(toc.x, toc.y));
assert.equal(toc.owner, 0);

const ground = game.T.ground[0];
game.T.ground[0] = ground + 1;
const replay = new Game({ scenario, seed: setup.seed });
assert.notEqual(replay.map, game.map);
assert.notEqual(replay.map.flags[0], game.map.flags[0]);
assert.equal(replay.T.ground[0], ground, 'terrain edits stay in the match that made them');
game.T.ground[0] = ground;

assert.deepEqual([game.units, game.men, game.vehicles], [[], [], []]);
const commanders = [0, 1].map(side => new ScriptedCommander(game, side));
game.startBattle();
const ticks = Math.ceil(6 / RULES.dt);
for (let i = 0; i < ticks; i++) {
  for (const commander of commanders) commander.tick(RULES.dt);
  game.step();
  assert.equal(game.over, null, `empty Wadi match ended at tick ${game.tickN}`);
}
assert.ok(game.t > 5);
assert.equal(toc.owner, 0);
assert.deepEqual([game.units, game.men, game.vehicles], [[], [], []]);
console.log('Hold the Wadi passed: empty defender opening, Blue-held TOC, scripted ticks, and isolated maps.');
