import { distToSeg, fbm, makeRng, smoothstep } from '../util.js';
import { copyBattlefield, stampBuildings } from './battlefield.js';
import { scatter } from './mapgen.js';
import { Terrain, F } from './terrain.js';

const SIZE = 1000;
const FORD = { y: 224, w: 18, height: 0.1, flags: F.FOOT_ONLY };
const MILL = { y: 500, w: 24, height: 3.1, flags: F.BRIDGE };
const RAIL = { y: 776, w: 12, height: 2.6, flags: F.BRIDGE | F.FOOT_ONLY };
const CROSSINGS = [FORD, MILL, RAIL];
const GRAVEL_BAR = [278, 309, 352, 5.2]; // first, widest and last rows, then the maximum east-bank inset
const gravelBarInset = y => GRAVEL_BAR[3] * smoothstep(GRAVEL_BAR[0], GRAVEL_BAR[1], y) * (1 - smoothstep(GRAVEL_BAR[1], GRAVEL_BAR[2], y));
const riverX = y => 500 + 28 * Math.sin((y - 490) / 110) + 30 * Math.sin((y - 485) / 197);
const riverHalf = y => 25 + 4 * Math.sin(y / 94) - 8 * Math.exp(-0.5 * ((y - FORD.y) / 65) ** 2);
const west = y => riverX(y) - riverHalf(y), east = y => riverX(y) + riverHalf(y) - gravelBarInset(y);

const FLAGS = [
  { id: 'A', name: 'Gravel Ford', x: Math.round(west(FORD.y) - 9), y: FORD.y, staging: [[310, 183], [570, 272]] },
  { id: 'B', name: 'Mill Bridge', x: Math.round(east(MILL.y) + 9), y: MILL.y, staging: [[350, 553], [658, 457]] },
  { id: 'C', name: 'Rail Footbridge', x: Math.round(west(RAIL.y) - 9), y: RAIL.y, staging: [[391, 826], [684, 734]] },
];
const SPAWNS = {
  attack: { face: 0, inf: [[159, 206], [188, 535], [218, 847], [212, 567], [242, 749]], apc: [[226, 567]] },
  defend: { face: Math.PI, inf: [[739, 263], [813, 435], [841, 758], [786, 432], [791, 826]], apc: [[772, 432]] },
};
const ZONES = { attack: [108, 138, 269, 893], defend: [704, 161, 925, 892] };
const RAILWAY = [[659, 0], [640, 178], [632, 354], [642, 475], [615, 606], [616, 745], [639, 874], [650, 1000]];
// One row per metre. Float offsets from the map centre keep the GPU shoreline smooth up close.
const riverRows = new Float32Array(SIZE * 4);
for (let y = 0, segment = 1; y < SIZE; y++) {
  const at = y + 0.5;
  if (at > RAILWAY[segment][1]) segment++;
  const [ax, ay] = RAILWAY[segment - 1], [bx, by] = RAILWAY[segment];
  const slope = (bx - ax) / (by - ay);
  riverRows.set([west(at) - SIZE / 2, east(at) - SIZE / 2, ax + (at - ay) * slope - SIZE / 2, slope], y * 4);
}
const SCENERY = {
  riverRows,
  gravelBar: GRAVEL_BAR,
  groundCover: [347, 2, 710, 998],
  props: [
    { kind: 'timber', x: 394, y: 244, rot: 0.09, w: 3.4, h: 1.6, height: 0.75 },
    { kind: 'timber', x: west(257) - 3.5, y: 257, rot: -0.9, w: 2.7, h: 0.8, height: 0.38 },
    { kind: 'gatepost', x: west(MILL.y) - 8, y: 486.7, rot: 0, w: 0.75, h: 0.8, height: 1.1 },
    { kind: 'gatepost', x: west(MILL.y) - 8, y: 513.3, rot: 0, w: 0.75, h: 0.8, height: 1.1 },
    { kind: 'timber', x: 368, y: 529, rot: -0.12, w: 5.2, h: 2.1, height: 1.0 },
    { kind: 'timber', x: 628, y: 800, rot: 0.17, w: 3.3, h: 1.35, height: 0.65 },
  ],
  perfViews: [
    { name: 'wide', x: 490, y: 498, dx: 20, dy: 4, span: 1120 },
    { name: 'gravel ford', x: west(FORD.y) - 17, y: FORD.y - 5, dx: 42, dy: 10, span: 160 },
    { name: 'mill bridge', x: west(MILL.y) - 9, y: MILL.y + 6, dx: 33, dy: -7, span: 53 },
    { name: 'rail footbridge', x: east(RAIL.y) - 9, y: RAIL.y + 8, dx: 28, dy: -10, span: 64 },
  ],
};
const ROADS = [
  { w: 11, pts: [[3, 576], [193, 566], [322, 553], [367, 519], [416, 500], [591, 500], [666, 465], [801, 415], [997, 399]] },
  { w: 6, pts: [[159, 207], [309, 185], [349, 204], [375, 224], [511, 224], [570, 272], [752, 265]] },
  { w: 6, pts: [[218, 847], [380, 827], [431, 801], [461, 776], [605, 776], [644, 763], [688, 736], [841, 758]] },
  { w: 5, pts: [[310, 183], [278, 328], [301, 475], [322, 553], [347, 696], [380, 827]] },
  { w: 5, pts: [[570, 272], [648, 349], [666, 465], [681, 599], [688, 736], [766, 846]] },
];
// The banks and spoil piles screen the staging grounds. The lanes bend around their ends.
const BANKS = [
  [356, 223, 8, 32, 40], [536, 241, 9, 30, 45],
  [406, 541, 8, 39, 30], [600, 455, 8.5, 30, 32],
  [461, 797, 8, 32, 36], [625, 768, 8.5, 36, 35],
  [264, 390, 8, 85, 88], [750, 565, 7, 100, 83],
  [556, 338, 6.8, 27, 41],
  [410, 660, 4.5, 52, 50], [575, 634, 5.8, 40, 45], [428, 733, 9, 35, 41],
];
const WOODS = [
  [230, 326, 75, 106, 0.82], [243, 668, 115, 87, 0.78],
  [346, 901, 93, 81, 0.82], [686, 668, 70, 81, 0.86],
  [663, 332, 79, 68, 0.72], [800, 895, 100, 69, 0.75],
  [363, 104, 76, 69, 0.65], [552, 99, 65, 81, 0.72],
];
const BUILDINGS = [
  [355, 526, 22, 15, -0.12, 8, 'mill', 'Old Mill'],
  [336, 509, 13, 9, 0.15, 5, 'shed', 'Mill Store'],
  [594, 514, 14, 10, -0.08, 5, 'house', 'Toll House'],
  [650, 435, 24, 11, -0.21, 6.5, 'barn', 'Goods Shed'],
  [636, 798, 12, 9, 0.17, 5, 'shed', 'Signal Cabin'],
  [402, 244, 12, 8, 0.12, 4.5, 'shed', 'Gravel Store'],
];
const WALLS = [
  [[333, 539], [358, 543], [375, 536]],
  [[566, 516], [586, 522], [611, 521]],
  [[418, 204], [403, 202], [395, 208]],
  [[492, 789], [474, 790], [461, 784]],
];
const LANDMARKS = [
  ...FLAGS.map(({ name, x, y }) => ({ name, x, y, kind: 'flag' })),
  { name: 'Old Mill', x: 355, y: 526, kind: 'village' },
  { name: 'Goods Shed', x: 650, y: 435, kind: 'village' },
  { name: 'West Ford Track', x: 310, y: 183, kind: 'road' },
  { name: 'East Ford Track', x: 570, y: 272, kind: 'road' },
  { name: 'Mill Yard', x: 350, y: 553, kind: 'field' },
  { name: 'Rail Yard', x: 658, y: 457, kind: 'field' },
  { name: 'Willow Track', x: 391, y: 826, kind: 'road' },
  { name: 'Rail Embankment', x: 684, y: 734, kind: 'road' },
];

function buildMillCrossing(seed) {
  const T = new Terrain(SIZE, SIZE, 2);
  T.water = 0;
  const { nx, ny, cell } = T;
  const rng = makeRng(seed * 7919 + 13);
  for (let cy = 0; cy < ny; cy++) {
    const y = (cy + 0.5) * cell, center = riverX(y), half = riverHalf(y);
    const inset = gravelBarInset(y);
    const crossing = CROSSINGS.find(c => Math.abs(y - c.y) <= c.w * 0.5 + 10);
    for (let cx = 0; cx < nx; cx++) {
      const x = (cx + 0.5) * cell, k = cy * nx + cx;
      const baseOffset = Math.abs(x - center) - half;
      const offset = baseOffset + (x > center ? inset : 0);
      const rough = fbm(x / 90, y / 90, 3, seed);
      let height = 3 + 2.2 * (rough - 0.5) + 2.7 * smoothstep(0, 85, offset);
      for (const [hx, hy, h, sx, sy] of BANKS) height += h * Math.exp(-0.5 * (((x - hx) / sx) ** 2 + ((y - hy) / sy) ** 2));
      if (x > center && x > 568 && x < 699) {
        let d = Infinity;
        for (let i = 1; i < RAILWAY.length; i++) d = Math.min(d, distToSeg(x, y, ...RAILWAY[i - 1], ...RAILWAY[i]));
        height += 3.8 * Math.exp(-0.5 * (d / 10) ** 2);
      }
      const wet = offset < 0;
      if (wet) {
        height = -0.4 - 2.5 * smoothstep(0, half, -offset);
        T.flags[k] |= F.WATER;
      } else if (inset > 0 && x > center && baseOffset < 4) {
        // The exposed bar sits just above the water and rises back into the old bank.
        const blend = (1 - smoothstep(-0.6, 4, baseOffset)) * (baseOffset < 0 ? 1 : smoothstep(0, 3.1, inset));
        height += (0.38 + offset * 0.16 - height) * blend;
      }
      if (crossing) {
        const across = Math.abs(y - crossing.y);
        const onDeck = across < crossing.w * 0.5;
        const approach = smoothstep(45, 8, offset) * smoothstep(crossing.w * 0.5 + 10, crossing.w * 0.5 - 1, across);
        if (!wet) height += (crossing.height - height) * approach;
        if (onDeck && offset < 6) {
          height = crossing.height;
          T.flags[k] = F.ROAD | crossing.flags;
          T.splat[k * 4 + (crossing === MILL ? 3 : 2)] = 255;
        }
      }
      T.ground[k] = height;
      if (offset < 3 || T.flags[k] & F.FOOT_ONLY) continue;
      for (const [wx, wy, rx, ry, density] of WOODS) {
        const radius = Math.hypot((x - wx) / rx, (y - wy) / ry);
        if (radius > 1.2) continue;
        const d = radius + (fbm(x / 35, y / 35, 2, seed + 21) - 0.5) * 0.52;
        T.veg[k] = Math.max(T.veg[k], density * smoothstep(1.04, 0.74, d));
      }
    }
  }

  for (const { w, pts } of ROADS) for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    T.stampLine(...a, ...b, w + 4, k => {
      if (T.flags[k] & (F.WATER | F.BRIDGE | F.FOOT_ONLY)) return;
      const x = (k % nx + 0.5) * cell, y = (Math.floor(k / nx) + 0.5) * cell;
      const d = distToSeg(x, y, ...a, ...b), wear = smoothstep(w / 2 + 2, w / 2 - 1, d);
      T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], Math.round(wear * 255));
      T.veg[k] = Math.min(T.veg[k], 1 - wear);
      if (d < w / 2) T.flags[k] |= F.ROAD;
    });
  }
  for (let i = 1; i < RAILWAY.length; i++) {
    T.stampLine(...RAILWAY[i - 1], ...RAILWAY[i], 6, k => {
      T.veg[k] = 0;
      T.rubble[k] = 0.31;
      T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], 110);
    });
  }
  for (const wall of WALLS) for (let i = 1; i < wall.length; i++) {
    T.stampLine(...wall[i - 1], ...wall[i], 2.2, k => {
      T.obj[k] = 1.15; T.flags[k] |= F.WALL; T.veg[k] = 0;
    });
  }
  const buildings = stampBuildings(T, BUILDINGS);
  const trees = [];
  for (const [x, y, rx, ry] of WOODS) {
    const points = scatter(rng, x - rx, y - ry, x + rx, y + ry, Math.round(rx * ry / 14), 7.4,
      (tx, ty) => T.inBounds(tx, ty) && T.vegAt(tx, ty) > 0.38
        && !buildings.some(b => Math.hypot(tx - b.x, ty - b.y) < b.r + 4));
    for (const [tx, ty] of points) trees.push({ x: tx, y: ty, r: rng.range(3, 4.8), v: rng.int(0, 5), rot: rng() * Math.PI * 2, state: 0 });
  }
  return {
    name: 'Mill Crossing', seed, w: SIZE, h: SIZE, terrain: T, buildings, trees,
    landmarks: LANDMARKS, flags: FLAGS, spawns: SPAWNS, zones: ZONES,
    flank: [2, 2], transportStage: [[316, 562], [692, 443]],
    threats: [{ x: 760, y: 500 }, { x: 230, y: 500 }],
    ford: { x0: west(FORD.y) - 65, x1: east(FORD.y) + 65, y: FORD.y, width: FORD.w },
    bridges: [MILL, RAIL].map(c => ({ x0: west(c.y) - 4, x1: east(c.y) + 4, y: c.y, width: c.w, foot: c === RAIL })),
    railway: RAILWAY, roads: ROADS, scenery: SCENERY, walls: WALLS, positions: [], hedges: [], minePlan: [],
  };
}

const built = new Map();
export function makeMillCrossing(seed = 52) {
  if (!built.has(seed)) built.set(seed, buildMillCrossing(seed));
  return copyBattlefield(built.get(seed));
}
