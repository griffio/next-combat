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

function lightFrom(x, y, source, { radius, strength }) {
  return strength * Math.max(0, 1 - Math.hypot(x - source.x, y - source.y) / radius);
}

// Sample the supplied simulation state. Ambient and overlapping sources use their maximum.
export function lightAt(x, y, time, state, includeFlashes = true) {
  const { lighting } = state;
  if (!lighting) return 1;
  let light = ambientLightAt(time, lighting);
  for (const fire of state.fires) {
    if (time < fire.start || time >= fire.until) continue;
    light = Math.max(light, lightFrom(x, y, fire, fire.kind === 'flame' ? lighting.flame : lighting.wreck));
  }
  if (includeFlashes) for (const flash of state.lightFlashes) {
    if (time < flash.start || time >= flash.until) continue;
    const fade = clamp((flash.until - time) / lighting.flash.duration, 0, 1);
    light = Math.max(light, lightFrom(x, y, flash, lighting.flash) * fade);
  }
  for (const flare of state.flares) {
    const pose = flarePoseAt(flare, time, lighting.flares);
    if (!pose) continue;
    const distance = Math.hypot(x - pose.x, y - pose.y) / pose.radius;
    const falloff = clamp((1 - distance) / (1 - lighting.flares.coreShare), 0, 1);
    light = Math.max(light, pose.strength * falloff);
  }
  return light;
}
