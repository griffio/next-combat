// The minimap: the whole battlefield in a corner of the screen. The ground (pasture, fields, woods, roads, hedges,
// walls, buildings, ruins, with the hills shaded) is cached and patched when terrain changes;
// over it, several times a second: the flags in their owners' colours, the player's units, the enemy
// units his men can see or saw lately, where fire missions are falling, and the outline of what the main view
// shows. A press or a drag on it takes the main view there.
import { mapCoordinate, mapWorldCoordinate } from './camera.js';
import { knownMine } from '../sim/specialists.js';
import { RULES, isVehicle } from '../sim/data.js';
import { F } from '../world/terrain.js';
import { clamp } from '../util.js';
import { wadiPowerPhase } from '../sim/wadi-power.js';

const N = 250;                       // the picture's size in pixels: every second terrain cell of a 1 km map
const SIDE = ['#6fb1e6', '#e8705a'], INK = '#e9e6d6', AMBER = '#e6b455';
// ground colours: pasture, stubble, ploughed, track, cobbles, wood, hedge, wall, roof, ruin
const C = { meadow: [92, 114, 62], stubble: [172, 154, 108], plough: [104, 84, 62], dirt: [150, 134, 106], cobble: [132, 130, 124],
  wood: [50, 72, 38], hedge: [38, 58, 28], wall: [156, 152, 142], roof: [164, 104, 78], ruin: [118, 110, 100],
  water: [58, 107, 116], ford: [118, 137, 112], footbridge: [179, 151, 111], bridge: [178, 174, 160] };
const WADI = { sand: [189, 163, 132], scree: [142, 123, 106], gravel: [175, 154, 129],
  field: [123, 108, 73], track: [201, 177, 142], water: [61, 101, 93] };

export function bakeMapTerrain(T, canvas, change = null, urban = false, wadi = false) {
  const sx = T.nx / N, sy = T.ny / N;
  let x0 = 0, y0 = 0, x1 = N, y1 = N;
  if (change) {
    // Hill shading also samples two terrain cells beyond each pixel's centre.
    x0 = Math.max(0, Math.floor((change.x0 - 2) / sx)); y0 = Math.max(0, Math.floor((change.y0 - 2) / sy));
    x1 = Math.min(N, Math.ceil((change.x1 + 3) / sx)); y1 = Math.min(N, Math.ceil((change.y1 + 3) / sy));
  } else if (canvas.width !== N || canvas.height !== N) { canvas.width = canvas.height = N; }
  const w = x1 - x0, ctx = canvas.getContext('2d'), img = ctx.createImageData(w, y1 - y0), d = img.data;
  const colour = [0, 0, 0];
  const base = wadi ? WADI.sand : C.meadow;
  const court = urban ? [166, 152, 125] : C.plough, paving = urban ? [120, 124, 121] : C.cobble;
  const mix = (b, t) => {
    colour[0] += (b[0] - colour[0]) * t;
    colour[1] += (b[1] - colour[1]) * t;
    colour[2] += (b[2] - colour[2]) * t;
  };
  for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
    const cx = Math.min(T.nx - 1, Math.floor((px + 0.5) * sx)), cy = Math.min(T.ny - 1, Math.floor((py + 0.5) * sy)), k = cy * T.nx + cx, fl = T.flags[k];
    colour[0] = base[0]; colour[1] = base[1]; colour[2] = base[2];
    const s = k * 4;
    if (wadi) {
      mix(WADI.scree, T.splat[s] / 255); mix(WADI.gravel, T.splat[s + 3] / 255);
      mix(WADI.field, T.splat[s + 1] / 255); mix(WADI.track, T.splat[s + 2] / 255);
      if (fl & F.CANE) mix(C.wood, T.veg[k]);
    } else {
      mix(C.stubble, T.splat[s] / 255); mix(court, T.splat[s + 1] / 255);
      mix(C.dirt, T.splat[s + 2] / 255); mix(paving, T.splat[s + 3] / 255);
      if (T.veg[k] > 0.25 && !(fl & F.ROAD)) mix(C.wood, Math.min(1, (T.veg[k] - 0.25) * 2.2));
    }
    let c = colour;
    if (fl & F.HEDGE) c = C.hedge;
    if (fl & F.WALL) c = C.wall;
    if (fl & F.RUBBLE) c = C.ruin;
    if (fl & F.BUILDING) c = C.roof;
    if (fl & F.WIRE) c = C.wall;
    if (fl & F.WATER) c = wadi ? WADI.water : C.water;
    else if (fl & F.BRIDGE) c = fl & F.FOOT_ONLY ? C.footbridge : C.bridge;
    else if (fl & F.FOOT_ONLY) c = C.ford;
    // hills: lighter where the ground faces the north-west, darker where it faces away; higher ground a little paler
    const xl = Math.max(0, cx - 2), xr = Math.min(T.nx - 1, cx + 2), yu = Math.max(0, cy - 2), yd = Math.min(T.ny - 1, cy + 2);
    const sh = fl & F.WATER ? 1 : clamp(1 + ((T.ground[cy * T.nx + xr] - T.ground[cy * T.nx + xl]) + (T.ground[yd * T.nx + cx] - T.ground[yu * T.nx + cx])) * 0.11, 0.72, 1.3) * (0.94 + clamp(T.ground[k], 0, 20) * 0.006);
    const o = ((py - y0) * w + px - x0) * 4;
    d[o] = clamp(c[0] * sh, 0, 255); d[o + 1] = clamp(c[1] * sh, 0, 255); d[o + 2] = clamp(c[2] * sh, 0, 255); d[o + 3] = 255;
  }
  ctx.putImageData(img, x0, y0);
}

export class Minimap {
  constructor(canvas, app) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.app = app;
    this.base = document.createElement('canvas');
    this.g = null; this.terrainRevision = null; this.acc = 1;
    // a press or a drag moves the view: the place under the pointer becomes its middle
    const go = (e) => {
      const g = this.g; if (!g) return;
      const r = canvas.getBoundingClientRect();
      app.cam.x = mapWorldCoordinate(e.clientX - r.left, r.width, g.map.w, app.viewSign); app.cam.y = mapWorldCoordinate(e.clientY - r.top, r.height, g.map.h, app.viewSign); app.fly = null;
      this.acc = 1;
    };
    let held = false;
    canvas.addEventListener('pointerdown', (e) => { held = true; try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still works */ } go(e); e.preventDefault(); });
    canvas.addEventListener('pointermove', (e) => { if (held) go(e); });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { held = false; });
  }
  setGame(g) { this.g = g; this.terrainRevision = null; this.acc = 1; }

  bake() {
    const { T, map } = this.g, changes = T.changesSince(this.terrainRevision);
    if (!changes) bakeMapTerrain(T, this.base, null, map.urban, map.scenery?.wadi);
    else for (const rect of changes) bakeMapTerrain(T, this.base, rect, map.urban, map.scenery?.wadi);
    this.terrainRevision = T.revision;
  }

  // dt: real seconds since the last call. Redrawn about eight times a second, and at once after a press.
  draw(dt) {
    const g = this.g, app = this.app;
    if (!g || this.c.offsetParent === null) return;
    if ((this.acc += dt) < 0.12) return;
    this.acc = 0;
    const css = this.c.clientWidth, dpr = Math.min(2, window.devicePixelRatio || 1), px = Math.round(css * dpr);
    if (px < 8) return;
    if (this.c.width !== px) { this.c.width = this.c.height = px; }
    if (g.T.revision !== this.terrainRevision) this.bake();
    const ctx = this.ctx, me = app.side;
    const X = x => mapCoordinate(x, g.map.w, px, app.viewSign), Y = y => mapCoordinate(y, g.map.h, px, app.viewSign);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = true;
    ctx.save();
    if (app.viewSign === -1) { ctx.translate(px, px); ctx.rotate(Math.PI); }
    ctx.drawImage(this.base, 0, 0, px, px); ctx.restore();
    ctx.lineJoin = 'round';
    for (const l of g.map.landmarks) {
      if (!l.minimap) continue;
      const labelX = X(l.x), labelY = Y(l.y) - 4 * dpr;
      ctx.textAlign = labelX < px * 0.43 ? 'right' : labelX > px * 0.57 ? 'left' : 'center';
      ctx.textBaseline = 'bottom'; ctx.font = `600 ${8 * dpr}px sans-serif`;
      ctx.lineWidth = 2.5 * dpr; ctx.strokeStyle = '#14170f'; ctx.fillStyle = INK;
      const pad = 2 * dpr, maxWidth = px - 2 * pad;
      const width = Math.min(ctx.measureText(l.name).width, maxWidth);
      const anchor = ctx.textAlign === 'right' ? width : ctx.textAlign === 'left' ? 0 : width / 2;
      const x = clamp(labelX, pad + anchor, px - pad - width + anchor);
      ctx.strokeText(l.name, x, labelY, maxWidth); ctx.fillText(l.name, x, labelY, maxWidth);
    }
    ctx.strokeStyle = '#d5bd8b'; ctx.lineWidth = 1.5 * dpr;
    for (const p of g.map.positions || []) {
      ctx.beginPath();
      if (p.kind === 'foxholes') ctx.arc(X(p.x), Y(p.y), 2 * dpr, 0, Math.PI * 2);
      else { const a = p.slots[0], b = p.slots[p.slots.length - 1]; ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); }
      ctx.stroke();
    }
    for (const mine of g.mines) {
      if (!knownMine(mine, me)) continue;
      const x = X(mine.x), y = Y(mine.y), r = 2.7 * dpr;
      ctx.fillStyle = mine.side === me ? AMBER : SIDE[mine.side];
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill();
    }
    // fire missions falling: a ring where each is aimed
    ctx.lineWidth = 1.5 * dpr;
    for (const m of g.missions) if (m.side === me || app.reveal) { ctx.strokeStyle = AMBER; ctx.beginPath(); ctx.arc(X(m.x), Y(m.y), 5 * dpr, 0, 6.2832); ctx.stroke(); }
    // flags: a disc in the owner's colour, ringed in the colour of whoever is taking it
    for (const f of g.flags) {
      ctx.fillStyle = SIDE[f.owner] ?? INK; ctx.strokeStyle = f.capBy >= 0 ? SIDE[f.capBy] : '#14170f'; ctx.lineWidth = (f.capBy >= 0 ? 2.5 : 1.5) * dpr;
      ctx.beginPath(); ctx.arc(X(f.x), Y(f.y), 5.5 * dpr, 0, 6.2832); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#14170f'; ctx.font = `700 ${7.5 * dpr}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(f.id, X(f.x), Y(f.y) + 0.5 * dpr);
    }
    if (!g.over && me === g.defender && wadiPowerPhase(g.wadiPower, g.t) === 'off') {
      const { x, y } = g.map.powerSite;
      ctx.strokeStyle = AMBER; ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.arc(X(x), Y(y), 4 * dpr, 0, 2 * Math.PI); ctx.stroke();
    }
    // the enemy: seen now, a solid mark; seen a while ago, a hollow one where he was
    const mark = (x, y, tank, r) => { ctx.beginPath(); if (tank) { ctx.moveTo(x, y - r * 1.5); ctx.lineTo(x + r * 1.5, y); ctx.lineTo(x, y + r * 1.5); ctx.lineTo(x - r * 1.5, y); ctx.closePath(); } else ctx.rect(x - r, y - r, r * 2, r * 2); };
    ctx.lineWidth = 1.2 * dpr;
    if (app.reveal) { for (const u of g.units) if (u.side !== me && u.alive && u.carrierUid == null) { ctx.fillStyle = SIDE[u.side]; mark(X(u.x), Y(u.y), isVehicle(u.kind), 2.4 * dpr); ctx.fill(); } }
    else {
      const rough = g.roughContacts(me), roughUnits = rough.length ? new Set(rough.map(c => c.uid)) : null;
      for (const c of g.contacts(me)) {
        if (roughUnits?.has(c.uid)) continue;
        mark(X(c.x), Y(c.y), isVehicle(c.kind), 2.4 * dpr);
        if (c.age === 0) { ctx.fillStyle = SIDE[1 - me]; ctx.fill(); } else { ctx.strokeStyle = SIDE[1 - me]; ctx.globalAlpha = clamp(1 - c.age / 70, 0.35, 1); ctx.stroke(); ctx.globalAlpha = 1; }
      }
      ctx.strokeStyle = AMBER;
      ctx.setLineDash([2 * dpr, 2 * dpr]);
      for (const c of rough) {
        ctx.globalAlpha = 0.8 - (g.t - c.t) / RULES.spot.roughLife * 0.45;
        ctx.beginPath(); ctx.arc(X(c.x), Y(c.y), Math.max(3 * dpr, RULES.spot.roughGrid * Math.SQRT1_2 * px / g.map.w), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    // the player's units: the selected ones ringed in white, the pinned and broken dimmer
    for (const u of g.units) {
      if (u.side !== me || !u.alive || u.carrierUid != null) continue;
      const sel = app.selected.has(u.uid);
      ctx.globalAlpha = u.state === 'broken' ? 0.5 : u.state === 'pinned' ? 0.75 : 1;
      ctx.fillStyle = SIDE[me]; ctx.strokeStyle = sel ? '#ffffff' : '#10130b'; ctx.lineWidth = (sel ? 1.8 : 1) * dpr;
      mark(X(u.x), Y(u.y), isVehicle(u.kind), (sel ? 3.2 : 2.6) * dpr); ctx.fill(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // deploying: the zone the player may use
    if (app.deploying) { const z = g.zone(me); ctx.strokeStyle = AMBER; ctx.lineWidth = 1.4 * dpr; ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.strokeRect(Math.min(X(z[0]), X(z[2])), Math.min(Y(z[1]), Y(z[3])), Math.abs(X(z[2]) - X(z[0])), Math.abs(Y(z[3]) - Y(z[1]))); ctx.setLineDash([]); }
    for (const p of app.contactAlerts ? app.contactAlerts.active(app.time) : []) {
      ctx.strokeStyle = p.colour || AMBER; ctx.lineWidth = 1.5 * dpr; ctx.globalAlpha = 1 - (app.time - p.time) / 5;
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), (5 + (app.time - p.time) % 1) * dpr, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // what the main view shows
    const vw = app.viewW / app.cam.zoom, vh = app.viewH / app.cam.zoom;
    const x0 = clamp(X(app.cam.x - vw / 2), 0, px), y0 = clamp(Y(app.cam.y - vh / 2), 0, px), x1 = clamp(X(app.cam.x + vw / 2), 0, px), y1 = clamp(Y(app.cam.y + vh / 2), 0, px);
    ctx.strokeStyle = 'rgba(20,23,15,0.85)'; ctx.lineWidth = 3 * dpr; ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.strokeStyle = INK; ctx.lineWidth = 1.4 * dpr; ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    // The real compass stays meaningful when the defender looks south-up.
    ctx.font = `700 ${9 * dpr}px sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = '#14170f'; ctx.fillRect(3 * dpr, 3 * dpr, 28 * dpr, 14 * dpr);
    ctx.fillStyle = INK; ctx.fillText(app.viewSign === -1 ? 'S ↑' : 'N ↑', 6 * dpr, 5 * dpr);
  }
}
