import assert from 'node:assert/strict';
import { CROUCH, DEAD, RULES, STANCE_H, WRECK_FIRE } from '../src/sim/data.js';
import { flarePoseAt } from '../src/sim/flares.js';
import { Game } from '../src/sim/game.js';
import { fixedLightFactorAt, lightAt } from '../src/sim/light.js';
import { builtinNames } from '../src/sim/names.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { Terrain } from '../src/world/terrain.js';
import { emptyWadi } from './fob-wadi-fixture.mjs';

const scenario = 'fob-wadi';
const { seed } = SCENARIOS.get(scenario);

const daylight = new Game({ forces: [{}, {}] });
daylight.ev({ type: 'shot', x: 500, y: 500 });
assert.equal(daylight.ambientLight, 1);
assert.equal(lightAt(500, 500, 50, daylight), 1, 'scenarios without lighting remain in full gameplay daylight');
assert.equal(daylight.lightFlashes.length, 0);

const dark = emptyWadi(seed);
const twin = emptyWadi(seed);
const { dawnAt, firstLight, fade } = dark.lighting.fixedLights;
const ambient = [[0, 0.04], [50, 0.04], [dawnAt, 0.04], [dawnAt + fade / 2, 0.295], [firstLight, 0.55]];
for (const [time, level] of ambient) {
  while (dark.tickN < Math.round(time / RULES.dt)) {
    dark.step();
    twin.step();
  }
  assert.ok(Math.abs(dark.ambientLight - level) < 1e-7, `ambient at ${time} seconds`);
  assert.equal(dark.ambientLight, twin.ambientLight, 'equal ticks produce equal ambient light');
}
const night = () => {
  const game = emptyWadi(seed);
  game.t = 50;
  const start = game.t - 5;
  game.fires.push({ x: 500, y: 500, start, until: start + WRECK_FIRE.duration });
  game.ev({ type: 'shot', x: 500, y: 500 });
  game.events.length = 0; // the UI draining events must not remove the light
  return game;
};
const first = night(), second = night();
const random = first.rng.clone()();
assert.equal(lightAt(500, 500, first.t, first), 0.72, 'overlapping light uses the brighter source');
assert.ok(lightAt(509, 500, first.t, first) < 0.72, 'the light falls off with distance');
assert.equal(lightAt(600, 500, first.t, first), 0.04, 'distant terrain stays at ambient');
assert.equal(first.rng.clone()(), random, 'light queries leave the RNG untouched');
const burnout = first.fires[0].until;
for (let i = 0; first.t < burnout; i++) {
  assert.equal(lightAt(500, 500, first.t, first), lightAt(500, 500, second.t, second));
  first.step();
  second.step();
  if (i === 5) {
    assert.equal(first.lightFlashes.length, 0, 'the flash expires on the simulation clock');
    assert.equal(lightAt(500, 500, first.t, first), 0.64, 'the wreck still lights the area');
  }
}
assert.equal(first.fires.length, 0);
const remainingWorkLight = first.fixedLights.find(light => light.id === 'toc-work');
assert.equal(lightAt(500, 500, first.t, first), remainingWorkLight.strength * fixedLightFactorAt(first.t, first),
  'the fixed work light remains after transient fire and flash sources expire');

// Fixed FOB lights are deterministic sim state, present without any transient sources.
const fixedGame = emptyWadi(seed);
const fixedRandom = fixedGame.rng.clone()();
assert.ok(fixedGame.fixedLights.length >= 6, 'the FOB has authored work and perimeter sources');
assert.ok(fixedGame.fixedLights.every(light => light.strength < fixedGame.lighting.spotting.fullLight));
assert.ok(fixedGame.fixedLights.every(light => light.strength < fixedGame.lighting.flares.strength));
for (const time of [0, 50, dawnAt]) {
  fixedGame.t = time;
  assert.equal(fixedLightFactorAt(time, fixedGame), 1, `fixed lights are on at ${time} seconds`);
  assert.ok(lightAt(500, 500, time, fixedGame) > fixedGame.ambientLight, 'the FOB work pool is lit');
  assert.ok(lightAt(500, 575, time, fixedGame) > fixedGame.ambientLight, 'the gate pool is lit');
  assert.equal(lightAt(500, 610, time, fixedGame), fixedGame.ambientLight, 'the approach beyond the pools stays dark');
}
assert.equal(fixedGame.rng.clone()(), fixedRandom, 'fixed-light queries and setup consume no RNG');

// The fixed lamps follow the same dawn clock as gameplay and the sky.
const dawn = new Game({ scenario, seed });
const dawnStart = dawnAt, fixedFade = fade;
assert.equal(fixedLightFactorAt(dawnStart, dawn), 1);
assert.ok(lightAt(500, 500, dawnStart, dawn) > dawn.ambientLight);
dawn.t = dawnStart + fixedFade / 2;
assert.equal(fixedLightFactorAt(dawn.t, dawn), 0.5);
assert.ok(lightAt(500, 500, dawn.t, dawn) > dawn.ambientLight, 'the light is fading, not switched off');
dawn.t = dawnStart + fixedFade;
assert.equal(fixedLightFactorAt(dawn.t, dawn), 0);
assert.equal(lightAt(500, 500, dawn.t, dawn), dawn.ambientLight, 'the fixed light is off at first light');

// A brighter flare still wins through the same max-light path.
const overlap = emptyWadi(seed);
overlap.t = 50;
const overlapWork = overlap.fixedLights.find(light => light.id === 'toc-work');
const fixedOnly = lightAt(overlapWork.x, overlapWork.y, overlap.t, overlap);
const overlapRandom = overlap.rng.clone()();
overlap.flares.push({ type: 'illumination', side: 0, x: overlapWork.x, y: overlapWork.y,
  start: overlap.t, until: overlap.t + 45, phase: 0, announced: true });
const overlappingFlare = flarePoseAt(overlap.flares[0], overlap.t, overlap.lighting.flares);
assert.ok(overlappingFlare.strength > fixedOnly);
assert.equal(lightAt(overlapWork.x, overlapWork.y, overlap.t, overlap), overlappingFlare.strength);
assert.equal(overlap.rng.clone()(), overlapRandom, 'fixed and overlapping flare samples consume no RNG');

function spottingFixture(distance, time, scoped = false) {
  const game = emptyWadi(seed);
  game.T = new Terrain(1000, 200);
  game.t = time;
  game.roster.push(...builtinNames(seed, 14));
  for (const side of [0, 1]) {
    const x = 100 + side * distance;
    const unit = game.spawn(side, 'probe', scoped ? 'sniper' : 'rifle', x, 100, 0);
    unit.fireMode = 'free';
    for (const m of unit.men) {
      Object.assign(m, { x, y: 100, stance: CROUCH });
      if (!m.leader) m.state = DEAD;
    }
  }
  return game;
}
function bodyChance(game, observerSide = 0) {
  const { x, y, stance } = game.units[1 - observerSide].men[0];
  return game.spotChance(game.eyes(observerSide), x, y, 0, STANCE_H[stance], 1, 1.2, true, null);
}

function fixedSpottingFixture(targetX) {
  const game = emptyWadi(seed);
  game.T = new Terrain(1000, 1000);
  game.t = 50;
  game.roster.push(...builtinNames(seed, 14));
  for (const side of [0, 1]) {
    const x = targetX - 120 + side * 120, y = 500;
    const unit = game.spawn(side, 'probe', 'rifle', x, y, side ? Math.PI : 0);
    unit.fireMode = 'hold';
    for (const m of unit.men) {
      Object.assign(m, { x, y, stance: CROUCH });
      if (!m.leader) m.state = DEAD;
    }
  }
  return game;
}
const fixedTarget = fixedSpottingFixture(500);
assert.ok(bodyChance(fixedTarget) > 0, 'a fixed FOB work pool reveals a target through normal spotting');
const fixedTargetDark = fixedSpottingFixture(500);
fixedTargetDark.fixedLights = [];
assert.equal(bodyChance(fixedTargetDark), 0, 'the same target is hidden without fixed or transient light');
assert.equal(bodyChance(fixedSpottingFixture(700)), 0, 'an approach outside the fixed pools remains dark');

const dusk = spottingFixture(120, dawnAt + fade * 0.8);
const midnight = spottingFixture(120, 50);
const bright = spottingFixture(120, 0);
bright.lighting = { ...bright.lighting, ambient: [[0, 1]] };
assert.ok(bodyChance(bright) > bodyChance(dusk) && bodyChance(dusk) > bodyChance(midnight));
assert.equal(bodyChance(midnight), 0);
assert.ok(bodyChance(spottingFixture(30, 50)) > 0, 'an unscoped observer can still see a nearby silhouette');
assert.equal(bodyChance(spottingFixture(41, 50)), 0, 'unlit infantry at the darkest point fade out beyond 40 m');
assert.ok(bodyChance(spottingFixture(24, 50)) >= 0.8, 'close-range detection still works at night');
const scoped = spottingFixture(64, 50, true), scopedDark = bodyChance(scoped);
assert.ok(scopedDark > 0 && !bodyChance(spottingFixture(64, 50)), 'scopes extend body detection at night');
scoped.lighting = bright.lighting;
assert.ok(scopedDark < bodyChance(scoped), 'fully lit targets remain easier to spot through a scope');

const lamp = midnight.units[1];
midnight.lighting = { ...midnight.lighting, wreck: { ...midnight.lighting.wreck, strength: 0.7 } };
midnight.fires.push({ x: lamp.x, y: lamp.y, start: 50, until: 50 + WRECK_FIRE.duration });
assert.equal(bodyChance(midnight), bodyChance(bright), 'a sustained local light of 0.7 restores the full spotting response');
assert.equal(bodyChance(midnight, 1), 0, 'light at the observer does not light the other side of the field');
midnight.fires[0].x = midnight.units[0].x;
assert.equal(bodyChance(midnight, 1), bodyChance(bright), 'the same local light reveals a target on either side');

const flashes = spottingFixture(250, 50);
flashes.rng = () => 0.15;
const shooter = flashes.units[1].men[0];
for (let i = 0; i < 2; i++) {
  shooter.firedT = flashes.t;
  flashes.ev({ type: 'shot', x: shooter.x, y: shooter.y });
  flashes.stepSpotting();
  assert.equal(flashes.roughContacts(0).length, 1, 'firing gives an unconfirmed cue at 250 m');
  assert.equal(flashes.roughContacts(1).length, 0, 'the cue stays private');
  assert.equal(flashes.contacts(0).length, 0, 'repeated firing cues alone never confirm the shooter');
  flashes.t += RULES.spot.interval;
}
const screenedShot = spottingFixture(250, 50);
screenedShot.rng = () => 0;
screenedShot.T.stampRect(225, 100, 4, 8, 0, k => { screenedShot.T.obj[k] = 5; });
screenedShot.units[1].men[0].firedT = screenedShot.t;
screenedShot.stepSpotting();
assert.deepEqual(screenedShot.roughContacts(0), [], 'solid cover prevents a firing cue');

const flareOrder = { type: 'flare', x: 460, y: 340 };
const missionOrder = { type: 'illumination', x: 515, y: 400 };
function startFlares() {
  const game = emptyWadi(seed);
  game.roster.push(...builtinNames(seed, 21));
  const squad = game.spawn(0, 'F1', 'rifle', 460, 210, 0);
  game.spawn(1, 'F1', 'rifle', 750, 800, 0);
  const sniper = game.spawn(0, 'S1', 'sniper', 530, 195, 0);
  for (const u of game.units) u.fireMode = 'hold';
  assert.equal(game.illumination.left, game.lighting.flares.illumination.stock);
  assert.equal(squad.flares, 3);
  assert.equal(game.plan(0, squad.id, flareOrder).ok, false, 'the deployment clock cannot consume flares');
  game.t = 100;
  game.startBattle();
  const before = game.hash(), random = game.rng.clone()();
  const handPlan = game.plan(0, squad.id, flareOrder);
  assert.equal(handPlan.distance, 100);
  assert.ok(handPlan.clipped);
  assert.equal(handPlan.readyIn, 1.2);
  assert.equal(handPlan.scatter, 8);
  assert.equal(handPlan.radius, 40);
  assert.ok(game.plan(0, null, missionOrder).ok);
  assert.equal(game.hash(), before);
  assert.equal(game.rng.clone()(), random, 'aim preview is read-only');
  assert.equal(game.order(1, 'F1', flareOrder).ok, false);
  assert.equal(game.order(0, sniper.id, flareOrder).ok, false, 'hand flares are issued to the defending rifle squads');
  assert.equal(game.order(0, squad.id, { ...flareOrder, x: NaN }).ok, false);
  assert.equal(game.order(0, null, { ...missionOrder, y: 480 }).ok, false, 'support has a minimum range');
  assert.equal(game.order(0, null, { ...missionOrder, y: 950 }).ok, false, 'support has a maximum range');
  assert.equal(squad.flares, 3);
  assert.equal(game.illumination.left, game.lighting.flares.illumination.stock);
  assert.equal(game.rng.clone()(), random, 'refused requests do not advance the RNG');
  const oldOrder = squad.order;
  const launch = game.order(0, squad.id, flareOrder);
  const support = game.order(0, null, missionOrder);
  assert.ok(launch.ok && support.ok);
  assert.deepEqual(launch.aim, { x: handPlan.x, y: handPlan.y, clipped: true, readyIn: 1.2 });
  assert.equal(squad.order, oldOrder, 'using a hand flare preserves the standing order');
  assert.equal(squad.flares, 2);
  assert.equal(game.illumination.left, game.lighting.flares.illumination.stock - 1);
  assert.equal(game.plan(0, null, missionOrder).wait, 12);
  return game;
}
const litGame = startFlares(), litTwin = startFlares();
assert.equal(daylight.order(0, null, missionOrder).ok, false);
const [hand, mission] = litGame.flares, flareRules = litGame.lighting.flares;
const post = litGame.flags[0];
assert.deepEqual(mission.launch, { x: post.x, y: post.y, time: litGame.t }, 'base flare records where and when it was fired');
assert.equal(hand.launch, undefined, 'hand flares have no base-launch trail');
assert.equal(hand.start, litGame.t + 1.2);
assert.equal(mission.start, litGame.t + flareRules.illumination.delay);
assert.ok(Math.hypot(hand.x - 460, hand.y - 310) < 12, 'hand flare scatters near the clipped point');
assert.equal(lightAt(hand.x, hand.y, litGame.t, litGame), litGame.ambientLight, 'no light in flight');
const startPose = flarePoseAt(hand, hand.start, flareRules);
const midPose = flarePoseAt(hand, hand.start + 10, flareRules);
const endPose = flarePoseAt(hand, hand.until - 1, flareRules);
assert.equal(startPose.radius, 40);
assert.ok(midPose.radius < startPose.radius && midPose.x > startPose.x && midPose.y > startPose.y);
assert.ok(endPose.strength < midPose.strength);
assert.ok(lightAt(startPose.x, startPose.y, hand.start, litGame) >= 0.7, 'flare bright zone restores spotting light');
assert.ok(lightAt(mission.x, mission.y, mission.start, litGame) >= 0.7);
assert.equal(flarePoseAt(mission, mission.start, flareRules).radius, flareRules.illumination.radius);
for (const flare of [hand, mission]) {
  assert.equal(flarePoseAt(flare, flare.start - RULES.dt, flareRules), null, 'ignition is inclusive at the start');
  assert.equal(flarePoseAt(flare, flare.until, flareRules), null, 'expiration is exclusive at the end');
  const steady = { ...flareRules, flicker: 0 };
  const life = flare.until - flare.start;
  const brightEnd = flare.start + life * 0.7;
  assert.ok(Math.abs(flarePoseAt(flare, brightEnd, steady).strength - 0.74) < 1e-8, 'full output lasts 70% of the burn');
  assert.ok(Math.abs(flarePoseAt(flare, flare.start + life * 0.85, steady).strength - 0.37) < 1e-8, 'output fades linearly after the bright interval');
}
assert.equal(lightAt(hand.x + startPose.radius, hand.y, hand.start, litGame),
  lightAt(900, 900, hand.start, litGame), 'light falls to ambient at the edge');

// One replay simulates a frame consumer draining events and sampling light between ticks.
const readEvents = [];
for (let i = 0; i < 1100; i++) {
  assert.equal(litGame.hash(), litTwin.hash());
  assert.deepEqual(litGame.flares, litTwin.flares);
  assert.deepEqual(litGame.illumination, litTwin.illumination);
  assert.equal(lightAt(460, 320, litGame.t, litGame), lightAt(460, 320, litTwin.t, litTwin));
  readEvents.push(...litTwin.events.splice(0));
  if (i % 3 === 0) lightAt(500, 400, litTwin.t + RULES.dt / 2, litTwin);
  litGame.step();
  litTwin.step();
}
readEvents.push(...litTwin.events);
assert.deepEqual(litGame.events, readEvents, 'different event drain schedules preserve the event stream');
assert.deepEqual(litGame.log, litTwin.log, 'same-seed flare radio messages and timing repeat');
assert.equal(litGame.rng.clone()(), litTwin.rng.clone()());
assert.equal(litGame.flares.length, 0);
assert.equal(litGame.log.filter(e => e.type === 'flare-up').length, 2);
litGame.resupplyFlares();
assert.equal(litGame.unit(0, 'F1').flares, 3);
assert.equal(litGame.illumination.left, 4);
for (let i = 0; i < 7; i++) litGame.resupplyFlares();
assert.equal(litGame.illumination.left, flareRules.illumination.cap);
assert.ok(litGame.order(0, null, missionOrder).ok, 'another mission is available after cooldown');

const litSpotting = spottingFixture(120, 50);
litSpotting.startBattle();
litSpotting.rng = () => 0.2;
litSpotting.stepSpotting();
assert.deepEqual(litSpotting.contacts(0), []);
assert.deepEqual(litSpotting.contacts(1), []);
Object.assign(litSpotting.flags[0], { x: 160, y: 100 });
assert.ok(litSpotting.order(0, null, { type: 'illumination', x: 220, y: 100 }).ok);
litSpotting.t += 9;
assert.ok(bodyChance(litSpotting, 0) > 0, 'illumination lets Blue spot a target inside the lit area');
assert.equal(bodyChance(litSpotting, 1), 0, 'the unlit target remains hard to spot');
litSpotting.stepSpotting();
assert.equal(litSpotting.contacts(0).length, 1, 'the lit target is confirmed through normal spotting');
assert.deepEqual(litSpotting.contacts(1), []);
assert.ok(litSpotting.order(0, 'probe', { type: 'flare', x: 100, y: 100 }).ok);
litSpotting.t += 2;
assert.ok(bodyChance(litSpotting, 1) > 0, 'Red can spot a Blue target in its own flare light');
litSpotting.stepSpotting();
assert.equal(litSpotting.contacts(1).length, 1, 'the other side also confirms an illuminated target');

function checkRefusal(game, id, order, why) {
  const hash = game.hash(), random = game.rng.clone()();
  const events = game.events.length, messages = game.log.length;
  const plan = game.plan(0, id, order);
  assert.equal(plan.ok, false);
  assert.match(plan.why, why);
  assert.deepEqual(game.order(0, id, order), plan, 'preview and committed order refuse for the same reason');
  assert.equal(game.hash(), hash, 'a refusal preserves flare state and inventory');
  assert.equal(game.rng.clone()(), random);
  assert.equal(game.events.length, events);
  assert.equal(game.log.length, messages);
}

const depleted = startFlares();
const team = depleted.unit(0, 'F1');
checkRefusal(depleted, 'missing', flareOrder, /no such unit/);
checkRefusal(depleted, team.id, { ...flareOrder, x: -1 }, /inside the map/);
checkRefusal(depleted, null, missionOrder, /reloading/);
team.state = 'broken';
checkRefusal(depleted, team.id, flareOrder, /broken/);
team.state = 'steady';
team.carrierUid = 100;
checkRefusal(depleted, team.id, flareOrder, /unload/);
team.carrierUid = null;
const conditions = team.men.map(m => m.state);
for (const m of team.men) m.state = DEAD;
checkRefusal(depleted, team.id, flareOrder, /no one fit/);
team.men.forEach((m, i) => { m.state = conditions[i]; });
for (let i = 0; i < 2; i++) assert.ok(depleted.order(0, team.id, flareOrder).ok);
checkRefusal(depleted, team.id, flareOrder, /no hand flares/);

const toc = depleted.flags[0];
depleted.t = depleted.illumination.readyAt;
for (const [distance, ok] of [[59, false], [60, true], [400, true], [401, false]]) {
  const plan = depleted.plan(0, null, { ...missionOrder, x: toc.x, y: toc.y + distance });
  assert.equal(plan.ok, ok, `illumination range at ${distance} m`);
}
while (depleted.illumination.left) {
  depleted.t = depleted.illumination.readyAt;
  assert.ok(depleted.order(0, null, missionOrder).ok, 'a mission is allowed at the exact cooldown deadline');
}
checkRefusal(depleted, null, missionOrder, /no base flares/);
depleted.over = { winner: 0 };
checkRefusal(depleted, team.id, flareOrder, /active battle/);
depleted.resupplyFlares();
assert.equal(team.flares, 0);
assert.equal(depleted.illumination.left, 0);
console.log('Hold the Wadi lighting passed: ambient curve, night spotting, flare lifecycle and deterministic replay.');
