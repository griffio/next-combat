import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { DOWN, OK, RULES, checkForce } from '../src/sim/data.js';
import { SPECIAL, detectMines, knownMine, specialPlan, stepSpecial, stepFlameFires } from '../src/sim/specialists.js';
import { F } from '../src/world/terrain.js';

const newBattle = () => {
  const game = new Game({ scenario: 'farm-specialists', seed: 17 });
  const red = new ScriptedCommander(game, 1);
  game.startBattle();
  return { game, red, engineer: game.unit(0, 'E1'), flame: game.unit(0, 'F1') };
};
const order = (g, u, type, x, y) => g.order(u.side, u.id, { type, x, y });
for (const role of ['attack', 'defend']) {
  const force = { rifle: 1, engineer: 2, flamethrower: 2 };
  assert.equal(checkForce(force, role), null);
  const g = new Game({ blueRole: role, forces: [force] });
  const specialists = g.units.filter(u => u.side === 0 && ['engineer', 'flamethrower'].includes(u.kind));
  assert.equal(new Set(specialists.map(u => `${u.x},${u.y}`)).size, 4);
}

{
  const { game: g, engineer } = newBattle();
  const mine = g.mines[0];
  assert.equal(knownMine(mine, 0), false);
  assert.equal(knownMine(mine, 1), true);
  assert.match(order(g, engineer, 'clear', mine.x, mine.y).why, /detected/);
  Object.assign(engineer.men[0], { x: mine.x, y: mine.y - 6 });
  detectMines(g);
  assert.equal(knownMine(mine, 0), true);
  assert.ok(order(g, engineer, 'clear', mine.x, mine.y).ok);
  g.t += SPECIAL.clear.time;
  Object.assign(engineer.men[0], { x: mine.x, y: mine.y - 6 });
  stepSpecial(g, engineer);
  assert.equal(mine.spent, true);
  assert.equal(engineer.charges, 2, 'mine clearance uses no breach charge');
}

{
  const { game: g, engineer } = newBattle();
  const { x, y } = g.plan(0, engineer.id, { type: 'breach', x: 204, y: 440 });
  const revision = g.T.revision;
  assert.ok(g.T.flagsAt(x, y) & F.WALL);
  assert.ok(order(g, engineer, 'breach', x, y).ok);
  engineer.state = 'pinned';
  stepSpecial(g, engineer);
  assert.equal(engineer.special, null);
  assert.equal(engineer.charges, 2);
  assert.equal(g.T.revision, revision);
  engineer.state = 'steady';
  assert.ok(order(g, engineer, 'breach', x, y).ok);
  g.t += SPECIAL.breach.time;
  stepSpecial(g, engineer);
  assert.equal(engineer.charges, 1);
  assert.equal(g.T.flagsAt(x, y) & F.WALL, 0);
  assert.ok(g.T.flagsAt(x, y + 10) & F.WALL);
  assert.ok(g.events.some(e => e.type === 'breach'));
}

{
  const { game: g, flame } = newBattle();
  const target = g.unit(1, 'R1'), building = g.buildings[target.bld], friend = g.unit(0, 'R1').men[0];
  assert.match(order(g, flame, 'flame', building.x, building.y).why, /closer/);
  Object.assign(flame.men[0], { x: 213, y: 433 });
  Object.assign(friend, { unit: { ...friend.unit, bld: building.id }, inB: true });
  assert.match(order(g, flame, 'flame', building.x, building.y).why, /friendly/);
  friend.inB = false;
  const hp = building.hp, morale = target.morale;
  assert.ok(order(g, flame, 'flame', building.x, building.y).ok);
  assert.equal(flame.fuel, 2);
  assert.equal(building.hp, hp);
  assert.ok(target.morale < morale);
  assert.ok(target.men.every(m => m.state === OK && m.supp >= RULES.supp.pinned));
  assert.match(order(g, flame, 'flame', building.x, building.y).why, /another burst/);
  assert.equal(flame.fuel, 2);
  const fire = g.fires[0], jet = g.events.find(e => e.type === 'flame');
  assert.equal(fire.bld, building.id, 'the flame ignites the target building');
  assert.ok(jet.tx !== building.x || jet.ty !== building.y, 'the jet strikes the wall on the way to the target centre');
  assert.equal(fire.until - fire.start, SPECIAL.flame.burnTime);
  g.t = fire.start + 1;
  friend.inB = true;
  friend.supp = 0;
  stepFlameFires(g);
  assert.ok(friend.supp >= RULES.supp.suppressed, 'entering the burning building suppresses friendly infantry too');
  friend.inB = false;
  friend.supp = 0;
  g.t = flame.flameReadyAt;
  Object.assign(flame.men[0], { x: 213, y: 433 });
  const originalEnd = fire.until;
  assert.ok(order(g, flame, 'flame', building.x, building.y).ok);
  assert.equal(g.fires.length, 1, 'a second burst refreshes the fire at the same position');
  assert.ok(fire.until > originalEnd);
  g.t = fire.until;
  friend.inB = true;
  stepFlameFires(g);
  assert.equal(friend.supp, 0, 'the hazard expires with the fire');
  assert.equal(building.hp, hp);
}

{
  const { game: g, flame } = newBattle();
  assert.ok(order(g, flame, 'flame', 171, 455).ok);
  const [fire] = g.fires;
  assert.deepEqual([fire.x, fire.y, fire.bld], [171, 455, undefined]);
  const man = g.unit(0, 'R2').men[0];
  Object.assign(man, { x: fire.x, y: fire.y, supp: 0 });
  g.t = fire.start - 0.01;
  stepFlameFires(g);
  assert.equal(man.supp, 0, 'the heat starts when the burst arrives');
  g.t = fire.start;
  stepFlameFires(g);
  assert.ok(man.supp >= RULES.supp.suppressed);
  g.t = fire.until + 0.1;
  g.step();
  assert.equal(g.fires.length, 0);
}

{
  const { game: g, flame } = newBattle();
  const squad = g.unit(1, 'R1'), building = g.buildings[squad.bld], hp = building.hp;
  Object.assign(flame.men[0], { x: 213, y: 433 });
  assert.ok(order(g, flame, 'flame', building.x, building.y).ok);
  const [fire] = g.fires;
  g.rng.chance = () => true;
  g.rng.pick = men => men[0];
  const at = seconds => { g.t = fire.start + seconds; stepFlameFires(g); };
  const wounds = () => squad.men.filter(m => m.state === DOWN).length;
  at(0);
  at(2.75);
  assert.equal(wounds(), 0, 'the burst and brief exposure cause no wounds');
  const withdrawing = squad.men[0];
  withdrawing.inB = false;
  at(3);
  assert.equal(withdrawing.state, OK, 'leaving the burning building avoids injury');
  assert.equal(wounds(), 1);
  assert.equal(flame.kills, 1, 'the flame team is credited with the casualty');
  at(3.25);
  assert.equal(wounds(), 1, 'there is a pause between wound chances');
  assert.equal(building.hp, hp, 'fire damage applies to troops inside');
}

{
  const { game: g, flame } = newBattle();
  assert.ok(order(g, flame, 'flame', 171, 455).ok);
  const [fire] = g.fires, man = g.unit(0, 'R2').men[0];
  Object.assign(man, { x: fire.x, y: fire.y });
  g.rng.chance = () => true;
  const at = seconds => { g.t = fire.start + seconds; stepFlameFires(g); };
  at(0);
  man.x += fire.r + 1;
  at(2);
  man.x = fire.x;
  at(2.25);
  at(3);
  assert.equal(man.state, OK, 'returning to the fire starts a fresh exposure period');
  at(5.25);
  assert.equal(man.state, DOWN, 'friendly infantry are also vulnerable to sustained fire');
  assert.equal(flame.kills, 0);
}

{
  const { game: g, red, engineer, flame } = newBattle();
  const rifle = g.unit(0, 'R1'), assault = g.unit(0, 'R2');
  assert.ok(order(g, engineer, 'breach', 204, 440).ok);
  let staged = false, sent = false;
  while (!g.over && g.t < 301) {
    if (!staged && engineer.charges === 1) {
      staged = true;
      order(g, flame, 'rush', 213, 440);
      order(g, assault, 'rush', 217, 425);
      order(g, rifle, 'move', 228, 490);
    }
    if (staged && (sent || assault.x > 209) && g.tickN % 10 === 0 && specialPlan(g, flame, 'flame', 230, 442).ok) {
      assert.ok(order(g, flame, 'flame', 230, 442).ok);
      if (!sent) {
        sent = true;
        order(g, assault, 'rush', 246, 423);
        order(g, rifle, 'fire', 274, 428);
      }
    }
    red.tick(RULES.dt);
    g.step();
    g.events.length = 0;
  }
  assert.equal(g.over.reason, 'Farm captured');
  assert.ok(g.log.some(e => e.type === 'breach'));
  assert.ok(g.log.some(e => e.type === 'flame'));
}
console.log('Specialists: mines, breaches, flame and burn injuries, and Farm capture passed.');
