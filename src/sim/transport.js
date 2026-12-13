import { dist } from '../util.js';
import { F } from '../world/terrain.js';
import { OK, RULES, VEHICLES } from './data.js';
import { distanceToHull } from './vehicle-cover.js';

const BLOCKED = F.BUILDING | F.WALL | F.HEDGE | F.WRECK | F.PREPARED | F.WATER | F.ROCK | F.WIRE;
const fail = why => ({ ok: false, why });
export const transportStopped = u => !u.path && Math.abs(u.speed) <= 0.3;
const carrierName = u => u?.kind === 'apc' ? 'APC' : 'technical';

export function loadCheck(g, carrier, squad, { approach = false } = {}) {
  const spec = VEHICLES[carrier?.kind], name = carrierName(carrier);
  if (g.over || !spec?.seats || !carrier?.alive) return fail(`select an operational ${spec?.seats ? name : 'APC'}`);
  if (carrier.passengerUid != null) return fail(`the ${name} already carries a squad`);
  if (carrier.crew && carrier.immob) return fail('the technical is disabled');
  if (!transportStopped(carrier)) return fail(`stop the ${name} before loading`);
  const passengerKind = spec.passengerKind ?? 'rifle';
  if (!squad?.alive || squad.side !== carrier.side || squad.kind !== passengerKind) return fail(`select a friendly ${passengerKind === 'fighter' ? 'fighter group' : 'rifle squad'}`);
  if (squad.carrierUid != null) return fail('the squad is already aboard');
  if (squad.state === 'broken' || squad.fleeing) return fail('the squad must rally before loading');
  const fit = squad.men.filter(m => m.state === OK);
  if (!fit.length || fit.length > spec.seats) return fail('the squad does not fit');
  if (!approach && fit.some(m => distanceToHull(carrier, m.x, m.y) > RULES.transport.loadRange)) return fail(`bring the whole squad within ${RULES.transport.loadRange} m of the ${name}`);
  if (approach) return { ok: true, fit };
  for (const m of fit) {
    // Allow a team to come out of its own building. A different wall or building cuts off the approach.
    const d = dist(m.x, m.y, carrier.x, carrier.y);
    for (let i = 2; i < d; i += 1.5) {
      const x = m.x + (carrier.x - m.x) * i / d, y = m.y + (carrier.y - m.y) * i / d;
      const flags = g.T.flagsAt(x, y);
      if ((flags & F.ROCK) || ((flags & (BLOCKED & ~F.PREPARED)) && !(m.inB && g.T.bldAt(x, y) === squad.bld))) return fail(`the squad needs a clear path to the ${name}`);
    }
  }
  return { ok: true, fit };
}

export const loadApproachCheck = (g, carrier, squad) => loadCheck(g, carrier, squad, { approach: true });

export function syncPassengers(g, carrier) {
  if (carrier.passengerUid == null) return;
  const squad = g.units[carrier.passengerUid];
  squad.x = carrier.x; squad.y = carrier.y; squad.px = carrier.px; squad.py = carrier.py;
  squad.facing = carrier.dir;
  for (const m of squad.men) if (m.state === OK) {
    m.x = m.sx = carrier.x; m.y = m.sy = carrier.y;
    m.px = carrier.px; m.py = carrier.py; m.dir = carrier.dir;
  }
}

export function loadRifle(g, carrier, squad) {
  const check = loadCheck(g, carrier, squad);
  if (!check.ok) return check;
  carrier.passengerUid = squad.uid; squad.carrierUid = carrier.uid;
  Object.assign(squad, { fit: check.fit.length, path: null, bld: -1, position: -1, moving: false, haltUntil: 0, low: false,
    settled: false, heldFacing: null, visT: -1, glimpseAt: null, refused: null, threat: null });
  for (const m of check.fit) Object.assign(m, { inB: false, moving: false, target: null, crossingPath: null, visT: -1, glimpseAt: null, pickT: 0, aimT: 0 });
  syncPassengers(g, carrier);
  squad.order = g.startOrder(squad);
  if (g.started) g.say(carrier.side, 'transport', `${squad.id} aboard ${carrier.id}`, carrier.x, carrier.y);
  return { ok: true, squad };
}

// Search behind the ramp first, then around the hull. Every returned place has a clear walk from the vehicle.
export function dismountPlaces(g, carrier, count) {
  if (!count) return [];
  const places = [];
  const zone = g.started ? [2, 2, g.map.w - 2, g.map.h - 2] : g.zone(carrier.side);
  const men = g.men.filter(m => m.state === OK && m.unit.carrierUid == null);
  const vehicles = g.vehicles.filter(u => u !== carrier && (u.alive || u.wreck));
  for (const radius of [5.5, 8, 11, 14]) {
    for (const sector of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const a = carrier.dir + Math.PI + sector * Math.PI / 4, dx = Math.cos(a), dy = Math.sin(a);
      const x = carrier.x + dx * radius, y = carrier.y + dy * radius;
      if (x < zone[0] || x > zone[2] || y < zone[1] || y > zone[3]) continue;
      let clear = true;
      for (let i = 1; i <= Math.ceil(radius); i++) {
        const step = Math.min(i, radius);
        if (g.T.flagsAt(carrier.x + dx * step, carrier.y + dy * step) & BLOCKED) { clear = false; break; }
      }
      if (!clear || vehicles.some(v => distanceToHull(v, x, y) < 0.85)) continue;
      if (men.some(m => dist(m.x, m.y, x, y) < 1.2) || places.some(p => dist(p[0], p[1], x, y) < 1.8)) continue;
      places.push([x, y]);
      if (places.length === count) return places;
    }
  }
  return places;
}

export function releaseRifle(g, carrier, squad, fit, places) {
  carrier.passengerUid = null; squad.carrierUid = null;
  let x = 0, y = 0;
  fit.forEach((m, i) => {
    const [sx, sy] = places[i] ?? [carrier.x, carrier.y];
    m.x = m.px = m.sx = sx; m.y = m.py = m.sy = sy;
    x += sx; y += sy;
  });
  if (fit.length) { x /= fit.length; y /= fit.length; }
  if (!fit.length || (g.T.flagsAt(x, y) & F.ROCK)) { x = carrier.x; y = carrier.y; }
  Object.assign(squad, { x, y, moving: false, settled: true, refused: null });
  squad.px = squad.x; squad.py = squad.y;
  squad.order = g.startOrder(squad);
  if (!g.started) squad.home = { x: squad.x, y: squad.y };
}

export function unloadPlan(g, carrier) {
  const hasSeats = VEHICLES[carrier.kind]?.seats, name = carrierName(carrier);
  if (g.over || !hasSeats || !carrier.alive) return fail(`select an operational ${hasSeats ? name : 'APC'}`);
  if (carrier.passengerUid == null) return fail(`the ${name} is empty`);
  if (!transportStopped(carrier)) return fail(`stop the ${name} before unloading`);
  const squad = g.units[carrier.passengerUid], fit = squad.men.filter(m => m.state === OK);
  const places = dismountPlaces(g, carrier, fit.length);
  if (places.length < fit.length) return fail('no room to unload here');
  return { ok: true, squad, fit, places };
}

export function unloadRifle(g, carrier) {
  const plan = unloadPlan(g, carrier);
  if (!plan.ok) return plan;
  const { squad, fit, places } = plan;
  releaseRifle(g, carrier, squad, fit, places);
  if (g.started) g.say(carrier.side, 'transport', `${squad.id} unloaded from ${carrier.id}`, squad.x, squad.y);
  return { ok: true, squad };
}
