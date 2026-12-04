// Read-only grenade planning. The throw and its preview share the same man, range limit and scatter model.
import { dist } from '../util.js';
import { OK, RULES, W } from './data.js';

export const grenadeScatter = distance => .8 + distance * .05;
export function closestThrower(u, x, y) {
  let m = null, distance = Infinity;
  for (const man of u.men) if (man.state === OK) {
    const d = dist(man.x, man.y, x, y);
    if (d < distance) { m = man; distance = d; }
  }
  return { m, distance };
}
export function smokeThrowPlan(g, u, x, y) {
  if (!u || !u.alive) return { ok: false, why: 'no such unit' };
  if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
  if (!(u.smokes > 0)) return { ok: false, why: 'no smoke grenades' };
  if (u.state === 'broken') return { ok: false, why: 'broken: takes no orders until it rallies' };
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, why: 'no place to throw it' };
  if (g.t < u.grenT) return { ok: false, why: 'still throwing the last grenade', wait: u.grenT - g.t };
  const { m, distance } = closestThrower(u, x, y);
  if (!m) return { ok: false, why: 'no one fit to throw it' };
  const G = RULES.grenade, clipped = distance > G.smokeRange, shortfall = Math.max(0, distance - G.smokeRange);
  if (clipped) { const k = G.smokeRange / distance; x = m.x + (x - m.x) * k; y = m.y + (y - m.y) * k; }
  const d = Math.min(distance, G.smokeRange), flight = Math.max(.5, d) / W.smoke.proj;
  return { ok: true, m, x, y, clipped, shortfall, distance: d, scatter: grenadeScatter(d), flight,
    readyIn: flight + G.smokeGrow, radius: G.smokeR, life: G.smokeLife,
    fullX: x + G.wind[0] * G.smokeGrow, fullY: y + G.wind[1] * G.smokeGrow };
}
