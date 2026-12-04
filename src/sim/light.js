import { clamp, lerp } from '../util.js';
import { flarePoseAt } from './flares.js';

export function ambientLightAt(time, lighting) {
  if (!lighting) return 1;
  const curve = lighting.ambient;
  if (time <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [end, level] = curve[i];
    if (time > end) continue;
    const [start, previous] = curve[i - 1];
    return lerp(previous, level, (time - start) / (end - start));
  }
  return curve.at(-1)[1];
}

export function battleAmbientAt(time, state) {
  const objective = state.wadiObjective;
  if (!objective) return ambientLightAt(time, state.lighting);
  const { dawnAt, dawnDuration } = objective.rules;
  const dawnStart = objective.dawnUntil === null ? Infinity : objective.dawnUntil - dawnDuration;
  const curveTime = Math.min(time, dawnAt) + Math.max(0, time - dawnStart);
  return ambientLightAt(curveTime, state.lighting);
}

export function radialLight(distance, radius, strength, core = 0) {
  return strength * clamp((1 - distance / radius) / (1 - core), 0, 1);
}

export function fireLightSpec(fire, time, lighting) {
  if (time < fire.start || time >= fire.until) return null;
  return fire.kind === 'flame' ? lighting.flame : lighting.wreck;
}

export function flashStrengthAt(flash, time, rules) {
  if (time < flash.start || time >= flash.until) return 0;
  return rules.strength * clamp((flash.until - time) / rules.duration, 0, 1);
}

// Sample the supplied simulation state. Ambient and overlapping sources use their maximum.
export function lightAt(x, y, time, state, includeFlashes = true) {
  const { lighting } = state;
  if (!lighting) return 1;
  let light = battleAmbientAt(time, state);
  for (const fire of state.fires) {
    const spec = fireLightSpec(fire, time, lighting);
    if (spec) light = Math.max(light, radialLight(Math.hypot(x - fire.x, y - fire.y), spec.radius, spec.strength));
  }
  if (includeFlashes) for (const flash of state.lightFlashes) {
    const strength = flashStrengthAt(flash, time, lighting.flash);
    if (strength) light = Math.max(light, radialLight(Math.hypot(x - flash.x, y - flash.y), lighting.flash.radius, strength));
  }
  for (const flare of state.flares) {
    const pose = flarePoseAt(flare, time, lighting.flares);
    if (!pose) continue;
    light = Math.max(light, radialLight(Math.hypot(x - pose.x, y - pose.y), pose.radius, pose.strength, lighting.flares.coreShare));
  }
  return light;
}
