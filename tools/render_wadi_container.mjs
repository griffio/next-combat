// Bake the paired Wadi container roofs using the local Pixelcore skill.
// Run this before `python3 tools/render_sprites.py --wadi-only` when editing the art.
import { mkdirSync, writeFileSync } from 'node:fs';
import { zToByte } from '../.agents/skills/pixelcore/assets/engine/gfx/depth.js';
import { PixelBuf } from '../.agents/skills/pixelcore/assets/engine/gfx/pixelbuf.js';
import {
  bakeOcclusion, formBevel, formFlat, formRidged, paintSurface,
  patternOf, patternSum, shapePoly, shapeRect,
} from '../.agents/skills/pixelcore/assets/engine/paint/index.js';
import { encodePNG } from '../.agents/skills/pixelcore/scripts/lib/png.mjs';

// The existing atlas slot and world footprint depict two separate containers.
const width = 244, height = 124;
const roofDepth = 0.54;
const art = new PixelBuf(width, height);
const rows = [
  {
    y: 3, skin: [0x654a36, 0x78583f, 0x896748, 0x987655, 0xa38260],
    rail: [0x53473b, 0x685747, 0x7d6952],
    repair: { x: 36, y: 16, w: 24, h: 18, ramp: [0x6f6455, 0x827463, 0x95836e] },
    seed: 41,
  },
  {
    y: 65, skin: [0x4d5344, 0x626653, 0x747864, 0x81856e, 0x93977b],
    rail: [0x454e43, 0x5d6657, 0x76816e],
    repair: { x: 177, y: 24, w: 35, h: 19, ramp: [0x555c51, 0x686f60, 0x7c8270] },
    seed: 73,
  },
];
const left = 3, right = width - left, roofHeight = 56;

for (const { y, skin, rail, repair, seed } of rows) {
  const bottom = y + roofHeight;
  const outline = shapePoly([
    [left + 2, y], [right - 2, y], [right, y + 2], [right, bottom - 2],
    [right - 2, bottom], [left + 2, bottom], [left, bottom - 2], [left, y + 2],
  ]);
  paintSurface(art, outline, formBevel(outline, { width: 3, tilt: 0.53 }),
    { ramp: rail }, { z: 0.522 });

  const roof = shapeRect(left + 6, y + 4, right - left - 12, roofHeight - 8);
  const ribs = formRidged(formFlat({ origin: [left + 6, y + 4] }), {
    along: 'v', period: 11, profile: 'round', depth: 4, tilt: 0.42,
  });
  const weathering = patternSum(
    patternOf('grain', { cell: [34, 25], align: 'cols', small: 0, seed }),
    patternOf('streaks', { cell: [9, 32], along: 'v', amount: 0.22, seed }),
  );
  paintSurface(art, roof, ribs, {
    ramp: skin, pattern: weathering, wear: { amount: 0.10, step: -1, run: 8, cluster: 18 }, seed,
  }, { z: roofDepth, ztest: false });

  const patchY = y + repair.y;
  const patch = shapePoly([
    [repair.x, patchY], [repair.x + repair.w - 4, patchY],
    [repair.x + repair.w, patchY + 4], [repair.x + repair.w, patchY + repair.h],
    [repair.x, patchY + repair.h],
  ]);
  paintSurface(art, patch, ribs, { ramp: repair.ramp }, { z: roofDepth - 0.009 });

  for (const x of [left + 1, right - 8]) {
    for (const cornerY of [y + 1, bottom - 7]) {
      const fitting = shapeRect(x, cornerY, 7, 6);
      paintSurface(art, fitting, formBevel(fitting, { width: 2, tilt: 0.45 }),
        { ramp: rail, body: 2 }, { z: 0.503 });
    }
  }
}
bakeOcclusion(art, { reach: 4, gap: 4, contact: 0.16, crevice: 0.21 });

const albedo = new Uint8Array(width * height * 4);
const normal = new Uint8Array(albedo.length);
const roofByte = zToByte(roofDepth);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
for (let y = 0; y < height; y++) {
  const { y: rowY } = rows[y < height / 2 ? 0 : 1];
  for (let x = 0; x < width; x++) {
    const pixel = y * width + x;
    const offset = pixel * 4;
    const depth = art.aux[offset];
    // Copy adjacent roof colour into the transparent padding for the mip filters.
    const padding = (clamp(y, rowY + 2, rowY + roofHeight - 3) * width + clamp(x, left + 3, right - 4)) * 4;
    const source = depth ? offset : padding;
    albedo.set(art.albedo.subarray(source, source + 3), offset);
    albedo[offset + 3] = depth ? 255 : 0;

    // Next Combat stores signed XY, physical height over an 8 m range, and remaining ambient light.
    const metres = depth ? 1.68 + (roofByte - depth) * 0.014 : 0;
    normal[offset] = art.aux[source + 2];
    normal[offset + 1] = art.aux[source + 3];
    normal[offset + 2] = Math.round(metres / 8 * 255);
    normal[offset + 3] = 255 - (art.mat?.[pixel * 2 + 1] ?? 0);
  }
}

const output = new URL('../assets/atlas/pixelcore/', import.meta.url);
mkdirSync(output, { recursive: true });
for (const [channel, data] of [['a', albedo], ['n', normal]]) {
  writeFileSync(new URL(`wadi_container_${channel}.png`, output), encodePNG({ width, height, data }));
}
