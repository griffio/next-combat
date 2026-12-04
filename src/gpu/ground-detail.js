import { F } from '../world/terrain.js';
import { distToSeg, fbm, makeRng, smoothstep } from '../util.js';

const BLOCKED = F.BUILDING | F.HEDGE | F.WALL | F.RUBBLE | F.ROAD | F.PREPARED | F.WATER | F.WRECK | F.FOOT_ONLY | F.BRIDGE;
export const COVER_TILE = 24;
export const COVER_COLORS = [
  [0.35, 0.43, 0.22], // grass
  [0.38, 0.45, 0.24], // fern
  [0.46, 0.40, 0.29], // litter
  [0.58, 0.54, 0.43], // shoulder stones
  [0.45, 0.45, 0.23], // river reeds
];
const COVER_SIZE = [0.68, 0.95, 0.66, 0.52, 1.34];
export const SCENERY_SHAPE = { trough: 0, gatepost: 1, timber: 2, drain: 3, helipad: 4, sandbags: 5, wire: 6 };

// World-space instances drawn only while their tile is visible. Splat weights supply the same
// field, dirt and growth boundaries that the terrain pass uses.
export function groundCover(map) {
  const tiles = new Map();
  const bounds = map.scenery?.groundCover;
  if (!bounds) return tiles;
  const T = map.terrain, rng = makeRng(map.seed + 4711), river = map.scenery.riverRows;
  const [x0, y0, x1, y1] = bounds;
  const spacing = 1.65;
  const nx = Math.ceil(map.w / COVER_TILE);
  const add = (x, y, type, size, rng, fringe = false) => {
    const tile = Math.floor(y / COVER_TILE) * nx + Math.floor(x / COVER_TILE);
    if (!tiles.has(tile)) tiles.set(tile, []);
    tiles.get(tile).push({ x, y, type, size, fringe, rot: rng() * Math.PI * 2, seed: rng(), tone: rng.range(0.79, 1.19) });
  };
  for (let gy = y0; gy + spacing <= y1; gy += spacing) for (let gx = x0; gx + spacing <= x1; gx += spacing) {
    const x = gx + rng() * spacing, y = gy + rng() * spacing;
    const i = T.idx(x, y);
    if (T.flags[i] & BLOCKED) continue;
    const field = Math.max(T.splat[i * 4], T.splat[i * 4 + 1]) / 255;
    const dirt = Math.max(T.splat[i * 4 + 2], T.splat[i * 4 + 3]) / 255;
    const roadEdge = smoothstep(0.08, 0.32, dirt) * (1 - smoothstep(0.58, 0.84, dirt));
    const row = Math.floor(y) * 4;
    const fromCentre = x - map.w / 2;
    const bank = river ? Math.max(river[row] - fromCentre, fromCentre - river[row + 1]) : Infinity;
    if (river && (bank < 0.25 || (bank > 39 && roadEdge < 0.08))) continue;
    const wood = T.veg[i], growth = fbm(x / 18, y / 18, 2, map.seed + 62);
    const woodsEdge = smoothstep(0.12, 0.38, wood) * (1 - 0.6 * smoothstep(0.55, 0.8, wood));
    const wet = river ? 1 - smoothstep(3, 10, bank) : 0;
    const reeds = wet * smoothstep(0.28, 0.66, growth) * (1 - 0.96 * smoothstep(0.05, 0.31, dirt));
    const chance = (0.04 + 0.36 * smoothstep(0.44, 0.73, growth) + 0.22 * woodsEdge + 0.28 * roadEdge + 0.57 * reeds)
      * (1 - 0.86 * smoothstep(0.25, 0.65, field)) * (1 - 0.78 * smoothstep(0.5, 0.85, dirt));
    if (rng() > chance) continue;
    const pick = rng();
    const type = pick < reeds * 0.92 ? 4 : roadEdge > 0.38 && pick < 0.35 ? 3
      : wood > 0.25 && pick < 0.63 ? (pick < 0.30 ? 2 : 1) : 0;
    const size = rng.range(0.65, 1.4) * COVER_SIZE[type];
    add(x, y, type, size, rng);
  }
  const woodland = map.scenery.woodlandEdge;
  if (woodland) {
    const fringe = makeRng(map.seed + 4739);
    for (const [cx, cy, rx, ry] of woodland.patches) {
      const count = Math.round(rx * ry * 0.85);
      for (let i = 0; i < count; i++) {
        const angle = fringe() * Math.PI * 2, radius = Math.sqrt(fringe());
        const x = cx + Math.cos(angle) * rx * radius, y = cy + Math.sin(angle) * ry * radius;
        const k = T.idx(x, y);
        if (T.flags[k] & BLOCKED || distToSeg(x, y, ...woodland.approach, ...woodland.entrance) < 5.5 ||
            Math.hypot(x - woodland.entrance[0], y - woodland.entrance[1]) < 8.5) continue;
        const field = T.splat[k * 4] / 255;
        if (field > 0.64) continue;
        const litter = fringe() > (field > 0.22 ? 0.18 : 0.52 - 0.16 * radius);
        const size = litter ? fringe.range(1.1, 2.0) : fringe.range(1.35, 2.65);
        add(x, y, litter ? 2 : 1, size, fringe, true);
      }
    }
  }
  return tiles;
}

// Low-resolution tones for the authored fields and courts. Surface weights supply their final edges.
export function surfaceTones(map) {
  const fields = map.scenery?.fields;
  const courts = map.scenery?.courtTones;
  if (!fields?.length && !courts?.length) return { nx: 1, ny: 1, data: new Uint8Array([128]) };
  const nx = Math.ceil(map.w / 4), ny = Math.ceil(map.h / 4);
  const data = new Uint8Array(nx * ny).fill(128);
  const tones = [151, 96, 170, 112, 136, 170, 100, 158, 133, 110];
  fields?.forEach(([left, top, right, bottom], i) => {
    const x0 = Math.max(0, Math.floor(left * nx / map.w)), x1 = Math.min(nx, Math.ceil(right * nx / map.w));
    const y0 = Math.max(0, Math.floor(top * ny / map.h)), y1 = Math.min(ny, Math.ceil(bottom * ny / map.h));
    for (let y = y0; y < y1; y++) data.fill(tones[i % tones.length], y * nx + x0, y * nx + x1);
  });
  for (const [cx, cy, w, h, rot, tone] of courts || []) {
    const radius = Math.hypot(w, h) / 2;
    const x0 = Math.max(0, Math.floor((cx - radius) * nx / map.w)), x1 = Math.min(nx, Math.ceil((cx + radius) * nx / map.w));
    const y0 = Math.max(0, Math.floor((cy - radius) * ny / map.h)), y1 = Math.min(ny, Math.ceil((cy + radius) * ny / map.h));
    const c = Math.cos(rot), s = Math.sin(rot);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const dx = (x + 0.5) * map.w / nx - cx, dy = (y + 0.5) * map.h / ny - cy;
      const edge = Math.max(Math.abs(dx * c + dy * s) * 2 / w, Math.abs(-dx * s + dy * c) * 2 / h);
      if (edge < 1) data[y * nx + x] = Math.round(128 + (tone - 128) * (1 - smoothstep(0.79, 1, edge)));
    }
  }
  return { nx, ny, data };
}
