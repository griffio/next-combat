// The tank: one per side. It follows a path on the tracked nav grid, flattens hedges, walls and small trees, halts
// on its way to fight an enemy tank it can see, turns its hull to its enemy or its order's facing when it halts, lays its turret on the best target it can see, and fires the gun (armour-piercing effect on the other tank, high explosive on
// everything else) and the coaxial machine gun.
import { clamp, dist, normAngle, turnToward } from '../util.js';
import { F } from '../world/terrain.js';
import { MC } from './nav.js';
import { W, TANK, OK, STANCE_H } from './data.js';
import { rangeFactor, tankCoax, tankCannon } from './combat.js';

const DUEL_GRACE = 3;      // seconds a tank halted to fight an enemy tank waits after losing sight of him before it drives on

export function tankOrder(g, u, ord, refuse) {
  const goes = (ord.type === 'move' || ord.type === 'sneak' || ord.type === 'rush' || ord.type === 'defend') && dist(u.x, u.y, ord.x, ord.y) > 8;   // told to go where it already is: it stays
  if (goes) {
    if (u.immob) return refuse('immobilised: cannot move');
    const path = g.nav.find(MC.TRACK, u.x, u.y, ord.x, ord.y, g.routeOpts(u.side, ord.type));
    if (!path || path.length < 2) return refuse('no way there for a tank');
    const end = path[path.length - 1]; ord.x = end[0]; ord.y = end[1];
    u.path = path; u.pathI = 1;
  } else { u.path = null; if (ord.type !== 'fire') { ord.x = u.x; ord.y = u.y; } }
  u.order = ord; u.refused = null;
  return { ok: true };
}

function crush(g, u) {
  const T = g.T, ca = Math.cos(u.dir), sa = Math.sin(u.dir);
  for (const lat of [-1.3, 0, 1.3]) {
    const x = u.x + ca * 3.4 - sa * lat, y = u.y + sa * 3.4 + ca * lat, k = T.idx(x, y), fl = T.flags[k];
    if (!(fl & (F.HEDGE | F.WALL))) continue;
    T.rubble[k] = Math.max(T.rubble[k], fl & F.WALL ? 0.8 : 0.3);
    T.flags[k] &= ~(F.HEDGE | F.WALL); T.obj[k] = fl & F.WALL ? 0.2 : 0.05; T.veg[k] = 0;
    const cx = k % T.nx, cy = (k / T.nx) | 0; T.markDirty(cx, cy, cx, cy);
    g.ev({ type: 'crush', x, y });
  }
  if ((g.tickN & 3) === 0) {
    let torn = false;
    for (const tr of g.map.trees) if (tr.state < 2 && dist(tr.x, tr.y, u.x + ca * 2.5, u.y + sa * 2.5) < 2.6) { tr.state = 2; torn = true; g.ev({ type: 'crush', x: tr.x, y: tr.y }); }
    if (torn) g.map.treesRev = (g.map.treesRev || 0) + 1;
  }
}

function pickTarget(g, u) {
  const T = g.T, w = W.cannon, t = g.t, ez = T.groundAt(u.x, u.y) + 2.1;
  const tk = g.units.find(e => e.side !== u.side && e.kind === 'tank' && e.alive && e.visT > t);
  if (tk) {
    const d = dist(u.x, u.y, tk.x, tk.y), b = T.groundAt(tk.x, tk.y);
    if (d <= w.range && T.los(u.x, u.y, ez, tk.x, tk.y, b, b + TANK.height, 3, 3).frac > 0.3) return { tank: tk };
  }
  const o = u.order;
  if (o.type === 'fire' && g.t <= o.until) return { x: o.fx, y: o.fy, point: true };
  const cands = [];
  for (const e of g.men) {
    if (e.side === u.side || e.state !== OK || e.visT <= t) continue;
    const d = dist(u.x, u.y, e.x, e.y); if (d > w.range) continue;
    cands.push([rangeFactor(w, d) * (e.inB ? 1.3 : 1) * (e.unit.kind === 'rocket' ? 1.8 : 1) * (u.target && u.target.man === e ? 1.3 : 1), e]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < Math.min(3, cands.length); k++) {
    const e = cands[k][1], b = T.groundAt(e.x, e.y);
    if (T.los(u.x, u.y, ez, e.x, e.y, b, b + (e.inB ? 1.6 : STANCE_H[e.stance]), 3, e.inB ? 3.2 : 1.2).frac > 0.1) return { man: e };
  }
  return null;
}

export function stepTank(g, u, dt) {
  const T = g.T, o = u.order;
  if (o.type === 'fire' && g.t > o.until) { o.type = 'hold'; o.fx = o.fy = null; }
  // On the way somewhere, a tank that has an enemy tank in its sights halts to fight him: standing it shoots twice
  // as well, and it can turn its front to him (below). Driving on, it showed him its side. It goes on when he is
  // destroyed or out of its sight for a few seconds. Not on a rush: that order means get there.
  if (u.target && u.target.tank && u.target.tank.alive && o.type !== 'rush') {
    if (u.path && !u.immob && g.t - u.duelT > 30) g.say(u.side, 'tankhalt', `${u.cmdr}'s tank has halted to fight the enemy tank`, u.x, u.y);
    u.duelT = g.t;
  }
  const duel = g.t - u.duelT < DUEL_GRACE;
  // drive
  let want = 0;
  if (u.path && !u.immob && !duel) {
    const p = u.path[u.pathI], d = dist(u.x, u.y, p[0], p[1]), last = u.pathI === u.path.length - 1;
    if (d < (last ? 1.5 : 3)) {
      if (++u.pathI >= u.path.length) { u.path = null; if (o.type === 'move' || o.type === 'rush' || o.type === 'sneak') { o.type = 'hold'; o.done = true; } }
    } else {
      const a = Math.atan2(p[1] - u.y, p[0] - u.x), err = Math.abs(normAngle(a - u.dir));
      u.dir = turnToward(u.dir, a, TANK.turn * dt);
      const vmax = ((T.flagsAt(u.x, u.y) & F.ROAD) ? TANK.road : TANK.cross) * (1 - T.vegAt(u.x, u.y) * 0.5) * (o.type === 'rush' ? 1 : o.type === 'sneak' ? 0.4 : 0.75);      // a tank told to sneak creeps
      want = vmax * clamp(1 - err / 0.9, 0, 1);
      if (last) want = Math.min(want, 0.8 + d * 0.5);
    }
  } else if (u.immob) u.path = null;
  u.speed += clamp(want - u.speed, -TANK.accel * 2.5 * dt, TANK.accel * dt);
  if (u.speed > 0.02) { u.x += Math.cos(u.dir) * u.speed * dt; u.y += Math.sin(u.dir) * u.speed * dt; crush(g, u); }
  u.moving = u.speed > 0.3;
  if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - dt * 3);
  // Halted (at the end of its way, or stopped on it to fight), the hull turns to put its thick front where it is
  // needed: toward an enemy tank its side can see; else the way its order faces (a defend order's facing, the place
  // a fire order shells). Left as it stopped, it stood as
  // its last few metres of road pointed it, and took the enemy's shells in the side and rear. A tank that has lost
  // a track cannot turn.
  if ((!u.path || duel) && !u.immob && u.speed < 0.3) {
    const tk = g.units.find(e => e.side !== u.side && e.kind === 'tank' && e.alive && e.visT > g.t);
    const to = tk || (o.fx !== null && o.fx !== undefined ? { x: o.fx, y: o.fy } : null);
    if (to && dist(u.x, u.y, to.x, to.y) > 5) u.dir = turnToward(u.dir, Math.atan2(to.y - u.y, to.x - u.x), TANK.turn * dt);
  }

  // lay and fire
  u.cdMain -= dt; u.cdCoax -= dt;
  if ((u.pickT = (u.pickT || 0) - dt) <= 0) {
    u.pickT = 0.7;
    const tg = pickTarget(g, u), same = tg && u.target && tg.tank === u.target.tank && tg.man === u.target.man && !!tg.point === !!u.target.point;
    if (tg && !same) u.aimT = W.cannon.aim;
    u.target = tg;
  }
  const tg = u.target;
  if (!tg) { u.tdir = turnToward(u.tdir, u.dir, TANK.turret * 0.5 * dt); return; }
  const tx = tg.tank ? tg.tank.x : tg.man ? tg.man.x : tg.x, ty = tg.tank ? tg.tank.y : tg.man ? tg.man.y : tg.y;
  if ((tg.tank && !tg.tank.alive) || (tg.man && (tg.man.state !== OK || tg.man.visT <= g.t))) { u.target = null; u.pickT = 0; return; }
  const d = dist(u.x, u.y, tx, ty), a = Math.atan2(ty - u.y, tx - u.x);
  u.tdir = turnToward(u.tdir, a, TANK.turret * dt);
  const off = Math.abs(normAngle(a - u.tdir));
  if (u.aimT > 0) { if (off < 0.3) u.aimT -= dt; return; }
  const w = W.cannon, shaky = (u.moving ? 0.45 : 1) * (g.t < u.shockT ? 0.7 : 1);
  if (off < 0.08 && u.cdMain <= 0 && d >= w.min && d <= w.range) {
    if (tg.tank) {
      const hit = g.rng() < w.acc * rangeFactor(w, d) * shaky * (tg.tank.moving ? 0.7 : 1), sc = hit ? 0 : 2 + d * 0.03;
      tankCannon(g, u, tx + g.rng.gauss() * sc, ty + g.rng.gauss() * sc, hit ? tg.tank : null);
    } else {
      const sc = (1 + d * 0.012) / shaky;
      tankCannon(g, u, tx + g.rng.gauss() * sc, ty + g.rng.gauss() * sc, null);
    }
    u.cdMain = w.rate * g.rng.range(0.9, 1.15);
  }
  if (tg.man && off < 0.2 && u.cdCoax <= 0 && d <= W.coax.range) {
    tankCoax(g, u, tg.man, d);
    u.cdCoax = W.coax.rate * g.rng.range(0.8, 1.2);
  }
}
