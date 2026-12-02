import { distToSeg, fbm, makeRng, smoothstep } from '../util.js';
import { copyBattlefield, stampBuildings } from './battlefield.js';
import { scatter } from './mapgen.js';
import { F, Terrain } from './terrain.js';

const SIZE = 1000;
const BLUE_FACE = -Math.PI / 4, RED_FACE = Math.PI * 3 / 4;
const FLAGS = [
  { id: 'A', name: 'Tram Gate', x: 620, y: 650, staging: [[550, 746], [710, 574]] },
  { id: 'B', name: 'Market Court', x: 510, y: 511, staging: [[414, 637], [590, 386]] },
  { id: 'C', name: 'Laundry Yard', x: 352, y: 379, staging: [[260, 458], [437, 286]] },
];
const SPAWNS = {
  attack: { face: BLUE_FACE, inf: [[433, 868], [312, 776], [150, 587], [295, 770], [113, 638]], apc: [[305, 761]] },
  defend: { face: RED_FACE, inf: [[843, 469], [718, 253], [540, 159], [736, 258], [903, 435]], apc: [[726, 267]] },
};
const ZONES = { attack: [70, 532, 458, 898], defend: [511, 127, 933, 492] };
const ROADS = [
  { w: 17, pts: [[22, 850], [376, 835], [477, 805], [560, 731], [603, 737], [665, 687], [658, 666], [620, 650], [644, 623], [721, 620], [731, 589], [710, 574], [782, 516], [845, 465], [980, 405]] },
  { w: 14, pts: [[302, 942], [314, 765], [360, 704], [414, 637], [427, 611], [483, 611], [526, 571], [510, 511], [534, 491], [590, 486], [590, 386], [620, 342], [719, 263], [961, 244]] },
  { w: 9, pts: [[55, 705], [155, 584], [206, 520], [260, 458], [277, 471], [329, 445], [340, 413], [349, 393], [352, 379], [410, 348], [437, 286], [522, 190], [617, 73]] },
  { w: 14, pts: [[216, 508], [289, 546], [342, 594], [414, 637], [482, 685], [560, 731]] },
  { w: 12, pts: [[437, 286], [529, 327], [590, 386], [637, 435], [696, 495], [710, 574]] },
];
const TRAMWAYS = [
  { pts: ROADS[0].pts },
  { pts: [[292, 838], [325, 854], [360, 861]], siding: true },
  { pts: [[382, 861], [415, 844], [432, 844]], siding: true },
  { pts: [[456, 844], [483, 825], [507, 778]], siding: true },
];
const BUILDINGS = [
  [411, 788, 78, 21, 0.12, 10, 'depot', 'Tram Depot'],
  [498, 739, 68, 21, 0.12, 9, 'depot', 'Carriage Shed'],
  [516, 802, 40, 26, 0.08, 10, 'warehouse', 'Spare Parts Store'],
  [444, 844, 23, 5.5, 0, 4.4, 'tram', 'Depot Tram'],
  [371, 861, 21, 5.5, 0, 4.4, 'tram', 'Shunting Tram'],
  [590, 699, 43, 18, -0.09, 9, 'warehouse', 'Gate Workshop'],
  [622, 677, 32, 16, 0.02, 9, 'warehouse', 'Gate Stores'],
  [685, 597, 26, 24, 0.08, 9, 'shop', 'Parcel Lane Corner'],
  [665, 570, 40, 20, 0.14, 8, 'warehouse', 'Parcel Office'],
  [752, 421, 85, 25, -0.18, 13, 'warehouse', 'Freight Warehouse'],
  [739, 512, 47, 22, 0.08, 9, 'warehouse', 'Freight Store'],
  [578, 606, 22, 44, -0.05, 8, 'shop', 'Tram Gatehouse'],
  [501, 458, 57, 19, 0.05, 11, 'shop', 'Auction Hall'],
  [439, 528, 25, 75, -0.035, 10, 'shop', 'West Arcade'],
  [551, 548, 16, 42, 0.07, 9, 'shop', 'Fish Hall'],
  [550, 601, 33, 19, 0.07, 8, 'shop', 'Bakers Row'],
  [484, 639, 57, 19, -0.06, 9, 'terrace', 'Market Street Houses'],
  [461, 574, 34, 29, 0.04, 10, 'warehouse', 'Coopers Stores'],
  [558, 455, 35, 28, -0.06, 10, 'shop', 'Printers Court'],
  [522, 410, 47, 25, 0.02, 10, 'terrace', 'Paper Mill Lane'],
  [615, 454, 32, 18, -0.02, 9, 'shop', 'East Arcade'],
  [373, 585, 45, 19, 0.11, 8, 'terrace', 'Stable Row'],
  [316, 348, 43, 15, -0.09, 7, 'shop', 'Washhouse'],
  [378, 413, 50, 19, 0.04, 8, 'terrace', 'Laundry Terrace'],
  [302, 424, 31, 18, -0.07, 8, 'shop', 'Laundry Boilers'],
  [287, 391, 24, 45, -0.1, 8, 'terrace', 'Dyers Row'],
  [406, 314, 27, 18, 0.02, 8, 'shop', 'Drying House'],
  [480, 330, 52, 19, 0.23, 8, 'terrace', 'North Court Houses'],
  [208, 461, 44, 22, 0.07, 9, 'warehouse', 'Coal Store'],
  [428, 437, 34, 24, 0.07, 10, 'warehouse', 'Dyers Warehouse'],
  [436, 479, 22, 23, -0.035, 9, 'shop', 'Potters Corner'],
];
const COURTS = [
  [510, 508, 75, 70, -0.05, 242],
  [353, 378, 62, 55, 0.07, 216],
  [623, 653, 61, 47, 0.08, 176],
  [413, 826, 142, 83, -0.07, 128],
  [746, 451, 107, 69, -0.15, 166],
  [181, 546, 49, 46, 0.11, 174],
  [553, 355, 62, 42, 0.12, 163],
];
const SCENERY = {
  // The same footprints used for paving get an individual stone colour.
  courtTones: COURTS.map(([x, y, w, h, rot], i) => [x, y, w, h, rot, [174, 153, 92, 96, 111, 130, 151][i]]),
  props: [
    { kind: 'drain', x: 626, y: 657, rot: 0.48, w: 1.1, h: 0.64, height: 0 },
    { kind: 'drain', x: 640, y: 634, rot: -0.85, w: 1.05, h: 0.62, height: 0 },
    { kind: 'drain', x: 516, y: 553, rot: 1.28, w: 1.16, h: 0.68, height: 0 },
    { kind: 'drain', x: 526, y: 487, rot: -0.68, w: 0.96, h: 0.57, height: 0 },
    { kind: 'gatepost', x: 613, y: 658, rot: 0.18, w: 0.53, h: 0.59, height: 0.86 },
    { kind: 'gatepost', x: 638, y: 644, rot: -0.10, w: 0.56, h: 0.54, height: 0.83 },
    { kind: 'timber', x: 535, y: 523, rot: 0.15, w: 2.15, h: 1.12, height: 0.43 },
    { kind: 'timber', x: 475, y: 512, rot: 1.42, w: 2.6, h: 0.93, height: 0.48 },
  ],
  perfViews: [
    { name: 'wide', x: 490, y: 498, dx: 20, dy: 4, span: 1120 },
    { name: 'tram gate', x: 601, y: 671, dx: 37, dy: -39, span: 112 },
    { name: 'market court', x: 506, y: 549, dx: 11, dy: -52, span: 56 },
    { name: 'depot siding', x: 363, y: 849, dx: 93, dy: -12, span: 73 },
  ],
};
const PAVED_BLOCKS = [
  [492, 507, 180, 116], [360, 386, 130, 95], [622, 381, 115, 92],
  [620, 652, 112, 104], [453, 748, 133, 112], [727, 470, 108, 85],
];
const WALLS = [
  [[305, 370], [305, 393], [335, 399]], [[355, 404], [383, 405], [388, 383]],
  [[325, 361], [346, 358]], [[368, 358], [389, 362]],
  [[471, 486], [463, 507], [464, 526]], [[480, 540], [499, 544]],
  [[565, 631], [585, 628], [596, 627]], [[681, 681], [703, 678], [706, 653]],
  [[756, 440], [776, 435], [794, 424]], [[377, 840], [419, 828]],
  [[153, 554], [174, 548], [181, 535]], [[537, 361], [564, 369]],
];
const GREEN = [
  [146, 317, 86, 77, .47], [818, 665, 99, 73, .56], [188, 794, 79, 64, .42],
  [653, 838, 84, 71, .5], [670, 143, 67, 65, .5], [373, 183, 60, 50, .5],
  [945, 803, 73, 63, .71], [172, 135, 99, 65, .48],
];
const LANDMARKS = [
  ...FLAGS.map(({ name, x, y }) => ({ name, x, y, kind: 'flag' })),
  { name: 'Tram Depot', x: 413, y: 793, kind: 'village' },
  { name: 'Freight Warehouse', x: 754, y: 426, kind: 'village' },
  { name: 'Carriage Lane', x: 550, y: 746, kind: 'road' },
  { name: 'Parcel Lane', x: 710, y: 574, kind: 'road' },
  { name: 'Stable Alley', x: 414, y: 637, kind: 'road' },
  { name: 'Paper Mill Lane', x: 590, y: 386, kind: 'road' },
  { name: 'Coal Yard', x: 260, y: 458, kind: 'field' },
  { name: 'Dyers Passage', x: 437, y: 286, kind: 'road' },
];

const overlaps = (x, y, w, h, [bx, by, bw, bh], gap = 5) =>
  Math.abs(x - bx) < (w + bw) / 2 + gap && Math.abs(y - by) < (h + bh) / 2 + gap;

// Street alignments and landmarks are hand laid. Seeded infill keeps the surrounding
// ward dense while reserving the lanes, staging yards, and objective rings.
function fillBlocks(rng) {
  const blocks = [...BUILDINGS];
  const clear = [...COURTS, ...FLAGS.flatMap(f => [[f.x, f.y, 55, 55], ...f.staging.map(s => [...s, 20, 20])]),
    ...Object.values(SPAWNS).flatMap(s => [...s.inf, ...s.apc].map(p => [...p, 21, 21]))];
  for (let row = 0, y = 121; y <= 883; y += 46, row++) for (let x = 82 + row % 3 * 19; x <= 928; x += 60) {
    const px = x + rng.range(-5, 5), py = y + rng.range(-4, 4);
    const w = rng.range(30, 49), h = rng.range(17, 29);
    const outside = Math.hypot((px - 500) / 433, (py - 495) / 444);
    const limit = rng.range(0.88, 1.2), shop = rng() < 0.3;
    const angle = rng.range(-0.11, 0.11), height = rng.range(6, 11.5);
    if (outside > limit) continue;
    if (clear.some(b => overlaps(px, py, w, h, b)) || blocks.some(b => overlaps(px, py, w, h, b, 8))) continue;
    if (ROADS.some(r => r.pts.slice(1).some((b, i) => distToSeg(px, py, ...r.pts[i], ...b) < r.w / 2 + Math.hypot(w, h) / 2 + 4))) continue;
    if (GREEN.some(([gx, gy, rx, ry]) => Math.hypot((px - gx) / rx, (py - gy) / ry) < 0.86)) continue;
    const kind = px > 655 && py < 590 ? 'warehouse' : shop ? 'shop' : 'terrace';
    blocks.push([px, py, w, h, angle, height, kind]);
  }
  return blocks;
}

function buildMarketWard(seed) {
  const T = new Terrain(SIZE, SIZE, 2), rng = makeRng(seed * 7919 + 13);
  const { nx, ny, cell } = T;
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    const x = (cx + 0.5) * cell, y = (cy + 0.5) * cell, k = cy * nx + cx;
    const rough = fbm(x / 112, y / 112, 3, seed);
    const rise = 2.4 * Math.exp(-0.5 * (((x - 760) / 152) ** 2 + ((y - 358) / 138) ** 2));
    const depot = 2.7 * Math.exp(-0.5 * (((x - 405) / 100) ** 2 + ((y - 820) / 33) ** 2));
    T.ground[k] = 4 + rise + depot + 2 * (rough - 0.5);
    for (const [gx, gy, rx, ry, density] of GREEN) {
      const r = Math.hypot((x - gx) / rx, (y - gy) / ry) + (rough - 0.5) * 0.28;
      T.veg[k] = Math.max(T.veg[k], density * smoothstep(1.08, 0.71, r));
    }
    let paving = 0;
    for (const [px, py, rx, ry] of PAVED_BLOCKS) {
      const r = Math.hypot((x - px) / rx, (y - py) / ry);
      paving = Math.max(paving, smoothstep(1.07, 0.66, r + (rough - 0.5) * 0.44));
    }
    T.splat[k * 4 + 1] = Math.round(205 * paving * (1 - T.veg[k]));
  }

  for (const r of ROADS) for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i];
    T.stampLine(...a, ...b, r.w + 9, k => {
      const x = (k % nx + 0.5) * cell, y = (Math.floor(k / nx) + 0.5) * cell, d = distToSeg(x, y, ...a, ...b);
      const stones = smoothstep(r.w / 2 + 1, r.w / 2 - 1, d);
      const walk = smoothstep(r.w / 2 + 4.5, r.w / 2 + 2, d);
      const s = k * 4;
      T.splat[s + 3] = Math.max(T.splat[s + 3], Math.round(255 * stones));
      T.splat[s + 1] = Math.max(T.splat[s + 1], Math.round(186 * walk));
      T.veg[k] *= 1 - walk;
      if (d < r.w / 2) T.flags[k] |= F.ROAD;
    });
  }
  for (const [x, y, w, h, angle, strength] of COURTS) {
    T.stampRect(x, y, w, h, angle, (k, u, v) => {
      const wear = smoothstep(0, 0.16, 1 - Math.max(Math.abs(u), Math.abs(v)));
      const s = k * 4;
      T.splat[s + 1] = Math.max(T.splat[s + 1], Math.round(strength * wear));
      T.splat[s + 3] = Math.round(T.splat[s + 3] * (1 - wear * 0.84));
      T.veg[k] *= 1 - wear;
    });
  }
  for (const wall of WALLS) for (let i = 1; i < wall.length; i++) {
    T.stampLine(...wall[i - 1], ...wall[i], 2.2, k => { T.obj[k] = 1.15; T.flags[k] |= F.WALL; T.veg[k] = 0; });
  }
  const plots = fillBlocks(rng);
  for (const [x, y, w, h, angle, , kind] of plots) {
    if (kind === 'tram') continue;
    T.stampRect(x, y, w + 17, h + 17, angle, (k, u, v) => {
      const s = k * 4 + 1, edge = 1 - Math.max(Math.abs(u), Math.abs(v));
      T.splat[s] = Math.max(T.splat[s], Math.round(160 * smoothstep(0, 0.28, edge)));
    });
  }
  const buildings = stampBuildings(T, plots);
  const trees = [];
  for (const [x, y, rx, ry] of GREEN) {
    const points = scatter(rng, x - rx, y - ry, x + rx, y + ry, Math.round(rx * ry / 26), 9,
      (tx, ty) => T.inBounds(tx, ty) && T.vegAt(tx, ty) > 0.26);
    for (const [tx, ty] of points) trees.push({ x: tx, y: ty, r: rng.range(2.7, 4.5), v: rng.int(0, 5), rot: rng() * Math.PI * 2, state: 0 });
  }
  const props = [
    ...[[484, 494, 0], [484, 505, 0], [484, 516, 0], [484, 527, 0],
      [531, 495, Math.PI], [532, 507, Math.PI], [531, 519, Math.PI], [529, 530, Math.PI],
      [360, 393, Math.PI / 2], [366, 393, Math.PI / 2]].map(([x, y, rot]) => ({ kind: 'market_stall', x, y, rot, height: 2.5, w: 6.8, h: 4.2 })),
    ...[[482, 501], [490, 516], [531, 501], [518, 531], [391, 781], [399, 782],
      [733, 443], [739, 447], [744, 441], [671, 596], [301, 410]].map(([x, y], i) => ({
      kind: i % 4 === 0 ? 'barrels' : i % 4 === 1 ? 'fruit' : 'crates', x, y, rot: rng.range(-0.2, 0.2), height: 1,
    })),
  ].filter(p => !(T.flagsAt(p.x, p.y) & (F.BUILDING | F.WALL)));
  return {
    name: 'Market Ward', seed, w: SIZE, h: SIZE, terrain: T, buildings, trees, props, roads: ROADS,
    landmarks: LANDMARKS, flags: FLAGS, spawns: SPAWNS, zones: ZONES, walls: WALLS, hedges: [], positions: [], minePlan: [],
    urban: true, tramways: TRAMWAYS, flank: [2, 0],
    scenery: {
      ...SCENERY,
      props: SCENERY.props.filter(p => !(T.flagsAt(p.x, p.y) & (F.BUILDING | F.WALL))
        && (p.kind === 'drain' || !(T.flagsAt(p.x, p.y) & F.ROAD))),
    },
    washlines: [[[325, 371], [344, 367]], [[361, 374], [378, 370]]],
    transportStage: [[406, 656], [620, 346]],
    threats: [{ x: 737, y: 300 }, { x: 286, y: 777 }],
  };
}

const built = new Map();
export function makeMarketWard(seed = 73) {
  if (!built.has(seed)) built.set(seed, buildMarketWard(seed));
  return copyBattlefield(built.get(seed));
}
