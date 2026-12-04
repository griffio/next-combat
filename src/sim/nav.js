// Navigation grid (4 m cells) and A* pathfinding for infantry and vehicles.
import { F } from '../world/terrain.js';
import { clamp } from '../util.js';
import { WADI_CANE, WADI_WIRE } from './data.js';

export const MC = { INF: 0, TRACK: 1, WHEEL: 2 };
export const vehicleNavClass = kind => kind === 'tank' ? MC.TRACK : MC.WHEEL;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const DC = [1, 1, 1, 1, 1.4142, 1.4142, 1.4142, 1.4142];

export class Nav {
  constructor(T, k = 2) {
    this.T = T; this.k = k; this.cell = T.cell * k;
    this.nx = Math.ceil(T.nx / k); this.ny = Math.ceil(T.ny / k);
    const n = this.nx * this.ny;
    this.veg = new Float32Array(n); this.fl = new Uint16Array(n); this.slope = new Float32Array(n);
    this.g = new Float32Array(n); this.f = new Float32Array(n); this.par = new Int32Array(n);
    this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n); this.gen = 1;
    this.heap = new Int32Array(n); this.heapIndex = new Int32Array(n); this.hn = 0;
    this.costProfiles = new Map();
    this.build();
  }
  // (re)build the nav cells over a rectangle of terrain cells, or the whole map
  build(r = null) {
    const T = this.T, k = this.k;
    const profiles = [...this.costProfiles.values()];
    const X0 = r ? Math.floor(r.x0 / k) : 0, Y0 = r ? Math.floor(r.y0 / k) : 0;
    const X1 = r ? Math.min(this.nx - 1, Math.ceil(r.x1 / k)) : this.nx - 1, Y1 = r ? Math.min(this.ny - 1, Math.ceil(r.y1 / k)) : this.ny - 1;
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
      let v = 0, fl = 0, cnt = 0, lo = 1e9, hi = -1e9;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
        const cx = Math.min(x * k + i, T.nx - 1), cy = Math.min(y * k + j, T.ny - 1);
        const t = cy * T.nx + cx;
        v += T.veg[t]; fl |= T.flags[t]; cnt++;
        const g = T.ground[t]; if (g < lo) lo = g; if (g > hi) hi = g;
      }
      const n = y * this.nx + x;
      this.veg[n] = v / cnt; this.fl[n] = fl; this.slope[n] = (hi - lo) / this.cell;
      for (const { cls, opts, values } of profiles) values[n] = this.cost(cls, n, opts);
    }
    this.T.navRect = null;
  }
  idx(x, y) { return clamp((y / this.cell) | 0, 0, this.ny - 1) * this.nx + clamp((x / this.cell) | 0, 0, this.nx - 1); }

  // movement cost of a nav cell for a class, 0 = impassable
  cost(cls, n, o = {}) {
    const fl = this.fl[n];
    if (fl & (F.WRECK | F.WATER | F.ROCK)) return 0;
    const cane = fl & F.CANE;
    const vegetation = this.veg[n];
    if (cls === MC.INF) {
      const growth = cane ? vegetation * (1 / WADI_CANE.walkSpeed - 1) / WADI_CANE.density : vegetation * 0.7;
      let c = 1 + growth + this.slope[n] * 1.5 + (o.coverW || 0) * (1 - vegetation);
      if (fl & F.BUILDING) c += 2;              // through a door and across the rooms
      if (fl & (F.HEDGE | F.WALL)) c += 3;      // climbed
      if (fl & F.RUBBLE) c += 1.5;
      if ((fl & F.FOOT_ONLY) && !(fl & F.BRIDGE)) c += 0.55;
      else if (fl & F.ROAD) c -= 0.15;
      return fl & F.WIRE ? c / WADI_WIRE.footSpeed : c;
    }
    if (fl & (F.BUILDING | F.PREPARED | F.FOOT_ONLY | F.WIRE)) return 0;
    if (cls === MC.WHEEL && ((fl & (F.HEDGE | F.WALL)) || this.slope[n] > 0.32)) return 0;
    if (!cane && vegetation > 0.55) return 0;  // woods stop a tank
    const growth = cane ? vegetation * (1 / WADI_CANE.wheelSpeed - 1) / WADI_CANE.density : vegetation * 1.5;
    let c = 1 + growth + this.slope[n] * 3;
    if (fl & (F.HEDGE | F.WALL)) c += 4;        // flattened on the way through
    if (fl & F.RUBBLE) c += 3;
    if (fl & F.ROAD) c -= 0.45;
    return c;
  }
  passable(cls, x, y, o = {}) { return this.cost(cls, this.idx(x, y), o) > 0; }

  nearestPassable(cls, x, y, o = {}, maxR = 30, reachable = null) {
    const cx = clamp((x / this.cell) | 0, 0, this.nx - 1), cy = clamp((y / this.cell) | 0, 0, this.ny - 1);
    if (this.cost(cls, cy * this.nx + cx, o) > 0) return [x, y];
    for (let r = 1; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (Math.abs(i) !== r && Math.abs(j) !== r) continue;
        const X = cx + i, Y = cy + j;
        if (X < 0 || Y < 0 || X >= this.nx || Y >= this.ny) continue;
        if (this.cost(cls, Y * this.nx + X, o) > 0) {
          const d = i * i + j * j;
          const px = (X + 0.5) * this.cell, py = (Y + 0.5) * this.cell;
          if (d < bd && (!reachable || reachable(px, py))) { bd = d; best = [px, py]; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  // heap helpers
  push(n, i = this.hn++) {
    const h = this.heap, f = this.f, index = this.heapIndex;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[h[p]] <= f[n]) break;
      h[i] = h[p]; index[h[i]] = i; i = p;
    }
    h[i] = n; index[n] = i;
  }
  pop() {
    const h = this.heap, f = this.f, index = this.heapIndex;
    const top = h[0];
    const last = h[--this.hn];
    let i = 0;
    const N = this.hn;
    while (true) {
      let l = i * 2 + 1;
      if (l >= N) break;
      const r = l + 1;
      if (r < N && f[h[r]] < f[h[l]]) l = r;
      if (f[h[l]] >= f[last]) break;
      h[i] = h[l]; index[h[i]] = i; i = l;
    }
    h[i] = last; index[last] = i;
    return top;
  }

  // A*. Returns array of [x,y] waypoints (world) or null. o: {danger, dangerW, draft, wade, maxNodes}
  find(cls, sx, sy, tx, ty, o = {}) {
    if (this.T.navRect) this.build(this.T.navRect);
    const nx = this.nx, ny = this.ny, cell = this.cell;
    const coverW = cls === MC.INF ? o.coverW || 0 : 0, key = `${cls}:${coverW}`;
    let profile = this.costProfiles.get(key);
    if (!profile) {
      const opts = { coverW }, values = new Float64Array(nx * ny);
      for (let n = 0; n < values.length; n++) values[n] = this.cost(cls, n, opts);
      profile = { cls, opts, values };
      if (this.costProfiles.size >= 6) this.costProfiles.delete(this.costProfiles.keys().next().value);
      this.costProfiles.set(key, profile);
    }
    const costs = profile.values;
    let s = this.idx(sx, sy);
    const rockMargin = this.fl[s] & F.ROCK;
    const goalP = this.nearestPassable(cls, tx, ty, o, 12);
    if (!goalP) return null;
    const t = this.idx(goalP[0], goalP[1]);
    if (this.cost(cls, s, o) === 0) {
      const clear = rockMargin ? (x, y) => !this.T.segmentHasFlag(sx, sy, x, y, F.ROCK) : null;
      const p = this.nearestPassable(cls, sx, sy, o, 6, clear);
      if (!p && rockMargin) return null;
      if (p) s = this.idx(p[0], p[1]);
    }
    const gen = ++this.gen;
    const g = this.g, f = this.f, par = this.par, stamp = this.stamp, closed = this.closed;
    const tX = t % nx, tY = (t / nx) | 0;
    // A road is the cheapest surface. With a cover preference even a road pays
    // at least min(coverW, 0.7) across the full vegetation range [0, 1].
    const hk = cls === MC.INF ? 0.85 + Math.min(coverW, 0.7) : 0.55;
    const H = (n) => { const dx = Math.abs(n % nx - tX), dy = Math.abs(((n / nx) | 0) - tY); return (dx + dy + (1.4142 - 2) * Math.min(dx, dy)) * hk; };
    this.hn = 0;
    g[s] = 0; f[s] = H(s); par[s] = -1; stamp[s] = gen; this.push(s);
    const danger = o.danger, dangerAt = o.dangerAt, dw = o.dangerW || 0;
    let best = s, bestH = H(s), expanded = 0;
    const maxNodes = o.maxNodes || 60000;
    let found = false;
    while (this.hn > 0) {
      const n = this.pop();
      if (closed[n] === gen) continue;
      closed[n] = gen;
      if (n === t) { found = true; break; }
      const hcur = f[n] - g[n];
      if (hcur < bestH) { bestH = hcur; best = n; }
      if (++expanded > maxNodes) break;
      const x = n % nx, y = (n / nx) | 0;
      for (let k = 0; k < 8; k++) {
        const X = x + DX[k], Y = y + DY[k];
        if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
        const m = Y * nx + X;
        if (closed[m] === gen) continue;
        let c = costs[m];
        if (c === 0) continue;
        if (k >= 4) { // no corner cutting
          if (costs[y * nx + X] === 0 || costs[Y * nx + x] === 0) continue;
        }
        if (dw) c += (dangerAt ? dangerAt(m) : danger ? danger[m] : 0) * dw;
        const ng = g[n] + c * DC[k];
        if (stamp[m] !== gen || ng < g[m]) {
          // Decrease an open node's priority in place. Each cell occupies at most one heap slot.
          const i = stamp[m] === gen ? this.heapIndex[m] : undefined;
          stamp[m] = gen; g[m] = ng; f[m] = ng + H(m); par[m] = n;
          this.push(m, i);
        }
      }
    }
    const end = found ? t : best;
    const cells = [];
    for (let n = end; n !== -1; n = par[n]) { cells.push(n); if (cells.length > 20000) break; }
    cells.reverse();
    if (cells.length === 0) return null;
    const pts = this.smooth(cls, cells, o);
    if (found) pts[pts.length - 1] = [goalP[0], goalP[1]];
    if (rockMargin) pts.unshift([sx, sy]);
    pts.partial = !found;
    return pts;
  }

  lineCost(cls, a, b, o) {
    const nx = this.nx;
    let x0 = a % nx, y0 = (a / nx) | 0;
    const x1 = b % nx, y1 = (b / nx) | 0;
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy, sum = 0;
    const danger = o.danger, dangerAt = o.dangerAt, dw = o.dangerW || 0;
    while (true) {
      const n = y0 * nx + x0;
      const c = this.cost(cls, n, o);
      if (c === 0) return Infinity;
      sum += c + (dw ? (dangerAt ? dangerAt(n) : danger ? danger[n] : 0) * dw : 0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy && e2 < dx) {
        // Smoothing must obey A*'s diagonal rule too: a clear thin ray is not enough at a blocked corner.
        if (this.cost(cls, y0 * nx + x0 + sx, o) === 0 || this.cost(cls, (y0 + sy) * nx + x0, o) === 0) return Infinity;
      }
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    return sum * Math.hypot(x1 - (a % nx), y1 - ((a / nx) | 0)) / Math.max(1, Math.max(dx, dy));
  }
  smooth(cls, cells, o) {
    const nx = this.nx, cell = this.cell;
    const cum = [0];
    for (let i = 1; i < cells.length; i++) {
      const a = cells[i - 1], b = cells[i];
      const d = (a % nx !== b % nx && ((a / nx) | 0) !== ((b / nx) | 0)) ? 1.4142 : 1;
      let c = this.cost(cls, b, o); if (o.dangerW) c += (o.dangerAt ? o.dangerAt(b) : o.danger ? o.danger[b] : 0) * o.dangerW;
      cum.push(cum[i - 1] + c * d);
    }
    const out = [];
    let i = 0;
    const toW = (n) => [((n % nx) + 0.5) * cell, (((n / nx) | 0) + 0.5) * cell];
    out.push(toW(cells[0]));
    while (i < cells.length - 1) {
      let j = Math.min(cells.length - 1, i + 50);
      for (; j > i + 1; j--) {
        const lc = this.lineCost(cls, cells[i], cells[j], o);
        if (lc <= (cum[j] - cum[i]) * 1.04 + 0.5) break;
      }
      out.push(toW(cells[j]));
      i = j;
    }
    return out;
  }
}
