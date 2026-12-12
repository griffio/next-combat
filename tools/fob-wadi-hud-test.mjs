import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_FORCE, OK, PRESETS, RULES, WADI_POWER, checkForce, isVehicle } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { fixedLightStrengthAt, lightAt } from '../src/sim/light.js';
import { canRestoreWadiPower, wadiPowerPhase } from '../src/sim/wadi-power.js';
import { SPECIAL } from '../src/sim/specialists.js';
import { distanceToHull } from '../src/sim/vehicle-cover.js';
import { stepWadiWaves, wadiLullReport, wadiWaveSummaries } from '../src/sim/wadi-waves.js';
import { Hud, WADI_OPENING_HINTS } from '../src/ui/hud.js';
import { BattleReview, restoreDeployment, saveDeployment } from '../src/ui/battle-review.js';
import { ContactAlerts } from '../src/ui/contact-alerts.js';
import { screenToWorld, viewSignForRole, worldProjection } from '../src/ui/camera.js';
import { ActionMenu } from '../src/ui/action-menu.js';
import { wadiOrderPost } from '../src/ui/deployment-preview.js';
import { Sound, VOICE } from '../src/audio/audio.js';
import { dist, lerp, smoothstep } from '../src/util.js';

const setup = SCENARIOS.get('fob-wadi');
assert.deepEqual([setup.deploymentCamera.x, setup.deploymentCamera.y], [500, 500]);
assert.ok(setup.deploymentCamera.width < setup.camera.width, 'deployment frames the compound more closely than battle');
assert.match(setup.deploymentBriefing, /wall walks/);
assert.match(setup.deploymentBriefing, /select a team and tap a post/);
assert.match(setup.briefing, /Hold the command post until dawn/);
assert.match(WADI_OPENING_HINTS.get('wave-cue'), /Flare or press U/);
const game = new Game({ scenario: 'fob-wadi', seed: 41 });
assert.deepEqual(game.map.zones.defend, [400, 400, 600, 600], 'the deployment zone surrounds the central FOB');
assert.deepEqual(game.map.approachSectors.map(s => s.id), ['north', 'east', 'south', 'west']);
assert.deepEqual(game.map.threats[1], { x: 500, y: 500 }, 'attackers orient on the TOC');
for (const lane of game.map.entryLanes) {
  const landmark = game.map.landmarks.find(entry => entry.name === lane.name);
  assert.ok(landmark?.minimap, `${lane.name} has a public minimap label`);
  if (lane.id === 'north') assert.ok(landmark.y < 500, 'north agrees with the south-up defender compass');
  if (lane.id === 'south') assert.ok(landmark.y > 500, 'south agrees with the south-up defender compass');
}

// Wave callouts carry the sector, and the debrief summary lists the approaches used.
const radio = new Game({ scenario: 'fob-wadi', seed: 41 });
radio.step();
const inbound = radio.log.find(entry => entry.type === 'wave-inbound');
assert.equal(inbound?.text, 'Wave 1 begins.');
assert.equal(inbound?.x, null, 'the wave announcement has no map marker');
const arrival = radio.units[radio.wave.current.arrivals[0].uid];
const lane = radio.map.entryLanes.find(entry => entry.id === arrival.entryLane);
const toc = radio.flags[0];
const [ox, oy] = lane.outward;
arrival.lastSeen = { x: toc.x + ox * 120, y: toc.y + oy * 120, t: radio.t, men: arrival.fit };
arrival.visT = radio.t + RULES.spot.hold;
stepWadiWaves(radio);
const contact = radio.log.find(entry => entry.type === 'wave-contact');
assert.equal(contact.sector, lane.id);
assert.equal(contact.text, `Contact near ${lane.name}.`);
const man = arrival.men[0];
man.visT = radio.t + RULES.spot.hold;
man.x = toc.x + ox * 85;
man.y = toc.y + oy * 85;
stepWadiWaves(radio);
const wire = radio.log.find(entry => entry.type === 'wadi-wire');
assert.equal(wire.sector, lane.id);
assert.equal(wire.text, `Inside the ${lane.id} wire.`);
const summary = wadiWaveSummaries(radio).at(-1);
assert.deepEqual(summary.sectors, [...new Set(radio.wave.current.arrivals.map(a => a.lane))], 'debrief sectors match the wave arrivals');

radio.setWadiLull(radio.t + 21.1);
const damage = radio.buildings.find(b => b.kind === 'bastion' && b.y < 450);
damage.hp--;
radio.unit(radio.defender, 'G1').state = 'pinned';
const report = wadiLullReport(radio);
assert.equal(report.seconds, 22);
assert.equal(report.contact.name, lane.name);
assert.equal(report.contact.confirmed, true);
assert.ok(report.walls.some(wall => wall.sector === 'north' && wall.damaged === 1));
assert.ok(report.fit.includes('R1') && !report.fit.includes('G1'));
const noIntel = new Game({ scenario: 'fob-wadi', seed: 41 });
noIntel.step();
noIntel.setWadiLull(noIntel.t + 10);
assert.equal(wadiLullReport(noIntel).contact, null, 'the lull cannot expose an unseen arrival');

// Drive the normal application entry points with a minimal DOM and renderer.
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const storage = new Map(), localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const fakeElements = new Map();
const element = () => ({ textContent: '', classList: { toggle() {} }, focus() {} });
const $ = id => {
  if (!fakeElements.has(id)) fakeElements.set(id, element());
  return fakeElements.get(id);
};
const globals = { SCENARIOS, Q: new URLSearchParams(), WADI_RUNS_KEY: 'nc.wadiRuns', localStorage,
  Game, ContactAlerts, screenToWorld, viewSignForRole, PRESETS, DEFAULT_FORCE, checkForce, saveDeployment, restoreDeployment, BattleReview, ScriptedCommander,
  lerp, smoothstep, dist, canRestoreWadiPower, wadiPowerPhase, wadiOrderPost, isVehicle, distanceToHull, OK, SPECIAL, $,
  PREVIEWED: new Set(['move', 'sneak', 'rush', 'defend', 'ambush']) };
const App = new Function(...Object.keys(globals), `${main.slice(main.indexOf('class App {'), main.indexOf('\nconst app = new App();'))}\nreturn App;`)(...Object.values(globals));
const hudStub = { newGame() {}, update() {}, screen() {}, deploying() {}, feed() {}, hint() {}, debrief() {}, showWadiRelief() {} };
const app = Object.assign(Object.create(App.prototype), {
  side: 0, selected: new Set(), skies: ['dawn'], cam: { x: 700, y: 700, zoom: 3 }, time: 0, viewW: 1440, viewH: 900,
  gl: { style: {} }, gfx: { setSky() {}, setGame() {} }, minimap: { setGame() {} }, overlay: { clear() {} }, hud: hudStub,
});
app.startScenario('fob-wadi');
assert.equal(app.game.seed, setup.seed);
assert.deepEqual(app.game.wave.finale.lanes, ['west', 'north']);
app.resetDeploy();
assert.equal(storage.size, 0, 'resetting deployment does not count as playing a run');
app.finishDeploy();
assert.equal(storage.get('nc.wadiRuns'), '1');
app.startScenario('fob-wadi', null, true);
assert.equal(app.game.seed, setup.seed + 1);
assert.deepEqual(app.game.wave.finale, setup.waves.finaleVariants[app.game.seed % setup.waves.finaleVariants.length]);
assert.notEqual(app.game.wave.finale.stagger, setup.waves.schedule.at(-1).stagger);
const varied = structuredClone(app.game.wave.finale);
app.finishDeploy();
app.screen = 'debrief';
app.retryDeployment();
assert.deepEqual(app.game.wave.finale, varied, 'retry keeps the selected finale');
assert.equal(storage.get('nc.wadiRuns'), '2', 'retry does not advance the run counter');

const dark = app.game;
dark.wave.index = 0;
dark.wave.nextAt = dark.t = setup.waves.schedule[1].start;
for (const unit of dark.units) dark.setFireMode(unit.side, unit.id, 'hold');
dark.step();
const advance = condition => {
  for (let i = 0; i < 2400 && !condition(); i++) dark.step();
  assert.ok(condition(), `condition not reached at ${dark.t.toFixed(2)} s`);
};
const east = dark.fixedLights.find(light => light.id === WADI_POWER.lamp), west = dark.fixedLights.find(light => light.id === 'west-gate');
assert.equal(lightAt(east.x, east.y, dark.t, dark), east.strength);
advance(() => wadiPowerPhase(dark.wadiPower, dark.t) === 'warning');
assert.ok(fixedLightStrengthAt(east, dark.t, dark) < east.strength);
assert.equal(fixedLightStrengthAt(west, dark.t, dark), west.strength);
advance(() => wadiPowerPhase(dark.wadiPower, dark.t) === 'off');
assert.equal(lightAt(east.x, east.y, dark.t, dark), dark.ambientLight, 'the dark gate affects spotting');
assert.equal(lightAt(west.x, west.y, dark.t, dark), west.strength);
assert.deepEqual(dark.log.filter(e => e.type.startsWith('wadi-power')).map(e => e.type), ['wadi-power-warning', 'wadi-power-out']);
const squad = dark.unit(dark.defender, 'R2');
app.selected = new Set([squad.uid]);
assert.ok(app.restoreWadiLights().ok, 'the restore button issues a legal move to the service yard');
advance(() => dark.wadiPower.repair?.uid === squad.uid);
const firstRepair = dark.wadiPower.repair.readyAt;
assert.ok(dark.order(squad.side, squad.id, { type: 'move', x: 523, y: 513 }).ok);
dark.step();
assert.equal(dark.wadiPower.repair, null, 'leaving the yard interrupts restoration');
assert.ok(app.restoreWadiLights().ok);
advance(() => dark.wadiPower.repair?.uid === squad.uid);
assert.ok(dark.wadiPower.repair.readyAt > firstRepair);
advance(() => dark.wadiPower.restoredAt !== null);
assert.equal(lightAt(east.x, east.y, dark.t, dark), east.strength);
assert.equal(dark.log.filter(e => e.type === 'wadi-power-restored').length, 1);

const movement = new Game({ scenario: 'fob-wadi', seed: 41 });
const rifle = movement.unit(movement.defender, 'R1'), mg = movement.unit(movement.defender, 'G1');
movement.startBattle();
const secondWave = setup.waves.schedule[1].start;
movement.t = secondWave - setup.waves.lull;
Object.assign(movement.wave, { index: 0, phase: 'lull', nextAt: secondWave });
movement.setWadiLull(secondWave);
app.game = movement;
app.select(rifle.uid, false);
const projection = worldProjection(app.cam, app.viewW, app.viewH, app.viewSign);
const screenPoint = point => [projection.X(point.x), projection.Y(point.y)];
const post = name => movement.map.positions.find(candidate => candidate.name === name);
const eastPost = post('South Wall · East'), westPost = post('West Wall · South');
const farBay = target => movement.buildings.find(b => b.wallPost === target.id && dist(b.x, b.y, target.x, target.y) > 22);
const eastBay = farBay(eastPost), westBay = farBay(westPost);
assert.match(movement.plan(rifle.side, rifle.id, { type: 'move', x: eastBay.x, y: eastBay.y }).why, /solid rock/);
app.context(...screenPoint(eastBay));
assert.deepEqual(rifle.path.at(-1), [eastPost.x, eastPost.y], 'right-clicking a wall bay routes to its walkable post');

const menuButton = () => ({ lastElementChild: { firstElementChild: {}, lastElementChild: {} } });
const load = { label: 'Load squad', family: 'order', kind: 'load', button: menuButton() };
const actionMenu = Object.assign(Object.create(ActionMenu.prototype), {
  app, open(target) { this.target = target; this.kind = 'move'; this.sync(); },
  sync() { this.syncAction(load, { live: [rifle] }); },
  close() { this.target = null; },
});
app.hud = { ...hudStub, actionMenu };
app.tap(...screenPoint(westBay), false, 'touch');
assert.equal(load.button.hidden, true, 'opening actions for a rifle squad without an APC succeeds');
assert.deepEqual(actionMenu.target, [westBay.x, westBay.y]);
actionMenu.kind = 'rush';
app.updatePreview();
assert.ok(app.preview.items[0].ok);
assert.equal(app.preview.items[0].position, westPost.id, 'the preview uses the same parapet post as the order');
actionMenu.choose({ family: 'order', kind: 'rush', button: menuButton() });
assert.deepEqual(rifle.path.at(-1), [westPost.x, westPost.y], 'touching the parapet and choosing Rush sends the squad to the walk');
app.select(mg.uid, false);
const gateNest = post('Gate nest');
app.context(...screenPoint(gateNest));
assert.equal(mg.resite.position, gateNest.id, 'right-click re-sites the MG to a free nest during the lull');
while (movement.t + RULES.dt < secondWave && (rifle.path || mg.resite)) movement.step();
assert.equal(rifle.position, westPost.id, 'the rifle squad reaches the new parapet during the lull');
assert.equal(mg.position, gateNest.id);

const win = new Game({ scenario: 'fob-wadi', seed: 41 });
win.startBattle(); win.t = win.matchTime; win.checkEnd();
assert.ok(win.log.some(e => e.type === 'wadi-relief' && e.text === win.wadiObjective.rules.reliefLine));
const calls = [], sound = new Sound();
sound.ctx = { currentTime: 0 };
sound.voice = id => calls.push(VOICE[id]);
for (const event of win.events) if (event.type === 'wadi-relief') sound.event(event, win);
assert.deepEqual(calls, [win.wadiObjective.rules.reliefLine]);
let reliefLine, debriefs = 0;
app.game = win; app.screen = 'battle';
app.hud = { showWadiRelief: line => { reliefLine = line; }, debrief: () => { debriefs++; } };
app.endBattle(win);
assert.equal(reliefLine, win.wadiObjective.rules.reliefLine);
app.time += 2;
app.updateWadiRelief(win);
assert.deepEqual([app.cam.x, app.cam.y], [win.flags[0].x, win.flags[0].y]);
assert.equal(app.screen, 'battle');
app.time += 4;
app.updateWadiRelief(win);
assert.equal(debriefs, 1, 'the wide shot advances to debrief automatically');
app.screen = 'battle';
app.endBattle(win);
app.showDebrief();
assert.equal(debriefs, 2, 'the relief view can be skipped');

const oldDocument = globalThis.document;
globalThis.document = { getElementById: $ };
try {
  Hud.prototype.updateWadiStatus.call({ app: { side: radio.defender } }, radio);
  assert.match($('wadi-lull-clock').textContent, /22 s/);
  assert.match($('wadi-lull-contact').textContent, new RegExp(lane.name));
  assert.match($('wadi-lull-walls').textContent, /North 1 damaged/);
  assert.match($('wadi-lull-teams').textContent, /R1/);
} finally { globalThis.document = oldDocument; }

console.log('Hold the Wadi HUD passed: deployment, radio reports, parapet movement, playable blackout, seeded retry and skippable dawn relief.');
