// Builds the per-frame sprite and shadow-caster lists from the map and the game state: stumps, floors, casualties,
// tanks, soldiers, roofs, tree crowns, an x-ray copy of the units, shells, fires, then the particles.
import { InstanceList, IFLOATS } from './renderer.js';
import { FX } from './fx.js';
import { K, DK } from '../kinds.js';
import { TANK, W, STANCE_H, RULES } from '../sim/data.js';
import { normAngle, clamp } from '../util.js';

const STANCES = ['stand', 'crouch', 'prone'], WEAPONS = ['rifle', 'sniper', 'rocket', 'lmg'], SIDES = ['blue', 'red'];
const WI = { rifle: 0, sniper: 1, rocket: 2, lmg: 3 };      // lmg: the commandos' own sprite, beret and machine gun
const COMMANDO_TINT = [0.72, 0.74, 0.78];     // commandos wear dark kit: their legs (shared with everyone) are darkened to match
// every sprite name this renderer asks the atlas for
export function spriteNames() {
  const out = [];
  for (const s of SIDES) {
    for (const st of STANCES) { for (const w of WEAPONS) out.push(`sol_${s}_${st}_${w}`); for (let f = 0; f < 3; f++) out.push(`legs_${s}_${st}_${f}`); }
    out.push(`sol_${s}_down_0`, `sol_${s}_down_1`, `tank_${s}_hull`, `tank_${s}_turret`);
  }
  for (let i = 0; i < 6; i++) out.push('tree_' + i);
  for (let i = 0; i < 3; i++) out.push('tree_torn_' + i);
  for (let i = 0; i < 2; i++) out.push('tree_stump_' + i);
  out.push('prop_mortar');
  return out;
}

const SOL_SIZE = 1.1;         // soldier size unit (m): figures are drawn about twice life size so they read from above
const SOL_MIN_PX = 4.2;       // and never smaller than this many CSS px, however far out the view is
const SOL_LIFE = 2.1;         // scale for an atlas whose soldier sprites carry no "unit" (taken as life size)
const CROWN = 1.25;           // crowns are drawn this much wider than the sim's radius, so a wood closes over
const EAVE = 0.5;             // roof overhang beyond the footprint (m)
const ROOF_FADE = 0.3;        // roof alpha over a building whose men the viewer may see
const XRAY = 0.3;             // alpha of the copy of each unit drawn over the tree crowns
const NO_TINT = [1, 1, 1];    // the atlas has each side's own uniforms
// How a building is roofed: [material, pitch (rise over half span), form, features]. Forms: 0 gable, 1 hip, 2 lean-to,
// 3 pyramid, 4 church. Features, as bits: 1 chimney, 2 a second chimney, 4 dormers, 8 moss, 16 windmill sails,
// 32 thatch (shaders.js roof()). A building takes one of its kind's styles by its id, or its own if it is named here.
const THATCH = 32;
const ROOFS = {
  house: [['roof_tile', 0.75, 0, 1 | 8], ['roof_tile', 0.70, 1, 1 | 2], ['roof_slate', 0.80, 0, 1 | 4 | 8], ['roof_thatch', 0.95, 1, 1 | THATCH], ['roof_tile', 0.80, 0, 1 | 2 | 4],
    ['roof_slate', 0.72, 1, 1 | 8], ['roof_thatch', 0.90, 0, 1 | 8 | THATCH], ['roof_tile', 0.78, 1, 1 | 4 | 8]],
  church: [['roof_slate', 1.15, 4, 8]],
  mill: [['roof_slate', 1.10, 3, 16]],
  barn: [['roof_tin', 0.55, 0, 0], ['roof_tile', 0.60, 0, 8], ['roof_thatch', 0.85, 1, 8 | THATCH]],
  shed: [['roof_tin', 0.45, 2, 0], ['roof_slate', 0.42, 2, 8], ['roof_tin', 0.40, 0, 0]],
};
const NAMED = { Farmhouse: ['roof_thatch', 0.95, 1, 1 | 2 | 8 | THATCH], Cottage: ['roof_thatch', 0.92, 0, 1 | THATCH], Barn: ['roof_tin', 0.55, 0, 0], 'South Barn': ['roof_tile', 0.60, 0, 8] };
const frac = (v) => v - Math.floor(v);
const hash = (a, b) => frac(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);
const rnd = Math.random, sym = () => Math.random() - 0.5;

export class Scene {
  constructor(renderer) {
    this.r = renderer;
    this.fx = new FX(renderer);
    this.low = new InstanceList(256);            // static: stumps
    this.canopy = new InstanceList(2048);        // static: tree crowns
    this.shadowStatic = new InstanceList(2048);  // static: tree shadows
    this.alpha = new InstanceList(8192); this.add = new InstanceList(2048); this.shadows = new InstanceList(4096);
    this.map = null; this.treesRev = null; this.roofA = []; this.em = new WeakMap(); this.last = 0;
    this.px = 1;   // device px per CSS px: view.px each frame, since the page renders at an adaptive scale
    this.bindSprites();
  }
  // resolve every name once: no string building per soldier per frame
  bindSprites() {
    const man = this.r.spriteMan, missing = [];
    const get = (name) => {
      const raw = man.sprites[name];
      if (!raw) { missing.push(name); return null; }
      // hull: len = modelled length (m), pivot = turret ring ahead of the sprite centre; tree: R = crown radius
      return { uv: raw.uv, hx: raw.half[0], hy: raw.half[1], unit: raw.unit || 0, len: raw.len || raw.half[0] * 1.76, shift: raw.shift || 0,
        pivot: Array.isArray(raw.pivot) ? raw.pivot[0] : 0, R: raw.r || raw.half[0] * 0.9 };
    };
    this.sp = {
      body: SIDES.map(s => STANCES.map(st => WEAPONS.map(w => get(`sol_${s}_${st}_${w}`)))),
      legs: SIDES.map(s => STANCES.map(st => [0, 1, 2].map(f => get(`legs_${s}_${st}_${f}`)))),
      down: SIDES.map(s => [get(`sol_${s}_down_0`), get(`sol_${s}_down_1`)]),
      mortar: get('prop_mortar'),
      hull: SIDES.map(s => get(`tank_${s}_hull`)), turret: SIDES.map(s => get(`tank_${s}_turret`)),
      tree: [0, 1, 2, 3, 4, 5].map(i => get('tree_' + i)), torn: [0, 1, 2].map(i => get('tree_torn_' + i)), stump: [0, 1].map(i => get('tree_stump_' + i)),
    };
    if (missing.length) console.warn('sprite atlas lacks: ' + missing.join(', '));
    this.missing = missing;
  }
  // a new match: forget everything remembered about the last one
  setMap(map) {
    this.map = map; this.treesRev = null;
    this.roofA = map.buildings.map(() => 1); this.bstate = []; this.bsmoke = [];      // bstate, bsmoke: each building's state as last seen, and until when it smokes
    // each building's roof, settled once: [material layer, pitch, form + 8 * features]
    const layer = (name) => { const i = (this.r.materials || []).indexOf(name); return i < 0 ? 8 : i; };
    this.roofs = map.buildings.map((b) => {
      const kind = ROOFS[b.kind] || ROOFS.house, st = NAMED[b.name] || kind[Math.floor(hash(b.id, 2.7) * kind.length) % kind.length];
      const feats = Math.min(b.w, b.h) >= 8 ? st[3] : st[3] & ~4;      // dormers need a roof with room for them
      return [layer(st[0]), st[1], st[2] + 8 * feats];
    });
    this.em = new WeakMap();
    this.fx.clear();
  }
  // per-object renderer state (emitter accumulators, last track mark): never written onto the sim's objects
  st(o) { let s = this.em.get(o); if (!s) this.em.set(o, s = { a: 0, b: 0, x: null, y: 0 }); return s; }

  // Static tree lists: crowns, stumps and their shadow casters. Rebuilt only when map.treesRev changes.
  // Shadow casters: (x, y, hw, hh, rot, shape, height, darkness, -, -, mask own footprint, penumbra, atlas rect)
  buildTrees() {
    const L = this.low, C = this.canopy, S = this.shadowStatic, sp = this.sp;
    L.clear(); C.clear(); S.clear();
    for (const t of this.map.trees) {
      const h1 = hash(t.x, t.y), h2 = hash(t.y, t.x + 3.1);
      if (t.state === 2) {      // a stump and its litter: on the ground, under the units
        const s = sp.stump[t.v % 2]; if (!s) continue;
        const k = t.r * 0.6 / s.R;
        L.push(t.x, t.y, s.hx * k, s.hy * k, t.rot, K.ATLAS, 0, 0, 0.9, 0.9, 0.86, 1, s.uv[0], s.uv[1], s.uv[2], s.uv[3]);
        S.push(t.x, t.y, 0.32, 0.32, 0, 0, 1.1, 0.8, 0, 0, 1, 0);
        continue;
      }
      const torn = t.state === 1, s = torn ? sp.torn[t.v % 3] : sp.tree[t.v % 6]; if (!s) continue;
      const k = t.r * CROWN * (torn ? 0.92 : 1) / s.R, v = 0.88 + h1 * 0.22;
      C.push(t.x, t.y, s.hx * k, s.hy * k, t.rot, K.ATLAS, 0, 1, v * (0.96 + h2 * 0.08), v, v * 0.92, 1, s.uv[0], s.uv[1], s.uv[2], s.uv[3]);
      S.push(t.x, t.y, s.hx * k, s.hy * k, t.rot, 2, (1.5 + t.r * 1.7) * (torn ? 0.75 : 1), torn ? 0.7 : 0.88, 0, 0, 0, 0, s.uv[0], s.uv[1], s.uv[2], s.uv[3]);
    }
    this.treesRev = this.map.treesRev;
  }

  // view: the page's view object; rect: [x0, y0, x1, y1] visible world rectangle (shake applied)
  build(g, view, rect) {
    const map = this.map;
    if (this.treesRev === null || map.treesRev !== this.treesRev) this.buildTrees();
    const A = this.alpha, D = this.add, SW = this.shadows, sp = this.sp, fx = this.fx;
    A.clear(); D.clear(); SW.clear();
    const [x0, y0, x1, y1] = rect, zoom = view.cam.zoom, ik = view.k ?? 1, dt = view.dt || 0, t = g.t, side = view.side || 0, reveal = !!view.reveal;
    if (view.px) this.px = view.px;
    const pxm = this.px / zoom;                    // metres per CSS px
    const now = performance.now(), real = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const inView = (x, y, m) => x > x0 - m && x < x1 + m && y > y0 - m && y < y1 + m;
    const lerp = (a, b) => a + (b - a) * ik;
    const culled = (src, dst, m, alpha) => {
      const d = src.data;
      for (let i = 0; i < src.n; i++) {
        const o = i * IFLOATS, r = Math.max(d[o + 2], d[o + 3]) + m;
        if (d[o] < x0 - r || d[o] > x1 + r || d[o + 1] < y0 - r || d[o + 1] > y1 + r) continue;
        dst.copy(src, i, alpha);
      }
    };
    const soldierTint = [NO_TINT, NO_TINT], tankTint = soldierTint;

    // ---- shadow casters: trees (static; the margin covers the sweep), buildings
    { const d = this.shadowStatic.data;
      for (let i = 0; i < this.shadowStatic.n; i++) {
        const o = i * IFLOATS, r = Math.max(d[o + 2], d[o + 3]) + d[o + 6] * 1.6 + 2;
        if (d[o] < x0 - r || d[o] > x1 + r || d[o + 1] < y0 - r || d[o + 1] > y1 + r) continue;
        SW.copy(this.shadowStatic, i);
      } }
    for (const b of map.buildings) if (b.state < 2 && inView(b.x, b.y, b.r + b.height * 1.6 + 2)) SW.push(b.x, b.y, b.w / 2, b.h / 2, b.rot, 1, b.height, 1, 0, 0, 1, 0);

    // ---- on the ground: stumps, the floors of buildings whose roof is fading
    culled(this.low, A, 2);
    for (const b of map.buildings) if (b.state < 2 && this.roofA[b.id] < 0.99 && inView(b.x, b.y, b.r + 2)) A.push(b.x, b.y, b.w / 2, b.h / 2, b.rot, K.ROOF, 0, hash(b.id, 7.7), 1, 1, 1, 1, 0, 0, 1, 0);
    // a building that has come down: the stumps of its walls round the heap, and for a while smoke and dust rising
    // from it; one that has been holed smokes for a while too
    for (const b of map.buildings) {
      if (this.bstate[b.id] !== b.state) { if (b.state > (this.bstate[b.id] || 0) && this.bstate[b.id] !== undefined) this.bsmoke[b.id] = t + (b.state >= 2 ? 160 : 70); this.bstate[b.id] = b.state; }
      if (b.state >= 2 && inView(b.x, b.y, b.r + 2)) A.push(b.x, b.y, b.w / 2, b.h / 2, b.rot, K.ROOF, 0, hash(b.id, 7.7), 1, 1, 1, 1, 0, 0, 2, 0);
      const left = (this.bsmoke[b.id] || 0) - t;
      if (left > 0 && dt > 0) {
        const st = this.st(b); st.a = (st.a || 0) + dt;
        const every = b.state >= 2 ? 0.3 : 0.55, fade = Math.min(1, left / 40);
        while (st.a > every) {
          st.a -= every;
          const g1 = b.state >= 2 ? 0.34 + rnd() * 0.2 : 0.16 + rnd() * 0.1;      // pale dust off a heap, dark smoke out of a holed roof
          fx.P(K.SMOKE, b.x + sym() * b.w * 0.6, b.y + sym() * b.h * 0.6, 1.6 + rnd(), -0.9 + rnd() * 0.6, 7 + rnd() * 5, 1.4, 0.7, [g1 * 1.05, g1, g1 * 0.94, 0.3 * fade + 0.05], false, 0, 0, 0);
        }
      }
    }

    // ---- casualties: own side, or where the enemy has been seen to fall
    const size = Math.max(SOL_SIZE, SOL_MIN_PX * pxm);
    for (const m of g.men) {
      if (m.state === 0 || !(m.side === side || reveal || m.bodySeen) || !inView(m.x, m.y, 4)) continue;
      const s = sp.down[m.side][m.state === 2 ? 1 : 0]; if (!s) continue;
      const k = s.unit ? size * 1.25 / s.unit : size * SOL_LIFE, c = soldierTint[m.side], dim = m.state === 2 ? 0.82 : 0.95;
      A.push(m.x, m.y, s.hx * k, s.hy * k, m.dir, K.ATLAS, 2, 0, c[0] * dim, c[1] * dim, c[2] * dim, 0.96, s.uv[0], s.uv[1], s.uv[2], s.uv[3]);
    }

    // ---- tanks: hull, turret (pushed back along the barrel by the recoil), exhaust, dust, track marks; wrecks charred
    const xr0 = A.n;
    let xr1 = A.n;
    for (const u of g.units) {
      if (u.kind !== 'tank') continue;
      const wreck = !!u.wreck;
      if (!wreck && !(u.side === side || reveal || u.visT > t)) continue;
      const x = lerp(u.px, u.x), y = lerp(u.py, u.y);
      if (!inView(x, y, 14)) continue;
      const dir = u.pdir + normAngle(u.dir - u.pdir) * ik, tdir = u.ptdir + normAngle(u.tdir - u.ptdir) * ik;
      const vs = Math.min(2.2, Math.max(1, 1.8 * pxm)), ca = Math.cos(dir), sa = Math.sin(dir), c = tankTint[u.side];
      const hull = sp.hull[u.side], tur = sp.turret[u.side];
      if (hull) {
        const k = TANK.len / hull.len * vs, ox = -hull.shift * k;
        A.push(x + ca * ox, y + sa * ox, hull.hx * k, hull.hy * k, dir, K.ATLAS, wreck ? 1 : 0, 0, c[0], c[1], c[2], 1, hull.uv[0], hull.uv[1], hull.uv[2], hull.uv[3]);
        if (tur) {
          const off = hull.pivot * k, back = (u.recoil || 0) * 0.45 * k;
          A.push(x + ca * off - Math.cos(tdir) * back, y + sa * off - Math.sin(tdir) * back, tur.hx * k, tur.hy * k, tdir, K.ATLAS, wreck ? 1 : 0, 0, c[0], c[1], c[2], 1, tur.uv[0], tur.uv[1], tur.uv[2], tur.uv[3]);
        }
      }
      SW.push(x, y, TANK.len / 2 * vs, TANK.wid / 2 * vs, dir, 1, (wreck ? 1.8 : TANK.height) * vs, 1, 0, 0, 1, 0);
      if (!wreck) xr1 = A.n;
      if (wreck || dt <= 0) continue;
      const st = this.st(u), v = Math.abs(u.speed || 0), rx = x - ca * TANK.len * 0.5, ry = y - sa * TANK.len * 0.5;
      st.a += dt * (0.5 + v * 0.5);                 // exhaust: idling a little, more under way
      while (st.a > 0.3) { st.a -= 0.3; fx.P(K.SMOKE, rx + sym() * 1.2, ry + sym() * 1.2, -ca * (0.5 + v * 0.3) + sym() * 0.6, -sa * (0.5 + v * 0.3) + sym() * 0.6, 0.9 + rnd() * 0.8, 0.5, 1.0, [0.24, 0.24, 0.25, 0.2 + Math.min(0.12, v * 0.03)], false); }
      if (v > 0.5) {                                // dust off the tracks
        st.b += dt * v;
        while (st.b > 0.8) {
          st.b -= 0.8;
          for (const lat of [-1.25, 1.25]) fx.P(K.DUST, rx - sa * lat + sym() * 0.5, ry + ca * lat + sym() * 0.5, -ca * 0.6 + sym() * 0.8, -sa * 0.6 + sym() * 0.8, 1.2 + rnd() * 1.2, 0.8, 1.2, [0.6, 0.55, 0.44, 0.34], false);
        }
      }
      // tread marks: a decal for every few metres driven
      if (st.x === null || Math.hypot(u.x - st.x, u.y - st.y) > 14) { st.x = u.x; st.y = u.y; }
      else {
        const dx = u.x - st.x, dy = u.y - st.y, dd = Math.hypot(dx, dy);
        if (dd >= 3) { this.r.addDecal(DK.TRACK, (u.x + st.x) / 2, (u.y + st.y) / 2, dd / 2 + 0.15, TANK.wid * 0.5, Math.atan2(dy, dx), rnd(), 0.9); st.x = u.x; st.y = u.y; }
      }
    }

    // ---- soldiers: legs under the body, three stride frames while walking
    const occupied = this.occ || (this.occ = []);
    occupied.length = 0;
    const kS = size / SOL_SIZE, shadowsOn = zoom / this.px > 0.7;
    const xs0 = A.n;
    // the selected: a fine ring on the ground under each man, or round a tank (drawn here, under them, where the
    // overlay's circles used to sit on top and hide them)
    if (view.selected && view.selected.size) for (const uid of view.selected) {
      const u = g.units[uid];
      if (!u || !u.alive || u.side !== side) continue;
      if (u.kind === 'tank') { const r = Math.max(4.6, 13 * pxm); A.push(lerp(u.px, u.x), lerp(u.py, u.y), r, r, 0, K.RING, 0, 0, 0.86, 0.95, 1, 0.9); continue; }
      const r = Math.max(1.15 * kS, 8 * pxm);
      for (const m of u.men) if (m.state === 0) A.push(lerp(m.px, m.x), lerp(m.py, m.y), r, r, 0, K.RING, 0, 0, 0.86, 0.95, 1, m.inB ? 0.55 : 0.9);
    }
    // a mortar set up: the tube on its baseplate where the team has halted, laid on what it is shooting at
    if (sp.mortar) for (const u of g.units) {
      if (u.kind !== 'mortar' || !u.alive || u.moving || u.path || u.bld >= 0 || !(u.side === side || reveal || u.visT > t)) continue;
      const x = lerp(u.px, u.x), y = lerp(u.py, u.y);
      if (!inView(x, y, 4)) continue;
      const rot = u.mission ? Math.atan2(u.mission.y - u.y, u.mission.x - u.x) : u.facing, k = sp.mortar.unit ? size / sp.mortar.unit : size * SOL_LIFE;
      A.push(x + Math.cos(rot) * 0.9, y + Math.sin(rot) * 0.9, sp.mortar.hx * k, sp.mortar.hy * k, rot, K.ATLAS, 2, 0, 1, 1, 1, 1, sp.mortar.uv[0], sp.mortar.uv[1], sp.mortar.uv[2], sp.mortar.uv[3]);
      if (shadowsOn) SW.push(x + Math.cos(rot) * 0.9, y + Math.sin(rot) * 0.9, 0.35 * kS, 0.35 * kS, 0, 0, 0.7 * kS, 1, 0, 0, 1, 0);
    }
    for (const m of g.men) {
      if (m.state !== 0 || !(m.side === side || reveal || m.visT > t)) continue;
      if (m.inB && m.unit.bld >= 0) occupied[m.unit.bld] = true;
      const x = lerp(m.px, m.x), y = lerp(m.py, m.y);
      if (!inView(x, y, 4)) continue;
      const st = m.stance, body = sp.body[m.side][st][WI[m.w] ?? 0] || sp.body[m.side][st][0], c = soldierTint[m.side], lc = m.w === 'lmg' ? COMMANDO_TINT : c;
      const ph = m.moving ? Math.sin(m.anim * 3.0) : 0, legs = sp.legs[m.side][st][Math.abs(ph) < 0.35 ? 0 : ph > 0 ? 1 : 2];
      if (legs) { const k = legs.unit ? size * (st === 2 ? 1.25 : 1) / legs.unit : size * SOL_LIFE; A.push(x, y, legs.hx * k, legs.hy * k, m.dir, K.ATLAS, 2, 0, lc[0], lc[1], lc[2], 1, legs.uv[0], legs.uv[1], legs.uv[2], legs.uv[3]); }
      if (body) { const k = body.unit ? size * (st === 2 ? 1.25 : 1) / body.unit : size * SOL_LIFE; A.push(x, y, body.hx * k, body.hy * k, m.dir, K.ATLAS, 2, 0, c[0], c[1], c[2], 1, body.uv[0], body.uv[1], body.uv[2], body.uv[3]); }
      if (shadowsOn && !m.inB) SW.push(x, y, 0.3 * kS, 0.3 * kS, 0, 0, STANCE_H[st] * kS, 1, 0, 0, 1, 0);
    }
    const xs1 = A.n;

    // ---- roofs: one instance per standing building; it fades while it holds a man the viewer may see
    for (const b of map.buildings) {
      if (b.state >= 2) continue;
      const target = occupied[b.id] ? ROOF_FADE : 1;
      const a = this.roofA[b.id] += (target - this.roofA[b.id]) * Math.min(1, real * 7);
      if (!inView(b.x, b.y, b.r + 2)) continue;
      const R = this.roofs[b.id], h1 = hash(b.id, 1.3), h2 = hash(b.id, 5.9), v = 0.9 + h1 * 0.2;
      A.push(b.x, b.y, b.w / 2 + EAVE, b.h / 2 + EAVE, b.rot, K.ROOF, b.state, h2, v * (0.97 + h2 * 0.08), v, v * (1.03 - h2 * 0.08), a,
        R[0], R[1] * (Math.min(b.w, b.h) / 2 + EAVE), 0, R[2]);
    }

    // ---- tree crowns (thinned in the contour view so the relief shows), then the units again, faintly, so a
    // team under the trees can still be found
    const c0 = A.n;
    culled(this.canopy, A, 2, view.contours ? 0.4 : undefined);
    if (A.n > c0 || occupied.length) {
      for (let i = xr0; i < xr1; i++) A.copy(A, i, XRAY);
      for (let i = xs0; i < xs1; i++) A.copy(A, i, XRAY);
    }

    // ---- shells in flight: the rocket a bright body trailing smoke, the tank shell a fast streak
    for (const s of g.shells) {
      if (s.lob) continue;      // a thrown grenade is drawn by the effects (fx.js, 'throw')
      const gone = Math.hypot(s.x - s.sx, s.y - s.sy), back = Math.min(gone, (s.speed || W[s.w].proj) * 0.05 * (1 - ik));
      const ca = Math.cos(s.dir), sa = Math.sin(s.dir), x = s.x - ca * back, y = s.y - sa * back;
      if (s.w === 'rocket') {
        const st = this.st(s);
        if (st.x === null) { st.x = s.sx; st.y = s.sy; }
        if (dt > 0) {
          const dd = Math.hypot(x - st.x, y - st.y), n = Math.min(24, Math.floor(dd / 0.8));
          for (let i = 1; i <= n; i++) fx.P(K.SMOKE, st.x + (x - st.x) * i / n + sym() * 0.25, st.y + (y - st.y) * i / n + sym() * 0.25, sym() * 0.6, sym() * 0.6, 1.2 + rnd() * 1.3, 0.55, 0.7, [0.82, 0.81, 0.78, 0.42], false);
          if (n) { st.x = x; st.y = y; }
        }
        if (!inView(x, y, 6)) continue;
        const len = Math.max(1.2, 5 * pxm);
        D.push(x, y, len, len * 0.42, s.dir, K.ROCKET, 0, 0, 1, 0.74, 0.36, 1);
        D.push(x - ca * len, y - sa * len, len * 1.3, len * 1.3, 0, K.GLOW, 0, 0, 1, 0.6, 0.25, 0.6);
      } else if (inView(x, y, 30)) {
        const len = Math.min(Math.max(8, 14 * pxm), gone * 0.5 + 1), w = Math.max(0.24, 2.2 * pxm);
        A.push(x - ca * len, y - sa * len, len, w, s.dir, K.TRACER, 0, 0, 1, 0.86, 0.5, 1);
        D.push(x, y, w * 4, w * 4, 0, K.GLOW, 0, 0, 1, 0.8, 0.45, 0.7);
      }
    }

    // ---- smoke clouds: fed with puffs for as long as they last, thinning as they do, carried on the wind
    for (const s of g.smokes) {
      const st = this.st(s), G = RULES.grenade;
      if (dt <= 0) continue;
      st.a += dt;
      const every = 0.09 * Math.min(1.5, 81 / (s.r * s.r + 1));      // a bigger cloud takes more puffs to fill
      while (st.a > every) {
        st.a -= every;
        const a = rnd() * 6.283, r = Math.sqrt(rnd()) * s.r * 0.85;
        fx.P(K.SMOKE, s.x + Math.cos(a) * r, s.y + Math.sin(a) * r, G.wind[0] + sym() * 0.4, G.wind[1] + sym() * 0.4, 5 + rnd() * 3, s.r * 0.42, 0.25,
          [0.88, 0.88, 0.86, 0.55 * s.k / G.smokeK], false, rnd() * 6.283, 0, 0);
      }
    }

    // ---- fires (burning wrecks): flames, a column of smoke carried down wind
    for (const f of g.fires) {
      const fade = clamp((f.until - t) / 20, 0, 1), st = this.st(f);
      if (dt > 0) {
        st.a += dt;
        while (st.a > 0.14) {
          st.a -= 0.14;
          fx.P(K.SMOKE, f.x + sym() * f.r * 0.6, f.y + sym() * f.r * 0.6, 2.2 + rnd() * 1.2, -1.3 + rnd() * 0.8, 8 + rnd() * 5, 1.2, 0.75, [0.085, 0.08, 0.075, 0.42 * fade + 0.08], false, 0, 0, 0);
          if (rnd() < 0.55 * fade) fx.P(K.FIRE, f.x + sym() * f.r, f.y + sym() * f.r, 0.4, -0.3, 0.5 + rnd() * 0.3, f.r * 0.55, 0.5, [1, 1, 1, 1], true);
        }
      }
      if (!inView(f.x, f.y, 12)) continue;
      const s = Math.max(f.r * 0.8, 5 * pxm);
      D.push(f.x, f.y, s, s, 0, K.FIRE, 0, frac(f.x * 0.37 + f.y * 0.11), 1, 1, 1, 0.85 * fade);
      D.push(f.x, f.y, s * 3, s * 3, 0, K.GLOW, 0, 0, 1, 0.5, 0.15, 0.22 * fade);
    }

    fx.update(dt);
    fx.build(A, D, rect, zoom, this.px);
  }

  // the strongest few lights in view: each one costs a loop iteration per pixel
  lights(g, rect, max) {
    const out = [], [x0, y0, x1, y1] = rect;
    const vis = (x, y, r) => x > x0 - r && x < x1 + r && y > y0 - r && y < y1 + r;
    for (const f of g.fires) if (vis(f.x, f.y, 28)) out.push({ x: f.x, y: f.y, r: 26, i: 0.8 * clamp((f.until - g.t) / 20, 0, 1) * (0.85 + rnd() * 0.3), c: [1, 0.55, 0.2] });
    for (const l of this.fx.flashLights) if (vis(l.x, l.y, l.r)) out.push({ x: l.x, y: l.y, r: l.r, i: l.i * (1 - l.t / l.life), c: l.c });
    if (out.length > max) { out.sort((a, b) => b.i * b.r - a.i * a.r); out.length = max; }
    return out;
  }
}
