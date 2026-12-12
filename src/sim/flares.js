import { clamp, dist, TAU } from '../util.js';
import { RULES } from './data.js';
import { closestThrower } from './smoke.js';

export function planFlare(g, side, u, { type, x, y }) {
  const rules = g.lighting?.flares;
  if (!rules || side !== g.defender) return { ok: false, why: 'flares are unavailable' };
  if (!g.started || g.over) return { ok: false, why: 'flares require an active battle' };
  if (!Number.isFinite(x) || !Number.isFinite(y) || !g.T.inBounds(x, y)) return { ok: false, why: 'aim inside the map' };
  const spec = rules[type];
  if (type === 'illumination') {
    const { left, readyAt } = g.illumination;
    if (left <= 0) return { ok: false, why: 'no base flares left' };
    if (g.t < readyAt) return { ok: false, why: 'flare launcher is reloading', wait: readyAt - g.t };
    const { x: fx, y: fy } = g.flags[0];
    const distance = dist(fx, fy, x, y);
    if (distance < spec.minRange || distance > spec.range)
      return { ok: false, why: `Aim ${spec.minRange}–${spec.range} m from the command post` };
    return { ok: true, x, y, distance, readyIn: spec.delay, radius: spec.radius, life: spec.life };
  }

  if (!u?.alive) return { ok: false, why: 'no such unit' };
  if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
  if (u.state === 'broken') return { ok: false, why: 'broken: takes no orders until it rallies' };
  if (!(u.flares > 0)) return { ok: false, why: 'no hand flares left' };
  const { m, distance } = closestThrower(u, x, y);
  if (!m) return { ok: false, why: 'no one fit to launch it' };
  const clipped = distance > spec.range;
  if (clipped) {
    const share = spec.range / distance;
    x = m.x + (x - m.x) * share;
    y = m.y + (y - m.y) * share;
  }
  return { ok: true, m, x, y, distance: Math.min(distance, spec.range), clipped, shortfall: Math.max(0, distance - spec.range),
    scatter: spec.scatter, readyIn: spec.delay, radius: spec.radius, life: spec.life };
}

export function launchFlare(g, side, u, order) {
  const aim = planFlare(g, side, u, order);
  if (!aim.ok) return aim;
  const { type } = order;
  let { x, y } = aim;
  let launch;
  if (type === 'illumination') {
    const post = g.flags[0];
    launch = { x: post.x, y: post.y, time: g.t };
    g.illumination.left--;
    g.illumination.readyAt = g.t + g.lighting.flares.illumination.cooldown;
  } else {
    u.flares--;
    const angle = g.rng() * TAU, radius = Math.sqrt(g.rng()) * aim.scatter;
    const margin = g.T.cell / 2;
    x = clamp(x + Math.cos(angle) * radius, 0, g.map.w - margin);
    y = clamp(y + Math.sin(angle) * radius, 0, g.map.h - margin);
  }
  const start = g.t + aim.readyIn;
  if (g.wave) g.wave.flareCalls++;
  g.flares.push({ type, side, x, y, start, until: start + aim.life, phase: g.rng() * TAU, announced: false,
    ...(launch && { launch }) });
  const text = type === 'illumination' ? `Flare launched. Light in ${aim.readyIn} s.` : `${u.id} launched a hand flare.`;
  g.say(side, 'flare-call', text, aim.x, aim.y);
  g.ev({ type: 'flare-call', kind: type, side, x: aim.x, y: aim.y });
  return { ok: true, aim: { x: aim.x, y: aim.y, clipped: !!aim.clipped, readyIn: aim.readyIn } };
}

// Both the frame renderer and the spotting query sample this pose on the simulation clock.
export function flarePoseAt(flare, time, rules) {
  if (time < flare.start || time >= flare.until) return null;
  const age = time - flare.start, spec = rules[flare.type], progress = age / spec.life;
  const [wx, wy] = RULES.grenade.wind;
  const fade = Math.min(1, (1 - progress) / (1 - rules.brightShare));
  const flicker = 1 + rules.flicker * Math.sin(flare.phase + age * TAU * rules.flickerHz);
  return { x: flare.x + wx * age, y: flare.y + wy * age,
    radius: spec.radius * (1 - rules.shrink * progress), strength: rules.strength * fade * flicker };
}

export function stepFlares(g) {
  for (let i = g.flares.length - 1; i >= 0; i--) {
    const flare = g.flares[i];
    if (g.t >= flare.until) g.flares.splice(i, 1);
    else if (!flare.announced && g.t >= flare.start) {
      flare.announced = true;
      g.say(flare.side, 'flare-up', 'Flares up', flare.x, flare.y);
      g.ev({ type: 'flare-up', side: flare.side, kind: flare.type, x: flare.x, y: flare.y });
    }
  }
}

// The wave director calls this once per lull.
export function resupplyFlares(g) {
  if (!g.illumination || !g.started || g.over) return;
  const rules = g.lighting.flares;
  for (const u of g.units) if (u.alive && u.side === g.defender && u.kind === 'rifle') u.flares = rules.flare.stock;
  g.illumination.left = Math.min(rules.illumination.cap, g.illumination.left + rules.illumination.refill);
  g.say(g.defender, 'flare-resupply', 'Flares restocked.');
}
