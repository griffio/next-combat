// Terrain grid shared by the sim and the GPU: ground height, obstacle height, vegetation, rubble, flags,
// building ids; line of sight and cover are read straight off it, craters and collapses write into it.
import { clamp } from '../util.js';

export const F = {
  BUILDING: 1,   // building footprint: infantry may enter (garrison), tracked vehicles may not
  HEDGE: 2,      // hedgerow: low cover, infantry climb it, a tank flattens it
  WALL: 4,       // stone wall: low cover, infantry climb it, a tank flattens it
  RUBBLE: 8,     // collapsed building or flattened wall: low cover, slow going
  ROAD: 16,      // road or track surface
  PREPARED: 32, // prepared fighting position: infantry slots, no vehicle or mortar deployment
  WATER: 64,    // deep water: impassable
  WRECK: 128,    // wrecked vehicle: blocks movement, cover for infantry
  FOOT_ONLY: 256, // infantry-only terrain such as a ford, footbridge or wall walk
  BRIDGE: 512,   // a raised crossing deck
  ROCK: 1024,    // solid rock: impassable
  CANE: 2048,    // crushable vegetation in irrigated plots
  WIRE: 4096,    // infantry slow down; vehicles cannot cross
};
const CHANGE_HISTORY = 32;

export class Terrain {
  constructor(w, h, cell = 2) {
    this.w = w; this.h = h; this.cell = cell;
    this.nx = Math.ceil(w / cell); this.ny = Math.ceil(h / cell);
    const n = this.nx * this.ny;
    this.ground = new Float32Array(n);    // metres above datum
    this.obj = new Float32Array(n);       // obstacle height above ground (buildings, hedges, walls, rubble, wrecks, rocks)
    this.veg = new Float32Array(n);       // 0..1 vegetation density (concealment, slows movement)
    this.rubble = new Float32Array(n);    // 0..1 rubble / broken ground (dynamic; drawn by the terrain shader)
    this.splat = new Uint8Array(n * 4);   // static surface weights: stubble, ploughed, dirt track, cobbled road
    this.flags = new Uint16Array(n);
    this.bld = new Int16Array(n).fill(-1); // building id under each cell, -1 none
    this.position = new Int16Array(n).fill(-1); // prepared-position id, separate from buildings
    this.water = null;                    // river surface height on maps with water
    this.revision = 0;
    this.changes = new Array(CHANGE_HISTORY);
    this.dirty = null;                    // {x0,y0,x1,y1} in cells for GPU re-upload
    this.navRect = null;                  // cells changed since the nav grid was built
    this.smokes = [];                     // smoke clouds {x, y, r, k}: the game's own list, read by los()
    this.L = { frac: 1, conceal: 0, blockD: -1, smoke: 0 };
  }
  idx(x, y) {
    const cx = clamp((x / this.cell) | 0, 0, this.nx - 1), cy = clamp((y / this.cell) | 0, 0, this.ny - 1);
    return cy * this.nx + cx;
  }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  groundAt(x, y) {
    const c = this.cell;
    const fx = clamp(x / c - 0.5, 0, this.nx - 1.001), fy = clamp(y / c - 0.5, 0, this.ny - 1.001);
    const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
    const g = this.ground, i = iy * this.nx + ix;
    const a = g[i], b = g[i + 1], d = g[i + this.nx], e = g[i + this.nx + 1];
    return (a + (b - a) * tx) * (1 - ty) + (d + (e - d) * tx) * ty;
  }
  objAt(x, y) { return this.obj[this.idx(x, y)]; }
  vegAt(x, y) { return this.veg[this.idx(x, y)]; }
  flagsAt(x, y) { return this.flags[this.idx(x, y)]; }
  bldAt(x, y) { return this.bld[this.idx(x, y)]; }
  topAt(x, y) { const i = this.idx(x, y); return this.ground[i] + this.obj[i]; }

  flattenCane(x, y, radius) {
    const c = this.cell, r2 = radius * radius;
    const x0 = Math.max(0, Math.floor((x - radius) / c)), x1 = Math.min(this.nx - 1, Math.floor((x + radius) / c));
    const y0 = Math.max(0, Math.floor((y - radius) / c)), y1 = Math.min(this.ny - 1, Math.floor((y + radius) / c));
    let changed = false;
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const k = cy * this.nx + cx;
      if (!(this.flags[k] & F.CANE) || ((cx + 0.5) * c - x) ** 2 + ((cy + 0.5) * c - y) ** 2 > r2) continue;
      this.flags[k] &= ~F.CANE;
      this.veg[k] = 0;
      changed = true;
    }
    if (changed) this.markDirty(x0, y0, x1, y1);
  }

  // Walk the cells crossed by a segment between points inside the terrain.
  segmentHasFlag(ax, ay, bx, by, flag) {
    const c = this.cell, dx = bx - ax, dy = by - ay, sx = Math.sign(dx), sy = Math.sign(dy);
    let x = Math.floor(ax / c), y = Math.floor(ay / c);
    const endX = Math.floor(bx / c), endY = Math.floor(by / c);
    const stepX = c / Math.abs(dx), stepY = c / Math.abs(dy);
    let nextX = sx ? ((x + (sx > 0 ? 1 : 0)) * c - ax) / dx : Infinity;
    let nextY = sy ? ((y + (sy > 0 ? 1 : 0)) * c - ay) / dy : Infinity;
    while (true) {
      if (this.flags[y * this.nx + x] & flag) return true;
      if (x === endX && y === endY) return false;
      if (x !== endX && (y === endY || nextX <= nextY)) { x += sx; nextX += stepX; }
      else { y += sy; nextY += stepY; }
    }
  }

  // Line of sight from eye (ax,ay,aEye) to a target body spanning heights [bBase,bTop] (absolute metres).
  // Obstacles within ignoreA of the eye and ignoreB of the target are skipped, which is how a man at a window
  // sees out of (and is seen in) his own building. Returns this.L = {frac: visible fraction of the body 0..1,
  // conceal: vegetation and smoke concealment along the ray, smoke: the smoke's share of it, blockD: distance at
  // which the ray was blocked, -1 if not}.
  los(ax, ay, aEye, bx, by, bBase, bTop, ignoreA = 1.2, ignoreB = 1.2, includeSmoke = true) {
    const L = this.L;
    const dx = bx - ax, dy = by - ay;
    const D = Math.hypot(dx, dy);
    L.frac = 1; L.conceal = 0; L.blockD = -1; L.smoke = 0;
    if (bTop <= bBase) { L.frac = 0; return L; }
    if (D < 0.5) return L;
    const step = this.cell * 0.85;
    const steps = Math.ceil(D / step);
    const inv = 1 / steps;
    let zmin = bBase;
    const g = this.ground, o = this.obj, v = this.veg, nx = this.nx, ny = this.ny, ic = 1 / this.cell;
    let conceal = 0;
    const stepLen = D * inv;
    const i0 = Math.max(1, Math.ceil(ignoreA / stepLen)), i1 = Math.min(steps - 1, Math.floor((D - ignoreB) / stepLen));
    const sx = dx * inv, sy = dy * inv;
    let x = ax + sx * i0, y = ay + sy * i0;
    const maxX = nx - 1, maxY = ny - 1;
    const inside = this.inBounds(ax, ay) && this.inBounds(bx, by);
    for (let i = i0; i <= i1; i++, x += sx, y += sy) {
      let cx = (x * ic) | 0, cy = (y * ic) | 0;
      if (!inside) {
        if (cx < 0) cx = 0; else if (cx > maxX) cx = maxX;
        if (cy < 0) cy = 0; else if (cy > maxY) cy = maxY;
      }
      const k = cy * nx + cx;
      const gr = g[k];
      const occ = gr + o[k];
      if (occ > zmin || occ > aEye) {
        const needed = aEye + (occ - aEye) * steps / i;
        if (needed > zmin) {
          zmin = needed;
          if (zmin >= bTop) { L.frac = 0; L.blockD = i * stepLen; L.conceal = conceal; return L; }
        }
      }
      const vg = v[k];
      if (vg > 0) {
        const rayH = aEye + (zmin - aEye) * i * inv;
        conceal += vg * stepLen * (rayH - gr < 3.2 ? 0.055 : 0.02);
      }
    }
    L.frac = clamp((bTop - zmin) / (bTop - bBase), 0, 1);
    if (includeSmoke && this.smokes.length) L.smoke = this.smokeAlong(ax, ay, dx, dy, D);
    conceal += L.smoke;
    L.conceal = conceal;
    return L;
  }

  // Every metre of the ray inside a cloud adds concealment independently of terrain.
  smokeAlong(ax, ay, dx, dy, distance) {
    const A = distance * distance;
    let smoke = 0;
    for (const s of this.smokes) {
      const fx = ax - s.x, fy = ay - s.y;
      const B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - s.r * s.r;
      const disc = B * B - 4 * A * C;
      if (disc <= 0) continue;
      const root = Math.sqrt(disc);
      const t0 = Math.max(0, (-B - root) / (2 * A)), t1 = Math.min(1, (-B + root) / (2 * A));
      if (t1 > t0) smoke += (t1 - t0) * distance * s.k;
    }
    return smoke;
  }

  // A sight ray can keep its geometry when all recent ground changes missed its bounds.
  // Include a cell around the ends for interpolated eye and target elevations.
  sightChanged(revision, ax, ay, bx, by) {
    const current = this.revision;
    if (current === revision) return false;
    if (current - revision > CHANGE_HISTORY || revision > current) return true;
    const c = this.cell;
    const x0 = Math.floor(Math.min(ax, bx) / c) - 1, y0 = Math.floor(Math.min(ay, by) / c) - 1;
    const x1 = Math.floor(Math.max(ax, bx) / c) + 1, y1 = Math.floor(Math.max(ay, by) / c) + 1;
    for (let i = current; i > revision; i--) {
      const change = this.changes[i % CHANGE_HISTORY];
      if (!change || (x0 <= change.x1 && x1 >= change.x0 && y0 <= change.y1 && y1 >= change.y0)) return true;
    }
    return false;
  }

  // Independent readers can catch up after the GPU has consumed its dirty rectangle.
  // A missing history means the reader needs a fresh copy.
  changesSince(revision) {
    if (!Number.isInteger(revision) || revision < 0 || revision > this.revision || this.revision - revision > CHANGE_HISTORY) return null;
    const changes = [];
    for (let i = revision + 1; i <= this.revision; i++) changes.push(this.changes[i % CHANGE_HISTORY]);
    return changes;
  }

  // Protection height (m) at (x,y) against fire from the direction of (tx,ty): the tallest thing within a few
  // metres on that side, plus the depth of any hole the point sits in.
  coverToward(x, y, tx, ty) {
    const base = this.groundAt(x, y);
    const a = Math.atan2(ty - y, tx - x);
    const ca = Math.cos(a), sa = Math.sin(a);
    let best = 0;
    for (let d = 1; d <= 4.5; d += 1.1) {
      const t = this.topAt(x + ca * d, y + sa * d) - base;
      if (t > best) best = t;
    }
    return Math.max(best, 0) + this.holeAt(x, y, base) * 0.9;
  }
  // depth of the depression (crater) the point sits in
  holeAt(x, y, base = this.groundAt(x, y)) {
    let ring = 0;
    for (let k = 0; k < 6; k++) {
      const an = k * Math.PI / 3;
      ring += this.groundAt(x + Math.cos(an) * 3.5, y + Math.sin(an) * 3.5);
    }
    return Math.max(ring / 6 - base, 0);
  }
  // cover irrespective of direction
  coverAny(x, y) {
    const base = this.groundAt(x, y);
    let s = 0;
    for (let k = 0; k < 8; k++) {
      const an = k * Math.PI / 4;
      const t = this.topAt(x + Math.cos(an) * 1.8, y + Math.sin(an) * 1.8) - base;
      s += clamp(t, 0, 1.5);
    }
    return s / 8 + this.holeAt(x, y, base);
  }

  markDirty(cx0, cy0, cx1, cy1) {
    this.revision++;
    cx0 = clamp(cx0, 0, this.nx - 1); cx1 = clamp(cx1, 0, this.nx - 1);
    cy0 = clamp(cy0, 0, this.ny - 1); cy1 = clamp(cy1, 0, this.ny - 1);
    this.changes[this.revision % CHANGE_HISTORY] = { x0: cx0, y0: cy0, x1: cx1, y1: cy1 };
    const n = this.navRect;
    if (!n) this.navRect = { x0: cx0, y0: cy0, x1: cx1, y1: cy1 };
    else { n.x0 = Math.min(n.x0, cx0); n.y0 = Math.min(n.y0, cy0); n.x1 = Math.max(n.x1, cx1); n.y1 = Math.max(n.y1, cy1); }
    if (!this.dirty) this.dirty = { x0: cx0, y0: cy0, x1: cx1, y1: cy1 };
    else {
      const d = this.dirty;
      d.x0 = Math.min(d.x0, cx0); d.y0 = Math.min(d.y0, cy0);
      d.x1 = Math.max(d.x1, cx1); d.y1 = Math.max(d.y1, cy1);
    }
  }

  // Shell crater: a depression with a raised rim; strips vegetation and knocks low obstacles down.
  addCrater(x, y, r, depth) {
    const c = this.cell;
    const R = r * 1.45;
    const cx0 = Math.floor((x - R) / c), cx1 = Math.ceil((x + R) / c);
    const cy0 = Math.floor((y - R) / c), cy1 = Math.ceil((y + R) / c);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cy < 0 || cx >= this.nx || cy >= this.ny) continue;
      const k = cy * this.nx + cx;
      if (this.flags[k] & (F.BUILDING | F.WRECK | F.WATER | F.BRIDGE | F.FOOT_ONLY | F.ROCK)) continue;
      const px = (cx + 0.5) * c, py = (cy + 0.5) * c;
      const d = Math.hypot(px - x, py - y) / r;
      if (d < 1) this.ground[k] -= depth * (1 - d * d);
      else if (d < 1.45) this.ground[k] += depth * 0.25 * Math.sin((d - 1) / 0.45 * Math.PI);
      if (d < 1.2) {
        this.veg[k] *= 0.3;
        if (this.flags[k] & (F.HEDGE | F.WALL)) { this.flags[k] &= ~(F.HEDGE | F.WALL); this.obj[k] *= 0.3; this.rubble[k] = Math.max(this.rubble[k], 0.6); }
      }
    }
    this.markDirty(cx0, cy0, cx1, cy1);
    return true;
  }

  // Stamp a rectangular footprint (rotated) into the grid: fn(cellIndex, u, v) with u,v in -1..1 across it
  stampRect(x, y, w, h, rot, fn) {
    const c = this.cell;
    const r = Math.hypot(w, h) / 2 + c;
    const ca = Math.cos(-rot), sa = Math.sin(-rot);
    const cx0 = Math.floor((x - r) / c), cx1 = Math.ceil((x + r) / c);
    const cy0 = Math.floor((y - r) / c), cy1 = Math.ceil((y + r) / c);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cy < 0 || cx >= this.nx || cy >= this.ny) continue;
      const px = (cx + 0.5) * c - x, py = (cy + 0.5) * c - y;
      const lx = px * ca - py * sa, ly = px * sa + py * ca;
      if (Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2) fn(cy * this.nx + cx, lx / (w / 2), ly / (h / 2));
    }
    this.markDirty(cx0, cy0, cx1, cy1);
  }
  stampCircle(x, y, r, fn) {
    const c = this.cell;
    const cx0 = Math.floor((x - r) / c), cx1 = Math.ceil((x + r) / c);
    const cy0 = Math.floor((y - r) / c), cy1 = Math.ceil((y + r) / c);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      if (cx < 0 || cy < 0 || cx >= this.nx || cy >= this.ny) continue;
      const px = (cx + 0.5) * c - x, py = (cy + 0.5) * c - y;
      const d = Math.hypot(px, py);
      if (d <= r) fn(cy * this.nx + cx, d / r);
    }
    this.markDirty(cx0, cy0, cx1, cy1);
  }
  stampLine(ax, ay, bx, by, width, fn) {
    const L = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(L / (this.cell * 0.5)));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      this.stampCircle(ax + (bx - ax) * t, ay + (by - ay) * t, width / 2, fn);
    }
  }
}
