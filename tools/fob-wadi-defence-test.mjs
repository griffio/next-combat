import assert from 'node:assert/strict';
import { RULES, WADI_DEFENCE, WADI_MARINES, WADI_WAVES } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { restoreDeployment, saveDeployment } from '../src/ui/battle-review.js';

const { dt } = RULES;
const fresh = () => new Game({ scenario: 'fob-wadi', seed: 41 });
const tick = (g, ...commanders) => {
  for (const commander of commanders) commander.tick(dt);
  g.step();
};
function until(g, condition, seconds, ...commanders) {
  for (let i = 0; !condition() && !g.over && i < Math.ceil(seconds / dt); i++) tick(g, ...commanders);
  assert.ok(condition(), `condition not reached at t=${g.t.toFixed(2)}`);
}
const observe = (g, unit, x, y) => { unit.roughContact = { x, y, t: g.t }; };

const night = fresh();
const blue = new ScriptedCommander(night, night.defender);
for (let i = 0; i < 10; i++) blue.tick(dt);
assert.equal(night.t, 0);
assert.equal(night.wave.current, null);
night.wave.nextAt = night.t = WADI_WAVES.schedule[0].start;
night.step();
const arrival = night.units[night.wave.current.arrivals[0].uid];
const handStock = () => night.units.filter(u => u.kind === 'rifle').reduce((sum, u) => sum + u.flares, 0);
const initialHandStock = handStock(), initialMissions = night.illumination.left;
blue.tick(dt);
assert.equal(night.wave.flareCalls, 0, 'an unseen arrival gives away no target for illumination');
observe(night, arrival, 450, 665);
until(night, () => night.wave.flareCalls === 1, 2 * WADI_DEFENCE.interval, blue);
assert.equal(handStock(), initialHandStock);
assert.equal(night.illumination.left, initialMissions - 1);
assert.equal(night.flares[0].type, 'illumination', 'the script uses the shared flare stock');
night.t += WADI_DEFENCE.flareInterval + dt;
observe(night, arrival, 500, 760);
blue.tick(dt);
assert.equal(night.wave.flareCalls, 2);
assert.equal(night.illumination.left, initialMissions - 2);
assert.equal(night.flares.at(-1).type, 'illumination', 'a farther contact uses the validated illumination mission');
night.t += WADI_DEFENCE.flareInterval + dt;
observe(night, arrival, 500, 760);
blue.tick(dt);
assert.equal(night.wave.flareCalls, 2, 'a lit contact cannot draw a duplicate call');
night.t += night.lighting.flares.illumination.life + dt;
observe(night, arrival, 500, 550);
blue.tick(dt);
assert.equal(night.wave.flareCalls, 2, 'the script does not spend a flare on the already lit compound');

const lull = fresh();
const defender = new ScriptedCommander(lull, lull.defender);
const gateNest = lull.map.positions.find(p => p.name === 'Gate nest');
const westGun = lull.unit(lull.defender, 'G1');
lull.step();
const opening = lull.units[lull.wave.current.arrivals[0].uid];
observe(lull, opening, 560, 700);
defender.tick(dt);
const home = { ...westGun.home }, post = westGun.position;
assert.equal(westGun.resite, undefined, 'a reported contact cannot trigger re-siting during the wave');
until(lull, () => lull.wave.phase === 'lull', 200, defender);
until(lull, () => westGun.resite != null, 2 * WADI_DEFENCE.interval, defender);
assert.equal(westGun.resite.position, gateNest.id);
assert.ok(Math.abs(westGun.resite.readyAt - westGun.resite.start - WADI_MARINES.resiteTime) < 1e-7);
assert.equal(westGun.position, post, 'the validated re-siting order takes time');
until(lull, () => westGun.position === gateNest.id, WADI_MARINES.resiteTime + dt, defender);
assert.deepEqual(westGun.home, home);
const starts = () => lull.log.filter(e => e.type === 'resite' && e.text.includes('re-siting to')).length;
until(lull, () => lull.wave.index === 1, WADI_WAVES.lull, defender);
assert.equal(starts(), 1, 'the commander makes one re-siting choice per lull');

const lostToc = fresh();
const relief = new ScriptedCommander(lostToc, lostToc.defender);
const toc = lostToc.flags[0];
const reserve = lostToc.unit(lostToc.defender, 'R3');
lostToc.placeUnit(reserve, toc.x - toc.r - 11, toc.y, Math.PI / 2);
lostToc.step();
toc.owner = lostToc.attacker;
relief.tick(dt);
assert.ok(reserve.path, 'a rifle squad receives a movement order when the TOC is lost');
until(lostToc, () => toc.owner === lostToc.defender, 40, relief);
assert.equal(lostToc.wadiObjective.overrunLeft, null);

function play(game) {
  const deploymentHash = game.hash();
  const commanders = game.sides.map(s => new ScriptedCommander(game, s.id));
  assert.equal(game.hash(), deploymentHash, 'constructing the defender preserves the opening');
  until(game, () => game.over !== null, WADI_WAVES.firstLight + 180, ...commanders);
  assert.ok(game.wave.history.length >= 1 && game.wave.history.length <= WADI_WAVES.schedule.length,
    'the battle records every wave that started');
  assert.ok(game.wave.history.some(wave => wave.flares > 0));
  return { over: game.over, waves: game.wave.history, hash: game.hash(),
    orders: game.log.filter(e => e.type === 'flare-call' || e.type === 'resite') };
}

const alternate = fresh();
assert.ok(alternate.deploy(alternate.defender, 'G1', gateNest.x, gateNest.y).ok);
const retry = fresh();
restoreDeployment(retry, saveDeployment(alternate));
const changed = play(alternate);
assert.deepEqual(play(retry), changed, 'custom deployment retry has identical scripted orders and outcome');
const standard = play(fresh());
assert.notDeepEqual(standard.waves, changed.waves, 'deployment choices affect the battle with identical forces and seed');

console.log('Hold the Wadi defence passed: observed-contact flares, real lull re-siting, preserved deployment, and deterministic autoplay retry.');
