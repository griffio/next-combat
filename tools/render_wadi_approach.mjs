// Bake the East Gate art trial from the local Pixelcore skill.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PixelBuf } from '../.agents/skills/pixelcore/assets/engine/gfx/pixelbuf.js';
import {
  formFlat, formPlane, formRidged, formRound, paintSurface, patternOf, shapeCurve, shapeEllipse, shapePoly, shapeRect,
} from '../.agents/skills/pixelcore/assets/engine/paint/index.js';
import { makeRng } from '../src/util.js';
import { saveWadiSprite, slab } from './wadi_pixelcore.mjs';

function dome(art, x, y, rx, ry, z, material) {
  const shape = shapeEllipse(x, y, rx, ry);
  const form = formRound({ of: 'dome', box: [shape.x, shape.y, shape.w, shape.h], tilt: [0.52, -0.49], depth: 4 });
  paintSurface(art, shape, form, material, { z });
}

const cloth = { ramp: [0x605b46, 0x777359, 0x888465, 0x999471, 0xa8a17d],
  pattern: patternOf('grain', { cell: [11, 8], small: 0, seed: 41 }) };
const helmet = { ramp: [0x676752, 0x858671, 0x9b9c7e, 0xafab8d] };
const pack = { ramp: [0x50523e, 0x686a52, 0x7c7d61] };
const webbing = { ramp: [0x757059, 0x8d8666, 0xa69d79] };
const steel = { ramp: [0x292e2e, 0x3c4545, 0x565f5c] };

// +X is forward. The existing leg cycles use the same centre and stance scale.
const poses = [
  { name: 'stand', w: 131, h: 55, back: -1, length: 8, span: 10, head: 4, reach: 15, elbows: 12, packX: -16, packW: 11, allow: 1.55 },
  { name: 'crouch', w: 131, h: 55, back: 1, length: 11, span: 11, head: 10, reach: 20, elbows: 14, packX: -17, packW: 13, allow: 1.09 },
  { name: 'prone', w: 164, h: 59, back: -4, length: 18, span: 10, head: 22, reach: 36, elbows: 17, packX: -16, packW: 16, allow: 0.33 },
];
for (const { name, w, h, back, length, span, head, reach, elbows, packX, packW, allow } of poses) {
  const art = new PixelBuf(w, h), x = Math.floor(w / 2), y = Math.floor(h / 2);
  dome(art, x + back, y, length, span, 0.55, cloth);
  for (const side of [-1, 1]) {
    const arm = shapeCurve([[x + back + 3, y + side * 7], [x + head + 4, y + side * elbows],
      [x + reach - 3, y + 5]], { width: 6, tension: 0.3 });
    slab(art, arm, 0.554, cloth, 2);
    dome(art, x + head + 4, y + side * elbows, 4, 3, 0.541, pack);
  }
  slab(art, shapeRect(x + packX, y - 8, packW, 16), 0.519, pack, 4);
  for (const side of [-1, 1]) {
    slab(art, shapeRect(x + packX + 2, y + side * 5 - 1, packW + 1, 2), 0.508, webbing, 1);
    slab(art, shapeRect(x + back - 3, y + side * 9 - 2, 7, 4), 0.526, webbing, 2);
  }
  dome(art, x + head, y, 7, 7, 0.498, pack);
  dome(art, x + head + 1, y, 6, 6, 0.485, helmet);
  slab(art, shapeRect(x + reach - 12, y + 3, 20, 4), 0.508, steel, 2);
  slab(art, shapeRect(x + reach + 5, y + 4, 12, 2), 0.514, steel, 1);
  dome(art, x + reach - 3, y + 4, 4, 3, 0.491, webbing);
  saveWadiSprite(`sol_marine_${name}_rifle`, art, 0.55, allow, 0.008);
}

const body = { ramp: [0x72705f, 0x8e8a72, 0xaeaa8f, 0xc5bea5, 0xd1c9ae],
  pattern: patternOf('grain', { cell: [24, 17], seed: 71, small: 0 }) };
const tyres = { ramp: [0x242726, 0x343633, 0x484a42] };
const bed = { ramp: [0x565046, 0x6b6456, 0x817866, 0x958b74] };
const glass = { ramp: [0x303c40, 0x48595d, 0x65777a] };
const pickup = new PixelBuf(235, 125);
for (const y of [15, 92]) {
  for (const x of [42, 166]) slab(pickup, shapeRect(x, y, 36, 18), 0.56, tyres, 7);
}
const chassis = shapePoly([[18, 26], [203, 26], [216, 41], [216, 85], [203, 101], [18, 101]]);
slab(pickup, chassis, 0.551, steel, 7);
const cargo = shapeRect(24, 35, 82, 56);
paintSurface(pickup, cargo, formRidged(formFlat({ origin: [24, 35] }), {
  along: 'u', period: 10, profile: 'round', depth: 3, tilt: 0.39,
}), bed, { z: 0.534, ztest: false });
for (const y of [27, 90]) slab(pickup, shapeRect(20, y, 88, 9), 0.512, body, 3);
slab(pickup, shapeRect(18, 30, 9, 68), 0.51, body, 3);
const cab = shapePoly([[103, 30], [150, 30], [181, 41], [181, 85], [150, 97], [103, 97]]);
slab(pickup, cab, 0.48, glass, 4);
const windshield = shapePoly([[149, 35], [176, 43], [176, 83], [149, 92]]);
paintSurface(pickup, windshield, formPlane({ normal: [0.51, 0] }), glass, { z: 0.466 });
slab(pickup, shapeRect(105, 33, 48, 60), 0.445, body, 7, 0.65);
slab(pickup, shapePoly([[175, 33], [203, 33], [213, 44], [213, 82], [203, 93], [175, 93]]), 0.484, body, 7);
slab(pickup, shapeRect(182, 48, 26, 29), 0.471, body, 5);
for (const y of [36, 85]) slab(pickup, shapeRect(207, y, 8, 7), 0.471, { ramp: [0xb8a47e, 0xdad0ad] }, 2);
saveWadiSprite('technical_hull', pickup, 0.55, 0.68, 0.031);

const turret = new PixelBuf(140, 66);
dome(turret, 68, 33, 14, 14, 0.549, steel);
slab(turret, shapeRect(55, 26, 38, 14), 0.49, steel, 3);
slab(turret, shapeRect(84, 30, 41, 6), 0.481, steel, 2);
slab(turret, shapeRect(57, 42, 24, 10), 0.502, pack, 3);
saveWadiSprite('technical_turret', turret, 0.55, 0.94, 0.044);

// Seamless gravel. The shader places it along the road shoulder using its existing road profile.
const size = 512, ground = new PixelBuf(size, size);
paintSurface(ground, shapeRect(0, 0, size, size), formFlat(), { ramp: [0x8b7d64] }, { z: 0.61 });
const rng = makeRng(4241);
const rockRamps = [[0x827663, 0x9b8c74, 0xb8a891], [0x9b8e77, 0xb1a389, 0xc5b89d], [0x716753, 0x867963, 0xa09277]];
for (let i = 0; i < 860; i++) {
  const x = rng.range(0, size), y = rng.range(0, size);
  const radius = rng.range(2.2, i < 140 ? 12.8 : 5.2), ry = radius * rng.range(0.44, 0.91);
  const material = { ramp: rockRamps[i % rockRamps.length], body: i % 5 === 0 ? 2 : 1 };
  const z = 0.58 - radius * 0.0015;
  for (const cy of [y - size, y, y + size]) for (const cx of [x - size, x, x + size]) {
    if (cx + radius >= 0 && cx - radius < size && cy + ry >= 0 && cy - ry < size) dome(ground, cx, cy, radius, ry, z, material);
  }
}

const colour = new Uint8Array(size * size * 3), normal = new Uint8Array(colour.length);
for (let pixel = 0; pixel < size * size; pixel++) {
  const source = pixel * 4, at = pixel * 3;
  colour.set(ground.albedo.subarray(source, source + 3), at);
  const nx = (ground.aux[source + 2] - 128) / 127;
  const ny = (ground.aux[source + 3] - 128) / 127;
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  normal[at] = Math.round(127.5 + nx * 127.5);
  normal[at + 1] = Math.round(127.5 - ny * 127.5);
  normal[at + 2] = Math.round(127.5 + nz * 127.5);
}
for (const [channel, bytes] of [['d', colour], ['n', normal]]) {
  const file = fileURLToPath(new URL(`../assets/tex/wadi_gate_grit_${channel}.webp`, import.meta.url));
  const python = 'from PIL import Image\nimport sys\ns=int(sys.argv[2])\nImage.frombytes("RGB",(s,s),sys.stdin.buffer.read()).save(sys.argv[1],lossless=True,method=4)';
  const result = spawnSync('python3', ['-c', python, file, String(size)], { input: bytes, stdio: ['pipe', 'inherit', 'inherit'] });
  if (result.status !== 0) throw new Error(`Could not write ${file}`, { cause: result.error });
}
