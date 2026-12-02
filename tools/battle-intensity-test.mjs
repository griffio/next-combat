import assert from 'node:assert/strict';
import { Sound } from '../src/audio/audio.js';
import { casualty, stepCombat } from '../src/sim/combat.js';
import { DEFAULT_FORCE, OK, RULES, W, checkForce, forceSize } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { MINES, minesLeft, placeMine, removeMine, stepMines } from '../src/sim/mines.js';
import { stepMorale } from '../src/sim/morale.js';

assert.equal(forceSize(DEFAULT_FORCE.attack), 13);
assert.ok(checkForce({ rifle: 1, mg: 1 }, 'attack'));
assert.equal(checkForce({ rifle: 1, mg: 2 }, 'defend'), null);

{
  const g = new Game({ blueRole: 'defend' }), gun = g.unit(0, 'G1');
  assert.deepEqual(gun.men.map(m => m.w), ['hmg', 'rifle']);
  assert.equal(g.map.positions[gun.position].kind, 'foxholes');
  const b = g.buildings.find(b => g.deployCheck(0, gun.id, b.x, b.y).bld === b.id);
  assert.ok(g.deploy(0, gun.id, b.x, b.y).ok && gun.men.every(m => m.inB));
  g.setFireMode(0, gun.id, 'free');
  const [shooter, assistant] = gun.men, target = g.unit(1, 'R1').men[0];
  Object.assign(target, { x: shooter.x, y: shooter.y + 100, visT: 1 });
  Object.assign(shooter, { target, aimT: 0, pickT: 1, cd: 0, moving: true });
  g.T.los = () => ({ frac: 1, conceal: 0 });
  const shots = () => g.events.filter(e => e.type === 'shot' && e.w === W.hmg.name);
  stepCombat(g, RULES.dt, true);
  assert.equal(shots().length, 0, 'the heavy gun cannot fire while moving');
  Object.assign(shooter, { moving: false, target });
  stepCombat(g, RULES.dt, true);
  assert.equal(shots()[0].n, W.hmg.burst);
  assert.ok(target.supp >= RULES.supp.pinned, 'a clear burst pins the target');
  casualty(g, shooter, 0, null);
  assert.equal(assistant.w, 'hmg', 'the assistant takes over the gun');
}

{
  const g = new Game({ blueRole: 'defend' });
  const [[, ax, ay], [, tx, ty]] = [g.map.minePlan.find(m => m[0] === 'ap'), g.map.minePlan.find(m => m[0] === 'at')];
  assert.equal(placeMine(g, 1, 'ap', ax, ay).ok, false);
  assert.equal(placeMine(g, 0, 'ap', ax, 900).ok, false);
  assert.equal(placeMine(g, 0, 'ap', ...g.map.positions[0].slots[0]).ok, false);
  const ap = placeMine(g, 0, 'ap', ax, ay), at = placeMine(g, 0, 'at', tx, ty);
  assert.ok(ap.ok && at.ok);
  assert.equal(placeMine(g, 0, 'at', ax, ay).ok, false);
  assert.equal(minesLeft(g, 0, 'ap'), MINES.ap.count - 1);
  assert.ok(removeMine(g, 0, at.mine).ok);
  assert.equal(minesLeft(g, 0, 'at'), MINES.at.count);
  const tankMine = placeMine(g, 0, 'at', tx, ty).mine;
  const friendly = g.unit(0, 'R1').men[0], enemy = g.unit(1, 'R1').men[0], tank = g.unit(1, 'T1');
  const cross = (u, x, y) => Object.assign(u, { px: x - 4, py: y, x: x + 4, y, inB: false });
  cross(friendly, ax, ay);
  cross(enemy, tx, ty);
  cross(tank, ax, ay);
  g.startBattle();
  assert.equal(g.tickN, 0);
  assert.equal(removeMine(g, 0, ap.mine).ok, false);
  assert.equal(placeMine(g, 0, 'ap', ax + 12, ay).ok, false);
  stepMines(g);
  assert.ok(!ap.mine.spent && !tankMine.spent, 'friendly troops and the wrong target types pass safely');
  cross(enemy, ax, ay);
  cross(tank, tx, ty);
  stepMines(g);
  assert.ok(ap.mine.spent && tankMine.spent);
  assert.ok(tank.immob && tank.hp < 300 && tank.speed === 0);
  assert.ok(enemy.state !== OK && friendly.state === OK && friendly.supp === 0);
  const explosions = g.events.filter(e => e.type === 'explosion').length;
  stepMines(g);
  assert.equal(g.events.filter(e => e.type === 'explosion').length, explosions, 'mines detonate once');
}

{
  const g = new Game(), u = g.unit(0, 'R1'), m = u.men[0];
  m.supp = RULES.supp.suppressed;
  stepMorale(g, 0.25); stepMorale(g, 0.25);
  assert.equal(g.events.filter(e => e.type === 'underfire').length, 1);
  m.supp = 0; stepMorale(g, 0.25);
  m.supp = RULES.supp.suppressed; stepMorale(g, 0.25);
  assert.equal(g.events.filter(e => e.type === 'underfire').length, 2);

  const sound = new Sound();
  sound.ctx = { currentTime: 0, state: 'running' };
  sound.blip = () => {};
  const at = (t, e) => { sound.ctx.currentTime = t; sound.event(e, g); };
  at(0, { type: 'underfire', side: 1 });
  assert.equal(sound.last.v_under_fire, undefined);
  at(0, { type: 'underfire', side: 0 });
  assert.equal(sound.last.v_under_fire, 0);
  at(3, { type: 'casualty', side: 0, dead: false });
  assert.equal(sound.last.v_wounded, undefined, 'calls share a cooldown');
  at(9, { type: 'casualty', side: 0, dead: false });
  at(20, { type: 'casualty', side: 0, dead: false });
  assert.equal(sound.last.v_wounded, 9, 'the same line has a longer cooldown');
  at(20, { type: 'casualty', side: 0, dead: true });
  assert.equal(sound.last.v_man_down, 20);
  at(29, { type: 'mortar', side: 0, what: 'mission_obs' });
  at(29, { type: 'underfire', side: 0 });
  assert.equal(sound.last.v_under_fire, 0, 'combat calls skip a busy radio channel');
}

console.log('Battle intensity: gun placement and suppression, mine deployment and triggers, friendly radio timing passed.');
