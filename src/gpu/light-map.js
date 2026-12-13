import { flarePoseAt } from '../sim/flares.js';
import { fireLightSpec, fixedLightFactorAt, fixedLightStrengthAt, flashStrengthAt, radialLight } from '../sim/light.js';

// World-space texels stay aligned when panning, rotating or resizing the view.
export class LightMap {
  constructor(map, cell) {
    this.width = Math.ceil(map.w / cell);
    this.height = Math.ceil(map.h / cell);
    this.dx = map.w / this.width;
    this.dy = map.h / this.height;
    this.data = new Uint8Array(this.width * this.height * 4);
    this.direction = new Uint8Array(this.data.length);
    this.time = null;
    this.frame = null;
    this.sourceKey = null;
  }

  sample(game) {
    const { t } = game;
    const { lighting, fires, lightFlashes, flares, ambientLight } = game;
    const fixedLights = game.fixedLights ?? [];
    // Pausing or panning needs no new upload. Source membership changes (a flare
    // igniting, a fire going out) can still alter the map within one sim tick.
    const sourceKey = `${fires.length}/${lightFlashes.length}/${flares.length}/${fixedLights.length}`;
    if (t === this.time && sourceKey === this.sourceKey) return this.frame;
    this.time = t;
    this.sourceKey = sourceKey;
    this.frame = null;
    const fixedFactor = fixedLightFactorAt(t, game);
    const hasFixed = fixedFactor > 0 && fixedLights.length > 0;
    if (!(hasFixed || fires.length || lightFlashes.length || flares.length)) return null;

    const palette = lighting.localLight;
    this.data.fill(0);
    this.direction.fill(0);
    let active = false;
    if (fixedFactor > 0) for (const source of fixedLights) {
      const strength = fixedLightStrengthAt(source, t, game, fixedFactor);
      if (strength > ambientLight) {
        active = this.paint(source, source.radius, strength, 0, ambientLight, source.tint, 5) || active;
      }
    }
    for (const fire of fires) {
      const spec = fireLightSpec(fire, t, lighting);
      if (spec) active = this.paint(fire, spec.radius, spec.strength, 0, ambientLight, palette.fire) || active;
    }
    for (const flash of lightFlashes) {
      const strength = flashStrengthAt(flash, t, lighting.flash);
      active = this.paint(flash, lighting.flash.radius, strength, 0, ambientLight, palette.flash) || active;
    }
    for (const flare of flares) {
      const pose = flarePoseAt(flare, t, lighting.flares);
      if (pose) active = this.paint(pose, pose.radius, pose.strength, lighting.flares.coreShare, ambientLight, palette.flare, 12) || active;
    }
    if (active) this.frame = { width: this.width, height: this.height, data: this.data, direction: this.direction };
    return this.frame;
  }

  paint({ x, y }, radius, strength, core, ambient, tint, elevation = 0) {
    if (strength <= ambient) return false;
    const { width, height, dx, dy, data, direction } = this;
    const x0 = Math.max(0, Math.ceil((x - radius) / dx - 0.5));
    const y0 = Math.max(0, Math.ceil((y - radius) / dy - 0.5));
    const x1 = Math.min(width - 1, Math.floor((x + radius) / dx - 0.5));
    const y1 = Math.min(height - 1, Math.floor((y + radius) / dy - 0.5));
    for (let row = y0; row <= y1; row++) {
      const sy = (row + 0.5) * dy - y;
      for (let col = x0; col <= x1; col++) {
        const sx = (col + 0.5) * dx - x;
        const distance = Math.hypot(sx, sy);
        const level = radialLight(distance, radius, strength, core);
        const boost = Math.round((level - ambient) * 255);
        const at = (row * width + col) * 4;
        // Keep the strongest light and its colour. Alpha holds the boost for the comparison.
        if (boost <= data[at + 3]) continue;
        data[at] = Math.round(tint[0] * boost);
        data[at + 1] = Math.round(tint[1] * boost);
        data[at + 2] = Math.round(tint[2] * boost);
        data[at + 3] = boost;
        // A zero alpha encodes a neutral direction after bilinear filtering.
        const scale = elevation > 0 ? 1 / Math.hypot(distance, elevation) : 0;
        const signedRange = elevation > 0 ? 127.5 : 0;
        direction[at] = Math.round((1 - sx * scale) * signedRange);
        direction[at + 1] = Math.round((1 - sy * scale) * signedRange);
        direction[at + 2] = Math.round(elevation * scale * 255);
        direction[at + 3] = signedRange * 2;
      }
    }
    return x0 <= x1 && y0 <= y1;
  }
}
