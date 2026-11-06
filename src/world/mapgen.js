// Map generation helper: scatter points with a minimum spacing.

// Poisson-ish scatter with min spacing via grid
export function scatter(rng, x0, y0, x1, y1, count, minDist, accept) {
  const out = [];
  const gc = minDist / Math.SQRT2;
  const gw = Math.ceil((x1 - x0) / gc) + 1, gh = Math.ceil((y1 - y0) / gc) + 1;
  const grid = new Int32Array(gw * gh).fill(-1);
  for (let t = 0; t < count; t++) {
    const x = x0 + rng() * (x1 - x0), y = y0 + rng() * (y1 - y0);
    if (!accept(x, y)) continue;
    const gx = ((x - x0) / gc) | 0, gy = ((y - y0) / gc) | 0;
    let ok = true;
    for (let yy = Math.max(0, gy - 2); yy <= Math.min(gh - 1, gy + 2) && ok; yy++)
      for (let xx = Math.max(0, gx - 2); xx <= Math.min(gw - 1, gx + 2); xx++) {
        const k = grid[yy * gw + xx];
        if (k >= 0 && Math.hypot(out[k][0] - x, out[k][1] - y) < minDist) { ok = false; break; }
      }
    if (!ok) continue;
    grid[gy * gw + gx] = out.length;
    out.push([x, y]);
  }
  return out;
}
