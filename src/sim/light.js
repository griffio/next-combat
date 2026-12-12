import { clamp, lerp } from '../util.js';
import { WRECK_FIRE } from './data.js';
import { flarePoseAt } from './flares.js';
import { wadiLampFactor } from './wadi-power.js';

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

export function radialLight(distance, radius, strength, core = 0) {
  return strength * clamp((1 - distance / radius) / (1 - core), 0, 1);
}

// Fixed lamps use the same clock as dawn, spotting and the renderer.
export function fixedLightFactorAt(time, state) {
  const rules = state.lighting?.fixedLights;
  if (!rules || !state.fixedLights?.length) return 0;
  const dawnStart = rules.dawnAt ?? rules.firstLight ?? Infinity;
  const fade = rules.fade ?? Math.max(0, (rules.firstLight ?? dawnStart) - dawnStart);
  if (!(fade > 0)) return time < dawnStart ? 1 : 0;
  return clamp((dawnStart + fade - time) / fade, 0, 1);
}

export function fixedLightStrengthAt(light, time, state, factor = fixedLightFactorAt(time, state)) {
  return light.strength * factor * wadiLampFactor(state.wadiPower, light, time);
}

export function wreckFireIntensityAt(fire, time) {
  return time < fire.start ? 0 : clamp((fire.until - time) / WRECK_FIRE.fade, 0, 1);
}

export function fireLightSpec(fire, time, lighting) {
  if (time < fire.start || time >= fire.until) return null;
  if (fire.kind === 'flame') return lighting.flame;
  const { radius, strength } = lighting.wreck;
  return { radius, strength: strength * wreckFireIntensityAt(fire, time) };
}

export function flashStrengthAt(flash, time, rules) {
  if (time < flash.start || time >= flash.until) return 0;
  return rules.strength * clamp((flash.until - time) / rules.duration, 0, 1);
}

// Sample the supplied simulation state. Ambient and overlapping sources use their maximum.
export function lightAt(x, y, time, state, includeFlashes = true) {
  const { lighting } = state;
  if (!lighting) return 1;
  let light = ambientLightAt(time, lighting);
  const fixedFactor = fixedLightFactorAt(time, state);
  if (fixedFactor > 0) for (const source of state.fixedLights) {
    const strength = fixedLightStrengthAt(source, time, state, fixedFactor);
    if (strength > light) light = Math.max(light, radialLight(Math.hypot(x - source.x, y - source.y), source.radius, strength));
  }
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
