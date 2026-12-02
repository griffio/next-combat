// "Crossroads": 1000 x 1000 m, north up, +y south. A village round a crossroads with a church, a walled
// farm to the west, an orchard hill to the east, hedged fields and a gully to the south (the attacker's side), woods
// on the flanks, a ridge to the north (the defender's rear). Everything is laid out by hand and jittered by the seed.
import { makePositions, digPositions } from './positions.js';
import { Terrain, F } from './terrain.js';
import { makeRng, fbm, clamp, smoothstep, distToSeg } from '../util.js';
import { scatter } from './mapgen.js';
import { copyBattlefield, stampBuildings } from './battlefield.js';

export const MAP_W = 1000, MAP_H = 1000;

// [x, y, height m, sigmaX, sigmaY]
const HILLS = [
  [230, 770, 16, 105, 105],   // Hill 112: overlooks the farm and the southern approach
  [765, 385, 12, 100, 90],    // Orchard Hill
  [760, 150, 10, 220, 70],    // North Ridge
  [640, 640, 5, 60, 60],      // the Knoll
];
const GULLY = [[430, 990], [415, 880], [405, 760], [392, 650]];   // a shallow covered approach from the south edge

// Natural drainage folds, not prepared fighting positions. Each ends before the objective:
// covered movement gets a team to a flank, but taking the flag still requires a crossing.
const DRAWS = [
  { name: 'Farm Ditch', pts: [[148, 660], [150, 560], [160, 500], [182, 474]], depth: 2.8, width: 10 },
  { name: 'Garden Walk', pts: [[420, 690], [420, 615], [420, 555], [430, 520]], depth: 2.4, width: 9 },
  { name: 'East Draw', pts: [[890, 690], [885, 575], [875, 490], [842, 438]], depth: 4.2, width: 13 },
];

const ROADS = [
  { pts: [[500, 0], [503, 200], [498, 380], [500, 480], [502, 600], [497, 800], [500, 1000]], w: 7 },
  { pts: [[0, 468], [200, 474], [380, 478], [500, 480], [640, 484], [820, 492], [1000, 500]], w: 7 },
  { pts: [[250, 474], [250, 440]], w: 4, profile: 1 }, // farm lane, with a flared entrance in the rendered surface
  { pts: [[640, 484], [700, 440], [752, 392]], w: 4 },   // track up Orchard Hill
];

// [x, y, w, h, rot, height, kind, name]
const BUILDINGS = [
  // village, north-west
  [478, 452, 12, 9, 0, 6, 'house'], [470, 420, 10, 8, 0.05, 6, 'house'], [444, 460, 14, 9, 0, 6.5, 'house'], [412, 458, 10, 8, -0.04, 6, 'house'],
  // village, north-east: the church and its neighbours
  [548, 446, 26, 13, 0, 12, 'church', 'Church'], [526, 404, 11, 8, 0.03, 6, 'house'], [590, 462, 12, 9, 0.05, 6, 'house'], [624, 464, 10, 8, 0.06, 6, 'house'],
  // village, south-west
  [476, 506, 12, 9, 0, 6, 'house'], [442, 502, 10, 8, 0.02, 6, 'house'], [478, 542, 9, 11, 0, 6.5, 'house'], [476, 584, 10, 9, -0.03, 6, 'house', 'West Lodge'],
  // village, south-east
  [526, 508, 13, 9, 0, 6, 'house'], [564, 506, 10, 8, 0.04, 6, 'house'], [524, 546, 9, 12, 0, 6.5, 'house'], [526, 592, 10, 8, 0.03, 6, 'house', 'East Lodge'], [602, 512, 12, 8, 0.05, 6, 'house'],
  // the farm
  [238, 404, 14, 9, 0, 6.5, 'house', 'Farmhouse'], [274, 428, 18, 10, 0.18, 7, 'barn', 'Barn'], [230, 442, 8, 6, 0, 3.5, 'shed', 'Gate Shed'],
  // Orchard Hill
  [726, 400, 10, 8, 0.2, 6, 'house', 'Cottage'], [780, 394, 9, 9, 0.2, 9, 'mill', 'Mill'],
  // outliers
  [644, 702, 14, 9, -0.1, 6.5, 'barn', 'South Barn'], [356, 626, 9, 7, 0.1, 5, 'shed'], [792, 172, 10, 8, 0, 6, 'house'], [158, 300, 9, 7, 0, 5, 'shed'],
];

// Decorative farm stacks. Their silhouettes and shadows come from the sprite atlas.
const FARM_PROPS = [
  { kind: 'crates', x: 246.5, y: 408.5, rot: 0.12, height: 1.08 },
  { kind: 'barrels', x: 241.5, y: 412, rot: 0.52, height: 0.93 },
  { kind: 'crates', x: 262.5, y: 429, rot: 0.18, height: 1.08 },
  { kind: 'barrels', x: 266.5, y: 435, rot: 2.0, height: 0.93 },
];
const CHURCH_PROPS = [
  [535.5, 434], [541, 435], [546.5, 433.5], [552, 435], [557.5, 434], [563, 435.5],
  [565.5, 442], [564.5, 448], [565.7, 453.5],
].map(([x, y], i) => ({ kind: 'grave', x, y, rot: (i % 3 - 1) * 0.12, height: 0.55, scale: i % 3 === 0 ? 0.9 : 1.05 }));
const ORCHARD_PROPS = [
  { kind: 'fruit', x: 747, y: 405.5, rot: -0.4, height: 0.45 },
  { kind: 'fruit', x: 762.5, y: 397, rot: 2.4, height: 0.45 },
  { kind: 'fruit', x: 772, y: 383, rot: 1.5, height: 0.45 },
  { kind: 'crates', x: 785.5, y: 406, rot: 0.35, height: 0.78, scale: 0.72 },
];
const ORCHARD_PATHS = [
  [[750, 393], [759, 387], [772, 384], [783, 386]],
  [[759, 387], [754, 401], [748, 414], [745, 429]],
  [[769, 384], [769, 399], [776, 412], [780, 429]],
];

// stone walls (farmyard, churchyard) and hedgerows, as polylines
const WALLS = [
  [[204, 386], [300, 386], [300, 424]], [[300, 438], [300, 462], [258, 462]], [[242, 462], [204, 462], [204, 386]],   // farmyard, gates east and south
  [[528, 428], [570, 428], [570, 464]],                                                                               // churchyard, north and east sides
];
const HEDGE_LINES = [
  [[300, 640], [470, 640]], [[530, 640], [700, 640]], [[320, 740], [480, 740]], [[560, 740], [780, 740]],
  [[380, 560], [380, 740]], [[560, 620], [560, 820]], [[700, 540], [700, 740]],
  [[820, 440], [820, 700]], [[640, 560], [900, 560]], [[700, 700], [900, 700]],
  [[180, 560], [370, 560]], [[180, 490], [180, 700]], [[150, 300], [420, 300]],
  [[600, 200], [600, 400]], [[560, 300], [720, 300]], [[320, 860], [480, 860]], [[560, 880], [760, 880]],
  // Offset garden boundaries screen the western approach from the road's firing positions.
  [[404, 540], [404, 610]], [[436, 526], [436, 610]],
  // garden hedges behind the village houses
  [[404, 438], [456, 438]], [[580, 444], [636, 446]], [[452, 524], [452, 598]], [[550, 528], [550, 604]], [[558, 526], [614, 528]],
];
// Wide field entrances make deliberate crossings: a fast gap, or a slower climb over cover.
const crossings = [];
const HEDGES = HEDGE_LINES.flatMap(pts => {
  if (pts.length !== 2) return [pts];
  const [a, b] = pts, length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 100) return [pts];
  const dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
  const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
  crossings.push({ x, y });
  // StampLine's radius extends each end by 1.1 m, leaving a 12 m clear entrance.
  return [[a, [x - dx * 7.2, y - dy * 7.2]], [[x + dx * 7.2, y + dy * 7.2], b]];
});
// garden and roadside trees in the village and the farmyard: [x, y, crown radius]
const GARDEN_TREES = [[428, 446, 3.6], [462, 436, 3.2], [396, 472, 4.2], [576, 438, 3.4], [612, 446, 3.8], [642, 472, 4.4], [458, 520, 3.4], [444, 562, 3.8],
  [462, 602, 3.2], [546, 566, 3.6], [584, 540, 3.2], [544, 618, 4.0], [486, 398, 3.6], [516, 428, 3.0], [222, 420, 3.8], [288, 450, 3.4], [262, 394, 3.0]];
// worn ground: [x, y, radius, splat channel (2 packed earth, 3 cobbles), strength 0..1]
const WORN = [[500, 480, 21, 3, 1], [254, 430, 30, 2, 0.75], [764, 384, 16, 2, 0.45]];
// [x0, y0, x1, y1, splat channel]: 0 stubble, 1 ploughed
const FIELDS = [
  [382, 642, 558, 738, 0], [702, 562, 818, 698, 0], [182, 562, 378, 698, 0], [602, 202, 718, 298, 0], [562, 742, 778, 878, 0],
  [562, 642, 698, 738, 1], [322, 742, 478, 858, 1], [822, 442, 898, 558, 1], [152, 302, 300, 380, 1], [602, 302, 718, 398, 1],
];
// The fork below Orchard Hill has a ploughed wedge and a stubble field that opens onto the hedge gap.
const JUNCTION_FIELDS = [
  { channel: 1, outline: [[662, 477], [676, 466], [699, 456], [729, 450], [762, 455], [786, 455], [809, 462], [813, 484], [770, 480], [729, 480], [686, 477]] },
  { channel: 0, outline: [[657, 495], [701, 499], [745, 502], [784, 501], [810, 506], [809, 546], [791, 552], [768, 549], [747, 546], [720, 552], [687, 547], [668, 534], [650, 514]] },
];
const JUNCTION_APRON = [[634, 482], [647, 478], [664, 465], [668, 468], [668, 476], [693, 483], [691, 490], [667, 492], [639, 489]];
const JUNCTION_TREES = [[675, 461, 2.9], [685, 455, 3.7], [690, 454, 3.0], [705, 451, 2.6], [657, 514, 3.2],
  [665, 527, 2.8], [670, 533, 3.3], [688, 548, 2.9], [789, 553, 2.7], [799, 550, 3.8], [807, 548, 2.9]];
const WEST_WOOD_EDGE = {
  entrance: [180, 595],
  approach: [163, 592],
  patches: [[171, 548, 6, 10], [172, 570, 6, 10], [165, 609, 6, 8], [171, 625, 7, 10], [165, 644, 8, 9],
    [186, 575, 4, 8], [187, 614, 4, 9], [185, 641, 4, 9]],
};
const WEST_WOOD_SAPLINGS = [[171, 544, 2.1], [175, 549, 1.45], [169, 553, 2.55], [171, 568, 2.05], [175, 574, 1.5],
  [164, 577, 2.65], [170, 608, 1.65], [174, 613, 1.9], [167, 616, 2.6], [173, 627, 2.65], [176, 634, 1.4], [168, 647, 2.15]];

function outlineBounds(outline) {
  const xs = outline.map(([x]) => x), ys = outline.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function stampOutline(terrain, outline, stamp) {
  const [left, top, right, bottom] = outlineBounds(outline);
  const { nx, cell } = terrain;
  terrain.stampRect((left + right) / 2, (top + bottom) / 2, right - left, bottom - top, 0, k => {
    const x = (k % nx + 0.5) * cell, y = (Math.floor(k / nx) + 0.5) * cell;
    let inside = false, edge = Infinity;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const [ax, ay] = outline[j], [bx, by] = outline[i];
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
      edge = Math.min(edge, distToSeg(x, y, ax, ay, bx, by));
    }
    if (inside) stamp(k, edge, x, y);
  });
}

const SCENERY = {
  fields: [...FIELDS, ...JUNCTION_FIELDS.map(({ outline, channel }) => [...outlineBounds(outline), channel])],
  fieldRowBend: [662, 448, 741, 485], // bend the ploughed wedge's rows at the narrow end
  groundCover: [22, 372, 360, 690],
  woodlandEdge: WEST_WOOD_EDGE,
  props: [
    { kind: 'trough', x: 239, y: 452.2, rot: 0.12, w: 2.9, h: 1.02, height: 0.68 },
    { kind: 'gatepost', x: 243.7, y: 459.6, rot: 0.06, w: 0.75, h: 0.78, height: 1.42 },
    { kind: 'gatepost', x: 256.4, y: 459.8, rot: -0.05, w: 0.78, h: 0.80, height: 1.37 },
  ],
};
// woods: [x, y, radiusX, radiusY, density]
const WOODS = [
  [95, 560, 85, 190, 0.85],    // West Wood
  [640, 835, 95, 55, 0.8],     // South Copse
  [330, 140, 130, 80, 0.85],   // North Wood
  [215, 748, 34, 30, 0.6],     // the clump on Hill 112
  [930, 300, 50, 95, 0.8],     // East Spinney
];
const ORCHARD = [772, 404, 70, 52];

// Places the commanders talk about. kind: flag | hill | wood | village | field | road
const LANDMARKS = [
  { name: 'Farm', x: 250, y: 424, kind: 'flag' }, { name: 'Church', x: 508, y: 470, kind: 'flag' }, { name: 'Orchard Hill', x: 762, y: 384, kind: 'flag' },
  { name: 'Village North', x: 500, y: 400, kind: 'village' }, { name: 'Village South', x: 500, y: 570, kind: 'village' },
  { name: 'Hill 112', x: 236, y: 742, kind: 'hill' }, { name: 'Knoll', x: 640, y: 636, kind: 'hill' }, { name: 'North Ridge', x: 770, y: 170, kind: 'hill' },
  { name: 'West Wood', x: 150, y: 520, kind: 'wood' }, { name: 'South Copse', x: 630, y: 800, kind: 'wood' }, { name: 'North Wood', x: 340, y: 190, kind: 'wood' },
  { name: 'Mid Hedge', x: 385, y: 644, kind: 'field' }, { name: 'East Fields', x: 815, y: 566, kind: 'field' }, { name: 'Farm Lane', x: 362, y: 452, kind: 'road' },
  { name: 'Farm Ditch', x: 155, y: 535, kind: 'field' }, { name: 'Garden Walk', x: 420, y: 578, kind: 'field' }, { name: 'East Draw', x: 878, y: 530, kind: 'field' },
  { name: 'Gully', x: 408, y: 780, kind: 'field' }, { name: 'South Barn', x: 646, y: 712, kind: 'village' }, { name: 'South Road', x: 500, y: 930, kind: 'road' },
];
// The flags, with what the scripted commander needs: where defenders stand, where a base of fire sees it from, where an
// assault forms up, where the attacker's tank stands off (tank), where the defender's waits out of sight (dtank), where the attacker's mortar sets up in dead ground (mortar).
const FLAGS = [
  { id: 'A', name: 'Farm', x: 250, y: 424, def: [[238, 404], [274, 428], [258, 456]], over: ['Hill 112', 'Mid Hedge'], stage: ['West Wood', 'Mid Hedge'], tank: [300, 650], dtank: [306, 370], mortar: [410, 792] },
  { id: 'B', name: 'Church', x: 508, y: 470, def: [[548, 446], [478, 452], [476, 506]], over: ['Knoll', 'Mid Hedge'], stage: ['Village South', 'Mid Hedge'], tank: [500, 730], dtank: [548, 410], mortar: [410, 792] },
  { id: 'C', name: 'Orchard Hill', x: 762, y: 384, def: [[726, 400], [780, 394], [770, 420]], over: ['Knoll', 'East Fields'], stage: ['East Fields'], tank: [675, 625], dtank: [734, 338], mortar: [652, 752] },
];
// Where a force takes the field, by role: places for its infantry (rifle squads, then commandos), snipers, rocket
// teams, mortars and tank, filled in that order, and the way it faces. The attacker comes on along the south edge.
// The defender's first three infantry places are the three flags; the rest are the village's houses.
// The defender's launchers start in houses a street back from the village's southern edge, either side of the road:
// out of sight of the attacker's start line, and within a rocket's effective range of the road as it comes in. (In
// the two foremost houses, where they used to start, they were seen and shelled by the attacker's tank from its
// start line in the first quarter of a minute.)
// Where a side may put its units before the battle begins, by role: [x0, y0, x1, y1]. The attacker has the south
// edge of the map; the defender the village, the farm and Orchard Hill with the ground behind them, but not the
// Knoll, Hill 112 or the hedges south of the village, which overlook the attacker's way in.
const ZONES = { attack: [8, 880, 992, 994], defend: [8, 110, 992, 628] };
const N = -Math.PI / 2, S = Math.PI / 2;
const SPAWNS = {
  attack: { face: N,
    inf: [[410, 958], [585, 956], [300, 952], [700, 950], [240, 946], [640, 962], [350, 966], [520, 946], [760, 950], [180, 952], [460, 940], [620, 940]],
    engineer: [[388, 938], [674, 942]], flamethrower: [[425, 941], [599, 936]], sniper: [[352, 940], [660, 940], [500, 942]], rocket: [[470, 955], [540, 955], [430, 948], [570, 948]], mortar: [[446, 972], [556, 972]], tank: [[500, 968]],
    apc: [[410, 969], [585, 967]], humvee: [[475, 980], [527, 980]] },
  defend: { face: S,
    inf: [[238, 404], [548, 446], [726, 400], [526, 404], [478, 452], [274, 428], [476, 506], [444, 460], [590, 462], [526, 508], [412, 458], [624, 464]],
    engineer: [[454, 506], [676, 430]], flamethrower: [[494, 520], [580, 476]], sniper: [[780, 394], [470, 420], [230, 442]], rocket: [[442, 502], [362, 470], [602, 512], [564, 506]], mortar: [[452, 386], [700, 330]], tank: [[548, 410]], mg: [[454, 616], [844, 398]],
    apc: [[246, 394], [552, 456]], humvee: [[272, 400], [578, 439]] },
};

function dressWestWood(trees, seed) {
  const { entrance, approach } = WEST_WOOD_EDGE;
  const rng = makeRng(seed * 397 + 111);
  const crownTint = (warmth) => [0.97 + warmth * 0.28, 1.04 - warmth * 0.11, 0.99 - warmth * 0.22];
  for (let i = trees.length - 1; i >= 0; i--) {
    const tree = trees[i], { x, y, r } = tree;
    if (x < 141 || x >= 178 || y < 533 || y > 659) continue;
    const strength = smoothstep(141, 164, x) * smoothstep(533, 550, y) * (1 - smoothstep(644, 659, y));
    const patch = fbm(x / 13, y / 21, 2, seed + 107);
    const gateway = distToSeg(x, y, ...approach, ...entrance) < 4.1 + r * 1.25;
    if (gateway || (x > 157 && patch < 0.42 && rng() < 0.64 * strength)) {
      trees.splice(i, 1);
      continue;
    }
    tree.r *= 1 + strength * (1.5 * (patch - 0.5) + rng.range(-0.17, 0.17));
    tree.tint = crownTint(smoothstep(0.34, 0.74, patch + rng.range(-0.20, 0.17)) * strength);
  }
  for (const [x, y, radius] of WEST_WOOD_SAPLINGS) {
    trees.push({ x: x + rng.range(-0.7, 0.7), y: y + rng.range(-0.7, 0.7), r: radius * rng.range(0.86, 1.13),
      v: rng.int(0, 5), rot: rng() * Math.PI * 2, tint: crownTint(rng.range(0.24, 0.95)), state: 0 });
  }
}

function buildCrossroads(seed) {
  const rng = makeRng(seed * 7919 + 13);
  const T = new Terrain(MAP_W, MAP_H, 2);
  const { nx, ny, cell } = T;
  const gauss = (x, y, h) => h[2] * Math.exp(-(((x - h[0]) / h[3]) ** 2 + ((y - h[1]) / h[4]) ** 2) / 2);

  // ground: rolling base, the hills, the gully
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    const x = (cx + 0.5) * cell, y = (cy + 0.5) * cell;
    let h = 3.6 + 5 * (fbm(x / 240, y / 240, 4, seed) - 0.5) + 0.5 * (fbm(x / 40, y / 40, 2, seed + 5) - 0.5);
    for (const hl of HILLS) h += gauss(x, y, hl);
    let dg = 1e9; for (let i = 0; i + 1 < GULLY.length; i++) dg = Math.min(dg, distToSeg(x, y, GULLY[i][0], GULLY[i][1], GULLY[i + 1][0], GULLY[i + 1][1]));
    h -= 3.2 * Math.exp(-(dg * dg) / (2 * 22 * 22));
    for (const draw of DRAWS) {
      let d = Infinity;
      for (let i = 1; i < draw.pts.length; i++) d = Math.min(d, distToSeg(x, y, ...draw.pts[i - 1], ...draw.pts[i]));
      h -= draw.depth * Math.exp(-d * d / (2 * draw.width * draw.width));
    }
    T.ground[cy * nx + cx] = h;
  }

  // fields
  for (const [x0, y0, x1, y1, ch] of FIELDS) {
    for (let cy = Math.floor(y0 / cell); cy <= Math.ceil(y1 / cell); cy++) for (let cx = Math.floor(x0 / cell); cx <= Math.ceil(x1 / cell); cx++) {
      const x = (cx + 0.5) * cell, y = (cy + 0.5) * cell;
      const e = Math.min(x - x0, x1 - x, y - y0, y1 - y) + 6 * (fbm(x / 14, y / 14, 2, seed + 9) - 0.5);
      if (e <= 0) continue;
      T.splat[(cy * nx + cx) * 4 + ch] = Math.round(255 * smoothstep(0, 5, e));
    }
  }
  for (const { channel, outline } of JUNCTION_FIELDS) {
    stampOutline(T, outline, (k, edge, x, y) => {
      const headland = 2.5 + 4 * fbm(x / 11, y / 11, 2, seed + 9);
      T.splat[k * 4 + channel] = Math.round(255 * smoothstep(0, headland, edge));
    });
  }

  // woods and the orchard: vegetation density, then trees
  const trees = [];
  const woodAt = (x, y) => {
    let v = 0;
    for (const [wx, wy, rx, ry, den] of WOODS) {
      const d = Math.hypot((x - wx) / rx, (y - wy) / ry) + 0.35 * (fbm(x / 45, y / 45, 3, seed + 21) - 0.5);
      v = Math.max(v, den * smoothstep(1.0, 0.82, d));
    }
    return v;
  };
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    const x = (cx + 0.5) * cell, y = (cy + 0.5) * cell;
    const v = woodAt(x, y);
    if (v > 0) T.veg[cy * nx + cx] = v * (0.85 + 0.3 * fbm(x / 9, y / 9, 2, seed + 31));
  }
  for (const [wx, wy, rx, ry] of WOODS) {
    const pts = scatter(rng, wx - rx * 1.2, wy - ry * 1.2, wx + rx * 1.2, wy + ry * 1.2, Math.round(rx * ry / 9), 6.2, (x, y) => x > 3 && y > 3 && x < MAP_W - 3 && y < MAP_H - 3 && woodAt(x, y) > 0.3);
    for (const [x, y] of pts) trees.push({ x, y, r: rng.range(3.4, 5.6), v: rng.int(0, 5), rot: rng() * 6.283, state: 0 });
  }
  { // orchard rows
    const [ox, oy, rx, ry] = ORCHARD;
    for (let y = oy - ry; y <= oy + ry; y += 9) for (let x = ox - rx; x <= ox + rx; x += 9) {
      if (Math.hypot((x - ox) / rx, (y - oy) / ry) > 1) continue;
      const tx = x + rng.range(-1, 1), ty = y + rng.range(-1, 1);
      // Crowns lean towards the light in uneven rows. Roots and concealment use the original planting positions.
      const row = (y - oy + ry) / 9;
      const crownX = tx + Math.sin(row * 2.25 + x * 0.025) * 1.9;
      const crownY = ty + Math.sin(row * 0.8 + x * 0.16) * 1.45;
      trees.push({ x: tx, y: ty, crownX, crownY, orchard: true, r: rng.range(2.4, 3.1), v: rng.int(0, 5), rot: rng() * 6.283, state: 0 });
      T.stampCircle(tx, ty, 3.2, (k, d) => { T.veg[k] = Math.max(T.veg[k], 0.34 * (1 - d * 0.5)); });
    }
  }

  // hedges and walls
  const line = (pts, fn) => { for (let i = 0; i + 1 < pts.length; i++) T.stampLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 2.2, fn); };
  for (const h of HEDGES) {
    line(h, (k) => { T.obj[k] = 1.35; T.veg[k] = Math.max(T.veg[k], 0.75); T.flags[k] |= F.HEDGE; });
    // a tree in the hedge every so often
    for (let i = 0; i + 1 < h.length; i++) {
      const L = Math.hypot(h[i + 1][0] - h[i][0], h[i + 1][1] - h[i][1]);
      for (let d = rng.range(10, 30); d < L; d += rng.range(22, 48)) {
        const t = d / L; trees.push({ x: h[i][0] + (h[i + 1][0] - h[i][0]) * t + rng.range(-1, 1), y: h[i][1] + (h[i + 1][1] - h[i][1]) * t + rng.range(-1, 1), r: rng.range(3.2, 4.6), v: rng.int(0, 5), rot: rng() * 6.283, state: 0 });
      }
    }
  }
  // A gate must also cut an intersecting hedge and clear trees from the entrance.
  for (const c of crossings) T.stampCircle(c.x, c.y, 6, k => {
    if (T.flags[k] & F.HEDGE) { T.flags[k] &= ~F.HEDGE; T.obj[k] = 0; }
    T.veg[k] = 0;
    T.splat[k * 4 + 2] = 150;
  });
  for (const w of WALLS) line(w, (k) => { T.obj[k] = 1.15; T.flags[k] |= F.WALL; T.veg[k] = 0; });

  // roads: cut through whatever they cross; cobbled inside the village, a dirt track outside it
  for (const r of ROADS) for (let i = 0; i + 1 < r.pts.length; i++) {
    const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1];
    T.stampLine(ax, ay, bx, by, r.w + 5, (k) => {
      const cx = k % nx, cy = (k / nx) | 0, x = (cx + 0.5) * cell, y = (cy + 0.5) * cell;
      const d = distToSeg(x, y, ax, ay, bx, by), on = smoothstep(r.w / 2 + 2, r.w / 2 - 0.5, d);
      if (on <= 0) return;
      const village = smoothstep(190, 110, Math.hypot(x - 500, y - 480)) * (r.w >= 7 ? 1 : 0);
      const s = k * 4;
      T.splat[s + 3] = Math.max(T.splat[s + 3], Math.round(255 * on * village));
      T.splat[s + 2] = Math.max(T.splat[s + 2], Math.round(255 * on * (1 - village)));
      T.splat[s] = Math.round(T.splat[s] * (1 - on)); T.splat[s + 1] = Math.round(T.splat[s + 1] * (1 - on));
      if (d < r.w / 2) { T.flags[k] = (T.flags[k] | F.ROAD) & ~(F.HEDGE | F.WALL); T.obj[k] = 0; T.veg[k] *= 0.1; }
    });
  }
  // worn ground: the square at the crossroads, the church forecourt, the farmyard, and a trodden yard round each house
  const wear = (k, ch, a) => { const i = k * 4 + ch; T.splat[i] = Math.max(T.splat[i], Math.round(255 * a)); if (a > 0.3) { T.splat[k * 4] = Math.round(T.splat[k * 4] * (1 - a)); T.splat[k * 4 + 1] = Math.round(T.splat[k * 4 + 1] * (1 - a)); } };
  const rough = (k) => { const cx = k % nx, cy = (k / nx) | 0; return fbm(cx / 5, cy / 5, 2, seed + 41) - 0.5; };
  stampOutline(T, JUNCTION_APRON, (k, edge) => wear(k, 2, 0.92 * smoothstep(0, 3.8, edge + 2.2 * rough(k))));
  T.stampLine(770, 561, 773, 548, 10, (k, d) => wear(k, 2, 0.73 * smoothstep(1, 0.25, d + 0.25 * rough(k))));
  for (const [x, y, r, ch, str] of WORN) T.stampCircle(x, y, r, (k, d) => wear(k, ch, str * smoothstep(1, 0.6, d + 0.5 * rough(k))));
  for (const [x, y, w, h, rot] of BUILDINGS) T.stampRect(x, y, w + 9, h + 9, rot, (k, u, v) => wear(k, 2, 0.6 * smoothstep(0, 0.3, 1 - Math.max(Math.abs(u), Math.abs(v)) + 0.5 * rough(k))));
  // Paved church apron and its walk from the village crossroads.
  for (const [x, y, w, h, angle] of [[546, 460, 39, 13, 0], [524, 464, 44, 7, -0.15]]) {
    T.stampRect(x, y, w, h, angle, (k, u, v) => {
      const e = 1 - Math.max(Math.abs(u), Math.abs(v));
      wear(k, 3, 0.94 * smoothstep(0, 0.28, e + 0.25 * rough(k)));
    });
  }
  for (const path of ORCHARD_PATHS) for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    T.stampLine(...a, ...b, 5.4, (k, d) => wear(k, 2, 0.79 * smoothstep(1, 0.34, d + 0.28 * rough(k))));
  }
  for (const [x, y, r] of [...GARDEN_TREES, ...JUNCTION_TREES]) trees.push({ x: x + rng.range(-1.5, 1.5), y: y + rng.range(-1.5, 1.5), r: r * rng.range(0.9, 1.1), v: rng.int(0, 5), rot: rng() * 6.283, state: 0 });
  dressWestWood(trees, seed);

  // nothing grows on the roads or in the yards
  const clearTrees = (x, y) => (T.flagsAt(x, y) & F.ROAD) !== 0;

  const buildings = stampBuildings(T, BUILDINGS);
  const positions = makePositions();
  digPositions(T, positions);
  for (let i = trees.length - 1; i >= 0; i--) { const t = trees[i]; if (positions.some(p => p.slots.some(s => Math.hypot(t.x - s[0], t.y - s[1]) < 5 + t.r)) || crossings.some(c => Math.hypot(t.x - c.x, t.y - c.y) < 6 + t.r) || clearTrees(t.x, t.y) || T.bldAt(t.x, t.y) >= 0 || buildings.some(b => Math.hypot(b.x - t.x, b.y - t.y) < b.r + t.r * 0.6)) trees.splice(i, 1); }

  T.dirty = null; T.navRect = null;
  return {
    name: 'Crossroads', seed, w: MAP_W, h: MAP_H, terrain: T, buildings, trees,
    props: [...FARM_PROPS, ...CHURCH_PROPS, ...ORCHARD_PROPS].filter(p => !(T.flagsAt(p.x, p.y) & (F.BUILDING | F.WALL | F.HEDGE | F.PREPARED))), decals: [],
    positions, roads: ROADS, scenery: SCENERY, crossings, hedges: HEDGES, walls: WALLS, landmarks: LANDMARKS.map(l => ({ ...l })), flags: FLAGS.map(f => ({ ...f })), spawns: SPAWNS, zones: ZONES,
    ruttedCrossings: [...crossings.map(c => ({ ...c, r: 9 })), { x: 250, y: 463, r: 10 }, { x: 298, y: 431, r: 8 }, { x: 750, y: 394, r: 8 }],
    minePlan: [['ap', 258, 469], ['ap', 315, 533], ['ap', 476, 531], ['ap', 775, 455], ['at', 496, 608], ['at', 676, 623]],
  };
}

// Building the map takes a few hundred milliseconds and it is the same every time, so it is built once per seed and
// each match is handed its own copy: a match digs craters, knocks buildings down and fells trees.
const BUILT = new Map();
export function makeCrossroads(seed = 7) {
  let base = BUILT.get(seed);
  if (!base) BUILT.set(seed, base = buildCrossroads(seed));
  return copyBattlefield(base);
}
