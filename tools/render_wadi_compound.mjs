// Bake the command post, east wall ends and floodlight housing using the local Pixelcore skill.
import { PixelBuf } from '../.agents/skills/pixelcore/assets/engine/gfx/pixelbuf.js';
import {
  formBevel, formFlat, formRidged, paintSurface, patternOf,
  shapeEllipse, shapePoly, shapeRect,
} from '../.agents/skills/pixelcore/assets/engine/paint/index.js';

import { saveWadiSprite as save, slab } from './wadi_pixelcore.mjs';

const steel = { ramp: [0x485052, 0x626963, 0x7a7e6c] };
const aggregate = { ramp: [0x605848, 0x766b55, 0x8d8167, 0x9e9075],
  pattern: patternOf('grain', { cell: [17, 12], seed: 91 }) };
const concrete = { ramp: [0x827965, 0x928976, 0xa29a84, 0xb2a88e, 0xc0b59b],
  pattern: patternOf('grain', { cell: [29, 18], align: 'cols', small: 0, seed: 37 }),
  wear: { amount: 0.11, run: 9, cluster: 19 }, seed: 37 };

const bunker = new PixelBuf(195, 135);
const apron = shapePoly([[3, 19], [25, 19], [25, 4], [172, 4], [172, 13], [192, 13],
  [192, 119], [164, 119], [164, 131], [19, 131], [19, 116], [3, 116]]);
slab(bunker, apron, 0.589, aggregate, 4);
const mainRoof = shapePoly([[25, 12], [172, 12], [172, 92], [149, 92], [149, 106],
  [25, 106], [13, 96], [13, 27]]);
slab(bunker, mainRoof, 0.515, concrete, 7, 0.68);
const upperRoof = shapePoly([[29, 18], [153, 18], [163, 28], [163, 79], [144, 91], [29, 91]]);
slab(bunker, upperRoof, 0.493, concrete, 5, 0.62);
for (const x of [63, 108]) {
  const joint = shapeRect(x, 24, 3, 61);
  paintSurface(bunker, joint, formBevel(joint, { width: 2, profile: 'groove', tilt: 0.48 }),
    { ramp: concrete.ramp, body: 1 }, { z: 0.493, ztest: false });
}
slab(bunker, shapeRect(14, 104, 35, 15), 0.542, concrete, 3);
slab(bunker, shapeRect(19, 115, 25, 10), 0.558, concrete, 3);
slab(bunker, shapeRect(154, 90, 32, 26), 0.535, steel, 3);
const canopy = shapeRect(153, 88, 34, 18);
paintSurface(bunker, canopy, formRidged(formFlat({ origin: [153, 88] }), {
  along: 'v', period: 8, profile: 'round', tilt: 0.50, depth: 3,
}), { ramp: [0x5f6451, 0x76795e, 0x8c8d6e] }, { z: 0.510 });
slab(bunker, shapeRect(112, 32, 31, 15), 0.478, steel, 3);
for (const x of [115, 120, 125, 130, 135]) slab(bunker, shapeRect(x, 35, 2, 9), 0.471, concrete, 1);
slab(bunker, shapeEllipse(49, 66, 10, 8), 0.48, steel, 3);
slab(bunker, shapeRect(34, 64, 30, 4), 0.458, steel, 2);
slab(bunker, shapeRect(46, 54, 4, 23), 0.459, steel, 2);
save('bunker', bunker, 0.589, 1.50, 0.027);

const wall = new PixelBuf(193, 79);
const basket = { ramp: [0x665947, 0x83725a, 0xa49172, 0xb19c7b, 0xc1aa86],
  pattern: patternOf('clumps', { cell: [9, 8], jitter: 0.28, step: -1, relief: 2, seed: 29 }) };
slab(wall, shapeRect(3, 3, 187, 73), 0.573, aggregate, 5);
for (let bay = 0; bay < 5; bay++) {
  const x = 4 + bay * 37;
  const cage = shapeRect(x, 6 + (bay % 2) * 2, 36, 65 - (bay % 2) * 3);
  slab(wall, cage, 0.537, basket, 6, 0.72);
  slab(wall, shapeRect(x + 1, 8, 3, 63), 0.524, steel, 2);
  for (const y of [16, 37, 58]) slab(wall, shapeRect(x + 3, y, 31, 2), 0.527, steel, 1);
}
const marker = { ramp: [0x91774b, 0xb69b5f, 0xceaf72] };
for (const x of [5, 168]) {
  const cap = shapeRect(x, 10, 20, 57);
  const bevel = formBevel(cap, { width: 4, tilt: 0.54 });
  paintSurface(wall, cap, bevel, steel, { z: 0.510 });
  for (const y of [15, 36, 57]) {
    const stripe = shapePoly([[x + 3, y + 5], [x + 17, y], [x + 17, y + 6], [x + 3, y + 11]]);
    paintSurface(wall, stripe, bevel, marker, { z: 0.510 });
  }
}
save('gate_bastion', wall, 0.573, 1.29, 0.025);

const fixture = new PixelBuf(55, 46);
slab(fixture, shapeRect(4, 13, 20, 20), 0.615, aggregate, 3);
slab(fixture, shapeEllipse(15, 23, 7, 7), 0.565, steel, 3);
slab(fixture, shapeRect(12, 21, 28, 5), 0.456, steel, 2);
for (const y of [11, 24]) {
  slab(fixture, shapeRect(20, y, 18, 12), 0.421, steel, 3);
  slab(fixture, shapeRect(24, y + 3, 10, 6), 0.413, { ramp: [0x756e59, 0x8b8068, 0xaaa083] }, 2);
}
save('floodlight', fixture, 0.615, 0.16, 0.069);
