// Vehicle movement, the tank's automatic guns and the Humvee's ordered grenade fire.
import { clamp, dist, normAngle, turnToward } from '../util.js';
import { F } from '../world/terrain.js';
import { MC, vehicleNavClass } from './nav.js';
import { W, TANK, VEHICLES, UNITS, RULES, OK, STANCE_H, WADI_CANE } from './data.js';
import { rangeFactor, tankCoax, tankCannon, technicalMachineGun, fireShell } from './combat.js';
import { battleLOS } from './vehicle-cover.js';

const DUEL_GRACE = 3;      // seconds a tank halted to fight an enemy tank waits after losing sight of him before it drives on

export function vehicleFireError(u) {
  if (u.kind === 'apc') return 'the APC is unarmed';
  if (u.crew && u.crew.gunner.state !== OK) return 'the gunner is out of action';
  return null;
}

export function vehicleOrder(g, u, ord, refuse) {
  if (ord.type === 'fire') {
    const why = vehicleFireError(u);
    if (why) return refuse(why);
  }
  const goes = (ord.type === 'move' || ord.type === 'sneak' || ord.type === 'rush' || ord.type === 'defend') && dist(u.x, u.y, ord.x, ord.y) > 8;   // told to go where it already is: it stays
  if (goes) {
    if (u.immob) return refuse('immobilised: cannot move');
    const path = g.nav.find(vehicleNavClass(u.kind), u.x, u.y, ord.x, ord.y, g.routeOpts(u.side, ord.type, u.kind));
    if (!path || path.length < 2) return refuse(u.kind === 'tank' ? 'no way there for a tank' : 'no way there for a wheeled vehicle');
    const end = path[path.length - 1]; ord.x = end[0]; ord.y = end[1];
    u.path = path; u.pathI = 1;
  } else { u.path = null; if (ord.type !== 'fire') { ord.x = u.x; ord.y = u.y; } }
  if (goes || ord.type === 'defend' || ord.type === 'fire') u.heldFacing = null;
  u.order = ord; u.refused = null; u.volley = null;
  return { ok: true };
}

function crush(g, u) {
  const T = g.T, ca = Math.cos(u.dir), sa = Math.sin(u.dir);
  for (const lat of [-1.3, 0, 1.3]) {
    const x = u.x + ca * 3.4 - sa * lat, y = u.y + sa * 3.4 + ca * lat, k = T.idx(x, y), fl = T.flags[k];
    if ((fl & F.ROCK) || !(fl & (F.HEDGE | F.WALL))) continue;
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

function pickTarget(g, u, w = W.cannon) {
  const T = g.T, t = g.t, ez = T.groundAt(u.x, u.y) + (u.crew ? VEHICLES[u.kind].height : 2.1);
  if (w.vsVeh) for (const tk of g.vehicles) {
    if (tk.side === u.side || !tk.alive || tk.visT <= t) continue;
    const d = dist(u.x, u.y, tk.x, tk.y), b = T.groundAt(tk.x, tk.y);
    if (d <= w.range && battleLOS(g, u.x, u.y, ez, tk.x, tk.y, b, b + VEHICLES[tk.kind].height, 3, 3, u, tk).frac > 0.3) return { tank: tk };
  }
  const o = u.order;
  if (o.type === 'fire' && g.t <= o.until) return { x: o.fx, y: o.fy, point: true };
  const cands = [];
  for (const e of g.men) {
    if (e.side === u.side || e.state !== OK || e.visT <= t || e.unit.carrierUid != null) continue;
    const d = dist(u.x, u.y, e.x, e.y); if (d > w.range) continue;
    cands.push([rangeFactor(w, d) * (e.inB ? 1.3 : 1) * (e.unit.kind === 'rocket' ? 1.8 : 1) * (u.target && u.target.man === e ? 1.3 : 1), e]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < Math.min(3, cands.length); k++) {
    const e = cands[k][1], b = T.groundAt(e.x, e.y);
    if (battleLOS(g, u.x, u.y, ez, e.x, e.y, b, b + (e.inB ? 1.6 : STANCE_H[e.stance]), 3, e.inB ? 3.2 : 1.2, u).frac > 0.1) return { man: e };
  }
  return null;
}

function stepTechnical(g, u, spec, dt) {
  for (const member of Object.values(u.crew)) member.supp = Math.max(0, member.supp - RULES.supp.decay * dt);
  u.cdMain = Math.max(0, u.cdMain - dt);
  if (u.order.type === 'fire' && g.t > u.order.until) u.order.type = 'hold';
  if (u.crew.gunner.state !== OK || u.crew.gunner.supp >= RULES.supp.pinned || u.moving || u.wadiExit) {
    u.target = null; u.pickT = 0;
    return;
  }
  const w = W[spec.weapon];
  if ((u.pickT = (u.pickT || 0) - dt) <= 0) {
    u.pickT = 0.7;
    const target = pickTarget(g, u, w), previous = u.target;
    if (target && (target.man !== previous?.man || target.x !== previous?.x || target.y !== previous?.y)) u.aimT = w.aim;
    u.target = target;
  }
  const target = u.target;
  if (!target) { u.tdir = turnToward(u.tdir, u.dir, spec.turret * dt); return; }
  const man = target.man;
  if (man && (man.state !== OK || man.visT <= g.t || man.unit.carrierUid != null)) { u.target = null; u.pickT = 0; return; }
  const dx = (man?.x ?? target.x) - u.x, dy = (man?.y ?? target.y) - u.y;
  const d = Math.hypot(dx, dy), angle = Math.atan2(dy, dx);
  u.tdir = turnToward(u.tdir, angle, spec.turret * dt);
  if (d > w.range || Math.abs(normAngle(angle - u.tdir)) > 0.2) return;
  if (u.aimT > 0) { u.aimT -= dt; return; }
  if (u.cdMain <= 0 && technicalMachineGun(g, u, w, target, d)) u.cdMain = w.rate;
}

function drive(g, u, spec, dt, duel = false) {
  const T = g.T, o = u.order;
  let want = 0;
  if (u.path && !u.immob && !duel) {
    const p = u.path[u.pathI], d = dist(u.x, u.y, p[0], p[1]), last = u.pathI === u.path.length - 1;
    if (d < (last ? 1.5 : 3)) {
      if (++u.pathI >= u.path.length) { u.path = null; if (o.type === 'move' || o.type === 'rush' || o.type === 'sneak') { o.type = 'hold'; o.done = true; } }
    } else {
      const a = Math.atan2(p[1] - u.y, p[0] - u.x), err = Math.abs(normAngle(a - u.dir));
      u.dir = turnToward(u.dir, a, spec.turn * dt);
      const flags = T.flagsAt(u.x, u.y);
      const growth = flags & F.CANE ? WADI_CANE.wheelSpeed : 1 - T.vegAt(u.x, u.y) * 0.5;
      const vmax = (flags & F.ROAD ? spec.road : spec.cross) * growth * (o.type === 'rush' ? 1 : o.type === 'sneak' ? 0.4 : 0.75);
      want = vmax * clamp(1 - err / 0.9, 0, 1);
      if (last) want = Math.min(want, 0.8 + d * 0.5);
      else if (u.kind !== 'tank') want = Math.min(want, 1.4 + d * 0.95);
    }
  } else if (u.immob) u.path = null;
  u.speed += clamp(want - u.speed, -spec.accel * 2.5 * dt, spec.accel * dt);
  if (u.speed > 0.02) {
    const oldX = u.x, oldY = u.y;
    const x = u.x + Math.cos(u.dir) * u.speed * dt, y = u.y + Math.sin(u.dir) * u.speed * dt;
    const flags = T.flagsAt(x, y);
    if (u.kind === 'tank' && !(flags & (F.WATER | F.FOOT_ONLY | F.ROCK | F.WIRE))) { u.x = x; u.y = y; crush(g, u); }
    else if (u.kind !== 'tank' && T.inBounds(x, y) && g.nav.passable(MC.WHEEL, x, y) && !(flags & (F.WRECK | F.HEDGE | F.WALL | F.BUILDING | F.PREPARED | F.ROCK))) {
      u.x = x; u.y = y;
    } else {
      u.speed = 0;
      if (u.path && want > 0) {
        const result = vehicleOrder(g, u, { ...o }, why => ({ ok: false, why }));
        if (!result.ok) {
          u.path = null; o.type = 'hold';
          g.say(u.side, 'refuse', `${u.id}: path blocked`, u.x, u.y);
        }
      }
    }
    if (g.map.scenery?.wadi && (u.x !== oldX || u.y !== oldY)) T.flattenCane(u.x, u.y, WADI_CANE.crushRadius);
  }
  u.moving = u.speed > 0.3;
}

function stepTank(g, u, dt) {
  const o = u.order;
  if (o.type === 'fire' && g.t > o.until) { o.type = 'hold'; o.fx = o.fy = null; }
  const threat = u.target?.tank;
  if (threat?.alive && o.type !== 'rush') {
    if (u.path && !u.immob && g.t - u.duelT > 30) g.say(u.side, 'tankhalt', `${u.cmdr}'s tank has halted to fight the enemy ${UNITS[threat.kind].short.toLowerCase()}`, u.x, u.y);
    u.duelT = g.t;
  }
  const duel = g.t - u.duelT < DUEL_GRACE;
  drive(g, u, TANK, dt, duel);
  if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - dt * 3);
  // Halted (at the end of its way, or stopped on it to fight), the hull turns to put its thick front where it is
  // needed: toward an enemy tank its side can see; else the way its order faces (a defend order's facing, the place
  // a fire order shells). Left as it stopped, it stood as
  // its last few metres of road pointed it, and took the enemy's shells in the side and rear. A tank that has lost
  // a track cannot turn.
  if ((!u.path || duel) && !u.immob && u.speed < 0.3) {
    const tk = g.units.find(e => e.side !== u.side && e.kind === 'tank' && e.alive && e.visT > g.t);
    const to = tk || (o.fx !== null && o.fx !== undefined ? { x: o.fx, y: o.fy } : null);
    const facing = u.heldFacing ?? (to && dist(u.x, u.y, to.x, to.y) > 5 ? Math.atan2(to.y - u.y, to.x - u.x) : null);
    if (facing != null) u.dir = turnToward(u.dir, facing, TANK.turn * dt);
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
  if ((tg.tank && !tg.tank.alive) || (tg.man && (tg.man.state !== OK || tg.man.visT <= g.t || tg.man.unit.carrierUid != null))) { u.target = null; u.pickT = 0; return; }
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

export function grenadeVolleyPlan(g, u, kind, x, y) {
  if (g.over || !u.alive || u.kind !== 'humvee') return { ok: false, why: 'select an operational Humvee' };
  if (!Number.isFinite(x) || !Number.isFinite(y) || !g.T.inBounds(x, y)) return { ok: false, why: 'choose a target on the map' };
  const rounds = kind === 'he' ? Math.min(RULES.mk19.heBurst, u.he) : Math.min(1, u.smk);
  if (!rounds) return { ok: false, why: kind === 'he' ? 'no HE rounds left' : 'no smoke rounds left' };
  const d = dist(u.x, u.y, x, y), w = W.mk19, range = d >= w.min && d <= w.range;
  const result = { x, y, rounds, scatter: RULES.mk19.scatter[0] + d * RULES.mk19.scatter[1], range };
  if (!range) return { ...result, ok: false, why: `MK19 range is ${w.min}–${w.range} m` };
  const T = g.T, base = T.groundAt(x, y), eye = T.groundAt(u.x, u.y) + VEHICLES.humvee.height;
  const vehicles = g.vehicles.filter(v => v.side === u.side || v.visT > g.t);
  const target = vehicles.find(v => v.side !== u.side && v.alive && dist(v.x, v.y, x, y) < 2.5);
  const L = battleLOS({ T, vehicles }, u.x, u.y, eye, x, y, base, base + 2.5, 2.4, 2, u, target);
  if (L.frac <= 0) {
    const bld = T.bldAt(x, y), k = L.blockD / d;
    const hitsTargetWall = bld >= 0 && k > 0 && T.bldAt(u.x + (x - u.x) * k, u.y + (y - u.y) * k) === bld;
    if (!hitsTargetWall) return { ...result, ok: false, why: 'no line of fire to the target' };
  }
  return { ...result, ok: true };
}

export function grenadeVolleyOrder(g, u, kind, x, y) {
  const plan = grenadeVolleyPlan(g, u, kind, x, y);
  if (!plan.ok) return plan;
  u.path = null; u.refused = null; u.aimT = W.mk19.aim;
  u.volley = { kind, x, y, left: plan.rounds };
  u.order = { type: kind === 'he' ? 'fire' : 'smoke', x: u.x, y: u.y, fx: x, fy: y, ambush: false, t: g.t };
  return { ok: true };
}

function stopVolley(u) {
  u.volley = null; u.order.type = 'hold'; u.order.fx = u.order.fy = null;
}

export function stepVehicle(g, u, dt) {
  if (u.kind === 'tank') { stepTank(g, u, dt); return; }
  const spec = VEHICLES[u.kind];
  drive(g, u, spec, dt);
  if (!u.path && !u.immob && u.speed <= 0.02 && u.heldFacing != null) u.dir = turnToward(u.dir, u.heldFacing, spec.turn * dt);
  if (u.crew) { stepTechnical(g, u, spec, dt); return; }
  if (u.kind !== 'humvee') return;
  u.cdMain = Math.max(0, u.cdMain - dt);
  if (!u.volley) { u.tdir = turnToward(u.tdir, u.dir, spec.turret * dt); return; }
  const v = u.volley, a = Math.atan2(v.y - u.y, v.x - u.x);
  u.tdir = turnToward(u.tdir, a, spec.turret * dt);
  if (u.moving || Math.abs(normAngle(a - u.tdir)) > 0.09) return;
  u.aimT -= dt;
  if (u.aimT > 0 || u.cdMain > 0) return;
  const p = grenadeVolleyPlan(g, u, v.kind, v.x, v.y);
  if (!p.ok) {
    u.refused = { why: p.why, t: g.t, type: u.order.type };
    g.say(u.side, 'refuse', `${u.id}: ${p.why}`, u.x, u.y);
    stopVolley(u); return;
  }
  const x = u.x - 0.48 * Math.cos(u.dir) + 1.13 * Math.cos(a);
  const y = u.y - 0.48 * Math.sin(u.dir) + 1.13 * Math.sin(a);
  const tx = clamp(v.x + g.rng.gauss() * p.scatter, 1, g.map.w - 1);
  const ty = clamp(v.y + g.rng.gauss() * p.scatter, 1, g.map.h - 1);
  fireShell(g, { w: v.kind === 'he' ? 'mk19' : 'mk19Smoke', side: u.side, by: u, x, y, tx, ty });
  if (v.kind === 'he') u.he--; else u.smk--;
  u.firedAt = u.firedT = g.t; u.cdMain = W.mk19.rate;
  if (--v.left === 0) stopVolley(u);
}
