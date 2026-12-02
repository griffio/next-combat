import { OK, RULES } from './data.js';
import { casualty, suppress } from './combat.js';
import { battleLOS, hullOcclusion } from './vehicle-cover.js';
import { F } from '../world/terrain.js';
import { dist } from '../util.js';

export const SPECIAL = {
  breach: { kind: 'engineer', range: 16, time: 8, label: 'Breach', hint: 'Select a nearby hedge or low wall' },
  clear: { kind: 'engineer', range: 9, time: 5, label: 'Clear mine', hint: 'Select a detected mine near the team' },
  flame: { kind: 'flamethrower', range: 32, radius: 6, cooldown: 8, burnTime: 16, label: 'Flame burst', hint: 'Select a nearby position. Keep infantry clear while it burns.' },
};
const BARRIER = F.WALL | F.HEDGE;
const breachable = flags => (flags & BARRIER) && !(flags & (F.BUILDING | F.WRECK));
const BURN_EXPOSURE = 3, BURN_WOUND_CHANCE = 0.4;

function barrierNear(T, x, y) {
  const cell = T.idx(x, y), cx = cell % T.nx, cy = Math.floor(cell / T.nx);
  let nearest = null, best = 5;
  for (let j = Math.max(0, cy - 3); j <= Math.min(T.ny - 1, cy + 3); j++) {
    for (let i = Math.max(0, cx - 3); i <= Math.min(T.nx - 1, cx + 3); i++) {
      if (!breachable(T.flags[j * T.nx + i])) continue;
      const px = (i + 0.5) * T.cell, py = (j + 0.5) * T.cell, d = dist(x, y, px, py);
      if (d < best) { best = d; nearest = { x: px, y: py }; }
    }
  }
  return nearest;
}

export function knownMine(mine, side) {
  return !mine.spent && (mine.side === side || !!mine.detected);
}

export function specialPlan(g, u, type, x, y) {
  const spec = SPECIAL[type], fail = why => ({ ok: false, why });
  if (!spec || !u?.alive || u.kind !== spec.kind) return fail('select a team that can use this order');
  if (!g.started || g.over || !Number.isFinite(x) || !Number.isFinite(y) || !g.T.inBounds(x, y)) return fail('select a point in an active battle');
  if (u.state === 'pinned' || u.state === 'broken') return fail('team is pinned or broken');
  if (type === 'breach' && !u.charges) return fail('no breach charges left');
  if (type === 'flame' && !u.fuel) return fail('no flame bursts left');
  if (type === 'flame' && g.t < u.flameReadyAt) return fail('flame team is getting ready for another burst');
  const mine = type === 'clear' ? g.mines.find(m => m.side !== u.side && knownMine(m, u.side) && dist(m.x, m.y, x, y) <= 5) : null;
  const point = type === 'breach' ? barrierNear(g.T, x, y) : type === 'clear' ? mine : { x, y };
  if (!point) return fail(type === 'clear' ? 'select a detected enemy mine' : 'select a hedge or low wall');
  const crew = u.men.filter(m => m.state === OK && m.supp < RULES.supp.pinned);
  const operator = crew.reduce((best, m) => !best || dist(m.x, m.y, point.x, point.y) < dist(best.x, best.y, point.x, point.y) ? m : best, null);
  if (!operator) return fail('no crew member can act');
  const range = dist(operator.x, operator.y, point.x, point.y);
  if (range > spec.range) return fail(`move closer (${spec.range} m range)`);
  const building = type === 'flame' ? g.buildingNear(x, y) : null;
  const position = type === 'flame' && !building ? g.positionNear(x, y) : null;
  let impact = { x, y };
  if (type === 'flame') {
    const T = g.T, base = T.groundAt(x, y);
    const eye = T.groundAt(operator.x, operator.y) + 1.25;
    const vehicles = g.vehicles.filter(v => v.side === u.side || v.visT > g.t);
    const line = battleLOS({ T, vehicles }, operator.x, operator.y, eye, x, y, base, base + 1.6, operator.inB ? RULES.building.ignore : 1.2);
    const fraction = line.blockD / Math.max(1, range);
    const hitTargetWall = building && line.blockD > 0
      && T.bldAt(operator.x + (x - operator.x) * fraction, operator.y + (y - operator.y) * fraction) === building.id;
    if (line.frac <= 0 && !hitTargetWall) return fail('the approach to that position is blocked');
    if (hitTargetWall) impact = { x: operator.x + (x - operator.x) * fraction, y: operator.y + (y - operator.y) * fraction };
    if (g.men.some(m => m.side === u.side && m.state === OK && inFlame(m, x, y, building, position))) return fail('friendly infantry in the burst area');
  }
  return { ok: true, x: point.x, y: point.y, operator, mine, building, position, impact };
}

function inFlame(m, x, y, building, position) {
  if (m.unit.carrierUid != null) return false;
  if (building) return m.unit.bld === building.id && m.inB;
  if (position) return m.unit.position === position.id || dist(m.x, m.y, x, y) <= SPECIAL.flame.radius;
  return dist(m.x, m.y, x, y) <= SPECIAL.flame.radius;
}

export function orderSpecial(g, u, type, x, y) {
  const plan = specialPlan(g, u, type, x, y);
  if (!plan.ok) return plan;
  g.order(u.side, u.id, { type: 'hold' });
  if (type !== 'flame') {
    u.special = { type, x: plan.x, y: plan.y, mine: plan.mine, until: g.t + SPECIAL[type].time };
    return { ok: true };
  }
  const { operator, building, position, impact } = plan;
  const shaken = new Set();
  const T = g.T, eye = T.groundAt(operator.x, operator.y) + 1.25;
  for (const m of g.men) {
    if (m.side === u.side || m.state !== OK || !inFlame(m, x, y, building, position)) continue;
    const base = T.groundAt(m.x, m.y);
    if (hullOcclusion(T, g.vehicles, operator.x, operator.y, eye, m.x, m.y, base, base + 1.6)?.frac === 0) continue;
    suppress(g, m, 85, operator.x, operator.y);
    m.supp = Math.max(m.supp, RULES.supp.pinned + 29);
    shaken.add(m.unit);
  }
  for (const unit of shaken) unit.morale = Math.max(0, unit.morale - 15);
  u.fuel--;
  u.flameReadyAt = g.t + SPECIAL.flame.cooldown;
  u.firedAt = operator.firedT = g.t;
  operator.dir = Math.atan2(y - operator.y, x - operator.x);
  const hull = hullOcclusion(T, g.vehicles, operator.x, operator.y, eye, impact.x, impact.y, T.groundAt(impact.x, impact.y), T.groundAt(impact.x, impact.y) + 1.6);
  const distance = dist(operator.x, operator.y, impact.x, impact.y);
  const stopped = hull?.frac === 0;
  const travel = stopped ? hull.blockD / Math.max(1, distance) : 1;
  const tx = operator.x + (impact.x - operator.x) * travel, ty = operator.y + (impact.y - operator.y) * travel;
  const burnX = stopped ? tx : (building || position)?.x ?? x, burnY = stopped ? ty : (building || position)?.y ?? y;
  const start = g.t + 0.25;
  const site = { kind: 'flame', x: burnX, y: burnY, r: SPECIAL.flame.radius,
    bld: stopped ? null : building?.id, position: stopped ? null : position?.id,
    start, until: start + SPECIAL.flame.burnTime };
  const existing = g.fires.find(f => f.kind === 'flame' && f.until > g.t && f.bld === site.bld && f.position === site.position
    && dist(f.x, f.y, burnX, burnY) < 3);
  if (existing) existing.until = Math.max(existing.until, site.until);
  else g.fires.push({ ...site, sourceUid: u.uid, exposedSince: new Map(), nextWoundAt: start + BURN_EXPOSURE });
  g.ev({ type: 'flame', side: u.side, x: operator.x, y: operator.y, tx, ty, building: !stopped && !!building });
  g.say(u.side, 'flame', `${u.label} fired a flame burst near ${g.nearestLandmark(x, y).name}`, x, y);
  return { ok: true };
}

export function stepFlameFires(g) {
  for (const fire of g.fires) {
    if (fire.kind !== 'flame' || g.t < fire.start || g.t >= fire.until) continue;
    const building = g.buildings[fire.bld], position = g.map.positions[fire.position];
    const atRisk = [];
    for (const m of g.men) {
      if (m.state !== OK || !inFlame(m, fire.x, fire.y, building?.state < 2 ? building : null, position)) {
        fire.exposedSince.delete(m.id);
        continue;
      }
      m.supp = Math.max(m.supp, RULES.supp.suppressed + 10);
      const since = fire.exposedSince.get(m.id) ?? g.t;
      fire.exposedSince.set(m.id, since);
      if (g.t >= fire.nextWoundAt && g.t - since >= BURN_EXPOSURE) atRisk.push(m);
    }
    if (!atRisk.length) continue;
    fire.nextWoundAt = g.t + BURN_EXPOSURE;
    if (g.rng.chance(BURN_WOUND_CHANCE)) casualty(g, g.rng.pick(atRisk), 0, g.units[fire.sourceUid], 'in the fire');
  }
}

export function stepSpecial(g, u) {
  const job = u.special;
  if (!job) return;
  const interrupted = u.state === 'pinned' || u.state === 'broken'
    || !u.men.some(m => m.state === OK && m.supp < RULES.supp.pinned);
  if (!interrupted && g.t < job.until) return;
  u.special = null;
  const { type, x, y, mine } = job;
  const plan = interrupted ? { ok: false, why: 'under fire' } : specialPlan(g, u, type, x, y);
  if (!plan.ok || (mine && plan.mine !== mine)) {
    g.say(u.side, 'engineer', `${u.label} stopped work near ${g.nearestLandmark(x, y).name}`, x, y);
    return;
  }
  if (type === 'clear') mine.spent = true;
  else {
    const T = g.T;
    T.stampRect(x, y, 11, 11, 0, k => {
      if (!breachable(T.flags[k])) return;
      T.flags[k] &= ~BARRIER;
      T.veg[k] = 0;
      T.obj[k] = 0.08;
      T.rubble[k] = Math.max(T.rubble[k], 0.35);
    });
    u.charges--;
    g.ev({ type: 'breach', side: u.side, x, y });
  }
  g.say(u.side, type === 'breach' ? 'breach' : 'engineer', `${u.label} ${type === 'breach' ? 'opened a crossing' : 'cleared a mine'} near ${g.nearestLandmark(x, y).name}`, x, y);
}

export function detectMines(g) {
  if (!g.mines.length) return;
  for (const u of g.units) {
    if (u.kind !== 'engineer' || !u.alive || u.state === 'pinned' || u.state === 'broken' || (u.path && !u.low)) continue;
    const crew = u.men.filter(m => m.state === OK && m.supp < RULES.supp.pinned);
    for (const mine of g.mines) {
      if (mine.side === u.side || mine.spent || mine.detected || !crew.some(m => dist(m.x, m.y, mine.x, mine.y) <= 20)) continue;
      mine.detected = true;
      g.say(u.side, 'engineer', `${u.label} detected a mine near ${g.nearestLandmark(mine.x, mine.y).name}`, mine.x, mine.y);
    }
  }
}
