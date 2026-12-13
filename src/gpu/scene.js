// Builds the per-frame sprite and shadow-caster lists from the map and the game state: stumps, floors, casualties,
// tanks, soldiers, roofs, tree crowns, an x-ray copy of the units, shells, fires, then the particles.
import { InstanceList, IFLOATS } from './renderer.js';
import { COVER_COLORS, COVER_TILE, groundCover, SCENERY_SHAPE } from './ground-detail.js';
import { FX } from './fx.js';
import { K } from '../kinds.js';
import { DEAD, DOWN, VEHICLES, W, STANCE_H, RULES, WADI_POWER } from '../sim/data.js';
import { flarePoseAt } from '../sim/flares.js';
import { fixedLightFactorAt, fixedLightStrengthAt, wreckFireIntensityAt } from '../sim/light.js';
import { normAngle, clamp, smoothstep, makeRng } from '../util.js';
import { stampVehicleTracks, vehicleDamage, vehicleSurface } from './vehicle-effects.js';
import { F } from '../world/terrain.js';

const STANCES = ['stand', 'crouch', 'prone'], WEAPONS = ['rifle', 'sniper', 'rocket', 'lmg'], SIDES = ['blue', 'red'];
const WI = { rifle: 0, sniper: 1, rocket: 2, lmg: 3, hmg: 3 };
const COMMANDO_TINT = [0.72, 0.74, 0.78];     // commandos wear dark kit: their legs (shared with everyone) are darkened to match
const PROP_SPRITES = { crates: 'prop_farm_crates', barrels: 'prop_farm_barrels', grave: 'prop_church_grave', fruit: 'prop_orchard_spill' };
const VEHICLE_PARTS = { tank: ['hull', 'turret'], apc: ['hull'], humvee: ['hull', 'turret'] };
const WADI_WEAPONS = { marine: ['rifle', 'sniper', null, 'hmg'], fighter: ['rifle', null, 'rocket'] };
const WADI_SIDES = Object.keys(WADI_WEAPONS);
const WADI_ART = ['bastion', 'gate_bastion', 'bunker', 'floodlight', 'sandbags', 'barrier', 'tower', 'hut', 'container', 'wire', 'cane_0', 'cane_1'];
// Match the wheeled vehicles to the tank's current rendered length, then give the tank a 20% visual increase.
const VEHICLE_RENDER_SCALE = { tank: 1.2, apc: 9.1 / 6.8, humvee: 9.1 / 4.9, technical: 9.1 / 4.9 };
// every sprite name this renderer asks the atlas for
export function spriteNames() {
  const out = [];
  for (const s of SIDES) {
    for (const st of STANCES) { for (const w of WEAPONS) out.push(`sol_${s}_${st}_${w}`); for (let f = 0; f < 3; f++) out.push(`legs_${s}_${st}_${f}`); }
    out.push(`sol_${s}_down_0`, `sol_${s}_down_1`);
    for (const [kind, parts] of Object.entries(VEHICLE_PARTS)) for (const part of parts) out.push(`${kind}_${s}_${part}`);
  }
  for (let i = 0; i < 6; i++) out.push('tree_' + i);
  for (let i = 0; i < 3; i++) out.push('tree_torn_' + i);
  for (let i = 0; i < 2; i++) out.push('tree_stump_' + i);
  out.push('prop_mortar', ...Object.values(PROP_SPRITES));
  for (const s of WADI_SIDES) {
    for (const st of STANCES) {
      for (const w of WADI_WEAPONS[s]) if (w) out.push(`wadi_sol_${s}_${st}_${w}`);
      for (let f = 0; f < 3; f++) out.push(`wadi_legs_${s}_${st}_${f}`);
    }
    out.push(`wadi_sol_${s}_down_0`, `wadi_sol_${s}_down_1`);
  }
  out.push('wadi_technical_hull', 'wadi_technical_turret', ...WADI_ART.map(kind => `wadi_${kind}`));
  return out;
}

const SOL_SIZE = 1.1;         // soldier size unit (m): figures are drawn about twice life size so they read from above
const SOL_MIN_PX = 4.2;       // and never smaller than this many CSS px, however far out the view is
const SOL_LIFE = 2.1;         // scale for an atlas whose soldier sprites carry no "unit" (taken as life size)
const CROWN = 1.25;           // crowns are drawn this much wider than the sim's radius, so a wood closes over
const EAVE = 0.5;             // roof overhang beyond the footprint (m)
const RUIN_APRON = 2.8;       // rubble and fallen timber beyond the walls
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
  terrace: [['roof_slate', 0.64, 0, 1 | 2 | 8], ['roof_tile', 0.66, 0, 1 | 2], ['roof_slate', 0.69, 1, 1 | 4]],
  shop: [['roof_tile', 0.54, 1, 1], ['roof_slate', 0.58, 0, 1 | 8]],
  warehouse: [['roof_tin', 0.4, 0, 0], ['roof_slate', 0.47, 0, 8], ['roof_tin', 0.37, 2, 0]],
  depot: [['roof_tin', 0.36, 0, 0]],
  tram: [['roof_tin', 0.25, 0, 0]],
  bunker: [['dirt', 0.08, 1, 0]],
  bastion: [['ford_gravel', 0.04, 1, 0]],
  barrier: [['stone_wall', 0.15, 1, 0]],
  tower: [['bridge_oak', 0.1, 1, 0]],
  hut: [['roof_tin', 0.25, 2, 0]],
  container: [['roof_tin', 0.05, 2, 0]],
  bladder: [['forest', 0.18, 1, 0]],
  net: [['forest', 0.16, 1, 0]],
  'parked-humvee': [['roof_tin', 0.12, 1, 0]],
};
const NAMED = { Farmhouse: ['roof_thatch', 0.95, 1, 1 | 2 | 8 | THATCH], Cottage: ['roof_thatch', 0.92, 0, 1 | THATCH], Barn: ['roof_tin', 0.55, 0, 0], 'South Barn': ['roof_tile', 0.60, 0, 8] };
const frac = (v) => v - Math.floor(v);
const hash = (a, b) => frac(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);
const atlasKind = sprite => sprite.localRelief ? K.LIT_ATLAS : K.ATLAS;

function drawArt(list, sprite, x, y, w, h, rot, alpha, wear = 0, crown = 0) {
  list.push(x, y, sprite.hx * w / sprite.len, sprite.hy * h / sprite.wid, rot, atlasKind(sprite),
    -wear, crown, 1, 1, 1, alpha, ...sprite.uv);
}

function drawFlareFlight(list, flare, time, interpolation, pxm, inView) {
  const launch = flare.launch;
  if (!launch) return;
  const trailLife = 0.8, interval = trailLife / 12;
  const duration = flare.start - launch.time;
  const flying = time < flare.start;
  const elapsed = flying ? Math.max(0, time - launch.time - RULES.dt * (1 - interpolation)) : time - launch.time;
  if (time < launch.time || duration <= 0 || elapsed >= duration + trailLife) return;

  const dx = flare.x - launch.x, dy = flare.y - launch.y;
  const angle = Math.atan2(dy, dx), speed = Math.hypot(dx, dy) / duration;
  const trailWidth = Math.max(0.7, 1.5 * pxm), trailLength = Math.max(trailWidth, speed * interval * 1.25);
  // Sample the trail by time since launch so it is also visible on a paused frame or after a camera cut.
  const first = Math.max(0, Math.ceil((elapsed - trailLife) / interval));
  const last = Math.floor(Math.min(elapsed, duration) / interval);
  for (let i = first; i <= last; i++) {
    const sample = i * interval, progress = sample / duration;
    const x = launch.x + dx * progress, y = launch.y + dy * progress;
    const strength = (1 - (elapsed - sample) / trailLife) ** 2;
    if (inView(x, y, trailLength)) list.push(x, y, trailLength, trailWidth, angle, K.GLOW, 0, 0, 1, 0.58, 0.24, strength * 0.85);
  }

  if (!flying) return;
  const x = launch.x + dx * elapsed / duration, y = launch.y + dy * elapsed / duration;
  const core = Math.max(1.2, 3 * pxm), glow = 3 * core;
  if (inView(x, y, glow)) {
    list.push(x, y, glow, glow, 0, K.GLOW, 0, 0, 1, 0.72, 0.38, 0.72);
    list.push(x, y, core, core, 0, K.SPARK, 0, 0, 1, 0.96, 0.82, 1);
  }
}

function drawCane(list, terrain, rect, art, alpha) {
  const { cell, nx, ny, flags } = terrain;
  const x0 = Math.max(0, Math.floor(rect[0] / cell) - 1), x1 = Math.min(nx - 1, Math.ceil(rect[2] / cell) + 1);
  const y0 = Math.max(0, Math.floor(rect[1] / cell) - 1), y1 = Math.min(ny - 1, Math.ceil(rect[3] / cell) + 1);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!(flags[y * nx + x] & F.CANE)) continue;
    const pattern = hash(x, y), sprite = pattern < 0.5 ? art.cane_0 : art.cane_1;
    if (!sprite) continue;
    drawArt(list, sprite, (x + 0.48) * cell, (y + 0.48) * cell, cell * 1.22, cell * 0.99,
      Math.PI / 2 + (pattern - 0.5) * 0.38, alpha, 0, 1);
  }
}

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
      return { uv: raw.uv, hx: raw.half[0], hy: raw.half[1], unit: raw.unit || 0, len: raw.len || raw.half[0] * 1.76, wid: raw.wid || raw.half[1] * 2, shift: raw.shift || 0,
        pivot: Array.isArray(raw.pivot) ? raw.pivot[0] : 0, R: raw.r || raw.half[0] * 0.9, localRelief: raw.localRelief };
    };
    const infantry = (sides, prefix, weaponsFor) => ({
      body: sides.map(s => STANCES.map(st => weaponsFor(s).map(w => w ? get(`${prefix}sol_${s}_${st}_${w}`) : null))),
      legs: sides.map(s => STANCES.map(st => [0, 1, 2].map(f => get(`${prefix}legs_${s}_${st}_${f}`)))),
      down: sides.map(s => [get(`${prefix}sol_${s}_down_0`), get(`${prefix}sol_${s}_down_1`)]),
    });
    this.sp = {
      ...infantry(SIDES, '', () => WEAPONS),
      wadiInfantry: infantry(WADI_SIDES, 'wadi_', s => WADI_WEAPONS[s]),
      wadiArt: Object.fromEntries(WADI_ART.map(kind => [kind, get(`wadi_${kind}`)])),
      technical: [get('wadi_technical_hull'), get('wadi_technical_turret')],
      mortar: get('prop_mortar'),
      props: Object.fromEntries(Object.entries(PROP_SPRITES).map(([kind, name]) => [kind, get(name)])),
      vehicles: Object.fromEntries(Object.entries(VEHICLE_PARTS).map(([kind, parts]) => [
        kind, SIDES.map(s => parts.map(part => get(`${kind}_${s}_${part}`))),
      ])),
      tree: [0, 1, 2, 3, 4, 5].map(i => get('tree_' + i)), torn: [0, 1, 2].map(i => get('tree_torn_' + i)), stump: [0, 1].map(i => get('tree_stump_' + i)),
    };
    if (missing.length) console.warn('sprite atlas lacks: ' + missing.join(', '));
    this.missing = missing;
  }
  // a new match: forget everything remembered about the last one
  setMap(map, effectsSeed = null) {
    this.map = map; this.treesRev = null;
    this.coverTiles = groundCover(map);
    this.coverColumns = Math.ceil(map.w / COVER_TILE);
    this.coverRows = Math.ceil(map.h / COVER_TILE);
    this.roofA = map.buildings.map(() => 1); this.roofFading = false;
    this.bstate = []; this.bsmoke = [];      // bstate, bsmoke: each building's state as last seen, and until when it smokes
    // each building's roof, settled once: [material layer, pitch, form + 8 * features]
    const layer = (name) => { const i = (this.r.materials || []).indexOf(name); return i < 0 ? 8 : i; };
    this.stallLayer = (this.r.materials || []).indexOf('market_stall');
    this.tramLayer = (this.r.materials || []).indexOf('ward_tram');
    this.roofs = map.buildings.map((b) => {
      const kind = ROOFS[b.kind] || ROOFS.house, st = NAMED[b.name] || kind[Math.floor(hash(b.id, 2.7) * kind.length) % kind.length];
      const feats = Math.min(b.w, b.h) >= 8 ? st[3] : st[3] & ~4;      // dormers need a roof with room for them
      return [layer(st[0]), st[1], st[2] + 8 * feats];
    });
    this.em = new WeakMap();
    this.fx.clear();
    this.fx.rnd = effectsSeed === null ? Math.random : makeRng(effectsSeed);
  }
  // per-object renderer state (emitter accumulators, last track mark): never written onto the sim's objects
  st(o) { let s = this.em.get(o); if (!s) this.em.set(o, s = { a: 0, b: 0, x: null, y: 0 }); return s; }

  // Static props, tree crowns, stumps and their shadow casters. Rebuilt when map.treesRev changes.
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
      const x = t.crownX ?? t.x, y = t.crownY ?? t.y;
      const r = v * (t.orchard ? 1.1 : 0.96 + h2 * 0.08), b = v * (t.orchard ? 0.85 : 0.92);
      C.push(x, y, s.hx * k, s.hy * k, t.rot, K.ATLAS, 0, 1,
        r * (t.tint?.[0] ?? 1), v * (t.tint?.[1] ?? 1), b * (t.tint?.[2] ?? 1), 1, ...s.uv);
      S.push(x, y, s.hx * k, s.hy * k, t.rot, 2, (1.5 + t.r * 1.7) * (torn ? 0.75 : 1), torn ? 0.7 : 0.88, 0, 0, 0, 0, ...s.uv);
    }
    for (const p of this.map.props || []) {
      if (p.kind === 'market_stall' && this.stallLayer >= 0) {
        L.push(p.x, p.y, p.w / 2, p.h / 2, p.rot, K.MATERIAL_SPRITE, this.stallLayer, 0, 1, 1, 1, 1, hash(p.x, p.y));
        S.push(p.x, p.y, p.w / 2, p.h / 2, p.rot, 1, p.height, 0.82, 0, 0, 1, 0);
        continue;
      }
      const s = sp.props[p.kind];
      if (!s) continue;
      const k = p.scale ?? 1;
      L.push(p.x, p.y, s.hx * k, s.hy * k, p.rot, K.ATLAS, 0, 0, 1, 1, 1, 1, ...s.uv);
      S.push(p.x, p.y, s.hx * k, s.hy * k, p.rot, 2, p.height, 0.85, 0, 0, 0, 0, ...s.uv);
    }
    this.treesRev = this.map.treesRev;
  }

  // view: the page's view object; rect: [x0, y0, x1, y1] visible world rectangle (shake applied)
  build(g, view, rect, sun = [0, 0, 1]) {
    const map = this.map;
    if (this.treesRev === null || map.treesRev !== this.treesRev) this.buildTrees();
    const A = this.alpha, D = this.add, SW = this.shadows, sp = this.sp, fx = this.fx;
    const wadiArt = map.scenery?.wadi ? sp.wadiArt : null;
    const uniforms = wadiArt ? sp.wadiInfantry : sp;
    const { rnd, sym } = fx;
    A.clear(); D.clear(); SW.clear();
    const [x0, y0, x1, y1] = rect, zoom = view.cam.zoom, ik = view.k ?? 1, dt = view.dt || 0, t = g.t, side = view.side || 0, reveal = !!view.reveal;
    if (view.px) this.px = view.px;
    const pxm = this.px / zoom;                    // metres per CSS px
    const now = performance.now(), real = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const inView = (x, y, m) => x > x0 - m && x < x1 + m && y > y0 - m && y < y1 + m;
    const sunZ = Math.max(sun[2], 0.2), sweepX = -sun[0] / sunZ, sweepY = -sun[1] / sunZ;
    const shadowInView = (x, y, hw, hh, height, penumbra = 0) => {
      // Match vsShadow's bounds, with one shadow-mask pixel for the bilinear sample.
      const r = Math.sqrt(hw * hw + hh * hh) + 0.3 + height * 0.08 + penumbra + 4 / zoom;
      const dx = sweepX * height, dy = sweepY * height;
      return x + r + Math.max(0, dx) >= x0 && x - r + Math.min(0, dx) <= x1
        && y + r + Math.max(0, dy) >= y0 && y - r + Math.min(0, dy) <= y1;
    };
    const lerp = (a, b) => a + (b - a) * ik;
    const culled = (src, dst, m, alpha) => {
      const d = src.data;
      for (let i = 0; i < src.n; i++) {
        const o = i * IFLOATS, r = Math.max(d[o + 2], d[o + 3]) + m;
        if (d[o] < x0 - r || d[o] > x1 + r || d[o + 1] < y0 - r || d[o + 1] > y1 + r) continue;
        dst.copy(src, i, alpha);
      }
    };
    const soldierTint = [NO_TINT, NO_TINT];

    // Fine ground cover is drawn below units, with a continuous screen-size fade and tile culling.
    this.groundCount = 0;
    if (view.terrainDetail !== false) {
      const detailStart = A.n;
      const woodland = map.scenery?.woodlandEdge;
      const fringeVisible = woodland && pxm < 1 / 3 && inView(...woodland.entrance, 76);
      if (this.coverTiles.size && zoom > 4 && (pxm < 1 / 6 || fringeVisible)) {
        const minX = Math.max(0, Math.floor((x0 - 1) / COVER_TILE)), maxX = Math.min(this.coverColumns - 1, Math.floor((x1 + 1) / COVER_TILE));
        const minY = Math.max(0, Math.floor((y0 - 1) / COVER_TILE)), maxY = Math.min(this.coverRows - 1, Math.floor((y1 + 1) / COVER_TILE));
        const scaleFade = smoothstep(6, 13, 1 / pxm);
        const fringeFade = smoothstep(3, 7, 1 / pxm);
        for (let ty = minY; ty <= maxY; ty++) for (let tx = minX; tx <= maxX; tx++) {
          const tile = this.coverTiles.get(ty * this.coverColumns + tx);
          if (!tile) continue;
          for (const p of tile) {
            if (!inView(p.x, p.y, p.size)) continue;
            const a = (p.fringe ? fringeFade : scaleFade) * smoothstep(4, 12, p.size * zoom) * 0.86;
            if (a <= 0.004) continue;
            const [r, g, b] = COVER_COLORS[p.type];
            A.push(p.x, p.y, p.size * 0.5, p.size * 0.43, p.rot, K.GROUND_DETAIL, p.type, p.seed, r * p.tone, g * p.tone, b * p.tone, a);
          }
        }
      }
      if (wadiArt && pxm < 0.25) drawCane(A, g.T, rect, wadiArt, smoothstep(4, 8, 1 / pxm) * 0.85);
      this.groundCount = A.n - detailStart;
      for (const p of map.scenery?.props || []) {
        const hw = p.w / 2, hh = p.h / 2;
        const a = smoothstep(1.1, 4.1, Math.min(p.w, p.h) * zoom);
        if (a <= 0) continue;
        const sprite = wadiArt?.[p.kind];
        if (inView(p.x, p.y, Math.hypot(hw, hh) + 0.2)) {
          if (sprite) {
            const vertical = p.h > p.w;
            const length = vertical ? p.h : p.w, thickness = vertical ? p.w : p.h;
            const rot = p.rot + (vertical ? Math.PI / 2 : 0);
            if (p.kind === 'wire') {
              const count = Math.ceil(length / sprite.len), segment = length / count;
              const dx = Math.cos(rot), dy = Math.sin(rot);
              for (let i = 0; i < count; i++) {
                const offset = (i + 0.5) * segment - length / 2;
                const x = p.x + dx * offset, y = p.y + dy * offset;
                if (inView(x, y, segment)) drawArt(A, sprite, x, y, segment, thickness, rot, a);
              }
            } else drawArt(A, sprite, p.x, p.y, length, thickness, rot, a);
          } else A.push(p.x, p.y, hw, hh, p.rot, K.SCENERY_PROP, SCENERY_SHAPE[p.kind], hash(p.x, p.y), 1, 1, 1, a);
        }
        if (p.height > 0 && shadowInView(p.x, p.y, hw, hh, p.height)) SW.push(p.x, p.y, hw, hh, p.rot, 1, p.height, a * 0.67, 0, 0, 1, 0.12);
      }
    }

    const gateLamp = wadiArt?.floodlight && g.fixedLights?.find(source => source.id === WADI_POWER.lamp);
    if (gateLamp && inView(gateLamp.x, gateLamp.y, 3)) {
      const fixture = wadiArt.floodlight;
      drawArt(A, fixture, gateLamp.x, gateLamp.y, fixture.len, fixture.wid, 0, 1);
    }

    // ---- shadow casters: trees, props, and buildings
    { const d = this.shadowStatic.data;
      for (let i = 0; i < this.shadowStatic.n; i++) {
        const o = i * IFLOATS;
        if (shadowInView(d[o], d[o + 1], d[o + 2], d[o + 3], d[o + 6], d[o + 11])) SW.copy(this.shadowStatic, i);
      } }
    for (const b of map.buildings) if (b.state < 2 && shadowInView(b.x, b.y, b.w / 2, b.h / 2, b.height)) SW.push(b.x, b.y, b.w / 2, b.h / 2, b.rot, 1, b.height, 1, 0, 0, 1, 0);

    // ---- on the ground: stumps, the floors of buildings whose roof is fading
    culled(this.low, A, 2);
    for (const b of map.buildings) if (b.state < 2 && this.roofA[b.id] < 0.99 && inView(b.x, b.y, b.r + 2)) A.push(b.x, b.y, b.w / 2, b.h / 2, b.rot, K.ROOF, 0, hash(b.id, 7.7), 1, 1, 1, 1, 0, 0, 1, 0);
    // a building that has come down: the stumps of its walls round the heap, and for a while smoke and dust rising
    // from it; one that has been holed smokes for a while too
    for (const b of map.buildings) {
      if (this.bstate[b.id] !== b.state) { if (b.state > (this.bstate[b.id] || 0) && this.bstate[b.id] !== undefined) this.bsmoke[b.id] = t + (b.state >= 2 ? 160 : 70); this.bstate[b.id] = b.state; }
      if (b.state >= 2 && inView(b.x, b.y, b.r + RUIN_APRON)) {
        A.push(b.x, b.y, b.w / 2 + RUIN_APRON, b.h / 2 + RUIN_APRON, b.rot, K.ROOF, RUIN_APRON, hash(b.id, 7.7), 1, 1, 1, 1, 0, 0, 2, 0);
      }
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
      if ((m.state !== DEAD && m.state !== DOWN) || !(m.side === side || reveal || m.bodySeen) || !inView(m.x, m.y, 4)) continue;
      const s = uniforms.down[m.side][m.state === DEAD ? 1 : 0]; if (!s) continue;
      const k = s.unit ? size * 1.25 / s.unit : size * SOL_LIFE, c = soldierTint[m.side], dim = m.state === DEAD ? 0.82 : 0.95;
      A.push(m.x, m.y, s.hx * k, s.hy * k, m.dir, K.ATLAS, 2, 0, c[0] * dim, c[1] * dim, c[2] * dim, 0.96, s.uv[0], s.uv[1], s.uv[2], s.uv[3]);
    }

    // ---- vehicles: bodywork, rotating mounts, exhaust, dust and tread marks
    const xr0 = A.n;
    let xr1 = A.n;
    for (const u of g.vehicles) {
      const spec = VEHICLES[u.kind];
      const wreck = !!u.wreck;
      if (!wreck && !(u.side === side || reveal || u.visT > t)) {
        const old = this.em.get(u); if (old) old.x = null;
        continue;
      }
      const st = this.st(u);
      if (!wreck && dt > 0) stampVehicleTracks(this.r, map, u, st);
      const x = lerp(u.px, u.x), y = lerp(u.py, u.y);
      const dir = u.pdir + normAngle(u.dir - u.pdir) * ik, vs = Math.min(2.2, Math.max(1, 2.3 * pxm)) * VEHICLE_RENDER_SCALE[u.kind];
      const hw = spec.hullLength / 2 * vs, hh = spec.hullWidth / 2 * vs, height = (wreck ? spec.coverHeight - 0.1 : spec.height) * vs;
      const penumbra = 0.3;
      if (shadowInView(x, y, hw, hh, height, penumbra)) SW.push(x, y, hw, hh, dir, 1, height, 0.72, 0, 0, 0, penumbra);
      if (!inView(x, y, 14)) continue;
      const tdir = u.ptdir + normAngle(u.tdir - u.ptdir) * ik, ca = Math.cos(dir), sa = Math.sin(dir);
      const [hull, tur] = u.kind === 'technical' ? sp.technical : sp.vehicles[u.kind][u.side];
      const damage = vehicleDamage(u), finish = wreck ? 1 : -damage.wear;
      if (hull) {
        const k = spec.hullLength / hull.len * vs, ox = -hull.shift * k;
        A.push(x + ca * ox, y + sa * ox, hull.hx * k, hull.hy * k, dir, atlasKind(hull), finish, -2 + damage.track * 0.25, 1, 1, 1, 1, ...hull.uv);
        if (tur) {
          const off = hull.pivot * k, back = (u.recoil || 0) * 0.45 * k;
          A.push(x + ca * off - Math.cos(tdir) * back, y + sa * off - Math.sin(tdir) * back, tur.hx * k, tur.hy * k, tdir, atlasKind(tur), finish, -2, 1, 1, 1, 1, ...tur.uv);
        }
      }
      if (!wreck) xr1 = A.n;
      if (wreck || dt <= 0) continue;
      const v = Math.abs(u.speed || 0), rx = x - ca * spec.hullLength * 0.5, ry = y - sa * spec.hullLength * 0.5;
      st.a += dt * (0.5 + v * 0.5);                 // exhaust: idling a little, more under way
      while (st.a > 0.3) { st.a -= 0.3; fx.P(K.SMOKE, rx + sym() * 1.2, ry + sym() * 1.2, -ca * (0.5 + v * 0.3) + sym() * 0.6, -sa * (0.5 + v * 0.3) + sym() * 0.6, 0.9 + rnd() * 0.8, 0.5, 1.0, [0.24, 0.24, 0.25, 0.2 + Math.min(0.12, v * 0.03)], false); }
      if (damage.smoking) {
        st.damageSmoke = (st.damageSmoke || 0) - dt;
        if (st.damageSmoke <= 0) {
          st.damageSmoke = 4.9 + rnd() * 1.8;
          for (let i = 0; i < 3; i++) fx.P(K.SMOKE, rx + ca * 1.1, ry + sa * 1.1, 0.65 - ca * v * 0.1, -0.42 - sa * v * 0.1,
            3.8 + rnd() * 0.6, 0.74, 0.52, [0.15, 0.14, 0.13, 0.58 - i * 0.08], false, 0, i * 0.28, 0);
        }
      }
      if (v > 0.5) {                                // dust off the tracks
        st.b += dt * v;
        while (st.b > 0.8) {
          st.b -= 0.8;
          const track = spec.hullWidth * 0.37;
          for (const lat of [-track, track]) {
            const tx = rx - sa * lat, ty = ry + ca * lat, surface = vehicleSurface(map, tx, ty);
            const mud = surface.muddy;
            fx.P(K.DUST, tx + sym() * 0.5, ty + sym() * 0.5, -ca * 0.6 + sym() * 0.8, -sa * 0.6 + sym() * 0.8,
              mud ? 0.6 + rnd() * 0.45 : 1.1 + rnd() * 1.2, 0.75, mud ? 0.5 : 1.2, surface.dust, false);
          }
        }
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
      if (!u || !u.alive || u.side !== side || u.carrierUid != null) continue;
      const vehicle = VEHICLES[u.kind];
      if (vehicle) { const r = Math.max(vehicle.hullLength * 0.64, 16 * pxm); A.push(lerp(u.px, u.x), lerp(u.py, u.y), r, r, 0, K.RING, 0, 0, 0.86, 0.95, 1, 0.9); continue; }
      const r = Math.max(1.15 * kS, 8 * pxm);
      for (const m of u.men) if (m.state === 0) A.push(lerp(m.px, m.x), lerp(m.py, m.y), r, r, 0, K.RING, 0, 0, 0.86, 0.95, 1, m.inB ? 0.55 : 0.9);
    }
    // a mortar set up: the tube on its baseplate where the team has halted, laid on what it is shooting at
    if (sp.mortar) for (const u of g.units) {
      if (u.kind !== 'mortar' || !u.alive || u.moving || u.path || u.bld >= 0 || !(u.side === side || reveal || u.visT > t)) continue;
      const x = lerp(u.px, u.x), y = lerp(u.py, u.y);
      const rot = u.mission ? Math.atan2(u.mission.y - u.y, u.mission.x - u.x) : u.facing, k = sp.mortar.unit ? size / sp.mortar.unit : size * SOL_LIFE;
      const mx = x + Math.cos(rot) * 0.9, my = y + Math.sin(rot) * 0.9, sr = 0.35 * kS, sh = 0.7 * kS;
      if (inView(x, y, 4)) A.push(mx, my, sp.mortar.hx * k, sp.mortar.hy * k, rot, K.ATLAS, 2, 0, 1, 1, 1, 1, sp.mortar.uv[0], sp.mortar.uv[1], sp.mortar.uv[2], sp.mortar.uv[3]);
      if (shadowsOn && shadowInView(mx, my, sr, sr, sh)) SW.push(mx, my, sr, sr, 0, 0, sh, 1, 0, 0, 1, 0);
    }
    for (const m of g.men) {
      if (m.state !== 0 || m.unit.carrierUid != null || !(m.side === side || reveal || m.visT > t)) continue;
      if (m.inB && m.unit.bld >= 0) occupied[m.unit.bld] = true;
      const x = lerp(m.px, m.x), y = lerp(m.py, m.y);
      const st = m.stance, sr = 0.3 * kS, sh = STANCE_H[st] * kS;
      if (shadowsOn && !m.inB && shadowInView(x, y, sr, sr, sh)) SW.push(x, y, sr, sr, 0, 0, sh, 1, 0, 0, 1, 0);
      if (!inView(x, y, 4)) continue;
      const body = uniforms.body[m.side][st][WI[m.w] ?? 0] || uniforms.body[m.side][st][0], c = soldierTint[m.side], lc = m.w === 'lmg' ? COMMANDO_TINT : c;
      const ph = m.moving ? Math.sin(m.anim * 3.0) : 0, legs = uniforms.legs[m.side][st][Math.abs(ph) < 0.35 ? 0 : ph > 0 ? 1 : 2];
      if (legs) { const k = legs.unit ? size * (st === 2 ? 1.25 : 1) / legs.unit : size * SOL_LIFE; A.push(x, y, legs.hx * k, legs.hy * k, m.dir, K.ATLAS, 2, 0, lc[0], lc[1], lc[2], 1, legs.uv[0], legs.uv[1], legs.uv[2], legs.uv[3]); }
      if (body) { const k = body.unit ? size * (st === 2 ? 1.25 : 1) / body.unit : size * SOL_LIFE; A.push(x, y, body.hx * k, body.hy * k, m.dir, atlasKind(body), 2, 0, c[0], c[1], c[2], 1, body.uv[0], body.uv[1], body.uv[2], body.uv[3]); }
    }
    const xs1 = A.n;

    // ---- roofs: one instance per standing building; it fades while it holds a man the viewer may see
    this.roofFading = false;
    for (const b of map.buildings) {
      if (b.state >= 2) continue;
      const target = occupied[b.id] ? ROOF_FADE : 1;
      const current = this.roofA[b.id], fade = current + (target - current) * Math.min(1, real * 7);
      const a = this.roofA[b.id] = Math.abs(target - fade) < 0.01 ? target : fade;
      if (!inView(b.x, b.y, b.r + 2)) continue;
      const parked = b.kind === 'parked-humvee' ? sp.vehicles.humvee[0][0] : null;
      if (parked) {
        const k = b.w / parked.len, off = -parked.shift * k;
        A.push(b.x + Math.cos(b.rot) * off, b.y + Math.sin(b.rot) * off, parked.hx * k, parked.hy * k,
          b.rot, K.ATLAS, 0, -2, 1, 1, 1, 1, ...parked.uv);
        continue;
      }
      if (a !== target) this.roofFading = true;
      const R = this.roofs[b.id], h1 = hash(b.id, 1.3), h2 = hash(b.id, 5.9), v = 0.9 + h1 * 0.2;
      const damage = b.state === 1 ? clamp(1 - b.hp / b.hp0, 0.5, 1) : 0;
      const art = wadiArt?.[b.art ?? b.kind] ?? wadiArt?.[b.kind];
      if (art) {
        drawArt(A, art, b.x, b.y, b.w, b.h, b.rot, a, damage);
        if (b.parapetBlocks && wadiArt.sandbags) for (const { x, y, w, h } of b.parapetBlocks) {
          drawArt(A, wadiArt.sandbags, x, y, w, h, b.rot, a, damage);
        }
        continue;
      }
      if (b.kind === 'tram' && this.tramLayer >= 0) {
        A.push(b.x, b.y, b.w / 2, b.h / 2, b.rot, K.MATERIAL_SPRITE, this.tramLayer, damage, v, v, v, a);
        continue;
      }
      A.push(b.x, b.y, b.w / 2 + EAVE, b.h / 2 + EAVE, b.rot, K.ROOF, damage, h2, v * (0.97 + h2 * 0.08), v, v * (1.03 - h2 * 0.08), a,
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
      if (s.w === 'rocket' || s.w === 'rpg') {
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
      } else if ((s.w === 'mk19' || s.w === 'mk19Smoke') && inView(x, y, 7)) {
        const r = Math.max(0.24, 1.25 * pxm);
        D.push(x, y, r * 1.5, r, s.dir, K.GLOW, 0, 0, 0.98, 0.77, 0.37, 0.85);
      } else if (s.w === 'cannon' && inView(x, y, 30)) {
        const len = Math.min(Math.max(8, 14 * pxm), gone * 0.5 + 1), w = Math.max(0.24, 2.2 * pxm);
        A.push(x - ca * len, y - sa * len, len, w, s.dir, K.TRACER, 0, 0, 1, 0.86, 0.5, 1);      // a straight line, no glow at its tip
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

    // ---- fires: wrecks and ignited positions
    for (const f of g.fires) {
      if (f.kind === 'flame') {
        if (t >= f.start && t < f.until && inView(f.x, f.y, 30)) this.ignitedSite(g, f, dt, pxm);
        continue;
      }
      const fade = wreckFireIntensityAt(f, t);
      if (!fade) continue;
      const left = f.until - t, st = this.st(f);
      if (dt > 0) {
        st.a += Math.min(dt, t - f.start);
        while (st.a > 0.14) {
          st.a -= 0.14;
          fx.P(K.SMOKE, f.x + sym() * f.r * 0.6, f.y + sym() * f.r * 0.6, 2.2 + rnd() * 1.2, -1.3 + rnd() * 0.8,
            Math.min(left, 8 + rnd() * 5), 1.2, 0.75, [0.085, 0.08, 0.075, 0.5 * fade], false, 0, 0, 0);
          if (rnd() < 0.55 * fade) fx.P(K.FIRE, f.x + sym() * f.r, f.y + sym() * f.r, 0.4, -0.3,
            Math.min(left, 0.5 + rnd() * 0.3), f.r * 0.55, 0.5, [1, 1, 1, fade], true);
        }
      }
      if (!inView(f.x, f.y, 12)) continue;
      const s = Math.max(f.r * 0.8, 5 * pxm);
      D.push(f.x, f.y, s, s, 0, K.FIRE, 0, frac(f.x * 0.37 + f.y * 0.11), 1, 1, 1, 0.85 * fade);
      D.push(f.x, f.y, s * 3, s * 3, 0, K.GLOW, 0, 0, 1, 0.5, 0.15, 0.22 * fade);
    }

    const flareLight = g.lighting?.localLight;
    if (flareLight) for (const flare of g.flares) {
      drawFlareFlight(D, flare, t, ik, pxm, inView);
      const pose = flarePoseAt(flare, t, g.lighting.flares);
      const size = Math.max(flareLight.glowRadius, flareLight.glowPixels * pxm);
      if (pose && inView(pose.x, pose.y, size)) {
        D.push(pose.x, pose.y, size, size, 0, K.GLOW, 0, 0, ...flareLight.flare, pose.strength);
      }
    }
    const fixedRules = g.lighting?.localLight?.fixed;
    const fixedFactor = fixedLightFactorAt(t, g);
    if (fixedRules && fixedFactor > 0) for (const source of g.fixedLights) {
      const strength = fixedLightStrengthAt(source, t, g, fixedFactor);
      if (strength <= g.ambientLight) continue;
      const size = Math.max(fixedRules.glowRadius, fixedRules.glowPixels * pxm);
      if (inView(source.x, source.y, size)) {
        D.push(source.x, source.y, size, size, 0, K.GLOW, 0, 0, ...source.tint, fixedRules.alpha * strength / source.strength);
        if (source === gateLamp) {
          const lens = Math.max(0.9, 3 * pxm);
          D.push(source.x, source.y, lens, lens, 0, K.GLOW, 0, 0, ...source.tint, 0.75 * strength / source.strength);
        }
      }
    }

    fx.update(dt);
    fx.build(A, D, rect, zoom, this.px);
  }

  ignitedSite(g, fire, dt, pxm) {
    const { rnd, sym } = this.fx;
    const { x, y, r, until } = fire, left = until - g.t, fade = clamp(left / 4, 0, 1);
    const b = g.buildings[fire.bld], standing = b?.state < 2;
    const length = standing ? b.w * 0.48 : r * 0.88, width = standing ? b.h * 0.44 : r * 0.8;
    const dx = standing ? Math.cos(b.rot) : 1, dy = standing ? Math.sin(b.rot) : 0;
    const point = (along, across) => [x + along * length * dx - across * width * dy, y + along * length * dy + across * width * dx];
    const st = this.st(fire), fx = this.fx;
    if (dt > 0) {
      st.a += Math.min(dt, g.t - fire.start);
      while (st.a > 0.17) {
        st.a -= 0.17;
        const [px, py] = point(sym() * 1.6, sym() * 1.7);
        fx.P(K.SMOKE, px, py, 1.65 + rnd(), -1.5 + rnd() * 0.6, 5.0 + rnd() * 4.3, 1.8, 0.95,
          [0.064, 0.055, 0.047, 0.48 * fade], false, rnd() * 6.28, 0, 0);
        fx.P(K.FIRE, px, py, sym() * 1.1, -0.55 - rnd(), 0.46 + rnd() * 0.56, 0.7 + rnd() * 0.8, 1,
          [1, 0.57, 0.2, fade], true);
        fx.P(K.SPARK, px, py, 0.5 + rnd() * 2.2, -1.4 - rnd() * 3, 0.55 + rnd() * 0.8, 0.14, 0,
          [1, 0.55 + rnd() * .35, 0.12, fade], true);
      }
    }
    const size = Math.max(1.25, 3 * pxm);
    const beds = [[-0.82, -0.52], [-0.49, 0.52], [0.03, -0.08], [0.42, 0.6], [0.82, -0.47]];
    for (let i = 0; i < beds.length; i++) {
      const [px, py] = point(...beds[i]), flicker = 0.8 + 0.26 * Math.sin(g.t * (6 + i) + i * 2.3);
      this.add.push(px, py, size * flicker, size * flicker * 1.22, 0, K.FIRE, 0, frac(x * 0.37 + y * 0.11 + i * 0.37), 1, 1, 1, 0.96 * fade);
    }
    this.add.push(x, y, Math.max(5.8, length + 1), Math.max(4.6, width + 1), 0, K.GLOW, 0, 0, 1, 0.52, 0.16, 0.54 * fade);
  }

  // the strongest few lights in view: each one costs a loop iteration per pixel
  lights(g, rect, max) {
    const { rnd } = this.fx;
    const out = [], [x0, y0, x1, y1] = rect;
    const vis = (x, y, r) => x > x0 - r && x < x1 + r && y > y0 - r && y < y1 + r;
    for (const f of g.fires) {
      if (g.t < f.start || g.t >= f.until) continue;
      const flame = f.kind === 'flame', range = flame ? 31 : 26;
      const intensity = flame ? clamp((f.until - g.t) / 4, 0, 1) : wreckFireIntensityAt(f, g.t);
      if (vis(f.x, f.y, range)) out.push({ x: f.x, y: f.y, r: range,
        i: (flame ? 1.17 : 0.8) * intensity * (0.85 + rnd() * 0.3), c: [1, 0.55, 0.2] });
    }
    for (const l of this.fx.flashLights) if (vis(l.x, l.y, l.r)) out.push({ x: l.x, y: l.y, r: l.r, i: l.i * (1 - l.t / l.life), c: l.c });
    if (out.length > max) { out.sort((a, b) => b.i * b.r - a.i * a.r); out.length = max; }
    return out;
  }
}
