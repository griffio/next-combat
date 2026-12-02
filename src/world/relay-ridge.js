import { distToSeg, fbm, makeRng, smoothstep } from '../util.js';
import { copyBattlefield, stampBuildings } from './battlefield.js';
import { scatter } from './mapgen.js';
import { digPositions, makePositions } from './positions.js';
import { F, Terrain } from './terrain.js';

const SIZE = 1000;
const N = -Math.PI / 2, S = Math.PI / 2;
const SPAWNS = {
  attack: { face: N, inf: [[248, 744], [538, 745], [751, 743], [465, 760], [635, 729]] },
  defend: { face: S, inf: [[250, 250], [488, 250], [753, 250], [560, 236], [365, 266]] },
};
const ZONES = { attack: [164, 700, 836, 813], defend: [164, 187, 836, 300] };
const FLAGS = [
  { id: 'A', name: 'Quarry Cut', x: 232, y: 505, staging: [[219, 594], [254, 402]] },
  { id: 'B', name: 'Relay Hut', x: 495, y: 521, staging: [[550, 614], [449, 397]] },
  { id: 'C', name: 'East Saddle', x: 759, y: 495, staging: [[783, 589], [732, 405]] },
];
const MAST = { x: 514, y: 486, height: 22 };
const LANDMARKS = [
  ...FLAGS.map(({ name, x, y }) => ({ name, x, y, kind: 'flag' })),
  { name: 'Radio Mast', ...MAST, kind: 'hill' },
  { name: 'North Hollow', x: 490, y: 269, kind: 'field' },
  { name: 'South Hollow', x: 529, y: 731, kind: 'field' },
  { name: 'North Quarry Draw', x: 254, y: 402, kind: 'field' },
  { name: 'South Quarry Draw', x: 219, y: 594, kind: 'field' },
  { name: 'North Fold', x: 449, y: 397, kind: 'field' },
  { name: 'South Fold', x: 550, y: 614, kind: 'field' },
  { name: 'North Pine Draw', x: 732, y: 405, kind: 'wood' },
  { name: 'South Pine Draw', x: 783, y: 589, kind: 'wood' },
  { name: 'West Spur', x: 105, y: 513, kind: 'hill' },
  { name: 'East Spur', x: 921, y: 484, kind: 'hill' },
];
const BUILDINGS = [
  [509, 529, 19, 13, 0.19, 5.5, 'house', 'Relay Hut'],
  [265, 501, 17, 11, -0.24, 5, 'shed', 'Quarry Store'],
  [781, 486, 11, 9, 0.27, 4.5, 'shed', 'Forester’s Hut'],
];
const WALLS = [
  [[470, 535], [473, 553], [507, 548]],
  [[214, 509], [207, 488], [222, 478]],
  [[734, 493], [731, 474], [754, 468]],
];
const QUARRY_CUT = [189, 502, 45, 2.7]; // face centre, half length along the ridge, and cut depth
const RELAY_SOUTH_APPROACH = [468, 514, 584, 655]; // bounds around the track from South Fold to the hut
const EAST_SADDLE = [712, 458, 850, 638]; // surface treatment from South Pine Draw to the saddle
const TRACKS = [
  { w: 10, pts: [[233, 217], [248, 323], [254, 402], [267, 449], [239, 477], [232, 505], [244, 546], [219, 594], [220, 662], [251, 795]] },
  { w: 6, pts: [[495, 251], [467, 319], [449, 397], [459, 441], [482, 473], [480, 509], [495, 544], [530, 567], [550, 614], [547, 698], [529, 785]] },
  { w: 8, pts: [[760, 226], [749, 333], [732, 405], [744, 445], [768, 468], [759, 495], [752, 539], [783, 589], [786, 659], [754, 790]] },
  { w: 5, pts: [[248, 338], [367, 339], [439, 352], [573, 319], [653, 330], [748, 339]] },
  { w: 5, pts: [[220, 661], [330, 660], [464, 676], [547, 678], [657, 652], [786, 659]] },
];
// The draws end before the flags. Their last turn breaks sight down the length of the approach.
const DRAWS = [
  { pts: [[248, 316], [254, 402], [265, 435]], depth: 3.4, width: 12 },
  { pts: [[220, 672], [219, 594], [234, 565]], depth: 3.4, width: 12 },
  { pts: [[467, 323], [449, 397], [456, 427]], depth: 3.8, width: 13 },
  { pts: [[548, 687], [550, 614], [537, 580]], depth: 3.8, width: 13 },
  { pts: [[748, 333], [732, 405], [741, 432]], depth: 3.2, width: 13 },
  { pts: [[786, 667], [783, 589], [766, 557]], depth: 3.2, width: 13 },
];
// Paired berms from the Workers AI terrain sketch, widened and placed on the shoulders for the 2 m grid.
const BERMS = [
  [249, 445, 5.6, 62, 20], [233, 555, 5.6, 62, 20],
  [445, 445, 6.4, 62, 22], [552, 558, 6.4, 62, 22],
  [747, 449, 5.2, 65, 21], [775, 545, 5.2, 65, 21],
];
const HILLS = [
  [99, 516, 19, 88, 95], [342, 505, 14, 57, 77],
  [508, 481, 23, 98, 58], [645, 506, 15, 52, 81], [918, 489, 19, 84, 91],
  [360, 305, 5.5, 105, 36], [646, 700, 5.5, 105, 36],
];
const WOODS = [
  [93, 434, 94, 150, 0.86], [119, 635, 105, 95, 0.77],
  [347, 457, 67, 96, 0.74], [372, 603, 97, 75, 0.75],
  [621, 386, 107, 75, 0.81], [635, 546, 67, 96, 0.78],
  [843, 424, 89, 86, 0.86], [858, 571, 99, 99, 0.85],
  [481, 198, 151, 51, 0.66], [492, 803, 142, 55, 0.68],
];

function buildRelayRidge(seed) {
  const T = new Terrain(SIZE, SIZE, 2);
  const rng = makeRng(seed * 7919 + 13);
  const { nx, ny, cell } = T;
  const hills = [...HILLS, ...BERMS];
  const [cutX, cutY, cutLength, cutDepth] = QUARRY_CUT;
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    const x = (cx + 0.5) * cell, y = (cy + 0.5) * cell, k = cy * nx + cx;
    const spine = 501 + Math.sin(x / 160) * 14;
    const rough = fbm(x / 72, y / 72, 3, seed);
    let height = 4 + (rough - 0.5) * 2.5 + 13 * Math.exp(-0.5 * ((y - spine) / 79) ** 2);
    for (const [hx, hy, h, sx, sy] of hills) height += h * Math.exp(-0.5 * (((x - hx) / sx) ** 2 + ((y - hy) / sy) ** 2));
    for (const { pts, depth, width } of DRAWS) {
      const d = Math.min(distToSeg(x, y, ...pts[0], ...pts[1]), distToSeg(x, y, ...pts[1], ...pts[2]));
      height -= depth * Math.exp(-0.5 * (d / width) ** 2);
    }
    const alongCut = (y - cutY) / cutLength;
    if (Math.abs(alongCut) < 1 && x > cutX - 7 && x < cutX + 36) {
      const eastOfFace = x - cutX - 10 * alongCut ** 2 - 2.4 * Math.sin(alongCut * 5);
      const ends = 1 - smoothstep(0.70, 1, Math.abs(alongCut));
      const floor = smoothstep(-3.1, 2.6, eastOfFace) * (1 - smoothstep(11, 24, eastOfFace));
      height -= cutDepth * ends * floor;
    }
    T.ground[k] = height;

    let vegetation = 0;
    for (const [wx, wy, rx, ry, density] of WOODS) {
      const d = Math.hypot((x - wx) / rx, (y - wy) / ry) + (rough - 0.5) * 0.36;
      vegetation = Math.max(vegetation, density * smoothstep(1.02, 0.73, d));
    }
    T.veg[k] = vegetation;
    // Pale spoil on the quarry benches fades into grass along their irregular edges.
    const quarry = Math.hypot((x - 233) / 74, (y - 503) / 82) + (rough - 0.5) * 0.65;
    if (quarry < 1) {
      const spoil = smoothstep(1, 0.5, quarry);
      T.rubble[k] = 0.7 * spoil;
      T.splat[k * 4 + 2] = Math.round(145 * spoil);
    }
  }

  for (const { w, pts } of TRACKS) for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    T.stampLine(...a, ...b, w + 4, k => {
      const x = (k % nx + 0.5) * cell, y = (Math.floor(k / nx) + 0.5) * cell;
      const d = distToSeg(x, y, ...a, ...b);
      const wear = smoothstep(w / 2 + 2, w / 2 - 1, d);
      T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], Math.round(wear * 255));
      T.veg[k] = Math.min(T.veg[k], 1 - wear);
      if (d < w / 2) { T.flags[k] |= F.ROAD; T.rubble[k] = 0; }
    });
  }
  for (const wall of WALLS) for (let i = 1; i < wall.length; i++) {
    T.stampLine(...wall[i - 1], ...wall[i], 2.2, k => { T.obj[k] = 1.15; T.flags[k] |= F.WALL; T.veg[k] = 0; });
  }
  T.stampCircle(MAST.x, MAST.y, 8, (k, d) => {
    T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], Math.round(180 * smoothstep(1, 0.6, d)));
    T.veg[k] = 0;
  });
  const buildings = stampBuildings(T, BUILDINGS);
  const positions = makePositions([
    ['North quarry trench', 'trench', 272, 405, S, 7],
    ['South quarry trench', 'trench', 201, 588, N, 7],
    ['North pine trench', 'trench', 715, 398, S, 7],
    ['South pine trench', 'trench', 800, 583, N, 7],
  ]);
  digPositions(T, positions);

  const trees = [];
  for (const [x, y, rx, ry] of WOODS) {
    const points = scatter(rng, x - rx, y - ry, x + rx, y + ry, Math.round(rx * ry / 17), 7.6,
      (tx, ty) => tx > 5 && ty > 5 && tx < SIZE - 5 && ty < SIZE - 5 && T.vegAt(tx, ty) > 0.38
        && !buildings.some(b => Math.hypot(tx - b.x, ty - b.y) < b.r + 4));
    for (const [tx, ty] of points) trees.push({ x: tx, y: ty, r: rng.range(3.1, 5.2), v: rng.int(0, 5), rot: rng() * Math.PI * 2, state: 0 });
  }
  T.dirty = T.navRect = null;
  return {
    name: 'Relay Ridge', seed, w: SIZE, h: SIZE, terrain: T, buildings, trees, positions,
    landmarks: LANDMARKS, flags: FLAGS, spawns: SPAWNS, zones: ZONES, mast: MAST,
    roads: TRACKS, walls: WALLS, hedges: [], crossings: [], minePlan: [],
    scenery: { quarryCut: QUARRY_CUT, relayApproach: RELAY_SOUTH_APPROACH, eastSaddle: EAST_SADDLE },
  };
}

const built = new Map();
export function makeRelayRidge(seed = 37) {
  if (!built.has(seed)) built.set(seed, buildRelayRidge(seed));
  return copyBattlefield(built.get(seed));
}
