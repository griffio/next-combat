import { mkdirSync, writeFileSync } from 'node:fs';
import { zToByte } from '../.agents/skills/pixelcore/assets/engine/gfx/depth.js';
import { bakeOcclusion, formBevel, paintSurface } from '../.agents/skills/pixelcore/assets/engine/paint/index.js';
import { encodePNG } from '../.agents/skills/pixelcore/scripts/lib/png.mjs';

const output = new URL('../assets/atlas/pixelcore/', import.meta.url);
mkdirSync(output, { recursive: true });

export function slab(art, shape, z, material, bevel = 3, tilt = 0.54) {
  paintSurface(art, shape, formBevel(shape, { width: bevel, tilt }), material, { z });
}

export function saveWadiSprite(name, art, baseDepth, baseHeight, metresPerByte) {
  bakeOcclusion(art, { reach: 4, gap: 4, contact: 0.22, crevice: 0.26 });
  const { w: width, h: height, albedo, aux, mat } = art;
  const rgba = new Uint8Array(albedo.length), normal = new Uint8Array(albedo.length);
  const nearest = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(nearest.length);
  let count = 0;
  for (let pixel = 0; pixel < nearest.length; pixel++) {
    if (aux[pixel * 4]) {
      nearest[pixel] = pixel;
      queue[count++] = pixel;
    }
  }
  // Spread the nearest surface colour and normal into transparent texels for mips.
  for (let i = 0; i < count; i++) {
    const at = queue[i], x = at % width;
    const neighbours = [at - width, at + width, x ? at - 1 : -1, x + 1 < width ? at + 1 : -1];
    for (const pixel of neighbours) {
      if (pixel >= 0 && pixel < nearest.length && nearest[pixel] === -1) {
        nearest[pixel] = nearest[at];
        queue[count++] = pixel;
      }
    }
  }
  const baseByte = zToByte(baseDepth);
  for (let pixel = 0; pixel < nearest.length; pixel++) {
    const at = pixel * 4, source = nearest[pixel] * 4;
    const depth = aux[at];
    const metres = depth ? Math.max(0, baseHeight + (baseByte - depth) * metresPerByte) : 0;
    rgba.set(albedo.subarray(source, source + 3), at);
    rgba[at + 3] = depth ? 255 : 0;
    normal[at] = aux[source + 2];
    normal[at + 1] = aux[source + 3];
    normal[at + 2] = Math.min(255, Math.round(metres / 8 * 255));
    normal[at + 3] = 255 - (mat?.[pixel * 2 + 1] ?? 0);
  }
  for (const [channel, data] of [['a', rgba], ['n', normal]]) {
    writeFileSync(new URL(`wadi_${name}_${channel}.png`, output), encodePNG({ width, height, data }));
  }
}
