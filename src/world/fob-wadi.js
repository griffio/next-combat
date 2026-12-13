import { WADI_CANE, WADI_FOB, WADI_FOB_LIGHTS, WADI_WIRE, WADI_TERRAIN as W } from '../sim/data.js';
import { distToSeg, fbm, lerp, smoothstep } from '../util.js';
import { copyBattlefield, stampBuildings } from './battlefield.js';
import { F, Terrain } from './terrain.js';
import { digPositions, makePositions } from './positions.js';

const TOC = { id: 'FOB', name: 'Command post', x: 500, y: 500, def: [] };
const SERVICE_YARD = { name: 'Service yard', x: 547, y: 522 };

const OBJECTIVE = [[500, 510], [485, 500], [515, 500]];
const APPROACH_SECTORS = [
  {
    id: 'north', name: 'North Cut', spawn: [513, 217], outward: [0, -1], facing: Math.PI / 2,
    waypoints: [[530, 268], [542, 313], [515, 352]], vehicleStage: [500, 385],
    cover: [[515, 350], [495, 347], [536, 359]],
    crossing: [[505, 372], [489, 378], [533, 375]],
    approach: [[500, 396], [476, 390], [529, 388]],
    breach: [500, 425], inside: [500, 451], objective: OBJECTIVE,
    withdrawal: [[503, 217], [513, 217], [523, 217]],
  },
  {
    id: 'east', name: 'Canal Road', spawn: [858, 450], outward: [1, 0], facing: Math.PI,
    waypoints: [[808, 475], [733, 500], [674, 500]], vehicleStage: [622, 500],
    cover: [[668, 500], [675, 479], [675, 524]],
    crossing: [[626, 500]],
    approach: [[608, 500], [615, 479], [620, 523]],
    breach: [575, 500], inside: [550, 500], objective: OBJECTIVE,
    withdrawal: [[858, 442], [858, 450], [858, 458]],
  },
  {
    id: 'south', name: 'South Drain', spawn: [550, 749], outward: [0, 1], facing: -Math.PI / 2,
    waypoints: [[551, 704], [528, 673], [519, 653]], vehicleStage: [500, 629],
    cover: [[519, 657], [552, 668], [496, 661]],
    crossing: [[515, 632], [545, 634], [486, 636]],
    approach: [[500, 611], [475, 620], [531, 619]],
    breach: [500, 575], inside: [500, 550], objective: OBJECTIVE,
    withdrawal: [[540, 749], [550, 749], [560, 749]],
  },
  {
    id: 'west', name: 'West Farm', spawn: [195, 547], outward: [-1, 0], facing: 0,
    waypoints: [[237, 533], [280, 508], [325, 495]], vehicleStage: [350, 500],
    cover: [[334, 501], [345, 475], [345, 525]],
    crossing: [[360, 500], [360, 480], [360, 520]],
    approach: [[390, 500], [385, 476], [385, 530]],
    breach: [425, 500], inside: [450, 500], objective: OBJECTIVE,
    withdrawal: [[195, 539], [195, 547], [195, 555]],
  },
];
const WAVE_WAYPOINTS = {
  objective: OBJECTIVE,
  withdrawal: APPROACH_SECTORS.flatMap(sector => sector.withdrawal),
};
const CANAL = [[666, 100], [678, 267], [668, 350], [642, 423], [646, 500],
  [662, 563], [690, 640], [706, 720], [746, 930]];
const LATERAL = [[683, 621], [729, 606], [781, 610]];
const DRAIN = [[449, 674], [517, 646], [552, 658], [586, 638], [636, 649], [690, 640]];
const BRIDGE = { x0: 628, x1: 665, y: 500, width: 12, foot: false };
const TRACKS = [
  { w: 8, pts: [[92, 586], [195, 547], [280, 508], [328, 493], [389, 500],
    [425, 500], [467, 494], [510, 484], [552, 500], [608, 500], [733, 500], [808, 475], [929, 420]] },
  { w: 5, pts: [[420, 786], [453, 724], [511, 677], [548, 660], [589, 630], [631, 610]] },
  { w: 4.5, pts: [[500, 575], [500, 609], [528, 637], [548, 660]] },
  { w: 5.5, pts: [[486, 176], [508, 224], [551, 310], [515, 352], [500, 396], [500, 425], [502, 464]] },
  { w: 4, pts: [[615, 264], [596, 321], [583, 384], [620, 457], [624, 500]] },
  { w: 4, pts: [[623, 500], [621, 559], [634, 603], [663, 638], [674, 680]] },
];

const LANDMARKS = [
  [TOC.name, TOC.x, TOC.y, 'flag'],
  ['East Gate', 575, 500, 'road'], ['South Gate', 500, 575, 'road'],
  ['Canal Road', 646, 500, 'road', true], ['South Drain', 517, 646, 'field', true],
  ['North Cut', 512, 334, 'hill', true], ['West Farm', 333, 495, 'field', true],
  ['Cane Field', 635, 680, 'field'], ['East Fields', 754, 577, 'field'],
  ['Old Qalat', 650, 350, 'village'],
].map(([name, x, y, kind, minimap = false]) => ({ name, x, y, kind, minimap }));

const FIELDS = [
  // x, y, half width, half height, row angle, cultivated or cane
  [319, 343, 70, 62, 0.09, true],
  [315, 441, 65, 26, -0.10, false],
  [351, 548, 59, 22, 0.19, false],
  [634, 688, 49, 32, 0.21, true],
  [612, 603, 29, 24, -0.20, false],
  [740, 566, 44, 28, -0.19, false],
  [756, 647, 32, 27, 0.12, true],
  [730, 379, 31, 53, -0.19, false],
].map(([x, y, w, h, angle, cane]) => ({ x, y, w, h, c: Math.cos(angle), s: Math.sin(angle), cane }));

const RIDGES = [
  [182, 340, 104, 95, 15], [211, 683, 128, 104, 19],
  [386, 212, 123, 107, 21], [600, 240, 53, 117, 14],
  [525, 710, 136, 31, 5.3], [691, 824, 160, 87, 14],
  [837, 334, 155, 96, 18], [910, 699, 149, 157, 22],
];

const OUTCROPS = [
  [430, 660, 4, 6, 1.3], [451, 681, 3, 3, 0.9], [570, 650, 6, 4, 1.5],
  [330, 580, 8, 12, 3.7], [337, 590, 5, 6, 2.1], [670, 420, 6, 10, 2.8],
  [460, 260, 4, 6, 1.4], [463, 250, 3, 3, 0.8], [620, 300, 6, 4, 1.6],
  [380, 700, 3, 5, 1], [452, 740, 5, 3, 1.2],
];

const TOWERS = [[435, 435, 'Northwest Tower'], [565, 565, 'Southeast Tower']];
const NESTS = [['West nest', 'west'], ['East nest', 'east'], ['Gate nest', 'south'], ['North nest', 'north']];
const WALL_HALF_SIDE = 75, GATE_HALF_WIDTH = 12;
const WALL_RUNS = APPROACH_SECTORS.flatMap(({ id, breach: [x, y], outward: [dx, dy] }) => {
  const horizontal = dy !== 0;
  const ends = horizontal ? ['West', 'East'] : ['North', 'South'];
  const name = `${id[0].toUpperCase()}${id.slice(1)} Wall`;
  const span = WALL_HALF_SIDE - GATE_HALF_WIDTH, offset = GATE_HALF_WIDTH + span / 2;
  return ends.map((end, i) => {
    const along = i === 0 ? -offset : offset;
    return { name: `${name} · ${end}`, x: x + Math.abs(dy) * along, y: y + Math.abs(dx) * along,
      span, rot: horizontal ? 0 : Math.PI / 2, dx, dy };
  });
});
const COMPOUND = [
  [500, 500, 16, 11, 0, 2.3, 'bunker', TOC.name],
  [460, 461, 13, 7, 0, 2.5, 'hut', 'Quarters'],
  [460, 474, 13, 7, 0, 2.5, 'hut', 'Aid station'],
  [474, 464, 10, 7, 0, 2.2, 'net', 'Covered work area'],
  [533, 465, 13, 6, 0, 2.7, 'container', 'Stores'],
  [533, 480, 13, 6, 0, 2.7, 'container', 'Supply office'],
  [541, 538, 8, 5, 0, 1, 'bladder', 'Fuel bladder'],
  [528, 533, 5, 3, -0.12, 1.8, 'parked-humvee', 'Parked Humvee'],
  [546, 548, 15, 4, 0, 2.1, 'barrier', 'Motor pool screen'],
  [460, 528, 14, 4, Math.PI / 2, 2.1, 'barrier', 'West yard screen'],
  [552, 449, 11, 5, Math.PI / 2, 2.7, 'container', 'Rations container'],
  [477, 546, 12, 5, 0, 2.7, 'container', 'Engineering stores'],
  [518, 450, 10, 3, 0, 1.35, 'barrier', 'North yard barrier'],
  [522, 550, 10, 3, 0, 1.15, 'sandbags', 'Motor pool sandbags'],
  [450, 518, 5, 3, Math.PI / 2, 1.8, 'parked-humvee', 'West yard Humvee'],
];
const HELIPAD = { x: 410, y: 590, w: 21, h: 21 };

function wallBays({ x, y, span, rot }) {
  const count = Math.ceil(span / WADI_FOB.wallBay), length = span / count;
  return Array.from({ length: count }, (_, i) => {
    const along = (i + 0.5) * length - span / 2;
    return [x + Math.cos(rot) * along, y + Math.sin(rot) * along, length, WADI_FOB.wallWidth, rot,
      WADI_FOB.wallHeight, 'bastion', 'Bastion wall'];
  });
}

function buildWallWalk(T, wall, post) {
  const { x, y, span, rot, dx, dy } = wall;
  // The walk is the interior shoulder of the wall. Its sloped back connects it to the yard.
  const offset = 11, halfDepth = 8;
  const inwardSign = dx || -dy;
  T.stampRect(x - dx * offset, y - dy * offset, span, 2 * halfDepth, rot, (k, along, across) => {
    if (T.flags[k] & F.BUILDING) return;
    const inward = offset + across * halfDepth * inwardSign;
    const rise = (1 - smoothstep(8, 19, inward)) * (1 - smoothstep(0.65, 0.96, Math.abs(along)));
    T.ground[k] += WADI_FOB.wallWalkHeight * rise;
    T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], Math.round(215 * rise));
    if (rise > 0.25) T.flags[k] |= F.FOOT_ONLY;
  });
  T.stampRect(post.x, post.y, 22, 4, rot, k => { T.flags[k] |= F.PREPARED; T.position[k] = post.id; });
}

function crenellate(T, wall) {
  const ca = Math.cos(wall.rot), sa = Math.sin(wall.rot);
  const inset = 1.6 * Math.sign((TOC.y - wall.y) * ca - (TOC.x - wall.x) * sa);
  const w = 2.5, h = 2.8;
  wall.parapetBlocks = [-0.25, 0.25].map(fraction => {
    const along = wall.w * fraction;
    const x = wall.x + ca * along - sa * inset;
    const y = wall.y + sa * along + ca * inset;
    T.stampRect(x, y, w, h, wall.rot, k => {
      if (T.bld[k] === wall.id) T.obj[k] += WADI_FOB.crenelHeight;
    });
    return { x, y, w, h };
  });
}

function wireBelts(T) {
  const props = [];
  for (const sector of WADI_WIRE.sectors) {
    const horizontal = sector.axis === 'y';
    const gap0 = sector.gate - WADI_WIRE.halfOpening, gap1 = sector.gate + WADI_WIRE.halfOpening;
    for (const [start, end] of [[sector.from, gap0], [gap1, sector.to]]) {
      const along = (start + end) / 2, span = end - start;
      const x = horizontal ? along : sector.at, y = horizontal ? sector.at : along;
      const w = horizontal ? span : WADI_WIRE.width, h = horizontal ? WADI_WIRE.width : span;
      T.stampRect(x, y, w, h, 0, k => { T.flags[k] |= F.WIRE; });
      props.push({ kind: 'wire', x, y, w, h, rot: 0, height: 0 });
    }
    for (const gate of [gap0, gap1]) {
      const x = horizontal ? gate : sector.at, y = horizontal ? sector.at : gate;
      props.push({ kind: 'gatepost', x, y, w: 1.2, h: 1.6, rot: 0, height: 1 });
    }
  }
  return props;
}

function buildCompound(T, oldQalat) {
  const positions = makePositions([
    ...NESTS.map(([name, sector]) => {
      const { breach: [x, y], outward: [dx, dy] } = APPROACH_SECTORS.find(s => s.id === sector);
      return [name, 'nest', x - dx * 10 - dy * 9, y - dy * 10 + dx * 9, Math.atan2(dy, dx), 2];
    }),
    ...WALL_RUNS.map(({ name, x, y, dx, dy }) => [name, 'wall', x - dx * 6, y - dy * 6, Math.atan2(dy, dx), 7]),
  ]);
  digPositions(T, positions.slice(0, NESTS.length));
  const props = [{ kind: 'helipad', x: HELIPAD.x, y: HELIPAD.y, w: HELIPAD.w, h: HELIPAD.h, rot: 0, height: 0 }];
  props.push(...wireBelts(T));
  for (const p of positions) {
    if (p.kind !== 'nest') continue;
    const dx = Math.cos(p.facing), dy = Math.sin(p.facing), rot = p.facing + Math.PI / 2;
    for (const [side, front, w, h] of [[0, 2.8, 8.2, 2.2], [-4, 0.8, 2.2, 3.8], [4, 0.8, 2.2, 3.8]]) {
      const x = p.x + dx * front - dy * side, y = p.y + dy * front + dx * side;
      props.push({ kind: 'sandbags', x, y, w, h, rot, height: WADI_FOB.nestBank });
      T.stampRect(x, y, w, h, rot, k => { T.obj[k] = WADI_FOB.nestBank; });
    }
  }
  // Flat tower decks supply elevation through the same heightfield read by the game and overlays.
  for (const [x, y] of TOWERS) {
    T.stampCircle(x, y, 8, (k, d) => { T.ground[k] += WADI_FOB.towerPlatform * (1 - smoothstep(0.83, 1, d)); });
  }
  const wallSections = WALL_RUNS.flatMap((wall, i) => {
    const bays = wallBays(wall);
    const gateEnd = wall.y < TOC.y ? bays.length - 1 : 0;
    return bays.map((definition, bay) => ({
      definition, post: positions[NESTS.length + i].id, eastGate: wall.dx > 0 && bay === gateEnd,
    }));
  });
  const buildings = stampBuildings(T, [
    ...oldQalat, ...COMPOUND,
    ...TOWERS.map(([x, y, name]) => [x, y, 6, 6, 0, 2.1, 'tower', name]),
    ...wallSections.map(section => section.definition),
  ]);
  const firstWall = buildings.length - wallSections.length;
  for (const b of buildings) {
    if (b.kind === 'tower' || b.kind === 'bunker') {
      b.capacity = b.kind === 'tower' ? WADI_FOB.towerCapacity : WADI_FOB.tocCapacity;
      if (b.kind === 'tower') b.hp = b.hp0 = WADI_FOB.towerHP;
    }
    if (['bastion', 'barrier', 'container', 'bladder', 'net', 'parked-humvee', 'sandbags'].includes(b.kind)) {
      b.solid = true;
      b.slots = [];
      T.stampRect(b.x, b.y, b.w, b.h, b.rot, k => { T.flags[k] |= F.ROCK; });
      if (b.kind === 'bastion') {
        b.hp = b.hp0 = WADI_FOB.wallHP;
        const section = wallSections[b.id - firstWall];
        b.wallPost = section.post;
        if (section.eastGate) b.art = 'gate_bastion';
        crenellate(T, b);
      }
    }
  }
  WALL_RUNS.forEach((wall, i) => buildWallWalk(T, wall, positions[NESTS.length + i]));
  T.stampCircle(HELIPAD.x, HELIPAD.y, 13, (k, d) => {
    T.splat[k * 4 + 2] = Math.round(170 * (1 - smoothstep(0.78, 1, d)));
  });
  return { buildings, positions, props };
}

function fields(T, k, x, y, height, grain) {
  for (const plot of FIELDS) {
    const dx = x - plot.x, dy = y - plot.y;
    const across = dx * plot.c + dy * plot.s, along = dy * plot.c - dx * plot.s;
    const margin = Math.min(plot.w - Math.abs(across), plot.h - Math.abs(along));
    const field = smoothstep(-2, 4, margin + 11 * (grain - 0.5));
    if (field <= 0) continue;
    const phase = (across + 1.1 * Math.sin(along / 18)) / (plot.cane ? 9 : 5.4);
    const furrow = smoothstep(0.27, 0.04, Math.abs(phase - Math.round(phase))) * field;
    height -= furrow * (plot.cane ? 0.43 : 0.18);
    T.splat[k * 4 + 1] = Math.round(255 * field * (0.74 + 0.26 * furrow));
    if (plot.cane && margin > 2 && furrow < 0.78 && !(T.flags[k] & F.ROCK)) {
      T.flags[k] |= F.CANE;
      T.veg[k] = WADI_CANE.density * (0.78 + 0.2 * grain) * field;
    }
  }
  return height;
}

function lineDistance(x, y, points) {
  let distance = Infinity;
  for (let i = 1; i < points.length; i++) distance = Math.min(distance, distToSeg(x, y, ...points[i - 1], ...points[i]));
  return distance;
}

function waterways(T, k, x, y, height) {
  const c = W.canal;
  if (y > 617 && y < 687 && x > 434 && x < 706) {
    const drain = lineDistance(x, y, DRAIN);
    height -= 1.3 * smoothstep(7.5, 2.8, drain);
    T.splat[k * 4 + 3] = Math.max(T.splat[k * 4 + 3], Math.round(185 * smoothstep(10.5, 1.0, drain)));
  }
  if (x < 624 || x > 798 || y < 85 || y > 946) return height;
  const lateral = y > 590 && y < 639 ? lineDistance(x, y, LATERAL) + 1.4 : Infinity;
  const edge = Math.min(lineDistance(x, y, CANAL), lateral) - c.halfWidth;
  if (edge >= c.bank + 3) return height;
  T.splat[k * 4 + 3] = Math.max(T.splat[k * 4 + 3], Math.round(smoothstep(c.bank + 3, 0, edge) * 225));
  if (edge < c.bank) {
    height = lerp(c.surface - c.depth, Math.max(c.surface + 0.6, height), smoothstep(0, c.bank, edge));
    T.flags[k] &= ~F.CANE;
    T.veg[k] = 0;
    if (height < c.surface) T.flags[k] |= F.WATER;
    if (x >= BRIDGE.x0 && x <= BRIDGE.x1 && Math.abs(y - BRIDGE.y) < BRIDGE.width / 2) {
      T.flags[k] = F.ROAD | F.BRIDGE;
      height = lerp(c.surface + 1.45, height, smoothstep(c.bank - 2, c.bank + 1, edge));
    }
  }
  return height;
}

function buildWadi(seed) {
  const T = new Terrain(W.size, W.size);
  T.water = W.canal.surface;
  const centre = W.centre;
  for (let cy = 0; cy < T.ny; cy++) {
    const y = (cy + 0.5) * T.cell;
    for (let cx = 0; cx < T.nx; cx++) {
      const x = (cx + 0.5) * T.cell, k = cy * T.nx + cx;
      const grain = fbm(x / 42, y / 38, 3, seed);
      const deposits = fbm((x + y * 0.25) / 113, y / 89, 3, seed + 19);
      let relief = 0;
      for (const [rx, ry, sx, sy, rise] of RIDGES) {
        const d = ((x - rx) / sx) ** 2 + ((y - ry) / sy) ** 2;
        relief += rise * smoothstep(1.65, 0.02, d + (grain - 0.5) * 0.22);
      }
      const flat = smoothstep(132, 82, Math.hypot(x - centre.x, y - centre.y));
      let height = lerp(W.floorHeight + (deposits - 0.5) * 2.8 + (grain - 0.5) * 0.6 + relief, W.benchHeight, flat);
      if (relief > 12.3 && grain > 0.35) T.flags[k] |= F.ROCK;
      T.splat[k * 4] = Math.round(255 * smoothstep(1.8, 11.0, relief + (grain - 0.5) * 3));
      T.splat[k * 4 + 3] = Math.round(132 * smoothstep(0.54, 0.81, deposits + grain * 0.16));
      height = fields(T, k, x, y, height, grain);
      height = waterways(T, k, x, y, height);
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
      if (T.flags[k] & (F.WATER | F.BRIDGE)) return;
      const x = (k % T.nx + 0.5) * T.cell, y = (Math.floor(k / T.nx) + 0.5) * T.cell;
      const d = distToSeg(x, y, ...a, ...b);
      const wear = smoothstep(w / 2 + 2, w / 2 - 1, d);
      T.splat[k * 4 + 2] = Math.max(T.splat[k * 4 + 2], Math.round(wear * 255));
      T.splat[k * 4 + 3] = Math.max(T.splat[k * 4 + 3], Math.round(wear * 106));
      if (d < w / 2) {
        T.flags[k] = (T.flags[k] & ~F.CANE) | F.ROAD;
        T.veg[k] = 0;
      }
    });
  }

  const { buildings, positions, props } = buildCompound(T, [
    [650, 350, 15, 7, -0.16, 3.3, 'shed', 'Old Qalat'],
    [655, 340, 6, 11, -0.16, 2.9, 'shed', 'Old Qalat annex'],
  ]);
  for (const b of buildings.slice(0, 2)) { b.hp = Math.ceil(b.hp0 / 2); b.state = 1; }
  const post = name => positions.find(p => p.name === name);
  const riflePosts = [post('South Wall · West'), post('East Wall · North'), TOC, post('North Wall · West')];
  return {
    name: 'Hold the Wadi', seed, w: T.w, h: T.h, terrain: T, buildings,
    flags: [TOC], landmarks: LANDMARKS,
    zones: { defend: [400, 400, 600, 600], attack: [80, 80, 920, 920] },
    spawns: {
      defend: {
        face: Math.PI / 2,
        inf: riflePosts.map(({ x, y }) => [x, y]),
        sniper: TOWERS.map(([x, y]) => [x, y]),
        mg: positions.filter(p => p.kind === 'nest').map(p => [p.x, p.y]),
      },
      attack: { face: -Math.PI / 2 },
    },
    entryLanes: APPROACH_SECTORS, approachSectors: APPROACH_SECTORS, waveWaypoints: WAVE_WAYPOINTS,
    fixedLights: WADI_FOB_LIGHTS,
    powerSite: { ...SERVICE_YARD },
    threats: [{ x: 500, y: 850 }, { x: TOC.x, y: TOC.y }],
    trees: [], positions, walls: [], hedges: [], roads: TRACKS, bridges: [BRIDGE],
    scenery: { wadi: true, props, perfViews: [
      { name: 'Compound', x: 502, y: 541, dx: 0, dy: -22, span: 415 },
      { name: 'Canal and fields', x: 675, y: 593, dx: -24, dy: 16, span: 290 },
      { name: 'South Drain', x: 549, y: 652, dx: -18, dy: 12, span: 84 },
    ] },
    allowMines: false,
  };
}

const built = new Map();
export function makeFobWadi(seed = 41) {
  if (!built.has(seed)) built.set(seed, buildWadi(seed));
  return copyBattlefield(built.get(seed));
}
