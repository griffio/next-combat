// The minimap: the whole battlefield in a corner of the screen. The ground (pasture, fields, woods, roads, hedges,
// walls, buildings, ruins, with the hills shaded) is drawn once into a small picture and again whenever a building
// comes down; over it, several times a second: the flags in their owners' colours, the player's units, the enemy
// units his men can see or saw lately, where fire missions are falling, and the outline of what the main view
// shows. A press or a drag on it takes the main view there.
import { F } from '../world/terrain.js';
import { clamp } from '../util.js';

const N = 250;                       // the picture's size in pixels: every second terrain cell of a 1 km map
const SIDE = ['#6fb1e6', '#e8705a'], INK = '#e9e6d6', AMBER = '#e6b455';
// ground colours: pasture, stubble, ploughed, track, cobbles, wood, hedge, wall, roof, ruin
const C = { meadow: [92, 114, 62], stubble: [172, 154, 108], plough: [104, 84, 62], dirt: [150, 134, 106], cobble: [132, 130, 124],
  wood: [50, 72, 38], hedge: [38, 58, 28], wall: [156, 152, 142], roof: [164, 104, 78], ruin: [118, 110, 100] };

export class Minimap {
  constructor(canvas, app) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.app = app;
    this.base = document.createElement('canvas'); this.base.width = this.base.height = N;
    this.g = null; this.key = ''; this.acc = 1; this.size = 0;
    // a press or a drag moves the view: the place under the pointer becomes its middle
    const go = (e) => {
      const g = this.g; if (!g) return;
      const r = canvas.getBoundingClientRect();
      app.cam.x = clamp((e.clientX - r.left) / r.width, 0, 1) * g.map.w; app.cam.y = clamp((e.clientY - r.top) / r.height, 0, 1) * g.map.h; app.fly = null;
      this.acc = 1;
    };
    let held = false;
    canvas.addEventListener('pointerdown', (e) => { held = true; try { canvas.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still works */ } go(e); e.preventDefault(); });
    canvas.addEventListener('pointermove', (e) => { if (held) go(e); });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { held = false; });
  }
  setGame(g) { this.g = g; this.key = ''; this.acc = 1; }

  // the ground, once: a colour for each terrain cell from what is on it, lit from the north-west like the map
  bake() {
    const g = this.g, T = g.T, step = T.nx / N, img = this.base.getContext('2d').createImageData(N, N), d = img.data;
    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
      const cx = Math.min(T.nx - 1, Math.floor((px + 0.5) * step)), cy = Math.min(T.ny - 1, Math.floor((py + 0.5) * step)), k = cy * T.nx + cx, fl = T.flags[k];
      let c = C.meadow;
      c = mix(c, C.stubble, T.splat[k * 4] / 255); c = mix(c, C.plough, T.splat[k * 4 + 1] / 255);
      c = mix(c, C.dirt, T.splat[k * 4 + 2] / 255); c = mix(c, C.cobble, T.splat[k * 4 + 3] / 255);
      if (T.veg[k] > 0.25 && !(fl & F.ROAD)) c = mix(c, C.wood, Math.min(1, (T.veg[k] - 0.25) * 2.2));
      if (fl & F.HEDGE) c = C.hedge;
      if (fl & F.WALL) c = C.wall;
      if (fl & F.RUBBLE) c = C.ruin;
      if (fl & F.BUILDING) c = C.roof;
      // hills: lighter where the ground faces the north-west, darker where it faces away; higher ground a little paler
      const xl = Math.max(0, cx - 2), xr = Math.min(T.nx - 1, cx + 2), yu = Math.max(0, cy - 2), yd = Math.min(T.ny - 1, cy + 2);
      const sh = clamp(1 + ((T.ground[cy * T.nx + xr] - T.ground[cy * T.nx + xl]) + (T.ground[yd * T.nx + cx] - T.ground[yu * T.nx + cx])) * 0.11, 0.72, 1.3) * (0.94 + clamp(T.ground[k], 0, 20) * 0.006);
      const o = (py * N + px) * 4;
      d[o] = clamp(c[0] * sh, 0, 255); d[o + 1] = clamp(c[1] * sh, 0, 255); d[o + 2] = clamp(c[2] * sh, 0, 255); d[o + 3] = 255;
    }
    this.base.getContext('2d').putImageData(img, 0, 0);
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
    const key = g.buildings.reduce((n, b) => n + (b.state >= 2 ? 1 : 0), 0) + '|' + g.map.name;
    if (key !== this.key) { this.key = key; this.bake(); }
    const ctx = this.ctx, s = px / g.map.w, me = app.side, t = g.t;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(this.base, 0, 0, px, px);
    ctx.lineJoin = 'round';
    // fire missions falling: a ring where each is aimed
    ctx.lineWidth = 1.5 * dpr;
    for (const m of g.missions) if (m.side === me || app.reveal) { ctx.strokeStyle = AMBER; ctx.beginPath(); ctx.arc(m.x * s, m.y * s, 5 * dpr, 0, 6.2832); ctx.stroke(); }
    // flags: a disc in the owner's colour, ringed in the colour of whoever is taking it
    for (const f of g.flags) {
      ctx.fillStyle = SIDE[f.owner]; ctx.strokeStyle = f.capBy >= 0 ? SIDE[f.capBy] : '#14170f'; ctx.lineWidth = (f.capBy >= 0 ? 2.5 : 1.5) * dpr;
      ctx.beginPath(); ctx.arc(f.x * s, f.y * s, 5.5 * dpr, 0, 6.2832); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#14170f'; ctx.font = `700 ${7.5 * dpr}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(f.id, f.x * s, f.y * s + 0.5 * dpr);
    }
    // the enemy: seen now, a solid mark; seen a while ago, a hollow one where he was
    const mark = (x, y, tank, r) => { ctx.beginPath(); if (tank) { ctx.moveTo(x, y - r * 1.5); ctx.lineTo(x + r * 1.5, y); ctx.lineTo(x, y + r * 1.5); ctx.lineTo(x - r * 1.5, y); ctx.closePath(); } else ctx.rect(x - r, y - r, r * 2, r * 2); };
    ctx.lineWidth = 1.2 * dpr;
    if (app.reveal) { for (const u of g.units) if (u.side !== me && u.alive) { ctx.fillStyle = SIDE[u.side]; mark(u.x * s, u.y * s, u.kind === 'tank', 2.4 * dpr); ctx.fill(); } }
    else for (const c of g.contacts(me)) {
      mark(c.x * s, c.y * s, c.kind === 'tank', 2.4 * dpr);
      if (c.age === 0) { ctx.fillStyle = SIDE[1 - me]; ctx.fill(); } else { ctx.strokeStyle = SIDE[1 - me]; ctx.globalAlpha = clamp(1 - c.age / 70, 0.35, 1); ctx.stroke(); ctx.globalAlpha = 1; }
    }
    // the player's units: the selected ones ringed in white, the pinned and broken dimmer
    for (const u of g.units) {
      if (u.side !== me || !u.alive) continue;
      const sel = app.selected.has(u.uid);
      ctx.globalAlpha = u.state === 'broken' ? 0.5 : u.state === 'pinned' ? 0.75 : 1;
      ctx.fillStyle = SIDE[me]; ctx.strokeStyle = sel ? '#ffffff' : '#10130b'; ctx.lineWidth = (sel ? 1.8 : 1) * dpr;
      mark(u.x * s, u.y * s, u.kind === 'tank', (sel ? 3.2 : 2.6) * dpr); ctx.fill(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // deploying: the zone the player may use
    if (app.deploying) { const z = g.zone(me); ctx.strokeStyle = AMBER; ctx.lineWidth = 1.4 * dpr; ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.strokeRect(z[0] * s, z[1] * s, (z[2] - z[0]) * s, (z[3] - z[1]) * s); ctx.setLineDash([]); }
    // what the main view shows
    const vw = app.viewW / app.cam.zoom, vh = app.viewH / app.cam.zoom;
    const x0 = clamp((app.cam.x - vw / 2) * s, 0, px), y0 = clamp((app.cam.y - vh / 2) * s, 0, px), x1 = clamp((app.cam.x + vw / 2) * s, 0, px), y1 = clamp((app.cam.y + vh / 2) * s, 0, px);
    ctx.strokeStyle = 'rgba(20,23,15,0.85)'; ctx.lineWidth = 3 * dpr; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.4 * dpr; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    void t;
  }
}
