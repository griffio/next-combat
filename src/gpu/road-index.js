import { clamp, distToSeg } from '../util.js';

export const ROAD_TILE = 32;
export const ROAD_SEGMENT_WORDS = 8;

export function tramSections(tramways) {
  return tramways.map(({ pts, siding }) => {
    const path = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, y] = pts[i], [ax, ay] = pts[i - 1], [bx, by] = pts[i + 1];
      const before = Math.hypot(x - ax, y - ay), after = Math.hypot(bx - x, by - y);
      if (before < 0.01 || after < 0.01 || ((x - ax) * (bx - x) + (y - ay) * (by - y)) / (before * after) > 0.996) {
        path.push(pts[i]);
        continue;
      }
      const trim = Math.min(8, before / 3, after / 3);
      const sx = (ax - x) * trim / before, sy = (ay - y) * trim / before;
      const ex = (bx - x) * trim / after, ey = (by - y) * trim / after;
      for (let k = 0; k <= 8; k++) {
        const t = k / 8, a = (1 - t) ** 2, b = t ** 2;
        path.push([x + sx * a + ex * b, y + sy * a + ey * b]);
      }
    }
    path.push(pts.at(-1));
    return { pts: path, w: 5.6, profile: siding ? 2 : 1 };
  });
}

// Header, segment records, tile ranges, then the segment IDs in those ranges.
// A tile keeps all segments close enough to affect its road surface, verge or ford.
export function buildRoadIndex(w, h, roads) {
  const nx = Math.ceil(w / ROAD_TILE), ny = Math.ceil(h / ROAD_TILE);
  const tiles = Array.from({ length: nx * ny }, () => []);
  const segments = [];
  const halfDiagonal = ROAD_TILE / Math.sqrt(2);
  let entries = 0;
  for (const road of roads) {
    let along = 0;
    const halfWidth = road.w / 2;
    const radius = halfWidth + 12;
    for (let i = 1; i < road.pts.length; i++) {
      const [ax, ay] = road.pts[i - 1], [bx, by] = road.pts[i];
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 0.001) continue;
      const id = segments.length;
      segments.push([ax, ay, bx, by, halfWidth, along, length, road.profile ?? 0]);
      along += length;
      const tileOf = (value, count) => clamp(Math.floor(value / ROAD_TILE), 0, count - 1);
      const x0 = tileOf(Math.min(ax, bx) - radius, nx), x1 = tileOf(Math.max(ax, bx) + radius, nx);
      const y0 = tileOf(Math.min(ay, by) - radius, ny), y1 = tileOf(Math.max(ay, by) + radius, ny);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        if (distToSeg((x + 0.5) * ROAD_TILE, (y + 0.5) * ROAD_TILE, ax, ay, bx, by) > radius + halfDiagonal) continue;
        tiles[y * nx + x].push(id);
        entries++;
      }
    }
  }
  const rangesAt = 4 + segments.length * ROAD_SEGMENT_WORDS;
  const data = new Uint32Array(rangesAt + tiles.length * 2 + entries);
  const floats = new Float32Array(data.buffer);
  data.set([nx, ny, segments.length, rangesAt]);
  segments.forEach((segment, i) => floats.set(segment, 4 + i * ROAD_SEGMENT_WORDS));
  let offset = rangesAt + tiles.length * 2;
  tiles.forEach((tile, i) => {
    data.set([offset, tile.length], rangesAt + i * 2);
    data.set(tile, offset);
    offset += tile.length;
  });
  return data;
}
