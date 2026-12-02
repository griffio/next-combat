import { DK } from '../kinds.js';
import { TANK, VEHICLES } from '../sim/data.js';
import { clamp } from '../util.js';
import { F } from '../world/terrain.js';

// These IDs match the track profiles in DECAL_WGSL. Dust colour and amount follow the same surface.
const GRASS = { id: 0, dust: [0.56, 0.52, 0.39, 0.22], opacity: 0.8 };
const FIELD = { id: 1, dust: [0.58, 0.44, 0.32, 0.37], opacity: 1 };
const DIRT = { id: 2, dust: [0.72, 0.63, 0.49, 0.40], opacity: 0.86 };
const COBBLE = { id: 3, dust: [0.58, 0.57, 0.53, 0.13], opacity: 0.43 };
const MUD = { id: 4, dust: [0.39, 0.30, 0.21, 0.22], opacity: 1, muddy: true };
const RUBBLE = { id: 5, dust: [0.67, 0.62, 0.56, 0.36], opacity: 0.72 };
const STUBBLE = { id: 6, dust: [0.70, 0.57, 0.38, 0.30], opacity: 0.85 };

export function vehicleSurface(map, x, y) {
  const t = map.terrain, i = t.idx(x, y), k = i * 4, s = t.splat;
  if (t.rubble[i] > 0.32 || t.flags[i] & F.RUBBLE) return RUBBLE;
  if (s[k + 3] >= 145) return COBBLE;
  if (map.ruttedCrossings?.some(c => (x - c.x) ** 2 + (y - c.y) ** 2 < c.r ** 2)) return MUD;
  if (s[k + 2] >= 110) return DIRT;
  if (s[k + 1] >= 125) return map.urban ? COBBLE : FIELD;
  if (s[k] >= 125) return STUBBLE;
  return GRASS;
}

export function vehicleDamage(u) {
  const wear = u.wreck ? 0 : clamp(1 - u.hp / (VEHICLES[u.kind] ?? TANK).hp, 0, 1);
  return { wear, track: u.immob ? u.trackSide || (u.side ? -1 : 1) : 0, smoking: !u.wreck && wear >= 0.6 };
}

// Sample the actual travelled segment, so rapid playback and camera pans leave the same connected track.
export function stampVehicleTracks(renderer, map, u, state) {
  const { x, y } = u, dx = x - state.x, dy = y - state.y, length = Math.hypot(dx, dy);
  if (state.x === null || length > 14) { state.x = x; state.y = y; return; }
  if (length < 2.2) return;
  const count = Math.max(1, Math.round(length / 2.5)), angle = Math.atan2(dy, dx);
  const spec = VEHICLES[u.kind] ?? TANK;
  const distance = state.trackDistance || 0;
  for (let j = 0; j < count; j++) {
    const frac = (j + 0.5) / count, tx = state.x + dx * frac, ty = state.y + dy * frac;
    const material = vehicleSurface(map, tx, ty), phase = (distance + length * frac) * 0.75;
    renderer.addDecal(DK.TRACK, tx, ty, length / (2 * count) + 0.24, spec.hullWidth * 0.62,
      angle, material.id + (phase - Math.floor(phase)) * 0.999, material.opacity * (spec === TANK ? 1 : 0.5));
  }
  state.trackDistance = distance + length;
  state.x = x; state.y = y;
}
