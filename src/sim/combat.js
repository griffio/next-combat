// Fire: who shoots at whom, what a round does, suppression, casualties, shells in flight, blasts, artillery, and
// what blasts do to buildings, hedges, trees and the tank. Hit maths is Tarawa's (range falloff x shooter x exposure).
import { ambushWaiting, mayEngage, springAmbush } from './fire-control.js';
import { firingPosture as topStance } from './sight.js';
import { grenadeScatter, smokeThrowPlan } from './smoke.js';
import { noteIncomingFire } from './incoming-fire.js';
import { clamp, dist, normAngle } from '../util.js';
import { battleLOS, distanceToHull, hullOcclusion } from './vehicle-cover.js';
import { F } from '../world/terrain.js';
import { mortarMission, watch, PLUME } from './mortar.js';
import { W, RULES, UNITS, VEHICLES, isVehicle, contactLabel, STANCE_H, STANCE_EYE, STANCE_EXPOSE, STANCE_AIM, STAND, CROUCH, PRONE, OK, DOWN, DEAD, WITHDRAWN, WADI_CANE, WRECK_FIRE } from './data.js';
import { dismountPlaces, releaseRifle } from './transport.js';

const S = RULES.supp, B = RULES.building, G = RULES.grenade;
const COMPASS = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
export const bearing = (ax, ay, bx, by) => COMPASS[((Math.round(Math.atan2(by - ay, bx - ax) / (Math.PI / 4)) % 8) + 8) % 8];

// full inside effective range falling to 55% at its edge, then away to nothing at maximum range
export function rangeFactor(w, d) { return d <= w.eff ? 1 - 0.45 * (d / w.eff) ** 2 : 0.55 * Math.max(0, 1 - (d - w.eff) / (w.range - w.eff)); }
const rifleFalloff = (w, d) => w === W.rifle && d > w.eff ? Math.max(0, (w.range - d) / (w.range - w.eff)) : 1;

// line from a man (at a stance) to a target man; a garrison looks out of, and is seen at, its windows
function smallArmsLOS(g, m, e, stance) {
  const T = g.T, eb = T.groundAt(e.x, e.y);
  if (e.crew) return battleLOS(g, m.x, m.y, T.groundAt(m.x, m.y) + (m.inB ? 1.5 : STANCE_EYE[stance]),
    e.x, e.y, eb, eb + VEHICLES[e.kind].height, m.inB ? B.ignore : 1.2, 3, null, e);
  return battleLOS(g, m.x, m.y, T.groundAt(m.x, m.y) + (m.inB ? 1.5 : STANCE_EYE[stance]), e.x, e.y, eb, eb + (e.inB ? 1.6 : STANCE_H[e.stance]), m.inB ? B.ignore : 1.2, e.inB ? B.ignore : 1.2);
}
// how much of a target a bullet can find, given the line to him
const exposure = (g, e, frac, conceal) => frac * (e.inB && e.unit.bld >= 0 ? B.cover[Math.min(1, g.buildings[e.unit.bld].state)] : STANCE_EXPOSE[e.stance]) * (e.moving ? 0.8 : 1) * Math.exp(-1.2 * conceal);

export function suppress(g, m, amount, fx, fy) {
  const u = m.unit;
  if (Math.abs(normAngle(Math.atan2(fy - m.y, fx - m.x) - u.facing)) > 1.75) amount *= S.flank;   // from the flank or behind
  amount *= UNITS[u.kind].suppTaken || 1;      // commandos are hard to pin
  noteIncomingFire(u, g.t, m.x, m.y, fx, fy, amount);
  m.supp = Math.min(100, m.supp + amount * (m.inB ? S.inBuilding : 1));
  for (const o of u.men) if (o !== m && o.state === OK && dist(o.x, o.y, m.x, m.y) < S.near) o.supp = Math.min(100, o.supp + amount * S.nearShare * (o.inB ? S.inBuilding : 1));
  if (m.supp >= S.pinned) springAmbush(g, u, 'suppression');
}

// A hit is a casualty: dead, or down and out of the fight. by: the unit that did it (or null); cause: for the log,
// as it follows "killed" or "wounded" ("by a shell burst").
export function casualty(g, m, lethal, by, cause) {
  if (m.state !== OK) return;
  const u = m.unit, M = RULES.morale;
  m.state = g.rng() < lethal ? DEAD : DOWN; m.target = null; m.moving = false; m.stance = PRONE; m.bodySeen = m.visT > g.t;
  u.hitAt = g.t; springAmbush(g, u, 'casualty');
  u.morale = Math.max(0, u.morale - ((m.state === DEAD ? M.killed : M.down) + (m.leader ? M.leader : 0)) * (UNITS[u.kind].moraleLoss || 1) * 4 / Math.max(4, u.men.length));      // a man lost from a big squad is a smaller share of it
  g.sides[m.side].lost++; if (by && by.side !== m.side) { g.sides[by.side].kills++; by.kills++; }      // by.kills: what the unit has hit, for its roster
  for (const o of g.units) if (o !== u && o.side === u.side && o.alive && !isVehicle(o.kind) && o.carrierUid == null && dist(o.x, o.y, m.x, m.y) < M.nearRadius) o.morale = Math.max(0, o.morale - M.nearLoss * (UNITS[o.kind].moraleLoss || 1));
  if (m.w !== 'rifle') { const o = u.men.find(x => x.state === OK && x.w === 'rifle'); if (o) { o.w = m.w; m.w = 'rifle'; o.cd = 4; o.target = null; o.pickT = 0; } }   // a team-mate takes up the launcher or the scoped rifle
  g.ev({ type: 'casualty', side: m.side, x: m.x, y: m.y, dead: m.state === DEAD });
  g.say(m.side, 'casualty', `${m.name} (${u.label}) ${m.state === DEAD ? 'killed' : 'wounded'} ${cause || (by ? 'by fire from the ' + bearing(m.x, m.y, by.x, by.y) : 'by enemy fire')}`, m.x, m.y);
}

// one burst of small-arms fire at a man. sx,sy: the muzzle; mod: the shooter's steadiness. Returns whether it hit.
function burst(g, w, side, by, sx, sy, tg, d, mod, frac, conceal) {
  if (tg.crew) return burstAtSoftVehicle(g, w, by, sx, sy, tg, d, mod, frac, conceal);
  const falloff = rifleFalloff(w, d);
  const pr = w.acc * RULES.hitScale * rangeFactor(w, d) * falloff * mod * exposure(g, tg, frac, conceal);
  const pressure = w.sup * (1 - (1 - frac) * 0.5) * falloff;
  let hit = false;
  for (let r = 0; r < w.burst; r++) {
    const h = !hit && g.rng() < pr * (r ? 0.55 : 1);
    if (h) hit = true;
    if (pressure > 0) suppress(g, tg, pressure * (h ? 1.4 : 1), sx, sy);
  }
  g.ev({ type: 'shot', w: w.name, side, x: sx, y: sy, tx: tg.x, ty: tg.y, n: w.burst, hit });
  if (hit) { if (w.fear) tg.unit.morale = Math.max(0, tg.unit.morale - w.fear * (UNITS[tg.unit.kind].moraleLoss || 1)); casualty(g, tg, w.lethal, by); }
  return hit;
}

function burstAtSoftVehicle(g, w, by, x, y, vehicle, distance, mod, visible, conceal) {
  const profile = w.softTarget, spec = VEHICLES[vehicle.kind];
  const quality = visible * Math.exp(-conceal) * rangeFactor(w, distance) * mod;
  const chance = clamp(profile.chance * quality, 0, 1);
  let hits = 0;
  for (let i = 0; i < w.burst; i++) if (g.rng() < chance) hits++;
  const pressure = w.sup * spec.crewPressure * quality;
  for (const member of Object.values(vehicle.crew)) if (member.state === OK) member.supp = Math.min(100, member.supp + pressure);
  g.ev({ type: 'shot', w: w.name, side: by.side, x, y, tx: vehicle.x, ty: vehicle.y, n: w.burst, hit: hits > 0 });
  if (!hits) return false;
  vehicle.hitAt = g.t;
  if (profile.hull) damageSoftHull(g, vehicle, profile.hull * hits, by);
  if (vehicle.alive && g.rng() < profile.crew) hitVehicleCrew(g, vehicle, w, by);
  return true;
}

function pickSoftVehicle(g, m, w, stance, infantryFound) {
  const u = m.unit, order = u.order;
  let best = null, score = 0.02;
  for (const vehicle of g.vehicles) {
    if (!vehicle.crew || !vehicle.alive || vehicle.side === m.side || vehicle.visT <= g.t) continue;
    const aimed = order.type === 'fire' && distanceToHull(vehicle, order.fx, order.fy) < S.near;
    if (infantryFound && !aimed && !w.softTarget.hull) continue;
    const d = dist(m.x, m.y, vehicle.x, vehicle.y);
    if (d > w.range || !mayEngage(u, vehicle.x, vehicle.y, m.x, m.y)) continue;
    const L = smallArmsLOS(g, m, vehicle, stance);
    const value = rangeFactor(w, d) * L.frac * Math.exp(-1.2 * L.conceal) * (aimed ? 2 : 1);
    if (value > score) { best = { vehicle, d }; score = value; }
  }
  return best;
}

function pickTarget(g, m) {
  const u = m.unit, w = W[m.w], t = g.t;
  const cands = [];
  for (const e of g.men) {
    if (e.side === m.side || e.state !== OK || e.visT <= t || e.unit.carrierUid != null) continue;
    const d = dist(m.x, m.y, e.x, e.y);
    if (d > w.range || !mayEngage(u, e.x, e.y, m.x, m.y)) continue;
    cands.push([rangeFactor(w, d) * (e === m.target ? 1.3 : 1) * (e.w !== 'rifle' ? 1.2 : 1), e, d]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  let best = null, bs = 0.02, bd = 0;
  const st = m.inB ? CROUCH : topStance(m);
  for (let k = 0; k < Math.min(3, cands.length); k++) {
    const [s, e, d] = cands[k], L = smallArmsLOS(g, m, e, st), v = s * L.frac * Math.exp(-1.2 * L.conceal);
    if (v > bs) { bs = v; best = e; bd = d; }
  }
  if (g.marineForce && w.softTarget) {
    const soft = pickSoftVehicle(g, m, w, st, best !== null);
    if (soft) { best = soft.vehicle; bd = soft.d; }
  }
  if (best && best !== m.target) m.aimT = w.aim * (0.5 + bd / w.range) * (1 + m.supp / 100);
  m.target = best;
}

function shoot(g, m, tg, d) {
  const u = m.unit, w = W[m.w];
  let L = null, st = CROUCH;
  if (m.inB) L = smallArmsLOS(g, m, tg, CROUCH);
  else for (st = m.moving ? STAND : PRONE; st >= topStance(m); st--) { L = smallArmsLOS(g, m, tg, st); if (L.frac > 0.15) break; }   // as low as still gives a line
  if (!L || L.frac <= 0.15) { m.cd = 0.5; m.pickT = 0; m.target = null; return; }
  if (!m.moving) { m.stance = Math.max(st, 0); m.upT = g.t; m.dir = Math.atan2(tg.y - m.y, tg.x - m.x); }
  const mod = STANCE_AIM[st] * (1 - m.supp / 130) * (m.moving ? 0.35 : 1) * (u.state === 'shaken' ? 0.85 : u.state === 'pinned' ? 0.7 : 1) * (UNITS[u.kind].accuracy ?? 1);
  burst(g, w, m.side, u, m.x, m.y, tg, d, mod, L.frac, L.conceal);
  m.firedT = g.t; u.firedAt = g.t; springAmbush(g, u, d <= RULES.ambushClose ? 'close' : 'target');
  m.cd = w.rate * (0.6 + 0.9 * d / w.range) * g.rng.range(0.8, 1.2) * (m.supp >= S.pinned ? 2.2 : 1);
  if (m.w === 'hmg' && u.fit < u.men.length) m.cd *= 1.7;
}

// ordered to fire on a place with nothing in sight there: rounds land about the point and keep heads down
function areaFire(g, m) {
  const u = m.unit, o = u.order, w = W[m.w], T = g.T;
  if (ambushWaiting(u) || o.type !== 'fire' || m.moving || m.w === 'sniper' || m.cd > 0) return;
  const d = dist(m.x, m.y, o.fx, o.fy);
  if (d > w.range || d < 6) return;
  const falloff = rifleFalloff(w, d);
  const st = m.inB ? CROUCH : Math.max(topStance(m), CROUCH), b = T.groundAt(o.fx, o.fy);      // kneeling, or flat if that is as high as he may rise
  const eye = T.groundAt(m.x, m.y) + (m.inB ? 1.5 : STANCE_EYE[st]);
  const L = battleLOS(g, m.x, m.y, eye, o.fx, o.fy, b, b + 1.6, m.inB ? B.ignore : 1.2, 1);
  if (L.frac <= 0 && (L.blockD < 0 || L.blockD < d - 14)) { m.cd = 1.5; return; }    // no line to the place or to the wall in front of it
  m.stance = st; m.upT = g.t; m.dir = Math.atan2(o.fy - m.y, o.fx - m.x);
  areaBurst(g, u, w, m.x, m.y, eye, o.fx, o.fy, d, falloff);
  m.firedT = g.t; u.firedAt = g.t;
  m.cd = w.rate * 1.3 * g.rng.range(0.8, 1.2);
  if (m.w === 'hmg' && u.fit < u.men.length) m.cd *= 1.7;
}

function areaBurst(g, u, w, x, y, eye, tx, ty, d, falloff) {
  const T = g.T;
  const s = 3 + d * 0.02;
  const accuracy = UNITS[u.kind].accuracy ?? 1;
  for (let r = 0; r < w.burst; r++) {
    const px = tx + g.rng.gauss() * s, py = ty + g.rng.gauss() * s;
    for (const e of g.men) {
      if (e.side === u.side || e.state !== OK || e.unit.carrierUid != null) continue;
      const dd = dist(px, py, e.x, e.y); if (dd > S.near) continue;
      let exposed = 1;
      if (g.vehicles?.length) {
        const ground = T.groundAt(e.x, e.y);
        exposed = hullOcclusion(T, g.vehicles, x, y, eye, e.x, e.y, ground, ground + (e.inB ? 1.6 : STANCE_H[e.stance]), u.crew ? u : null)?.frac ?? 1;
      }
      if (exposed <= 0) continue;
      if (falloff > 0) suppress(g, e, w.sup * (1 - dd / S.near) * 0.8 * exposed * falloff, x, y);
      if (dd < 1.2 && g.rng() < 0.06 * exposed * falloff * (e.inB ? B.cover[0] : STANCE_EXPOSE[e.stance]) * accuracy) casualty(g, e, w.lethal, u);
    }
  }
  g.ev({ type: 'shot', w: w.name, side: u.side, x, y, tx, ty, n: w.burst, hit: false });
}

// the man with the launcher: the enemy tank first, then a place he was ordered to hit, then a garrison in sight
function stepRocket(g, m, dt) {
  const u = m.unit, launcher = UNITS[u.kind].launcher ?? 'rocket', w = W[launcher], T = g.T;
  if (u.rockets <= 0) { m.w = 'rifle'; m.target = null; return; }
  if ((m.pickT -= dt) <= 0) {
    m.pickT = 0.8;
    const hold = ambushWaiting(u);
    let tg = null;
    if (w.vsVeh || w.softDamage) for (const tk of g.vehicles) {
      if (tk.side === m.side || !tk.alive || tk.visT <= g.t) continue;
      if (!w.vsVeh && !tk.crew) continue;
      const d = dist(m.x, m.y, tk.x, tk.y), b = T.groundAt(tk.x, tk.y);
      if (d >= w.min && d <= w.range && mayEngage(u, tk.x, tk.y, m.x, m.y) && T.los(m.x, m.y, T.groundAt(m.x, m.y) + 1.5, tk.x, tk.y, b, b + VEHICLES[tk.kind].height, m.inB ? B.ignore : 1.2, 3).frac > 0.3) { tg = { tank: tk }; break; }
    }
    if (!tg && !hold && u.order.type === 'fire') { const d = dist(m.x, m.y, u.order.fx, u.order.fy); if (d >= w.min && d <= w.range) tg = { x: u.order.fx, y: u.order.fy }; }
    if (!tg && u.rockets > 2 && !hold) {
      let bd = w.range;
      for (const e of g.men) if (e.side !== m.side && e.state === OK && e.inB && e.visT > g.t) { const d = dist(m.x, m.y, e.x, e.y); if (d >= w.min && d < bd) { bd = d; tg = { x: e.x, y: e.y }; } }
    }
    if (tg && !m.target) m.aimT = w.aim;
    m.target = tg;
  }
  const tg = m.target;
  if (!tg || m.moving) return;
  if (m.aimT > 0) { m.aimT -= dt; return; }
  if (m.cd > 0) return;
  const tx = tg.tank ? tg.tank.x : tg.x, ty = tg.tank ? tg.tank.y : tg.y, d = dist(m.x, m.y, tx, ty);
  const base = T.groundAt(tx, ty);
  if ((tg.tank && (!tg.tank.alive || tg.tank.visT <= g.t || d < w.min || d > w.range || T.los(m.x, m.y, T.groundAt(m.x, m.y) + 1.5, tx, ty, base, base + VEHICLES[tg.tank.kind].height, m.inB ? B.ignore : 1.2, 3).frac <= 0.3)) || !mayEngage(u, tx, ty, m.x, m.y)) { m.target = null; m.pickT = 0; return; }
  m.stance = CROUCH; m.upT = g.t; m.dir = Math.atan2(ty - m.y, tx - m.x);
  const p = w.acc * rangeFactor(w, d) * (1 - m.supp / 130) * (u.state === 'shaken' ? 0.85 : 1) * (tg.tank && Math.abs(tg.tank.speed) > 1 ? 0.7 : 1);
  const hit = g.rng() < p, sc = hit ? 0 : 2 + d * 0.05;
  fireShell(g, { w: launcher, side: m.side, by: u, x: m.x, y: m.y, tx: tx + g.rng.gauss() * sc, ty: ty + g.rng.gauss() * sc, hitUnit: hit && tg.tank ? tg.tank : null });
  springAmbush(g, u, d <= RULES.ambushClose ? 'close' : 'target');
  u.rockets--; m.firedT = g.t; u.firedAt = g.t; u.sprung = true; m.pickT = 0; m.target = null;
  m.cd = w.rate * (u.men.some(o => o !== m && o.state === OK) ? 1 : 2);      // with his mate gone he loads for himself: half the rate
}

export function stepCombat(g, dt, fwd) {
  const men = g.men, n = men.length;
  for (let i = 0; i < n; i++) {
    const m = men[fwd ? i : n - 1 - i];
    if (m.state !== OK) continue;
    const u = m.unit;
    if (m.supp > 0) m.supp = Math.max(0, m.supp - (S.decay + (m.inB || m.stance === PRONE ? S.decayCover : 0)) / (UNITS[u.kind].suppTaken || 1) * dt);
    if (m.cd > 0) m.cd -= dt;
    if (u.carrierUid != null || u.state === 'broken' || u.fireMode === 'hold' || u.mission || u.special || u.resite || (m.w === 'hmg' && (m.moving || u.moving)) || (m.moving && (u.order.type === 'rush' || u.fleeing || u.low))) { m.target = null; continue; }
    if (m.w === 'rocket') { stepRocket(g, m, dt); continue; }
    if ((m.pickT -= dt) <= 0) { m.pickT = 0.6; pickTarget(g, m); if (u.frags > 0 && tryFrag(g, m)) continue; }
    const tg = m.target;
    if (!tg) { areaFire(g, m); continue; }
    const d = dist(m.x, m.y, tg.x, tg.y), w = W[m.w];
    const unavailable = tg.crew ? !tg.alive : tg.state !== OK || tg.unit.carrierUid != null;
    if (unavailable || tg.visT <= g.t || d > w.range || !mayEngage(u, tg.x, tg.y, m.x, m.y)) { m.target = null; continue; }
    if (m.moving && d > 60) continue;        // men on the move only snap-shoot close in
    if (m.aimT > 0) { m.aimT -= dt; continue; }
    if (m.cd <= 0) shoot(g, m, tg, d);
  }
}

// ---- grenades (the rifle teams) ---------------------------------------------------------------------------------
// One grenade in the air: lobbed, so it clears a hedge or a wall. kind: 'frag' | 'smoke'. It lands a little off.
function throwGrenade(g, m, kind, tx, ty) {
  const sc = grenadeScatter(dist(m.x, m.y, tx, ty));
  tx = clamp(tx + g.rng.gauss() * sc, 1, g.map.w - 1); ty = clamp(ty + g.rng.gauss() * sc, 1, g.map.h - 1);
  const dir = Math.atan2(ty - m.y, tx - m.x);
  g.shells.push({ w: kind, side: m.side, by: m.unit, x: m.x, y: m.y, sx: m.x, sy: m.y, tx, ty, d: Math.max(0.5, dist(m.x, m.y, tx, ty)), go: 0, speed: W[kind].proj, dir, lob: true });
  if (!m.moving) { m.stance = Math.min(m.stance, CROUCH); m.upT = g.t; m.dir = dir; }      // up on a knee to throw
  m.cd = Math.max(m.cd, 1.2); m.grenT = g.t + G.cooldown; m.unit.grenT = g.t + G.teamGap;
  if (kind === 'frag') { m.firedT = g.t; m.unit.firedAt = g.t; }
  g.ev({ type: 'throw', kind, side: m.side, x: m.x, y: m.y, tx, ty, speed: W[kind].proj });
}
// A rifleman throws a frag, without being told to, at an enemy in reach who is worth one: bullets do little to a man
// in a building or flat on the ground, a bunch is a better target than one man, and close in anything goes.
function tryFrag(g, m) {
  const u = m.unit, t = g.t;
  if (t < u.grenT || t < (m.grenT || 0) || m.supp >= S.pinned || ambushWaiting(u)) return false;
  let best = null, bs = 0.55;
  for (const e of g.men) {
    if (e.side === m.side || e.state !== OK || e.visT <= t || e.unit.carrierUid != null) continue;
    const d = dist(m.x, m.y, e.x, e.y);
    if (d < G.min || d > G.range) continue;
    let near = 0; for (const o of e.unit.men) if (o !== e && o.state === OK && dist(o.x, o.y, e.x, e.y) < 4.5) near++;
    const v = (e.inB ? 1 : 0) + (e.stance === PRONE ? 0.6 : 0) + 0.45 * near + (d < 16 ? 0.6 : 0);
    if (v > bs) { bs = v; best = e; }
  }
  if (!best) return false;
  for (const f of g.men) if (f.side === m.side && f.state === OK && f.unit.carrierUid == null && dist(f.x, f.y, best.x, best.y) < G.safe) return false;      // our own men too close to it
  const T = g.T, eb = T.groundAt(best.x, best.y);
  // the arc clears three metres: a hedge or a wall is no bar, a house in the way is
  if (T.los(m.x, m.y, T.groundAt(m.x, m.y) + 1.6, best.x, best.y, eb, eb + 3, m.inB ? B.ignore : 1.2, best.inB ? B.ignore : 1.2).frac < 0.3) return false;
  throwGrenade(g, m, 'frag', best.x, best.y);
  u.frags--; springAmbush(g, u, 'target');
  return true;
}
// The smoke order: the man nearest the place throws one that way, as far as he can if it is out of reach. The team
// keeps the order it has. Pinned teams can still do it: that is when it is needed.
export function throwSmoke(g, side, id, x, y) {
  const u = g.unit(side, id);
  if (!u || !u.alive) return { ok: false, why: 'no such unit' };
  if (u.kind === 'mortar') return u.state === 'broken' ? { ok: false, why: 'broken: takes no orders until it rallies' } : mortarMission(g, u, 'smoke', x, y);      // its smoke goes by tube
  const plan = smokeThrowPlan(g, u, x, y);
  if (!plan.ok) return plan;
  throwGrenade(g, plan.m, 'smoke', plan.x, plan.y);
  u.smokes--;
  return { ok: true, aim: { x: plan.x, y: plan.y, clipped: plan.clipped, readyIn: plan.readyIn } };
}
// R: the radius the cloud grows to; life: seconds it lasts (a mortar's smoke round makes a bigger, longer cloud)
export function addSmoke(g, x, y, R = G.smokeR, life = G.smokeLife) { g.smokes.push({ x, y, r: 1.5, R, k: G.smokeK, t0: g.t, until: g.t + life }); g.ev({ type: 'smoke', x, y, r: R }); }
// each cloud billows out, drifts on the wind and thins away at the end
export function stepSmoke(g, dt) {
  for (let i = g.smokes.length - 1; i >= 0; i--) {
    const s = g.smokes[i], left = s.until - g.t, k = Math.min(1, (g.t - s.t0) / G.smokeGrow);
    if (left <= 0) { g.smokes.splice(i, 1); continue; }
    s.r = 1.5 + (s.R - 1.5) * k * (2 - k);
    s.k = G.smokeK * Math.min(1, left / G.smokeFade);
    s.x += G.wind[0] * dt; s.y += G.wind[1] * dt;
  }
}

// ---- the tank's guns (called from vehicles.js) -----------------------------------------------------------------
export function tankCoax(g, u, tg, d) {
  const T = g.T, eb = T.groundAt(tg.x, tg.y);
  const L = battleLOS(g, u.x, u.y, T.groundAt(u.x, u.y) + 2.1, tg.x, tg.y, eb, eb + (tg.inB ? 1.6 : STANCE_H[tg.stance]), 2.5, tg.inB ? B.ignore : 1.2, u);
  if (L.frac <= 0.1) return false;
  burst(g, W.coax, u.side, u, u.x + Math.cos(u.tdir) * 2.5, u.y + Math.sin(u.tdir) * 2.5, tg, d, (Math.abs(u.speed) > 0.5 ? 0.5 : 1) * (g.t < u.shockT ? 0.7 : 1), L.frac, L.conceal);
  u.firedT = g.t; u.firedAt = g.t;
  return true;
}

export function technicalMachineGun(g, u, w, target, distance) {
  const spec = VEHICLES[u.kind], man = target.man;
  const tx = man ? man.x : target.x, ty = man ? man.y : target.y;
  const base = g.T.groundAt(tx, ty), eye = g.T.groundAt(u.x, u.y) + spec.height;
  const height = man && !man.inB ? STANCE_H[man.stance] : STANCE_H[CROUCH];
  const L = battleLOS(g, u.x, u.y, eye, tx, ty, base, base + height, 3, man?.inB ? B.ignore : 1.2, u);
  if (L.frac <= 0.1) return false;
  const x = u.x + Math.cos(u.tdir) * spec.hullLength / 2, y = u.y + Math.sin(u.tdir) * spec.hullLength / 2;
  if (man) burst(g, w, u.side, u, x, y, man, distance, 1 - u.crew.gunner.supp / 130, L.frac, L.conceal);
  else areaBurst(g, u, w, x, y, eye, tx, ty, distance, rangeFactor(w, distance) * L.frac * (1 - u.crew.gunner.supp / 130));
  u.firedT = u.firedAt = g.t;
  return true;
}
// tx,ty: where it is laid; hitUnit: the tank it will strike, when the roll was a hit
export function tankCannon(g, u, tx, ty, hitUnit) {
  const mx = u.x + Math.cos(u.tdir) * 5.5, my = u.y + Math.sin(u.tdir) * 5.5;
  fireShell(g, { w: 'cannon', side: u.side, by: u, x: mx, y: my, tx, ty, hitUnit });
  u.firedT = g.t; u.firedAt = g.t; u.recoil = 1;
}

// ---- shells ---------------------------------------------------------------------------------------------------
// A direct-fire round flies until it reaches its mark or the first thing in its way (a wall, a crest, a house).
export function fireShell(g, s) {
  const T = g.T, w = W[s.w], d = dist(s.x, s.y, s.tx, s.ty), b = T.groundAt(s.tx, s.ty);
  if (!s.hitUnit && d > 3) {
    const mk19 = w === W.mk19 || w === W.mk19Smoke;
    const L = mk19
      ? T.los(s.x, s.y, T.groundAt(s.x, s.y) + VEHICLES.humvee.height, s.tx, s.ty, b, b + 2.5, 2.4, 2)
      : T.los(s.x, s.y, T.groundAt(s.x, s.y) + (s.w === 'cannon' ? 2.1 : 1.3), s.tx, s.ty, b + 0.1, b + 1.3, 3.2, 1);
    if (L.frac <= 0 && L.blockD > 0) { const k = Math.min(1, (L.blockD + 1.2) / d); s.tx = s.x + (s.tx - s.x) * k; s.ty = s.y + (s.ty - s.y) * k; }
  }
  s.sx = s.x; s.sy = s.y; s.d = dist(s.x, s.y, s.tx, s.ty); s.go = 0; s.speed = w.proj; s.dir = Math.atan2(s.ty - s.y, s.tx - s.x);
  g.shells.push(s);
  g.ev({ type: 'launch', w: w.name, side: s.side, x: s.x, y: s.y, tx: s.tx, ty: s.ty });
}
export function stepShells(g, dt) {
  for (let i = g.shells.length - 1; i >= 0; i--) {
    const s = g.shells[i];
    s.go += s.speed * dt;
    if (s.go < s.d) { const k = s.go / s.d; s.x = s.sx + (s.tx - s.sx) * k; s.y = s.sy + (s.ty - s.sy) * k; continue; }
    g.shells.splice(i, 1);
    if (s.w === 'smoke') { addSmoke(g, s.tx, s.ty); continue; }
    const w = W[s.w], tk = s.hitUnit && s.hitUnit.alive ? s.hitUnit : null;
    if (w.smoke) { addSmoke(g, s.tx, s.ty, w.smoke.r, w.smoke.life); continue; }
    if (tk) { s.tx = tk.x; s.ty = tk.y; damageVehicle(g, tk, w, s.sx, s.sy, s.by, false); }
    explode(g, s.tx, s.ty, w, s.by, tk);
  }
}

// A blast at a point: casualties and suppression by distance and by what stands between, a crater, torn trees,
// damage to the building it lands on, and to a tank it lands on or beside. by: the unit that fired it, or null.
export function explode(g, x, y, w, by, struck = null, { excludeSide, cause = 'by a shell burst' } = {}) {
  const he = w.he, T = g.T, gz = T.groundAt(x, y) + 0.6, M = RULES.morale, bid = T.bldAt(x, y);
  g.ev({ type: 'explosion', x, y, r: he.r, power: he.power, w: w.name });
  for (const m of g.men) {
    if (m.state !== OK || m.side === excludeSide || m.unit.carrierUid != null) continue;
    const d = dist(x, y, m.x, m.y); if (d > he.r * 3) continue;
    const u = m.unit, inner = clamp(1 - d / he.r, 0, 1), sheltered = m.inB && u.bld !== bid;
    m.supp = Math.min(100, m.supp + (25 + 75 * inner) * clamp(1.5 - d / (he.r * 2), 0, 1) * (sheltered ? 0.5 : 1) * (UNITS[u.kind].suppTaken || 1));
    if (inner > 0.5) springAmbush(g, u, 'blast');
    if (inner <= 0) continue;
    const b = T.groundAt(m.x, m.y), L = T.los(x, y, gz, m.x, m.y, b, b + STANCE_H[m.stance], 0.5, m.inB ? B.ignore : 1.2);
    const pk = he.power * Math.pow(inner, 1.4) * (0.2 + 0.8 * L.frac) * (m.stance === PRONE ? 0.5 : 1) * (sheltered ? 0.4 : 1);
    u.morale = Math.max(0, u.morale - M.blast * inner * (UNITS[u.kind].moraleLoss || 1)); u.hitAt = Math.max(u.hitAt, g.t - 2);
    if (g.rng() < pk * 0.72) casualty(g, m, 0.58, by, cause);
  }
  if (w.pen || w.softDamage) for (const tk of g.vehicles) {
    if (!tk.alive || tk === struck || tk.side === excludeSide) continue;
    if (!w.pen && !tk.crew) continue;
    const d = dist(x, y, tk.x, tk.y);
    if (d < 3) damageVehicle(g, tk, w, x, y, by, true);
    else if (d < he.r * 0.6 && !tk.immob && g.rng() < 0.04 * he.power) {
      disableRunningGear(tk, x, y);
      if (tk.crew) bailOutPassengers(g, tk, by);
      const part = tk.kind === 'tank' ? 'track' : 'wheel';
      g.say(tk.side, 'tankhit', `${tk.cmdr}'s ${contactLabel(tk.kind)} lost a ${part} to a near miss: immobilised`, tk.x, tk.y);
      g.ev({ type: 'ricochet', uid: tk.uid, x: tk.x, y: tk.y, side: tk.side });
    }
  }
  const b = bid >= 0 ? g.buildings[bid] : g.buildingNear(x, y, 3);
  if (b && w.vsStruct) damageBuilding(g, b, w.vsStruct * (bid >= 0 ? 1 : 0.5), by);
  if (he.power >= 1.3 && bid < 0) T.addCrater(x, y, he.r * 0.3, he.power * 0.3);
  if (g.map.scenery?.wadi) T.flattenCane(x, y, he.r * WADI_CANE.blastShare);
  let torn = false;
  if (he.power >= 1.3) for (const tr of g.map.trees) {      // shells tear trees down; a grenade does not
    if (tr.state === 2) continue;
    const d = dist(x, y, tr.x, tr.y);
    if (d < he.r * 0.45) { tr.state = 2; torn = true; } else if (d < he.r && tr.state === 0 && g.rng() < 0.7) { tr.state = 1; torn = true; }
  }
  if (torn) g.map.treesRev = (g.map.treesRev || 0) + 1;
}

export function damageBuilding(g, b, dmg, by) {
  if (b.state === 2) return;
  b.hp -= dmg;
  for (const m of g.men) if (m.state === OK && m.inB && m.unit.bld === b.id) { m.supp = Math.min(100, m.supp + 30 * dmg); if (g.rng() < 0.1 * dmg) casualty(g, m, 0.5, by, 'by a hit on the building'); }
  if (b.hp <= 0) collapse(g, b, by);
  else if (b.hp <= b.hp0 / 2 && b.state === 0) { b.state = 1; g.ev({ type: 'bdamage', id: b.id, x: b.x, y: b.y }); }
}
// The building comes down: whoever was in it is lucky to walk out; what is left is a heap of rubble that gives low
// cover, no longer blocks sight, and that paths now cross.
function collapse(g, b, by) {
  const T = g.T;
  b.state = 2; b.hp = 0;
  for (const m of g.men) if (m.state === OK && m.inB && m.unit.bld === b.id) { if (g.rng() < 0.6) casualty(g, m, 0.58, by, 'in the collapse'); else m.supp = 100; }
  for (const u of g.units) if (u.bld === b.id) { u.bld = -1; u.settled = false; u.morale = Math.max(0, u.morale - 15); for (const m of u.men) m.inB = false; }
  T.stampRect(b.x, b.y, b.w + 5, b.h + 5, b.rot, (k) => { T.rubble[k] = Math.max(T.rubble[k], 0.5); });
  const mask = F.BUILDING | (b.solid ? F.ROCK : 0);
  T.stampRect(b.x, b.y, b.w, b.h, b.rot, (k) => { T.obj[k] = 0.4 + g.rng() * 1.0; T.flags[k] = (T.flags[k] & ~mask) | F.RUBBLE; T.rubble[k] = 1; T.bld[k] = -1; });
  g.ev({ type: 'collapse', id: b.id, x: b.x, y: b.y, w: b.w, h: b.h, rot: b.rot });
  g.say(-1, 'collapse', `${b.name || 'A building'} at ${g.nearestLandmark(b.x, b.y).name} collapsed`, b.x, b.y);
}

function disableRunningGear(tk, x, y) {
  if (tk.immob) return;
  const lateral = (y - tk.y) * Math.cos(tk.dir) - (x - tk.x) * Math.sin(tk.dir);
  tk.trackSide = lateral < 0 ? -1 : lateral > 0 ? 1 : tk.side ? -1 : 1;
  tk.immob = true;
}

// fx,fy: where the round came from, which decides the face it strikes; top: plunging fire meets the thin roof
export function damageVehicle(g, tk, w, fx, fy, by, top) {
  if (!tk.alive) return;
  if (tk.crew && w.softDamage) { damageSoftHull(g, tk, w.softDamage, by); return; }
  const spec = VEHICLES[tk.kind], name = contactLabel(tk.kind);
  const a = Math.abs(normAngle(Math.atan2(fy - tk.y, fx - tk.x) - tk.dir));
  const face = top || w.immobilises ? 2 : a < 0.8 ? 0 : a > 2.35 ? 2 : 1;
  const where = w.immobilises ? 'by an anti-tank mine' : `in the ${top ? 'top' : ['front', 'side', 'rear'][face]}`;
  tk.shockT = g.t + 5; tk.hitAt = g.t;
  if (w.pen * g.rng.range(0.8, 1.2) > spec.armor[face]) {
    tk.hp -= w.vsVeh * g.rng.range(0.7, 1.3);
    if (w.immobilises || g.rng() < 0.25) disableRunningGear(tk, fx, fy);
    if (w.immobilises) { tk.path = null; tk.speed = 0; tk.moving = false; }
    g.ev({ type: 'penetration', uid: tk.uid, x: tk.x, y: tk.y, side: tk.side });
    if (tk.hp <= 0) return destroyVehicle(g, tk, spec, by);
    if (tk.crew && tk.immob) bailOutPassengers(g, tk, by);
    g.say(tk.side, 'tankhit', `${tk.cmdr}'s ${name} hit ${where} and damaged` + (tk.immob ? ', immobilised' : ''), tk.x, tk.y);
  } else {
    g.ev({ type: 'ricochet', uid: tk.uid, x: tk.x, y: tk.y, side: tk.side });
    g.say(tk.side, 'tankhit', `${tk.cmdr}'s ${name} hit ${where}: no penetration`, tk.x, tk.y);
  }
}

function damageSoftHull(g, vehicle, damage, by) {
  vehicle.hp = Math.max(0, vehicle.hp - damage);
  vehicle.hitAt = g.t;
  g.ev({ type: 'penetration', uid: vehicle.uid, x: vehicle.x, y: vehicle.y, side: vehicle.side });
  if (!vehicle.hp) destroyVehicle(g, vehicle, VEHICLES[vehicle.kind], by);
}

function hitVehicleCrew(g, vehicle, weapon, by) {
  const fit = Object.entries(vehicle.crew).filter(([, member]) => member.state === OK);
  if (!fit.length) return;
  const [role, member] = fit[g.rng.int(0, fit.length - 1)];
  member.state = g.rng() < weapon.lethal ? DEAD : DOWN;
  g.say(vehicle.side, 'casualty', `${vehicle.label} ${role} ${member.state === DEAD ? 'killed' : 'wounded'}`, vehicle.x, vehicle.y);
  if (role === 'gunner') vehicle.target = null;
  if (fit.length === 1) return destroyVehicle(g, vehicle, VEHICLES[vehicle.kind], by);
  if (role === 'driver') {
    Object.assign(vehicle, { immob: true, path: null, speed: 0, moving: false });
    bailOutPassengers(g, vehicle, by);
  }
}

function bailOutPassengers(g, carrier, by) {
  if (carrier.passengerUid == null) return;
  const squad = g.units[carrier.passengerUid], fit = squad.men.filter(m => m.state === OK), places = dismountPlaces(g, carrier, fit.length);
  const risk = VEHICLES[carrier.kind].bailoutRisk ?? 0.45, name = contactLabel(carrier.kind);
  releaseRifle(g, carrier, squad, fit, places);
  fit.forEach((m, i) => {
    if (i >= places.length || g.rng() < risk) casualty(g, m, 0.55, by, `in the loss of their ${name}`);
    else { m.supp = 100; m.stance = PRONE; }
  });
  squad.fit = squad.men.filter(m => m.state === OK).length;
  if (!squad.fit) g.stepUnit(squad, 0);
  else {
    squad.state = 'pinned'; squad.pinned = true; squad.suppAvg = 100;
    g.say(squad.side, 'transport', `${squad.id} bailed out of ${carrier.id}`, squad.x, squad.y);
  }
}

function destroyVehicle(g, tk, spec, by) {
  Object.assign(tk, { alive: false, wreck: true, speed: 0, path: null, hp: 0, moving: false });
  if (tk.crew) {
    tk.target = null;
    for (const member of Object.values(tk.crew)) if (member.state === OK) member.state = DOWN;
  }
  bailOutPassengers(g, tk, by);
  stampWreck(g, tk, spec);
  g.fires.push({ kind: 'wreck', x: tk.x, y: tk.y, r: 3, start: g.t, until: g.t + WRECK_FIRE.duration });
  g.sides[tk.side].lost++; if (by && by.side !== tk.side) { g.sides[by.side].kills++; by.kills++; }
  for (const o of g.units) if (o.alive && !isVehicle(o.kind) && o.carrierUid == null) {
    if (o.side === tk.side) { if (dist(o.x, o.y, tk.x, tk.y) < 150) o.morale = Math.max(0, o.morale - 8); } else o.morale = Math.min(100, o.morale + 5);
  }
  g.ev({ type: 'tankdead', kind: tk.kind, uid: tk.uid, x: tk.x, y: tk.y, side: tk.side });
  g.say(-1, 'tankdead', `${g.sides[tk.side].name} ${contactLabel(tk.kind)} destroyed`, tk.x, tk.y);
}

function stampWreck(g, vehicle, spec) {
  const T = g.T;
  T.stampRect(vehicle.x, vehicle.y, spec.len, spec.wid, vehicle.dir, (k) => {
    T.obj[k] = vehicle.kind === 'tank' ? 1.7 : spec.coverHeight * 0.9;
    T.flags[k] |= F.WRECK;
  });
}

export function abandonTechnical(g, vehicle) {
  Object.assign(vehicle, { alive: false, wreck: true, speed: 0, path: null, hp: 0, moving: false, target: null });
  bailOutPassengers(g, vehicle, null);
  stampWreck(g, vehicle, VEHICLES.technical);
  for (const member of Object.values(vehicle.crew)) if (member.state === OK) member.state = WITHDRAWN;
}

// ---- artillery --------------------------------------------------------------------------------------------------
// Off-map guns: any point on the map, no line of sight needed, a wait and a wide scatter. That makes it speculative:
// it is aimed at where the enemy probably is.
// what a mission on a place would start with: whether one of ours sees it, whether it is registered, the aiming error
export function artilleryAim(g, side, x, y) {
  const A = RULES.arty, see = watch(g, side, x, y) === 'blind' ? 'blind' : 'observed', reg = g.sides[side].arty.reg.find(r => dist(r.x, r.y, x, y) < A.reg[0]);
  return { see, registered: !!reg, sigma: reg ? A.reg[1] + A.reg[2] * dist(reg.x, reg.y, x, y) : A.aim[see], delay: reg ? A.regDelay : A.delay };
}
export function callArtillery(g, side, x, y) {
  const s = g.sides[side], A = RULES.arty;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, why: 'no target' };
  if (s.arty.left <= 0) return { ok: false, why: 'no fire missions left' };
  if (g.t < s.arty.readyAt) return { ok: false, why: `battery busy for another ${Math.ceil(s.arty.readyAt - g.t)} s` };
  x = clamp(x, 0, g.map.w); y = clamp(y, 0, g.map.h);
  s.arty.left--; s.arty.readyAt = g.t + A.cooldown;
  const { see, registered, sigma, delay } = artilleryAim(g, side, x, y), land = g.t + delay;
  g.missions.push({ side, x, y, t0: g.t, land, next: land, left: A.shells, ranging: 0, see, registered, sigma, bx: g.rng.gauss() * sigma, by: g.rng.gauss() * sigma,
    state: sigma <= A.ranged ? 'ffe' : see === 'blind' ? 'blind' : 'ranging', shells: [], told: false });
  g.ev({ type: 'artycall', side, x, y });
  g.say(side, 'arty', `Fire mission called on ${g.nearestLandmark(x, y).name}: ${registered ? 'registered, ' : see === 'blind' ? 'unobserved, ' : ''}first shell in ${delay} s`, x, y);
  return { ok: true, lands: delay, see };
}
export function stepArtillery(g, dt) {
  const A = RULES.arty;
  for (let i = g.missions.length - 1; i >= 0; i--) {
    const ms = g.missions[i];
    // the next shell on its way down, in the air in time for its whistle; ranging, one at a time
    while (ms.left > 0 && g.t >= ms.next - A.warn) {
      ms.shells.push({ t: ms.next, ranging: ms.state === 'ranging', warned: false,
        x: clamp(ms.x + ms.bx + g.rng.gauss() * A.disp, 1, g.map.w - 1), y: clamp(ms.y + ms.by + g.rng.gauss() * A.disp, 1, g.map.h - 1) });
      ms.left--;
      ms.next = ms.state === 'ranging' ? Infinity : ms.next + A.gap * g.rng.range(0.7, 1.3);      // a ranging shell is watched down before anything follows it
    }
    for (let k = ms.shells.length - 1; k >= 0; k--) {
      const sh = ms.shells[k];
      if (!sh.warned && g.t >= sh.t - A.warn) {       // the whistle: everyone near goes flat
        sh.warned = true; g.ev({ type: 'incoming', x: sh.x, y: sh.y });
        for (const m of g.men) if (m.state === OK && m.unit.carrierUid == null && !m.inB && dist(m.x, m.y, sh.x, sh.y) < A.duck) { m.supp = Math.max(m.supp, S.pinned + 6); if (!m.moving) m.stance = PRONE; }
      }
      if (g.t < sh.t) continue;
      ms.shells.splice(k, 1);
      if (!ms.told) { ms.told = true; g.say(-1, 'shelling', `Artillery falling on ${g.nearestLandmark(ms.x, ms.y).name}`, ms.x, ms.y); }
      explode(g, sh.x, sh.y, W.shell, null);
      if (!sh.ranging || ms.state !== 'ranging') continue;
      // a ranging shell that one of ours saw fall is corrected onto the target; once the error is small the rest
      // follow together and the spot is registered. After a few ranging shells the rest go down as they are.
      ms.ranging++; ms.next = g.t + A.adjust;
      if (watch(g, ms.side, sh.x, sh.y, null, PLUME) !== 'blind') {      // (its plume: seen over a hedge, not past a house or a crest)
        const c = A.correct * g.rng.range(0.8, 1.2);
        ms.bx *= c; ms.by *= c; ms.sigma *= A.correct;
        if (ms.sigma <= A.ranged) {
          ms.state = 'ffe';
          const reg = g.sides[ms.side].arty.reg; reg.push({ x: ms.x, y: ms.y }); if (reg.length > 6) reg.shift();
          g.say(ms.side, 'arty', `Artillery is ranged in on ${g.nearestLandmark(ms.x, ms.y).name}: firing for effect`, ms.x, ms.y);
        }
      }
      if (ms.state === 'ranging' && ms.ranging >= A.ranging) ms.state = 'blind';
    }
    if (!ms.shells.length && ms.left <= 0) g.missions.splice(i, 1);
  }
}
