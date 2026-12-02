import assert from 'node:assert/strict';
import { OK, RULES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { SCENARIOS, makeScenarioMap } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { MAX_ROADS } from '../src/gpu/shaders.js';

const scenario = 'relay-ridge';
const setup = SCENARIOS.get(scenario);
const newBattle = () => new Game({ scenario, seed: setup.seed });
const game = newBattle();
assert.deepEqual([game.map.name, game.map.w, game.map.h], ['Relay Ridge', 1000, 1000]);
assert.deepEqual(game.sides.map(side => side.force), [{ rifle: 4, commando: 1 }, { rifle: 4, commando: 1 }]);
assert.deepEqual(game.flags.map(f => [f.name, f.owner]), [['Quarry Cut', -1], ['Relay Hut', -1], ['East Saddle', -1]]);
assert.ok(game.map.roads.reduce((sum, road) => sum + road.pts.length - 1, 0) <= MAX_ROADS);

const visible = (from, to) => {
  const ground = game.T.groundAt(...to);
  return game.T.los(...from, game.T.groundAt(...from) + 1.6, ...to, ground, ground + 1.8).frac;
};
const openings = [0, 1].map(side => [
  ...game.men.filter(m => m.side === side).map(m => [m.x, m.y]),
  ...game.flags.map(f => f.staging[side]),
]);
for (const blue of openings[0]) for (const red of openings[1]) {
  assert.equal(visible(blue, red), 0, 'opening positions stay out of Red sight');
  assert.equal(visible(red, blue), 0, 'opening positions stay out of Blue sight');
}
for (const flag of game.flags) for (const staging of flag.staging) {
  assert.equal(visible([flag.x, flag.y], staging), 0, 'a held crossing cannot see into its staging area');
  assert.equal(visible([game.map.mast.x, game.map.mast.y], staging), 0, 'the crest has blind ground on each side');
}

const original = makeScenarioMap(scenario, game.map.seed);
const mastCell = game.T.idx(game.map.mast.x, game.map.mast.y);
original.terrain.ground[mastCell] -= 8;
assert.equal(makeScenarioMap(scenario, game.map.seed).terrain.ground[mastCell], game.T.ground[mastCell]);

const capture = newBattle();
const [quarry, relay] = capture.flags;
const [blue, red] = [0, 1].map(side => capture.men.find(m => m.side === side && m.state === OK));
Object.assign(blue, { x: quarry.x, y: quarry.y });
Object.assign(red, { x: quarry.x, y: quarry.y });
capture.stepFlags(RULES.flag.capture);
assert.equal(quarry.owner, -1, 'contested ground stays neutral');
red.y += 40;
capture.stepFlags(RULES.flag.capture);
assert.equal(quarry.owner, 0);
blue.y += 40;
red.y = quarry.y;
capture.stepFlags(RULES.flag.capture);
assert.equal(quarry.owner, 1);
relay.owner = 0;
capture.t = setup.matchTime;
capture.checkEnd();
assert.equal(capture.over.winner, null, 'equal control produces a draw');

const commanders = [0, 1].map(side => new ScriptedCommander(game, side));
let contact = null;
while (!game.over && game.t < setup.matchTime + 1) {
  for (const commander of commanders) commander.tick(RULES.dt);
  game.step();
  if (contact === null && (game.contacts(0).length || game.contacts(1).length)) contact = game.t;
  game.events.length = 0;
}
assert.ok(contact >= 105 && contact <= 180, `first scripted contact after staging, got ${contact}`);
assert.ok(game.over && Math.abs(game.over.t - setup.matchTime) < RULES.dt);
assert.ok(game.flags.every(flag => flag.owner >= 0), 'all crossings were contested');
assert.ok(game.log.filter(event => event.type === 'flag').length > game.flags.length, 'crossings can change hands');
console.log(`Relay Ridge passed: screened deployment and staging, first contact at ${contact.toFixed(1)} s, capture, recapture, draw and scripted match.`);
