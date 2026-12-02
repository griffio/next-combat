import { VEHICLES } from './data.js';
import { clamp } from '../util.js';

const HULLS = Object.fromEntries(Object.entries(VEHICLES).map(([kind, v]) => {
  const length = v.hullLength / 2, width = v.hullWidth / 2, radius2 = length ** 2 + width ** 2;
  return [kind, { length, width, radius2, radius: Math.sqrt(radius2), height: v.coverHeight }];
}));

export function distanceToHull(vehicle, x, y) {
  const { length, width } = HULLS[vehicle.kind] ?? HULLS.tank;
  const dx = x - vehicle.x, dy = y - vehicle.y, c = Math.cos(vehicle.dir), s = Math.sin(vehicle.dir);
  return Math.hypot(Math.max(0, Math.abs(c * dx + s * dy) - length), Math.max(0, Math.abs(-s * dx + c * dy) - width));
}

function span(origin, delta, half) {
  if (Math.abs(delta) < 1e-8) return Math.abs(origin) <= half ? [-Infinity, Infinity] : null;
  const a = (-half - origin) / delta, b = (half - origin) / delta;
  return a < b ? [a, b] : [b, a];
}

// Project the top of each intersected hull onto the target's vertical span.
export function hullOcclusion(terrain, vehicles, ax, ay, eye, bx, by, base, top, source = null, target = null) {
  if (!vehicles?.length) return null;
  const dx = bx - ax, dy = by - ay;
  if (Math.abs(dx) + Math.abs(dy) < 0.5) return null;
  const squared = dx * dx + dy * dy;
  let required = base, blockedAt = Infinity;
  for (const vehicle of vehicles) {
    if (!vehicle.alive || vehicle === source || vehicle === target) continue;
    const hull = HULLS[vehicle.kind] ?? HULLS.tank;
    const x = ax - vehicle.x, y = ay - vehicle.y;
    if (Math.abs(x) > hull.radius + Math.abs(dx) || Math.abs(y) > hull.radius + Math.abs(dy)) continue;
    if ((x * dy - y * dx) ** 2 > hull.radius2 * squared) continue;
    const c = Math.cos(vehicle.dir), s = Math.sin(vehicle.dir);
    const along = span(c * x + s * y, c * dx + s * dy, hull.length);
    const across = span(-s * x + c * y, -s * dx + c * dy, hull.width);
    if (!along || !across) continue;
    const enter = Math.max(0.0001, along[0], across[0]), leave = Math.min(1, along[1], across[1]);
    if (leave <= enter) continue;
    const roof = terrain.groundAt(vehicle.x, vehicle.y) + hull.height;
    const clear = eye + (roof - eye) / (roof >= eye ? enter : leave);
    required = Math.max(required, clear);
    if (clear >= top) blockedAt = Math.min(blockedAt, enter);
  }
  if (required <= base) return null;
  return { frac: clamp((top - required) / (top - base), 0, 1), blockD: blockedAt < Infinity ? blockedAt * Math.sqrt(squared) : -1 };
}

export function battleLOS(game, ax, ay, eye, bx, by, base, top, ignoreA, ignoreB, source, target) {
  const terrain = game.T;
  const line = terrain.los(ax, ay, eye, bx, by, base, top, ignoreA, ignoreB);
  if (line.frac <= 0) return line;
  const hull = hullOcclusion(terrain, game.vehicles, ax, ay, eye, bx, by, base, top, source, target);
  return hull && hull.frac < line.frac ? { ...line, ...hull } : line;
}
