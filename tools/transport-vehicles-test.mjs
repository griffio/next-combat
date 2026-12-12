import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clamp, dist } from '../src/util.js';
import { Game } from '../src/sim/game.js';
import { VEHICLE_FORCE, VEHICLES, OK, DOWN, W, RULES, WRECK_FIRE, isVehicle, checkForce } from '../src/sim/data.js';
import { MC } from '../src/sim/nav.js';
import { F } from '../src/world/terrain.js';
import { damageVehicle, explode, stepCombat, stepShells } from '../src/sim/combat.js';
import { stepMines } from '../src/sim/mines.js';
import { SPECIAL } from '../src/sim/specialists.js';
import { stepVehicle } from '../src/sim/vehicles.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { distanceToHull } from '../src/sim/vehicle-cover.js';
import { loadCheck } from '../src/sim/transport.js';
import { saveDeployment, restoreDeployment } from '../src/ui/battle-review.js';
import { contactStopReport } from '../src/ui/contact-alerts.js';
import { anchorCamera, screenToWorld, worldProjection, viewSignForRole } from '../src/ui/camera.js';
import { rosterHtml } from '../src/ui/roster.js';
import { buildSitrep } from '../src/ai/sitrep.js';
import { applyOrders, validateOrders } from '../src/ai/orders.js';
import { Scene } from '../src/gpu/scene.js';
import { IFLOATS } from '../src/gpu/renderer.js';
import { K } from '../src/kinds.js';
import { Sound } from '../src/audio/audio.js';

const forces = [{ rifle: 2, commando: 1, apc: 1, humvee: 1 }, { rifle: 1 }];
const world = () => new Game({ seed: 2, forces });
const at = (u, x, y) => Object.assign(u, { x, y, px: x, py: y });

for (const role of ['attack', 'defend']) {
  assert.equal(checkForce(VEHICLE_FORCE[role], role), null);
  const g = new Game({ seed: 2, blueRole: role, forces: [VEHICLE_FORCE[role], { rifle: 1 }] });
  for (const u of g.vehicles.filter(v => v.side === 0)) {
    assert.ok(g.deployCheck(0, u.id, u.x, u.y).ok, `${role} ${u.id} starts on clear ground`);
  }
  assert.ok(loadCheck(g, g.unit(0, 'P1'), g.unit(0, 'R1')).ok, 'the preset parks the APC near a rifle squad');
}

{
  const g = world(), apc = g.unit(0, 'P1'), rifle = g.unit(0, 'R1');
  const order = (type, squad) => g.order(0, apc.id, { type, squad });
  assert.match(order('load', 'C1').why, /rifle squad/);
  assert.match(order('load', 'R2').why, /whole squad/);
  const down = rifle.men[6];
  down.state = DOWN;
  const body = [down.x, down.y];
  assert.ok(order('load', 'R1').ok);
  assert.equal(apc.passengerUid, rifle.uid);
  assert.equal(rifle.carrierUid, apc.uid);
  assert.match(order('load', 'R2').why, /already carries/);
  assert.match(g.order(0, rifle.id, { type: 'move', x: 420, y: 945 }).why, /unload/);
  assert.match(g.throwSmoke(0, rifle.id, 420, 945).why, /unload/);
  assert.match(g.deployCheck(0, rifle.id, 420, 945).why, /unload/);
  assert.deepEqual([down.x, down.y], body, 'a previously downed man stays where he fell');
  assert.match(rosterHtml(g, rifle, 'aboard'), /Embarked/);
  assert.equal(buildSitrep(g, 0).units.find(u => u.id === 'R1').aboard, 'P1');

  assert.ok(g.deploy(0, apc.id, 410, 986).ok);
  assert.equal(rifle.y, apc.y, 'dragging an occupied APC also deploys its squad');
  const checkpoint = saveDeployment(g), retry = world();
  restoreDeployment(retry, checkpoint);
  assert.equal(retry.unit(0, 'R1').carrierUid, retry.unit(0, 'P1').uid);
  assert.equal(retry.vehicles[0], retry.unit(0, 'P1'));
  assert.ok(retry.order(0, 'P1', { type: 'unload' }).ok);
  assert.equal(g.unit(0, 'P1').passengerUid, rifle.uid, 'the retry has independent transport state');

  g.startBattle();
  const eyes = g.eyes(0);
  assert.ok(!eyes.some(e => e.x === apc.x && e.y === apc.y && !e.tank), 'the transport crew supplies the only observer aboard');
  const flag = g.flags[0];
  Object.assign(flag, { x: apc.x, y: apc.y });
  g.stepFlags(RULES.dt);
  assert.equal(flag.n[0], 0);
  assert.equal(buildSitrep(g, 0).flags[0].ourMen, 0);
  const mine = { kind: 'ap', side: 1, x: apc.x, y: apc.y, spent: false };
  g.mines.push(mine);
  stepMines(g);
  explode(g, apc.x, apc.y, W.frag, null);
  stepCombat(g, RULES.dt, true);
  assert.ok(!mine.spent && rifle.men.slice(0, 6).every(m => m.state === OK), 'embarked infantry are protected from ground threats');
  assert.equal(g.events.filter(e => e.type === 'shot' && e.side === 0).length, 0);

  const move = { type: 'rush', x: 410, y: 916 };
  assert.ok(g.plan(0, apc.id, move).ok);
  assert.ok(g.order(0, apc.id, move).ok);
  assert.match(order('unload').why, /stop/);
  for (let i = 0; i < 600 && (apc.path || apc.moving); i++) {
    g.step();
    assert.equal(rifle.x, apc.x);
    assert.equal(rifle.y, apc.y);
  }
  assert.ok(!apc.path && apc.y < 922);
  const flagsAt = g.T.flagsAt;
  g.T.flagsAt = () => F.WALL;
  assert.match(order('unload').why, /no room/);
  assert.equal(rifle.carrierUid, apc.uid, 'a blocked dismount preserves the passengers');
  g.T.flagsAt = flagsAt;
  assert.ok(order('unload').ok);
  assert.ok(rifle.carrierUid == null && apc.passengerUid == null);
  assert.ok(rifle.men.filter(m => m.state === OK).every(m => distanceToHull(apc, m.x, m.y) > 0.5 && !m.inB));
  assert.deepEqual([down.x, down.y], body);
}

{
  const g = world(), apc = g.unit(0, 'P1'), rifle = g.unit(0, 'R1');
  g.placeUnit(rifle, apc.x + 100, apc.y, rifle.facing);
  g.startBattle();
  const order = { type: 'load', carrier: apc.id };
  const plan = g.plan(0, rifle.id, order);
  assert.ok(plan.ok && plan.approaching && plan.path.length > 1, plan.why);
  const result = g.order(0, rifle.id, order);
  assert.ok(result.ok && result.approaching);
  assert.equal(rifle.carrierUid ?? null, null, 'the squad approaches before boarding');
  assert.equal(rifle.order.boardCarrierUid, apc.uid);
  for (let i = 0; i < 1800 && rifle.carrierUid == null && rifle.path; i++) g.step();
  assert.equal(rifle.carrierUid, apc.uid, 'the squad boards when it reaches the APC');
  assert.equal(apc.passengerUid, rifle.uid);
}

{
  const g = world(), apc = g.unit(0, 'P1'), rifle = g.unit(0, 'R1');
  const h = g.unit(0, 'H1');
  const report = { units: ['P1', 'R1', 'H1'], landmarks: [] };
  const load = validateOrders({ orders: [{ unit: 'P1', order: 'load', at: 'r1' }] }, report);
  assert.equal(applyOrders(g, 0, validateOrders(load, report))[0].ok, true, 'the order survives remote validation twice');
  g.startBattle();
  // An APC resists a hit that penetrates the Humvee, and must release everyone if it becomes a wreck.
  const round = { pen: 14, vsVeh: 20 };
  damageVehicle(g, apc, round, apc.x, apc.y + 5, null, true);
  damageVehicle(g, h, round, h.x, h.y + 5, null, true);
  assert.equal(apc.hp, VEHICLES.apc.hp);
  assert.ok(h.hp < VEHICLES.humvee.hp);
  assert.equal(contactStopReport(g, 0).uid, apc.uid);
  damageVehicle(g, apc, { ...W.rocket, vsVeh: 1000 }, apc.x, apc.y + 5, null, false);
  assert.ok(apc.wreck && apc.passengerUid == null && rifle.carrierUid == null);
  assert.ok(rifle.men.every(m => m.state !== OK || distanceToHull(apc, m.x, m.y) > 0.5));
}

{
  const g = world(), h = g.unit(0, 'H1');
  const target = [h.x, h.y - 112], fire = { type: 'fire', x: target[0], y: target[1] };
  const advance = seconds => {
    for (let i = 0; i < seconds / RULES.dt; i++) { g.t += RULES.dt; stepVehicle(g, h, RULES.dt); stepShells(g, RULES.dt); }
  };
  g.startBattle();
  assert.match(g.order(0, h.id, { type: 'fire', x: h.x, y: h.y - 10 }).why, /range/);
  assert.match(g.throwSmoke(0, h.id, h.x, h.y - 370).why, /range/);
  const los = g.T.los;
  g.T.los = () => ({ frac: 0, blockD: 20 });
  assert.match(g.order(0, h.id, fire).why, /line of fire/);
  g.T.los = los;
  assert.ok(g.plan(0, h.id, fire).ok);
  assert.ok(g.order(0, h.id, fire).ok);
  assert.equal(h.he, 18);
  advance(4);
  assert.equal(h.he, 15);
  assert.equal(g.events.filter(e => e.type === 'explosion' && e.w === W.mk19.name).length, 3);
  assert.equal(h.volley, null);
  const launches = g.events.filter(e => e.type === 'launch' && e.w === W.mk19.name).length;
  assert.ok(g.throwSmoke(0, h.id, ...target).ok);
  advance(4);
  assert.equal(h.smk, 3);
  assert.equal(g.smokes.length, 1);
  assert.equal(g.events.filter(e => e.type === 'launch' && e.w === W.mk19.name).length, launches + 1);
  assert.equal(g.events.filter(e => e.type === 'explosion' && e.w === W.mk19.name).length, 3);
  assert.ok(g.order(0, h.id, fire).ok);
  assert.ok(g.order(0, h.id, { type: 'hold' }).ok);
  advance(4);
  assert.equal(h.he, 15, 'a cancelled burst preserves unfired ammunition');
  h.he = 1; h.smk = 0;
  assert.ok(g.order(0, h.id, fire).ok);
  advance(4);
  assert.equal(h.he, 0);
  assert.match(g.order(0, h.id, fire).why, /no HE/);
  assert.match(g.throwSmoke(0, h.id, ...target).why, /no smoke/);

  const wall = g.map.positions[0];
  assert.equal(g.nav.passable(MC.WHEEL, wall.x, wall.y), false);
  g.mines.push({ kind: 'at', side: 1, x: h.x, y: h.y, spent: false, kills: 0 });
  stepMines(g);
  assert.ok(g.mines[0].spent && h.hp < VEHICLES.humvee.hp && h.immob);
}

{
  const g = world(), apc = g.unit(0, 'P1'), rifle = g.unit(0, 'R1'), h = g.unit(0, 'H1');
  assert.ok(g.order(0, apc.id, { type: 'load', squad: rifle.id }).ok);
  const spriteMan = JSON.parse(readFileSync(new URL('../assets/atlas/manifest.json', import.meta.url)));
  const scene = new Scene({ spriteMan, addDecal() {} });
  scene.setMap(g.map);
  const rect = [350, 920, 550, 1000];
  const draw = () => scene.build(g, { cam: { x: 455, y: 962, zoom: 8 }, dt: 0, side: 0, k: 1 }, rect);
  const alphaSprites = () => Array.from({ length: scene.alpha.n }, (_, i) => scene.alpha.data.subarray(i * IFLOATS, (i + 1) * IFLOATS));
  draw();
  const sprites = alphaSprites();
  const uv = name => spriteMan.sprites[name].uv;
  for (const name of ['apc_blue_hull', 'humvee_blue_hull', 'humvee_blue_turret']) {
    assert.ok(sprites.some(s => s[5] === K.ATLAS && Math.abs(s[12] - uv(name)[0]) < 1e-6 && Math.abs(s[13] - uv(name)[1]) < 1e-6));
  }
  assert.equal(sprites.filter(s => s[5] === K.ATLAS && s[0] === apc.x && s[1] === apc.y).length, 1, 'only the APC hull renders at the cargo position');
  const sound = new Sound(), loops = [];
  let crackle = 0;
  sound.ctx = { state: 'running', currentTime: 1 };
  sound.loop = (key, id, vol, settings) => {
    if (key.startsWith('eng')) loops.push({ id, settings });
    if (key === 'fire') crackle = vol;
  };
  sound.snd.engine_humvee = { bufs: [{}] };
  const listen = () => {
    sound.ctx.currentTime += 0.25;
    sound.frame({ cam: { x: h.x, y: h.y, zoom: 4 }, game: g });
  };
  listen();
  assert.deepEqual(loops.map(l => l.id), ['engine_tank', 'engine_humvee'], 'the APC can fall back to the tank recording while the Humvee has its own loop');
  assert.notEqual(loops[0].settings.rate, loops[1].settings.rate);

  g.t = 20;
  damageVehicle(g, h, { ...W.rocket, vsVeh: 1000 }, h.x, h.y + 5, null, false);
  const [fire] = g.fires;
  assert.equal(fire.until - fire.start, 45, 'burn duration is measured from destruction on the battle clock');
  draw(); listen();
  const fullCrackle = crackle;
  assert.ok(fullCrackle > 0, 'the burning wreck crackles');
  assert.ok(scene.lights(g, rect, 8).length > 0, 'the burning wreck casts light');
  g.t = fire.until - WRECK_FIRE.fade / 2;
  listen();
  assert.equal(crackle, fullCrackle / 2, 'the crackle fades with the flames');
  g.t = fire.until;
  g.step(); draw(); listen();
  assert.equal(g.fires.length, 0);
  assert.equal(crackle, 0);
  assert.equal(scene.add.n, 0, 'the cold wreck emits no glow or flame');
  assert.ok(h.wreck && (g.T.flagsAt(h.x, h.y) & F.WRECK), 'the husk still gives cover after the flames go out');
  assert.ok(alphaSprites().some(s => s[5] === K.ATLAS && s[6] === 1 && Math.abs(s[12] - uv('humvee_blue_hull')[0]) < 1e-6), 'the cold hull still renders');
}

{
  const g = world(), apc = g.unit(0, 'P1'), rifle = g.unit(0, 'R1');
  const scripted = new ScriptedCommander(g, 0);
  g.startBattle();
  scripted.tick(5);
  assert.equal(apc.passengerUid, rifle.uid);
  assert.ok(apc.path && g.unit(0, 'H1').path, 'both wheeled units receive orders in scripted play');
}

// Use the page's pointer handlers without booting WebGPU or the browser audio device.
const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const App = new Function('clamp', 'dist', 'anchorCamera', 'screenToWorld', 'distanceToHull', 'isVehicle', 'RULES', 'W', 'OK', 'SPECIAL',
  source.slice(source.indexOf('class App {'), source.indexOf('\nconst app = new App();')) + '; return App;')(
  clamp, dist, anchorCamera, screenToWorld, distanceToHull, isVehicle, RULES, W, OK, SPECIAL);
globalThis.document = new EventTarget();
globalThis.window = new EventTarget();
for (const role of ['attack', 'defend']) {
  const g = new Game({ seed: 2, blueRole: role, forces: [VEHICLE_FORCE[role], { rifle: 1 }] });
  const apc = g.unit(0, 'P1'), rifle = g.unit(0, 'R1'), h = g.unit(0, 'H1');
  const app = Object.assign(Object.create(App.prototype), {
    ov: new EventTarget(), game: g, screen: 'battle', deploying: true, selected: new Set(), side: 0,
    viewSign: viewSignForRole(role), viewW: 1194, viewH: 834, cam: { x: apc.x, y: apc.y, zoom: 4 },
    minimap: {}, hud: { update() {}, hint() {}, feed() {} }, ui() {},
  });
  app.bindInput();
  const pointer = (type, x, y) => {
    const { X, Y } = worldProjection(app.cam, app.viewW, app.viewH, app.viewSign);
    app.ov.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType: 'touch', button: 0, clientX: X(x), clientY: Y(y) }));
  };
  const tap = u => { pointer('pointerdown', u.x, u.y); pointer('pointerup', u.x, u.y); };
  tap(apc);
  assert.deepEqual([...app.selected], [apc.uid]);
  app.arm('load');
  tap(rifle);
  assert.equal(rifle.carrierUid, apc.uid);
  assert.equal(app.pick(apc.x, apc.y, 0), apc);
  app.arm('unload');
  assert.equal(rifle.carrierUid, null);
  tap(rifle);
  app.arm('load');
  tap(apc);
  assert.equal(rifle.carrierUid, apc.uid, 'a rifle squad can choose its APC from the Load action');
  tap(apc);
  app.arm('unload');
  assert.equal(rifle.carrierUid, null);
  if (role === 'defend') continue;
  app.deploying = false;
  g.startBattle();
  tap(h);
  assert.deepEqual([...app.selected], [h.uid]);
  for (const [action, kind] of [['fire', 'he'], ['smoke', 'smoke']]) {
    app.arm(action);
    pointer('pointerdown', h.x, h.y - 104);
    pointer('pointermove', h.x, h.y - 112);
    pointer('pointerup', h.x, h.y - 112);
    assert.equal(h.volley?.kind, kind, h.refused?.why);
    assert.equal(h.volley.y, h.y - 112);
    assert.equal(app.cursor, null);
  }
}

console.log('Vehicles: presets, transport, retry, dismount and wreck, MK19 ammo and smoke, rendering, audio, scripted orders and touch input passed.');
