// Approximate field view: red channel is visible body fraction, green is transmission through foliage/smoke.
// The exact ruler below uses the same Terrain.los ray as combat and spotting.
import { TAU, clamp } from '../util.js';
import { hullOcclusion } from '../sim/vehicle-cover.js';

const RAYS = 1080;
const directions = Array.from({ length: RAYS }, (_, i) => {
  const angle = i / RAYS * TAU;
  return [Math.cos(angle), Math.sin(angle)];
});

const TERRAIN_FIELDS = ['ground', 'obj', 'veg'];

export function viewshedTerrainUpdate(T, revision) {
  const changes = T.changesSince(revision);
  const cells = changes?.reduce((sum, { x0, y0, x1, y1 }) => sum + (x1 - x0 + 1) * (y1 - y0 + 1), 0);
  if (!changes || cells >= T.nx * T.ny) {
    const { w, h, nx, ny, cell, ground, obj, veg } = T;
    return { terrain: { w, h, nx, ny, cell, ground, obj, veg }, patches: [] };
  }
  const patches = changes.map(({ x0, y0, x1, y1 }) => {
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const data = new Float32Array(w * h * TERRAIN_FIELDS.length);
    for (const [i, key] of TERRAIN_FIELDS.entries()) for (let y = 0; y < h; y++) {
      const offset = (y0 + y) * T.nx + x0;
      data.set(T[key].subarray(offset, offset + w), (i * h + y) * w);
    }
    return { x0, y0, w, h, data };
  });
  return { terrain: null, patches };
}

export function applyViewshedPatches(T, patches) {
  for (const { x0, y0, w, h, data } of patches) {
    for (const [i, key] of TERRAIN_FIELDS.entries()) for (let y = 0; y < h; y++) {
      const offset = (i * h + y) * w;
      T[key].set(data.subarray(offset, offset + w), (y0 + y) * T.nx + x0);
    }
  }
}

export function viewshed(T, x, y, eyeH = 1.6, ignore = 1.2, R = 700, targetH = 1.75) {
  const K = 2, nx = Math.ceil(T.nx / K), ny = Math.ceil(T.ny / K), data = new Uint8Array(nx * ny * 2);
  const c = T.cell, ic = 1 / c, ik = 1 / (c * K), ez = T.groundAt(x, y) + eyeH, step = c * 0.9;
  const smoke = T.smokes.map(s => ({ x: s.x, y: s.y, r2: s.r * s.r, amount: s.k * step }));
  for (const [dx, dy] of directions) {
    let horizon = -1e9, conceal = 0;
    for (let s = 1; s <= R; s += step) {
      const px = x + dx * s, py = y + dy * s;
      if (px < 0 || py < 0 || px >= T.w || py >= T.h) break;
      const k = ((py * ic) | 0) * T.nx + ((px * ic) | 0), g = T.ground[k];
      const frac = Math.round(255 * clamp((g + targetH - Math.max(g, ez + horizon * s)) / targetH, 0, 1));
      const out = (((py * ik) | 0) * nx + ((px * ik) | 0)) * 2;
      if (frac >= data[out]) {
        const transmission = Math.round(255 * Math.exp(-1.2 * conceal));
        if (frac > data[out] || transmission > data[out + 1]) { data[out] = frac; data[out + 1] = transmission; }
      }
      if (s <= ignore) continue;
      horizon = Math.max(horizon, (g + T.obj[k] - ez) / s);
      if (T.veg[k] > 0) conceal += T.veg[k] * step * (ez + horizon * s - g < 3.2 ? 0.055 : 0.02);
      for (let i = 0; i < smoke.length; i++) {
        const cloud = smoke[i], sx = px - cloud.x, sy = py - cloud.y;
        if (sx * sx + sy * sy < cloud.r2) conceal += cloud.amount;
      }
    }
  }
  // Soften geometry at the 4 m raster boundary. Concealment remains a separate channel, never a solid wall.
  const tmp = new Uint8Array(data.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (let ch = 0; ch < 2; ch++) {
      const k = (j * nx + i) * 2 + ch;
      tmp[k] = (data[k - (i > 0 ? 2 : 0)] + 2 * data[k] + data[k + (i < nx - 1 ? 2 : 0)]) >> 2;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (let ch = 0; ch < 2; ch++) {
      const k = (j * nx + i) * 2 + ch;
      data[k] = (tmp[k - (j > 0 ? nx * 2 : 0)] + 2 * tmp[k] + tmp[k + (j < ny - 1 ? nx * 2 : 0)]) >> 2;
    }
  }
  return { data, nx, ny, channels: 2 };
}

export function sightLine(T, ax, ay, eyeH, bx, by, ignore = 1.2, targetH = 1.75, tanks = [], source = null) {
  const base = T.groundAt(bx, by), eye = T.groundAt(ax, ay) + eyeH;
  const terrain = T.los(ax, ay, eye, bx, by, base, base + targetH, ignore, 1.2);
  const cover = hullOcclusion(T, tanks, ax, ay, eye, bx, by, base, base + targetH, source);
  const tankCover = !!cover && (cover.frac < terrain.frac || (cover.blockD > 0 && cover.blockD < terrain.blockD));
  const { frac, blockD } = tankCover ? cover : terrain;
  const { conceal } = terrain;
  return { d: Math.hypot(bx - ax, by - ay), frac, conceal, blockD, tankCover, state: frac <= 0 ? 'blocked' : conceal > 1.2 ? 'concealed' : frac < 0.6 ? 'partial' : 'clear' };
}
