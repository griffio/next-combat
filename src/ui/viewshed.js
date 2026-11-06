// What a unit can see, as a grid for the renderer to shade: 255 where a crouching man would be in view from the
// unit's eye, 0 where ground, buildings, hedges or woods hide him. A radial sweep keeping the steepest sight line
// met so far along each ray (the horizon), which is the same test the sim's line of sight makes one ray at a time.
import { TAU } from '../util.js';

export function viewshed(T, x, y, eyeH = 1.6, ignore = 1.5, R = 700) {
  const K = 2, nx = Math.ceil(T.nx / K), ny = Math.ceil(T.ny / K), data = new Uint8Array(nx * ny);
  const c = T.cell, ic = 1 / c, ik = 1 / (c * K), ez = T.groundAt(x, y) + eyeH, N = 1080, step = c * 0.9;
  for (let a = 0; a < N; a++) {
    const an = a / N * TAU, dx = Math.cos(an), dy = Math.sin(an);
    let horizon = -1e9, conceal = 0;
    for (let s = 1; s <= R; s += step) {
      const px = x + dx * s, py = y + dy * s;
      if (px < 0 || py < 0 || px >= T.w || py >= T.h) break;
      const k = ((py * ic) | 0) * T.nx + ((px * ic) | 0), g = T.ground[k];
      if ((g + 0.9 - ez) / s >= horizon) data[((py * ik) | 0) * nx + ((px * ik) | 0)] = 255;
      if (s <= ignore) continue;
      const top = (g + T.obj[k] - ez) / s; if (top > horizon) horizon = top;
      const v = T.veg[k]; if (v > 0) conceal += v * step * 0.055;
      for (const c of T.smokes) { const cx = px - c.x, cy = py - c.y; if (cx * cx + cy * cy < c.r * c.r) conceal += c.k * step; }
      if (conceal > 2.2) break;      // the wood, or the smoke, closes in
    }
  }
  // soften the edge: the grid is 4 m to a cell and is drawn stretched over the ground
  const tmp = new Uint8Array(nx * ny);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; tmp[k] = (data[k - (i > 0)] + 2 * data[k] + data[k + (i < nx - 1)]) >> 2; }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; data[k] = (tmp[k - (j > 0 ? nx : 0)] + 2 * tmp[k] + tmp[k + (j < ny - 1 ? nx : 0)]) >> 2; }
  }
  return { data, nx, ny };
}

// A single line of sight for the ruler: how far it runs clear, and whether the far end is seen
export function sightLine(T, ax, ay, eyeH, bx, by, ignore = 1.5) {
  const g = T.groundAt(bx, by), L = T.los(ax, ay, T.groundAt(ax, ay) + eyeH, bx, by, g, g + 1.75, ignore, 1.2);
  const d = Math.hypot(bx - ax, by - ay);
  return { d, frac: L.frac, conceal: L.conceal, blockD: L.blockD, state: L.frac <= 0 ? 'blocked' : L.conceal > 1.2 ? 'concealed' : L.frac < 0.6 ? 'partial' : 'clear' };
}
