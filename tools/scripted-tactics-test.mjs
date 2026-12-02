import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES } from '../src/sim/data.js';

const force = { rifle: 4, sniper: 1, rocket: 2, mortar: 1, tank: 1 };
{
  const g = new Game({ blueRole: 'defend', forces: [force, { rifle: 4 }] });
  const guards = ['R1', 'R2', 'R3'].map(id => { const u = g.unit(0, id); return [u.x, u.y]; });
  const cmd = new ScriptedCommander(g, 0);
  assert.deepEqual(['R1', 'R2', 'R3'].map(id => { const u = g.unit(0, id); return [u.x, u.y]; }), guards);
  assert.equal(g.map.positions[g.unit(0, 'K2').position].name, 'West foxholes');
  assert.equal(g.map.positions[g.unit(0, 'R4').position].kind, 'trench');
  cmd.defend();
  const rifle = g.unit(0, 'R4'), rocket = g.unit(0, 'K2'), before = rifle.order;
  assert.ok(!rifle.path && rifle.fireMode === 'ambush' && rocket.fireMode === 'ambush');
  cmd.defend(); assert.equal(rifle.order, before, 'quiet defence does not reissue orders or rearm every tick');
  g.setFireMode(0, 'K2', 'hold'); cmd.defend();
  assert.equal(rocket.fireMode, 'ambush', 'stand-in command restores its planned discipline');
  // A visible threat near another objective can call the reserve out of its trench.
  const goal = g.flags.find(f => f.id === 'A'); goal.capBy = 1;
  cmd.defend(); assert.ok(rifle.path && rifle.position === -1, 'a threatened objective can call the reserve forward');
  goal.owner = 1; cmd.defend(); assert.equal(g.unit(0, 'R1').fireMode, 'free', 'recapture teams may return fire');
}
{
  const g = new Game({ blueRole: 'defend', forces: [force, { rifle: 1 }] });
  assert.ok(g.deploy(0, 'K2', 360, 420).ok); g.setFireMode(0, 'R4', 'hold');
  const custom = { ...g.unit(0, 'K2').home }, original = { ...g.unit(0, 'R4').home };
  new ScriptedCommander(g, 0);
  assert.deepEqual(g.unit(0, 'K2').home, custom, 'custom deployment is not replaced by automatic setup');
  assert.deepEqual(g.unit(0, 'R4').home, original, 'a deliberately silent unit is not redeployed');
  const swapped = new Game({ blueRole: 'defend', forces: [force, { rifle: 1 }] }), first = swapped.unit(0, 'K1');
  assert.ok(swapped.deploy(0, 'K2', first.x, first.y).ok);
  const shared = { ...swapped.unit(0, 'K2').home }; new ScriptedCommander(swapped, 0);
  assert.deepEqual(swapped.unit(0, 'K2').home, shared, 'a custom placement in another unit’s starting building is preserved');
  const late = new Game({ blueRole: 'defend', forces: [force, { rifle: 1 }] }); late.tickN = 1;
  const home = { ...late.unit(0, 'K2').home }; new ScriptedCommander(late, 0);
  assert.deepEqual(late.unit(0, 'K2').home, home, 'mid-battle stand-ins cannot redeploy units');
}
{
  const g = new Game({ blueRole: 'attack', forces: [{ rifle: 3, sniper: 1 }, { rifle: 1 }] });
  const cmd = new ScriptedCommander(g, 0), sniper = g.unit(0, 'S1'), target = [300, 740], face = { fx: 250, fy: 424 };
  cmd.obj = 'A'; cmd.scoutTo(sniper, ...target, face);
  assert.equal(sniper.order.type, 'move'); assert.equal(sniper.fireMode, 'hold');
  const stage = cmd.scouts.get(sniper.id).stage, walking = sniper.order;
  cmd.scoutTo(sniper, ...target, face); assert.equal(sniper.order, walking, 'the rendezvous stays stable while advancing');
  // Finish the approach, then exercise the real crawl/arrival movement code without combat noise.
  sniper.path = null; sniper.x = stage[0]; sniper.y = stage[1];
  sniper.men.forEach(m => { m.x = m.px = m.sx = sniper.x; m.y = m.py = m.sy = sniper.y; });
  cmd.scoutTo(sniper, ...target, face);
  assert.equal(sniper.order.type, 'sneak'); assert.equal(sniper.fireMode, 'hold');
  for (let i = 0; i < 5000 && sniper.path; i++) { g.t += RULES.dt; g.stepUnit(sniper, RULES.dt); }
  assert.ok(!sniper.path && Math.hypot(sniper.x - target[0], sniper.y - target[1]) < 12);
  cmd.scoutTo(sniper, ...target, face);
  assert.equal(sniper.order.type, 'defend'); assert.equal(sniper.fireMode, 'free'); assert.equal(sniper.low, false);
  const post = sniper.order; cmd.scoutTo(sniper, ...target, face); assert.equal(sniper.order, post);
  // An interrupted sniper is re-tasked; a new objective gets a fresh infiltration plan.
  g.order(0, sniper.id, { type: 'hold' }); cmd.scoutTo(sniper, ...target, face); assert.equal(sniper.order.type, 'defend');
  cmd.obj = 'B'; cmd.scoutTo(sniper, 650, 630, { fx: 508, fy: 470 }); assert.equal(sniper.fireMode, 'hold');
  sniper.hitAt = g.t; cmd.scoutTo(sniper, 650, 630, face);
  assert.equal(sniper.order.type, 'defend'); assert.equal(sniper.fireMode, 'free', 'a scout under fire takes cover and engages');
}
{
  const g = new Game({ blueRole: 'attack' }), cmd = new ScriptedCommander(g, 0), u = g.unit(0, 'R1');
  cmd.give(u.id, 'defend', u.x, u.y, { fx: u.x, fy: u.y - 100 }); const first = u.order;
  cmd.give(u.id, 'defend', u.x, u.y, { fx: u.x + 100, fy: u.y });
  assert.notEqual(u.order, first, 'a facing change updates a cached order');
  assert.ok(Math.abs(u.facing) < .1);
}
// With no contacts, unseen enemy movement must not change the commander's plan.
const plan = (role, hiddenOffset) => {
  const g = new Game({ seed: 7, blueRole: role }); g.contacts = () => [];
  for (const u of g.units.filter(u => u.side === 1)) { u.x += hiddenOffset; u.y += hiddenOffset; }
  const cmd = new ScriptedCommander(g, 0); if (role === 'attack') cmd.attack(); else cmd.defend();
  return g.units.filter(u => u.side === 0).map(u => [u.id, u.order.type, u.order.x, u.order.y, u.fireMode]);
};
for (const role of ['attack', 'defend']) assert.deepEqual(plan(role, 0), plan(role, 30));
console.log('PASS: prepared defence, reserves, custom placement, no live redeployment, scout phases, emergency fire, facing updates and fog of war');
