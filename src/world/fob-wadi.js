import { WADI_CANE, WADI_FOB, WADI_WIRE, WADI_TERRAIN as W } from '../sim/data.js';
import { clamp, distToSeg, fbm, lerp, smoothstep } from '../util.js';
import { copyBattlefield, stampBuildings } from './battlefield.js';
import { F, Terrain } from './terrain.js';
import { digPositions, makePositions } from './positions.js';

const TOC = { id: 'FOB', name: 'The TOC', x: 500, y: 210, def: [] };
const TRACK = { w: 7, pts: [[500, 200], [500, 280], [495, 293], [511, 307], [503, 332], [503, 428],
  [513, 459], [505, 490], [484, 532], [501, 578], [534, 632], [529, 680], [491, 748], [506, 820]] };
const ENTRY_LANES = [
  { id: 'west', name: 'West Ditch', spawn: [342, 790], waypoints: [[366, 752], [396, 710], [425, 665]] },
  { id: 'centre', name: 'North Pass', spawn: [500, 791], waypoints: [[496, 753], [515, 710], [529, 680]] },
  { id: 'east', name: 'East Terraces', spawn: [660, 792], waypoints: [[646, 750], [621, 708], [591, 670]] },
];
const WAVE_WAYPOINTS = {
  crossDitch: { west: [459, W.crossDitch.y], centre: [503, W.crossDitch.y], east: [550, W.crossDitch.y] },
  cover: { west: [451, 426], centre: [554, 414], east: [565, 518] },
  gravel: { west: [474, 602], centre: [501, 598], east: [529, 601] },
  approach: [[503, 315], [476, 322], [530, 322]],
  insideGate: [[501, 268], [506, 255]],
  objective: [[TOC.x, TOC.y + 10], [485, 220], [515, 220]],
  withdrawal: [[488, 480], [500, 480], [512, 480]],
};
const TRACKS = [TRACK, ...[ENTRY_LANES[0], ENTRY_LANES[2]].map(lane => ({
  w: 5, pts: [lane.spawn, ...lane.waypoints],
}))];
const LANDMARKS = [
  [TOC.name, TOC.x, TOC.y, 'flag'], ['The Gate', 500, 280, 'road'],
  ['Cane Field West', 444, 411, 'field'], ['Cane Field East', 561, 411, 'field'],
  ['Cross Ditch', 459, W.crossDitch.y, 'field'], ['The Dip', W.dip.x, W.dip.y, 'field'],
  ['The Throat', 500, 540, 'hill'], ['Old Qalat', 565, 518, 'village'],
  ['Gravel Bed', 500, 620, 'field'], ['North Pass', 500, 780, 'road'],
  ['West Ridge', 285, 535, 'hill'], ['East Ridge', 715, 535, 'hill'],
  ['West Tower', 416, 272, 'village'], ['East Tower', 584, 272, 'village'],
  ['West Ditch', 370, 733, 'field'], ['East Terraces', 644, 733, 'field'],
].map(([name, x, y, kind]) => ({
  name, x, y, kind,
  minimap: ['North Pass', 'West Ditch', 'East Terraces', 'The Throat'].includes(name),
}));

// Small groups of exposed stones on the alluvial floor. Their rounded tops are part of the relief.
const OUTCROPS = [
  [448, 474, 4, 6, 1.3], [451, 481, 3, 3, 0.9], [545, 486, 6, 4, 1.5],
  [430, 540, 8, 12, 3.7], [437, 550, 5, 6, 2.1], [550, 548, 6, 10, 2.8],
  [468, 624, 4, 6, 1.4], [463, 618, 3, 3, 0.8], [567, 674, 6, 4, 1.6],
  [571, 668, 3, 5, 1], [452, 693, 5, 3, 1.2],
];

const TOWERS = [[416, 272, 'West Tower'], [584, 272, 'East Tower']];
const PREPARED = [
  ['West nest', 'nest', 431, 276, 2],
  ['East nest', 'nest', 569, 276, 2],
  ['Gate nest', 'nest', 519, 276, 2],
  ['West firing step', 'trench', 457, 271, 7],
  ['East firing step', 'trench', 542, 271, 7],
  ['West reserve foxholes', 'foxholes', 450, 186, 2],
  ['East reserve foxholes', 'foxholes', 550, 186, 2],
];
const COMPOUND = [
  [500, 210, 16, 11, 0, 2.3, 'bunker', 'The TOC'],
  [447, 227, 11, 7, 0, 2.5, 'hut', 'West plywood hut'],
  [555, 227, 11, 7, 0, 2.5, 'hut', 'East plywood hut'],
  [575, 220, 11, 5, 0, 2.7, 'container', 'ISO containers'],
  [423, 207, 8, 5, 0.12, 1, 'bladder', 'Fuel bladder'],
  [562, 202, 11, 7, 0, 2.2, 'net', 'Camouflage netting'],
  [481, 232, 5, 3, 0.4, 1.8, 'parked-humvee', 'Parked Humvee'],
  [476, 246, 13, 4, 0, 2.1, 'barrier', 'West traverse'],
  [538, 244, 12, 4, 0, 2.1, 'barrier', 'East traverse'],
  [520, 209, 5, 4, 0, 1.2, 'container', 'Ammo point'],
];

function wallBays(x, y, span, rot) {
  const count = Math.ceil(span / WADI_FOB.wallBay), length = span / count;
  return Array.from({ length: count }, (_, i) => {
    const along = (i + 0.5) * length - span / 2;
    return [x + Math.cos(rot) * along, y + Math.sin(rot) * along, length, WADI_FOB.wallWidth, rot,
      WADI_FOB.wallHeight, 'bastion', 'Bastion wall'];
  });
}

function wireBelts(T) {
  const { limits: [west, east], belts, halfOpening, width } = WADI_WIRE;
  const props = [];
  for (const [y, centre] of belts) {
    for (const [start, end] of [[west, centre - halfOpening], [centre + halfOpening, east]]) {
      const x = (start + end) / 2, w = end - start;
      T.stampRect(x, y, w, width, 0, k => { T.flags[k] |= F.WIRE; });
      props.push({ kind: 'wire', x, y, w, h: width, rot: 0, height: 0 });
    }
    for (const x of [centre - halfOpening, centre + halfOpening]) {
      props.push({ kind: 'gatepost', x, y, w: 1.2, h: 1.6, rot: 0, height: 1 });
    }
  }
  return props;
}

function buildCompound(T, oldQalat) {
  const positions = makePositions(PREPARED.map(([name, kind, x, y, size]) => [name, kind, x, y, Math.PI / 2, size]));
  digPositions(T, positions);
  const props = [{ kind: 'helipad', x: 471, y: 192, w: 21, h: 21, rot: 0, height: 0 }];
  props.push(...wireBelts(T));
  for (const p of positions) {
    if (p.kind !== 'nest') continue;
    for (const [dx, dy, w, h] of [[0, -2.8, 7, 1.9], [-3, 0, 1.9, 4], [3, 0, 1.9, 4]]) {
      const x = p.x + dx, y = p.y + dy;
      props.push({ kind: 'sandbags', x, y, w, h, rot: 0, height: WADI_FOB.nestBank });
      T.stampRect(x, y, w, h, 0, k => { T.obj[k] = WADI_FOB.nestBank; });
    }
  }
  // Flat tower decks supply elevation through the same heightfield read by the game and overlays.
  for (const [x, y] of TOWERS) {
    T.stampCircle(x, y, 8, (k, d) => { T.ground[k] += WADI_FOB.towerPlatform * (1 - smoothstep(0.83, 1, d)); });
  }
  const buildings = stampBuildings(T, [
    ...oldQalat, ...COMPOUND,
    ...TOWERS.map(([x, y, name]) => [x, y, 6, 6, 0, 2.1, 'tower', name]),
    ...wallBays(447, 282, 92, 0), ...wallBays(553, 282, 92, 0),
    ...wallBays(401, 234, 92, Math.PI / 2), ...wallBays(599, 234, 92, Math.PI / 2),
  ]);
  for (const b of buildings) {
    if (b.kind === 'tower' || b.kind === 'bunker') {
      b.capacity = b.kind === 'tower' ? WADI_FOB.towerCapacity : WADI_FOB.tocCapacity;
      if (b.kind === 'tower') b.hp = b.hp0 = WADI_FOB.towerHP;
    }
    if (['bastion', 'barrier', 'container', 'bladder', 'net', 'parked-humvee'].includes(b.kind)) {
      b.solid = true;
      b.slots = [];
      if (b.kind === 'bastion') b.hp = b.hp0 = WADI_FOB.wallHP;
      T.stampRect(b.x, b.y, b.w, b.h, b.rot, k => { T.flags[k] |= F.ROCK; });
    }
  }
  T.stampCircle(471, 192, 13, (k, d) => {
    T.splat[k * 4 + 2] = Math.round(170 * (1 - smoothstep(0.78, 1, d)));
  });
  return { buildings, positions, props };
}

function valleyEdges(y, seed) {
  const row = W.sections.findIndex(section => section[0] >= y);
  const i = row < 0 ? W.sections.length - 1 : row;
  const upper = W.sections[i], lower = W.sections[Math.max(0, i - 1)];
  const t = clamp((y - lower[0]) / (upper[0] - lower[0] || 1), 0, 1);
  return [1, 2].map(side => lerp(lower[side], upper[side], t) + 12 * (fbm(side, y / 41, 3, seed) - 0.5));
}

function irrigate(T, k, x, y, height) {
  const plot = W.plots, canal = W.canal;
  // Two slightly skewed parcels with shallow earth rows and a transverse head ditch.
  const offset = Math.abs(x - TOC.x - (y - W.crossDitch.y) * 0.032);
  const margin = Math.min(offset - plot.inner, plot.outer - offset, y - plot.start, plot.end - y);
  const field = smoothstep(-1, 2, margin);
  const phase = (offset - plot.inner) / plot.ditchPitch;
  const row = Math.abs(phase - Math.round(phase));
  const furrow = 1 - smoothstep(0, 2.5, row * plot.ditchPitch);
  const cross = (1 - smoothstep(0, W.crossDitch.halfWidth, Math.abs(y - W.crossDitch.y))) *
    smoothstep(0, 3, plot.outer - offset);
  // Leave the track and its earthen crossing intact.
  const crossCut = cross * smoothstep(4, 7, Math.abs(x - 503));
  height -= Math.max(furrow * field * plot.ditchDepth, crossCut * W.crossDitch.depth);
  T.splat[k * 4 + 1] = Math.round(255 * Math.max(field * (0.74 + 0.26 * furrow), crossCut));

  const axis = canal.x + 1.4 * Math.sin((y - 355) / 28);
  const edge = Math.max(Math.abs(x - axis) - canal.halfWidth, canal.start - y, y - canal.end);
  if (edge < canal.bank) {
    const bed = canal.surface - canal.depth;
    height = lerp(bed, height, smoothstep(0, canal.bank, edge));
    if (height < canal.surface) T.flags[k] |= F.WATER;
  }
  if (margin >= 0 && crossCut < 0.3 && furrow < 0.75 && edge >= canal.bank && !(T.flags[k] & F.ROCK)) {
    T.flags[k] |= F.CANE;
    T.veg[k] = WADI_CANE.density;
  }
  return height;
}

function buildWadi(seed) {
  const T = new Terrain(W.size, W.size);
  T.water = W.canal.surface;
  const { dip, entryCrest } = W;
  for (let cy = 0; cy < T.ny; cy++) {
    const y = (cy + 0.5) * T.cell;
    const [west, east] = valleyEdges(y, seed);
    const floor = lerp(W.benchHeight, W.floorHeight, smoothstep(...W.descent, y));
    for (let cx = 0; cx < T.nx; cx++) {
      const x = (cx + 0.5) * T.cell, k = cy * T.nx + cx;
      const grain = fbm(x / 70, y / 62, 3, seed);
      const rear = W.southEnd - y + 8 * Math.sin(x / 63);
      const rim = y - W.northEnd + 4 * Math.sin(x / 44);
      const side = Math.max(west - x, x - east), end = Math.max(rear, rim);
      // Round the ends of the bowl where two slopes meet.
      const edge = Math.max(side, end) + Math.max(0, 42 - Math.abs(side - end)) ** 2 / 168;
      const ridge = smoothstep(-3, W.ridgeRun, edge);
      const crags = fbm(x / 111 + y / 150, y / 83, 3, seed + 19);
      const spur = fbm((x + y * 0.64) / 59, y / 25, 3, seed + 27);
      // Broken shelves on the sloping faces give way to irregular scree on the ridge tops.
      const face = 4 * ridge * (1 - ridge);
      const shelf = Math.sin(edge / 4.7 + crags * 11 + y / 43) * smoothstep(0.35, 0.66, spur);
      const hollow = smoothstep(1, 0, Math.hypot((x - dip.x) / dip.halfWidth, (y - dip.y) / dip.halfLength));
      let height = floor + (grain - 0.5) * 0.48 - hollow * dip.depth;
      const crestY = entryCrest.y + 6 * Math.sin(x / 81);
      const crest = 1 - smoothstep(0, entryCrest.length, Math.abs(y - crestY));
      height += entryCrest.rise * crest;
      height += ridge * (W.ridgeRise + (crags - 0.5) * 22 + (spur - 0.5) * 7);
      height += face * ((spur - 0.5) * 12 + shelf * 0.65);
      if (edge > 0) T.flags[k] |= F.ROCK;
      const scree = smoothstep(-13, 9, edge + 5 * (grain - 0.5));
      T.splat[k * 4] = Math.round(255 * scree);
      const gravel = smoothstep(551, 608, y) * (1 - smoothstep(707, 803, y));
      T.splat[k * 4 + 3] = Math.round(255 * (1 - scree) * gravel * (0.54 + 0.46 * grain));
      if (y >= W.canal.start - W.canal.bank && y <= W.plots.end + W.canal.bank) {
        height = irrigate(T, k, x, y, height);
      }
      T.ground[k] = height;
    }
  }

  for (const [x, y, rx, ry, h] of OUTCROPS) {
    T.stampRect(x, y, rx * 2, ry * 2, 0.3, (k, u, v) => {
      const stone = smoothstep(1, 0, Math.hypot(u, v));
      T.ground[k] += h * stone;
      T.splat[k * 4] = Math.max(T.splat[k * 4], Math.round(255 * stone));
    });
  }
  for (const { w, pts } of TRACKS) for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    T.stampLine(...a, ...b, w + 4, k => {
      const x = (k % T.nx + 0.5) * T.cell, y = (Math.floor(k / T.nx) + 0.5) * T.cell;
      const d = distToSeg(x, y, ...a, ...b);
      const wear = smoothstep(w / 2 + 2, w / 2 - 1, d);
      T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], Math.round(wear * 255));
      if (d < w / 2) {
        T.flags[k] = (T.flags[k] & ~F.CANE) | F.ROAD;
        T.veg[k] = 0;
      }
    });
  }

  // The two surviving wings use the existing damaged, garrisonable building state.
  const { buildings, positions, props } = buildCompound(T, [
    [565, 518, 15, 7, -0.16, 3.3, 'shed', 'Old Qalat'],
    [570, 508, 6, 11, -0.16, 2.9, 'shed', 'Old Qalat annex'],
  ]);
  for (const b of buildings.slice(0, 2)) { b.hp = Math.ceil(b.hp0 / 2); b.state = 1; }
  return {
    name: 'Hold the Wadi', seed, w: T.w, h: T.h, terrain: T, buildings,
    flags: [TOC], landmarks: LANDMARKS,
    zones: { defend: [400, 170, 600, 280], attack: [300, 760, 700, 820] },
    spawns: { defend: { face: Math.PI / 2, inf: [[457, 271], [542, 271], [500, 210], [483, 237]],
      sniper: TOWERS.map(([x, y]) => [x, y]), mg: positions.filter(p => p.kind === 'nest').map(p => [p.x, p.y]) },
    attack: { face: -Math.PI / 2 } },
    entryLanes: ENTRY_LANES, waveWaypoints: WAVE_WAYPOINTS,
    threats: [{ x: 500, y: 780 }, { x: TOC.x, y: TOC.y }],
    trees: [], positions, walls: [], hedges: [], roads: TRACKS,
    scenery: { wadi: true, props, perfViews: [
      { name: 'Gully', x: 500, y: 520, dx: 0, dy: -30, span: 760 },
      { name: 'Cane fields', x: 501, y: 415, dx: -26, dy: 13, span: 260 },
      { name: 'Canal and cross ditch', x: 483, y: 380, dx: -18, dy: 12, span: 58 },
    ] },
    allowMines: false,
  };
}

const built = new Map();
export function makeFobWadi(seed = 41) {
  if (!built.has(seed)) built.set(seed, buildWadi(seed));
  const map = copyBattlefield(built.get(seed));
  map.spawns = { ...map.spawns, attack: { ...map.spawns.attack, inf: map.entryLanes.map(lane => lane.spawn) } };
  return map;
}
