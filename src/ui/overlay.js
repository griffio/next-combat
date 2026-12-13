// The tactical markings drawn over the world on a 2D canvas: flags and their capture rings, unit labels and far-zoom
// counters, selection, order paths, last-known enemy markers, artillery reticles, the sight ruler, landmark names.
import { unitObserver, POSTURE_NAME } from '../sim/sight.js';
import { STANCE_H } from '../sim/data.js';
import { worldProjection } from './camera.js';
import { groundInfo } from './terrain-info.js';
import { F } from '../world/terrain.js';
import { RULES, UNITS, VEHICLES, isVehicle, OK, W } from '../sim/data.js';
import { sightLine } from './viewshed.js';
import { artilleryAim } from '../sim/combat.js';
import { ambushWaiting } from '../sim/fire-control.js';
import { mortarAim } from '../sim/mortar.js';
import { smokeThrowPlan } from '../sim/smoke.js';
import { incomingFire } from '../sim/incoming-fire.js';
import { formationInfo } from './formation-info.js';
import { SPECIAL, knownMine, specialPlan } from '../sim/specialists.js';
import { mineCheck } from '../sim/mines.js';
import { grenadeVolleyPlan } from '../sim/vehicles.js';
import { loadCheck, loadApproachCheck } from '../sim/transport.js';
import { handFlareAim } from './flare-aim.js';
import { wadiPosts, wadiPostAt } from './deployment-preview.js';
import { wadiPowerPhase } from '../sim/wadi-power.js';

const COL = ['#6fb1e6', '#e8705a'], AMBER = '#e6b455', INK = '#e9e6d6';
const STATE_COL = { steady: '#9fc77a', shaken: AMBER, pinned: '#e8705a', broken: '#ff4d3a' };
const KIND = Object.fromEntries(Object.entries(UNITS).map(([k, u]) => [k, u.letter]));

function drawMast(ctx, mast, sun, X, Y, zoom) {
  const x = X(mast.x), y = Y(mast.y);
  const shadowX = X(mast.x - sun[0] * mast.height / sun[2]);
  const shadowY = Y(mast.y - sun[1] * mast.height / sun[2]);
  const base = Math.max(2.5, zoom * 2.5);
  ctx.save();
  ctx.strokeStyle = 'rgba(21,27,17,0.42)';
  ctx.lineWidth = base * 0.46;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(shadowX, shadowY); ctx.stroke();
  ctx.fillStyle = '#aaa28b';
  ctx.strokeStyle = '#33372c';
  ctx.lineWidth = Math.max(1, zoom * 0.45);
  ctx.beginPath(); ctx.moveTo(x, y - base); ctx.lineTo(x + base, y + base * 0.7); ctx.lineTo(x - base, y + base * 0.7); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y - base); ctx.lineTo(x, y + base * 0.2);
  ctx.moveTo(x - base, y + base * 0.7); ctx.lineTo(x, y + base * 0.2); ctx.lineTo(x + base, y + base * 0.7);
  ctx.stroke();
  ctx.fillStyle = '#b44d3b';
  ctx.beginPath(); ctx.arc(x, y + base * 0.2, Math.max(1.2, zoom * 0.52), 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawCrossingDetails(ctx, map, X, Y, zoom) {
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.beginPath();
  map.railway.forEach(([x, y], i) => {
    if (i) ctx.lineTo(X(x), Y(y));
    else ctx.moveTo(X(x), Y(y));
  });
  ctx.strokeStyle = '#554b3d';
  ctx.lineWidth = Math.max(1.5, 2.8 * zoom);
  if (zoom >= 1) ctx.setLineDash([0.65 * zoom, 1.75 * zoom]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#393c39'; ctx.lineWidth = Math.max(1, 1.7 * zoom); ctx.stroke();
  ctx.strokeStyle = '#8d8b7a'; ctx.lineWidth = Math.max(0.5, 1.1 * zoom); ctx.stroke();
  if (zoom >= 1) {
    ctx.strokeStyle = '#474944'; ctx.lineWidth = 0.72 * zoom; ctx.stroke();
  }
  for (const { x0, x1, y, width, foot } of map.bridges) {
    if (!foot) continue; // Mill Bridge's deck and lattice are drawn with the terrain.
    if (zoom >= 0.85) {
      ctx.strokeStyle = 'rgba(74,53,36,0.58)'; ctx.lineWidth = (width - 1.3) * zoom;
      ctx.setLineDash([0.26 * zoom, 1.25 * zoom]);
      ctx.beginPath(); ctx.moveTo(X(x0), Y(y)); ctx.lineTo(X(x1), Y(y)); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#74604b';
    ctx.lineWidth = Math.max(1.15, 0.45 * zoom);
    ctx.beginPath();
    for (const edge of [y - width / 2 + 0.35, y + width / 2 - 0.35]) {
      ctx.moveTo(X(x0), Y(edge)); ctx.lineTo(X(x1), Y(edge));
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawTramways(ctx, routes, X, Y, zoom) {
  ctx.save();
  ctx.lineWidth = Math.max(0.65, zoom * 0.38);
  for (const { pts, siding } of routes) {
    ctx.strokeStyle = siding ? '#705d4a' : '#565958';
    ctx.beginPath();
    for (const offset of [-1.02, 1.02]) pts.forEach(([x, y], i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
      const px = X(x - offset * dy / d), py = Y(y + offset * dx / d);
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.stroke();
    if (zoom >= 2) {
      ctx.save();
      ctx.strokeStyle = '#b0a997'; ctx.lineWidth = zoom * 0.13; ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawWashlines(ctx, lines, X, Y, zoom) {
  if (zoom < 1.45) return;
  for (const [[ax, ay], [bx, by]] of lines) {
    const dx = X(bx) - X(ax), dy = Y(by) - Y(ay), length = Math.hypot(dx, dy);
    ctx.save();
    ctx.translate(X(ax), Y(ay)); ctx.rotate(Math.atan2(dy, dx));
    ctx.lineWidth = Math.max(0.8, zoom * 0.09); ctx.strokeStyle = '#7b705b';
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length, 0); ctx.stroke();
    for (const [along, width, depth, colour] of [[0.19, 2.9, 1.35, '#c9bea3'], [0.43, 3.1, 1.7, '#a5afaa'], [0.66, 3.6, 1.2, '#d7cdb7']]) {
      ctx.fillStyle = 'rgba(32,34,27,0.31)';
      ctx.fillRect(along * length + zoom * 0.4, zoom * 0.42, width * zoom, depth * zoom);
      ctx.fillStyle = colour;
      ctx.fillRect(along * length, 0, width * zoom, depth * zoom);
    }
    ctx.restore();
  }
}

export class Overlay {
  constructor(canvas) { this.c = canvas; this.ctx = canvas.getContext('2d'); this.w = 0; this.h = 0; this.dpr = 1; }
  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = dpr;
    const width = Math.round(w * dpr), height = Math.round(h * dpr);
    if (this.c.width !== width || this.c.height !== height) {
      this.c.width = width; this.c.height = height; this.facingHandle = null;
    }
  }
  clear() {
    this.facingHandle = null;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.c.width, this.c.height);
  }

  draw(app) {
    const g = app.game, ctx = this.ctx, cam = app.cam, z = cam.zoom, k = app.k, me = app.side;
    const sh = app.gfx && app.gfx.shake ? app.gfx.shake : { x: 0, y: 0 };
    const { X, Y } = worldProjection({ ...cam, x: cam.x + sh.x, y: cam.y + sh.y }, this.w, this.h, app.viewSign);
    this.clear(); ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const far = z < 3.2, t = g.t;
    const ux = (u) => u.px + (u.x - u.px) * k, uy = (u) => u.py + (u.y - u.py) * k;

    if (app.screen === 'battle' && app.tactics) this.drawTerrain(app, X, Y, z);
    if (g.map.mast && app.gfx?.sky) drawMast(ctx, g.map.mast, app.gfx.sky.sun, X, Y, z);
    if (g.map.railway) drawCrossingDetails(ctx, g.map, X, Y, z);
    if (g.map.tramways && (app.terrainDetail === false || !g.map.scenery?.courtTones)) drawTramways(ctx, g.map.tramways, X, Y, z);
    if (g.map.washlines) drawWashlines(ctx, g.map.washlines, X, Y, z);
    if (app.lanesOn && app.lanes) this.drawFireLanes(app, X, Y);

    if (app.deploying && g.wave) this.drawWadiPosts(app, X, Y, z);
    else this.drawPositions(app, X, Y, z);
    if (app.screen === 'battle') this.drawMines(app, X, Y);

    // landmark names, while the view is wide enough for them to help
    if (z < 9) {
      ctx.font = '600 11px "Avenir Next Condensed", "Arial Narrow", sans-serif'; ctx.fillStyle = 'rgba(233,230,214,0.55)'; ctx.strokeStyle = 'rgba(15,18,10,0.6)'; ctx.lineWidth = 3;
      for (const l of g.map.landmarks) { if (l.kind === 'flag') continue; const s = l.name.toUpperCase(); ctx.strokeText(s, X(l.x), Y(l.y) - 14); ctx.fillText(s, X(l.x), Y(l.y) - 14); }
    }

    for (const p of app.contactAlerts ? app.contactAlerts.active(app.time) : []) {
      const age = app.time - p.time, x = X(p.x), y = Y(p.y);
      ctx.strokeStyle = p.colour || AMBER; ctx.lineWidth = 2; ctx.globalAlpha = 1 - age / 5;
      ctx.beginPath(); ctx.arc(x, y, 14 + (age % 1.2) * 18, 0, Math.PI * 2); ctx.stroke();
      if (p.type === 'ambush') {
        ctx.font = '700 11px sans-serif'; ctx.fillStyle = p.colour; ctx.lineWidth = 3; ctx.strokeStyle = '#10170f';
        const text = `${p.id} ${p.forced ? 'AMBUSH DISRUPTED' : 'AMBUSH SPRUNG'}`;
        ctx.strokeText(text, x, y - 38); ctx.fillText(text, x, y - 38);
      }
    }
    ctx.globalAlpha = 1;

    // flags
    for (const f of g.flags) {
      const x = X(f.x), y = Y(f.y), r = Math.max(10, f.r * z), c = COL[f.owner] ?? INK;
      ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5; ctx.strokeStyle = c; ctx.globalAlpha = 0.8;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]);
      if (f.capBy >= 0 && f.prog > 0) { ctx.strokeStyle = COL[f.capBy]; ctx.lineWidth = 4; ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r, -1.5708, -1.5708 + f.prog * 6.2832); ctx.stroke(); }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#1a1d12'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x, y - 20); ctx.stroke();
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x + 1, y - 20); ctx.lineTo(x + 17, y - 15 + Math.sin(app.time * 3 + f.x) * 1.5); ctx.lineTo(x + 1, y - 9); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.font = '700 12px sans-serif'; ctx.fillStyle = INK; ctx.strokeStyle = 'rgba(15,18,10,0.8)'; ctx.lineWidth = 3;
      ctx.strokeText(f.name.toUpperCase(), x, y + 16); ctx.fillText(f.name.toUpperCase(), x, y + 16);
    }

    if (!g.over && me === g.defender && wadiPowerPhase(g.wadiPower, g.t) === 'off') {
      const site = g.map.powerSite, x = X(site.x), y = Y(site.y);
      const r = Math.max(9, g.wadiPower.rules.repairRadius * z);
      ctx.save(); ctx.setLineDash([4, 4]); ctx.lineWidth = 1.75; ctx.strokeStyle = AMBER;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.stroke(); ctx.restore();
      this.aimLabel([site.name], x, y - r - 23, AMBER);
    }

    // Fire missions: where each is aimed, and a circle for how far off its shells are likely to fall just now
    // (the aiming error it still carries, plus the shells' own scatter). While one is being aimed, the same for the
    // place under the pointer: whether one of ours can see it decides how wide the first shells will fall.
    const A = RULES.arty, STATE = { ranging: 'RANGING', blind: 'UNOBSERVED', ffe: 'FIRE FOR EFFECT' };
    const reticle = (x, y, sigma, disp, label, col, solid, alpha) => {
      const r = Math.max(8, (sigma + disp) * 1.6 * z);
      ctx.globalAlpha = alpha; ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash(solid ? [] : [4, 5]);
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x - 9, y); ctx.lineTo(x + 9, y); ctx.moveTo(x, y - 9); ctx.lineTo(x, y + 9); ctx.stroke();
      ctx.font = '700 12px sans-serif'; ctx.fillStyle = col; ctx.fillText(label, x, y - r - 9);
      ctx.globalAlpha = 1;
    };
    for (const m of g.missions) if (m.side === me || app.reveal)
      reticle(X(m.x), Y(m.y), m.sigma, A.disp, `${STATE[m.state]} ±${Math.round(m.sigma)} m` + (m.land > t ? ` · ${Math.ceil(m.land - t)} s` : ''), m.state === 'ffe' ? '#e8705a' : AMBER, m.state === 'ffe', 0.9);
    const aimed = app.cursor ? app.s2w(app.cursor.x, app.cursor.y) : null;
    const target = app.deploying ? null : app.hud?.actionMenu?.target;
    const menuKind = app.hud?.actionMenu?.kind;
    const smokeAim = app.armed === 'smoke' ? aimed : menuKind === 'smoke' ? target : null;
    if (smokeAim) this.drawSmokePreview(app, X, Y, z, smokeAim);
    if (app.armed === 'illumination') this.drawFlarePreview(app, X, Y, z, 'illumination', aimed);
    else if (app.armed === 'flare' || menuKind === 'flare') this.drawFlarePreview(app, X, Y, z, 'flare', app.armed ? aimed : target);
    const heAim = app.armed === 'fire' ? aimed : menuKind === 'fire' ? target : null;
    for (const uid of app.selected) {
      const u = g.units[uid];
      if (u?.kind !== 'humvee' || !u.alive) continue;
      const aim = smokeAim || heAim;
      if (aim) {
        const p = grenadeVolleyPlan(g, u, smokeAim ? 'smoke' : 'he', ...aim);
        const label = p.ok ? `${u.id} · ${smokeAim ? 'SMOKE' : 'HE'} ×${p.rounds}` : p.why.toUpperCase();
        reticle(X(aim[0]), Y(aim[1]), p.scatter || 0, smokeAim && p.ok ? W.mk19Smoke.smoke.r * 0.62 : 0, label, p.ok ? AMBER : '#e8705a', false, 0.9);
      } else if (u.volley) {
        reticle(X(u.volley.x), Y(u.volley.y), 2, 0, `${u.id} · ${u.volley.kind === 'he' ? 'HE' : 'SMOKE'}`, AMBER, true, 0.9);
      }
    }
    const preview = (p) => p.registered ? 'REGISTERED' : p.see === 'blind' ? 'UNOBSERVED' : p.see === 'direct' ? 'CREW SEES IT' : 'OBSERVED';
    if (app.armed === 'arty' && aimed) { const p = artilleryAim(g, me, aimed[0], aimed[1]); reticle(app.cursor.x, app.cursor.y, p.sigma, A.disp, `FIRE MISSION · ${preview(p)} ±${Math.round(p.sigma)} m`, AMBER, false, 0.75); }
    const mortarTarget = smokeAim || heAim;
    if (mortarTarget) for (const uid of app.selected) {
      const u = g.units[uid]; if (!u || !u.alive || u.kind !== 'mortar') continue;
      const [x, y] = mortarTarget, p = mortarAim(g, u, x, y);
      reticle(X(x), Y(y), p.sigma, RULES.mortar.disp[0] + RULES.mortar.disp[1] * p.d, p.inRange ? `${u.id} · ${preview(p)} ±${Math.round(p.sigma)} m` : `${u.id} · OUT OF RANGE`, p.inRange ? AMBER : '#e8705a', false, 0.75);
    }

    // our mortar's fire mission: where it is aimed, and how far off the rounds are likely to fall just now
    for (const u of g.units) {
      const ms = u.mission; if (!ms || (u.side !== me && !app.reveal)) continue;
      const x = X(ms.x), y = Y(ms.y), r = Math.max(8, (ms.sigma + RULES.mortar.disp[0] + RULES.mortar.disp[1] * Math.hypot(ms.x - u.x, ms.y - u.y)) * 1.6 * z), col = ms.state === 'ffe' ? '#e8705a' : AMBER;
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash(ms.state === 'ffe' ? [] : [4, 5]); ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x - 7, y - 7); ctx.lineTo(x + 7, y + 7); ctx.moveTo(x + 7, y - 7); ctx.lineTo(x - 7, y + 7); ctx.stroke();
      ctx.font = '700 11px sans-serif'; ctx.fillStyle = col;
      ctx.fillText(`${u.id} ${ms.kind === 'smoke' ? 'SMOKE ' : ''}${ms.state === 'ffe' ? 'FIRE FOR EFFECT' : ms.state === 'blind' ? 'UNOBSERVED' : 'RANGING'} ±${Math.round(ms.sigma)} m`, x, y - r - 9);
      ctx.globalAlpha = 1;
    }

    // A glimpse identifies an area. Only a confirmed sighting gets an enemy marker.
    const rough = app.reveal ? [] : g.roughContacts(me);
    const roughUnits = rough.length ? new Set(rough.map(c => c.uid)) : null;
    if (rough.length) {
      ctx.save();
      ctx.font = '700 10px sans-serif'; ctx.strokeStyle = AMBER; ctx.fillStyle = AMBER; ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 5]);
      const r = Math.max(15, RULES.spot.roughGrid * Math.SQRT1_2 * z);
      const cells = new Set();
      for (const c of rough) {
        const cell = c.x + ',' + c.y;
        if (cells.has(cell)) continue;
        cells.add(cell);
        const x = X(c.x), y = Y(c.y);
        if (x + r < 0 || x - r > this.w || y + r < 0 || y - r > this.h) continue;
        ctx.globalAlpha = 0.8 - (t - c.t) / RULES.spot.roughLife * 0.45;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillText('UNCONFIRMED', x, y + Math.min(r + 9, 24));
      }
      ctx.restore();
    }
    // where enemy units were last seen
    ctx.font = '700 11px sans-serif';
    for (const u of g.units) {
      if (u.side === me || !u.alive || app.reveal || u.visT > t || !u.lastSeen || t - u.lastSeen.t > RULES.spot.lastSeen || roughUnits?.has(u.uid)) continue;
      const a = 1 - (t - u.lastSeen.t) / RULES.spot.lastSeen, x = X(u.lastSeen.x), y = Y(u.lastSeen.y);
      ctx.globalAlpha = 0.25 + 0.6 * a; ctx.strokeStyle = COL[1]; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y - 9); ctx.lineTo(x + 9, y); ctx.lineTo(x, y + 9); ctx.lineTo(x - 9, y); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = COL[1]; ctx.fillText('?', x, y + 0.5); ctx.globalAlpha = 1;
    }

    // units
    const handleUnit = app.facingHandleUnit?.();
    const turn = app.turnDrag?.u === handleUnit ? app.turnDrag : null;
    for (const u of g.units) {
      const own = u.side === me, seen = own || app.reveal || u.visT > t;
      if (!u.alive || !seen || u.carrierUid != null) continue;
      const x = X(ux(u)), y = Y(uy(u)), sel = app.selected.has(u.uid), c = COL[u.side];
      if (sel) {
        const hasHandle = u === handleUnit;
        this.orderMarks(app, u, X, Y, x, y, hasHandle ? turn : null, hasHandle);      // (the rings under its men are drawn with the men: gpu/scene.js)
        this.drawIncomingFire(app, u, x, y);
        const gun = u.kind === 'mortar' ? W.mortar : u.kind === 'humvee' ? W.mk19 : null;
        if (gun && (app.armed === 'fire' || app.armed === 'smoke')) {
          ctx.strokeStyle = 'rgba(230,180,85,0.75)'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 6]);
          for (const R of [gun.min, gun.range]) { ctx.beginPath(); ctx.arc(x, y, R * z, 0, 6.2832); ctx.stroke(); }
          ctx.setLineDash([]);
        }
      }
      if (far) {
        ctx.fillStyle = c; ctx.strokeStyle = sel ? '#fff' : STATE_COL[u.state] || '#1a1d12'; ctx.lineWidth = sel ? 2.5 : 2;
        ctx.beginPath(); ctx.roundRect(x - 13, y - 9, 26, 18, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#10130b'; ctx.font = '700 11px sans-serif'; ctx.fillText(own ? u.id : KIND[u.kind], x, y + 0.5);
      } else if (own) {
        const ly = y - Math.max(16, (VEHICLES[u.kind] ? VEHICLES[u.kind].hullLength / 2 : 2.6) * z) - 4;
        const txt = u.state === 'steady' ? u.id : `${u.id} ${u.state.toUpperCase()}`;
        ctx.font = '700 11px sans-serif'; const w = ctx.measureText(txt).width + 10;
        ctx.fillStyle = 'rgba(20,23,15,0.78)'; ctx.beginPath(); ctx.roundRect(x - w / 2, ly - 8, w, 16, 3); ctx.fill();
        ctx.fillStyle = STATE_COL[u.state] || INK; if (u.state === 'steady') ctx.fillStyle = COL[0];
        ctx.fillText(txt, x, ly + 0.5);
        if (u.suppAvg > 8) { ctx.fillStyle = '#e8705a'; ctx.fillRect(x - w / 2, ly + 9, w * Math.min(1, u.suppAvg / 100), 2.5); }
      }
    }
    if (app.armed === 'load') {
      const selected = g.units[app.selected.values().next().value];
      if (selected?.kind === 'apc') {
        ctx.strokeStyle = '#9fc77a'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
        for (const u of g.units) if (u.side === me && u.kind === 'rifle' && loadCheck(g, selected, u).ok) {
          ctx.beginPath(); ctx.arc(X(u.x), Y(u.y), Math.max(17, 4 * z), 0, Math.PI * 2); ctx.stroke();
        }
        ctx.setLineDash([]);
      } else if (selected?.kind === 'rifle') {
        ctx.strokeStyle = '#9fc77a'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
        for (const u of g.units) if (u.side === me && u.kind === 'apc' && loadApproachCheck(g, u, selected).ok) {
          ctx.beginPath(); ctx.arc(X(u.x), Y(u.y), Math.max(17, 7 * z), 0, Math.PI * 2); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }

    for (const u of g.units) {
      if (u.side !== me || !u.special) continue;
      const { type, x, y, until } = u.special;
      const progress = Math.max(0, Math.min(1, 1 - (until - t) / SPECIAL[type].time));
      ctx.strokeStyle = AMBER; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(X(x), Y(y), Math.max(9, 3 * z), -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2); ctx.stroke();
    }
    this.drawPreview(app, X, Y, z);
    const special = menuKind || app.armed, specialTarget = target || aimed;
    if (specialTarget && Object.hasOwn(SPECIAL, special)) this.drawSpecialPreview(app, X, Y, z, specialTarget, special);
    if (target) {
      const x = X(target[0]), y = Y(target[1]);
      ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.moveTo(x - 14, y); ctx.lineTo(x - 5, y);
      ctx.moveTo(x + 5, y); ctx.lineTo(x + 14, y);
      ctx.moveTo(x, y - 14); ctx.lineTo(x, y - 5);
      ctx.moveTo(x, y + 5); ctx.lineTo(x, y + 14);
      ctx.strokeStyle = '#171b11'; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = AMBER; ctx.lineWidth = 1.7; ctx.stroke();
    }
    if (app.deploying) this.drawDeploy(app, X, Y, z);

    // the sight ruler: from the selected unit to the pointer, green as far as it runs clear, red beyond
    if (app.losTool && app.cursor && app.selected.size === 1 && !(app.deploying && app.dragUnit)) {
      const u = g.units[[...app.selected][0]];
      if (u && u.alive) {
        const [wx, wy] = app.s2w(app.cursor.x, app.cursor.y);
        const observer = unitObserver(g.T, u);
        if (!observer) return;
        const tanks = g.vehicles.filter(v => v.side === me || app.reveal || v.visT > t);
        const L = sightLine(g.T, observer.x, observer.y, observer.eyeH, wx, wy, observer.ignore, STANCE_H[app.sightTarget ?? 0], tanks, u);
        const x0 = X(observer.x), y0 = Y(observer.y), x1 = app.cursor.x, y1 = app.cursor.y, kb = L.blockD > 0 ? Math.min(1, L.blockD / L.d) : 1;
        ctx.lineWidth = 2; ctx.strokeStyle = L.state === 'concealed' || L.state === 'partial' ? AMBER : '#9fc77a'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + (x1 - x0) * kb, y0 + (y1 - y0) * kb); ctx.stroke();
        if (kb < 1) { ctx.strokeStyle = '#e8705a'; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(x0 + (x1 - x0) * kb, y0 + (y1 - y0) * kb); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]); }
        const obstruction = L.tankCover ? ' · vehicle hull' : '';
        const txt = `${Math.round(L.d)} m · ${L.state}${obstruction} · ${Math.round(L.frac * 100)}% body exposed · ${observer.label} → ${POSTURE_NAME[app.sightTarget ?? 0]}`; ctx.font = '700 12px sans-serif'; const w = ctx.measureText(txt).width + 12;
        ctx.fillStyle = 'rgba(20,23,15,0.85)'; ctx.beginPath(); ctx.roundRect(x1 - w / 2, y1 - 30, w, 18, 3); ctx.fill();
        ctx.fillStyle = L.state === 'clear' ? '#9fc77a' : L.state === 'blocked' ? '#e8705a' : AMBER; ctx.fillText(txt, x1, y1 - 21);
      }
    }
    if (handleUnit) {
      const u = handleUnit, facing = turn?.angle ?? u.heldFacing ?? (isVehicle(u.kind) ? u.dir : u.facing);
      const range = ambushWaiting(u) ? turn?.range ?? u.ambushRange : null;
      this.facingArrow(app, X(ux(u)), Y(uy(u)), facing, !!turn, u, range);
    }
  }

  drawMines(app, X, Y) {
    const ctx = this.ctx;
    for (const mine of app.game.mines) {
      if (!knownMine(mine, app.side)) continue;
      const x = X(mine.x), y = Y(mine.y);
      const colour = mine.side === app.side ? AMBER : '#e8705a';
      ctx.fillStyle = '#171b11'; ctx.strokeStyle = colour; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(x - 11, y - 7, 22, 14, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = colour; ctx.font = '700 9px sans-serif'; ctx.fillText(mine.kind.toUpperCase(), x, y + .5);
    }
  }

  drawSpecialPreview(app, X, Y, zoom, [x, y], kind) {
    const g = app.game, spec = SPECIAL[kind], ctx = this.ctx;
    const plans = [...app.selected].map(uid => g.units[uid]).filter(u => u?.alive && u.kind === spec.kind)
      .map(u => ({ u, plan: specialPlan(g, u, kind, x, y) }));
    const chosen = plans.find(({ plan }) => plan.ok) || plans[0];
    if (!chosen) return;
    const { u, plan } = chosen, origin = plan.operator || u;
    const tx = X(plan.x ?? x), ty = Y(plan.y ?? y), colour = plan.ok ? '#9fc77a' : '#e8705a';
    ctx.save(); ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = colour;
    ctx.beginPath(); ctx.arc(X(origin.x), Y(origin.y), spec.range * zoom, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    if (plan.building) {
      const b = plan.building, w = b.w * zoom, h = b.h * zoom;
      ctx.save(); ctx.translate(X(b.x), Y(b.y)); ctx.rotate(b.rot);
      ctx.strokeRect(-w / 2, -h / 2, w, h); ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(tx, ty, Math.max(9, (spec.radius || 5) * zoom), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.font = '700 11px sans-serif'; ctx.fillStyle = colour; ctx.strokeStyle = '#171b11'; ctx.lineWidth = 4;
    const text = plan.ok ? spec.label : plan.why;
    ctx.strokeText(text, tx, ty - 14); ctx.fillText(text, tx, ty - 14); ctx.restore();
  }

  drawIncomingFire(app, u, x, y) {
    if (app.deploying || u.side !== app.side || !u.alive) return;
    const incoming = incomingFire(u, app.game.t); if (!incoming.sectors.length) return;
    const ctx = this.ctx, radius = Math.max(32, Math.min(60, app.cam.zoom * 6));
    const colour = incoming.crossfire || incoming.flanked ? '#e8705a' : AMBER;
    ctx.save(); ctx.setLineDash([]); ctx.strokeStyle = colour; ctx.lineWidth = 3;
    for (const s of incoming.sectors) {
      const angle = s.angle + (app.viewSign === -1 ? Math.PI : 0);
      ctx.globalAlpha = Math.min(1, .25 + s.pressure / 45);
      ctx.beginPath(); ctx.arc(x, y, radius, angle - .3, angle + .3); ctx.stroke();
      // Short inward chevrons give a coarse bearing, with no ray pointing at an actual attacker.
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle - .12) * (radius + 7), y + Math.sin(angle - .12) * (radius + 7));
      ctx.lineTo(x + Math.cos(angle) * (radius - 3), y + Math.sin(angle) * (radius - 3));
      ctx.lineTo(x + Math.cos(angle + .12) * (radius + 7), y + Math.sin(angle + .12) * (radius + 7)); ctx.stroke();
    }
    const text = `${incoming.crossfire ? 'CROSSFIRE' : incoming.flanked ? 'FLANK FIRE' : 'RECENT FIRE'} · ${incoming.bearings}`;
    ctx.globalAlpha = 1; ctx.font = '700 10px sans-serif'; ctx.fillStyle = colour; ctx.strokeStyle = '#10170f'; ctx.lineWidth = 3;
    ctx.strokeText(text, x, y + radius + 13); ctx.fillText(text, x, y + radius + 13); ctx.restore();
  }

  aimLabel(lines, x, y, colour) {
    const ctx = this.ctx;
    ctx.font = '600 11px sans-serif';
    const w = Math.max(...lines.map(text => ctx.measureText(text).width)) + 12, h = lines.length * 15 + 6;
    x = Math.max(w / 2 + 4, Math.min(this.w - w / 2 - 4, x)); y = Math.max(48, Math.min(this.h - h, y));
    ctx.fillStyle = 'rgba(20,23,15,.92)'; ctx.beginPath(); ctx.roundRect(x - w / 2, y, w, h, 3); ctx.fill();
    ctx.fillStyle = colour; lines.forEach((text, i) => ctx.fillText(text, x, y + 10 + i * 15));
  }

  drawSmokePreview(app, X, Y, z, aim) {
    const ctx = this.ctx, g = app.game;
    if (aim[0] < 0 || aim[1] < 0 || aim[0] > g.map.w || aim[1] > g.map.h) return;
    ctx.save(); ctx.globalAlpha = 1; let row = 0;
    for (const uid of app.selected) {
      const u = g.units[uid];
      if (!u || !u.alive || u.side !== app.side || !['rifle', 'commando'].includes(u.kind)) continue;
      const p = smokeThrowPlan(g, u, aim[0], aim[1]);
      if (!p.ok) { this.aimLabel([`${u.id}: ${p.why}`], X(u.x), Y(u.y) - 42 - row++ * 22, '#e8705a'); continue; }
      const x = X(p.x), y = Y(p.y), col = p.clipped ? AMBER : '#e9e6d6';
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(X(p.m.x), Y(p.m.y)); ctx.lineTo(x, y); ctx.stroke();
      if (p.clipped) {
        ctx.strokeStyle = AMBER; ctx.globalAlpha = .5;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(X(aim[0]), Y(aim[1])); ctx.stroke(); ctx.globalAlpha = 1;
      }
      // Inner dotted ring: landing scatter. Outer dashed ring: eventual cloud, including initial wind drift.
      ctx.strokeStyle = col; ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.arc(x, y, Math.max(3, 1.6 * p.scatter * z), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(233,230,214,.08)'; ctx.strokeStyle = '#e9e6d6'; ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.arc(X(p.fullX), Y(p.fullY), p.radius * z, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]); ctx.strokeStyle = col;
      ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke();
      this.aimLabel([`${u.id}${p.clipped ? ` · SHORT ${Math.round(p.shortfall)} m` : ''} · scatter ~${Math.ceil(1.6 * p.scatter)} m`,
        `${p.radius} m cloud radius · full size ~${Math.ceil(p.readyIn)} s`], x, y - p.radius * z - 42 - row++ * 38, col);
    }
    ctx.restore();
  }

  drawFlarePreview({ game: g, side, selected }, X, Y, z, type, target) {
    const spec = g.lighting?.flares?.[type];
    if (!spec) return;
    const ctx = this.ctx, [wx, wy] = target ?? [];
    const hand = type === 'flare';
    const { unit, aim } = hand ? handFlareAim(g, side, selected, wx, wy)
      : { unit: null, aim: target ? g.plan(side, null, { type, x: wx, y: wy }) : null };
    const origin = hand ? aim.m : g.flags[0];
    const ring = (x, y, radius, dash, fill = null) => {
      ctx.setLineDash(dash); ctx.beginPath(); ctx.arc(X(x), Y(y), radius * z, 0, Math.PI * 2);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      ctx.stroke();
    };
    ctx.save();
    if (origin) {
      ctx.strokeStyle = 'rgba(255,215,146,.55)'; ctx.lineWidth = 1.25;
      ring(origin.x, origin.y, spec.range, [6, 6]);
      if (!hand) ring(origin.x, origin.y, spec.minRange, [6, 6]);
    }
    if (target && aim.ok) {
      const x = X(aim.x), y = Y(aim.y);
      if (hand) {
        ctx.strokeStyle = aim.clipped ? AMBER : '#ffdd99';
        ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(X(origin.x), Y(origin.y)); ctx.lineTo(x, y); ctx.stroke();
        if (aim.clipped) {
          ctx.globalAlpha = .55;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(X(wx), Y(wy)); ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ring(aim.x, aim.y, aim.scatter, [2, 4]);
      }
      ctx.strokeStyle = '#ffdd99';
      ring(aim.x, aim.y, aim.radius, [7, 5], 'rgba(255,204,113,.10)');
      ctx.setLineDash([]); ctx.beginPath();
      ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6); ctx.stroke();
      const label = hand ? `${unit.id} · HAND FLARE${aim.clipped ? ` · SHORT ${Math.round(aim.shortfall)} m` : ''}` : 'FLARE';
      const details = `${aim.radius} m light radius${hand ? ` · ±${aim.scatter} m scatter` : ''} · ${aim.readyIn} s delay`;
      this.aimLabel([label, details], x, y - aim.radius * z - 40, '#ffdd99');
    } else if (target) {
      const x = X(wx), y = Y(wy);
      ctx.strokeStyle = '#e8705a'; ctx.setLineDash([]); ctx.beginPath();
      ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x - 5, y + 5); ctx.lineTo(x + 5, y - 5); ctx.stroke();
      this.aimLabel([aim.why], x, y - 32, '#e8705a');
    }
    ctx.restore();
  }

  drawWadiPosts(app, X, Y, z) {
    const { game: g, side, cursor, dragUnit, deploymentPost } = app;
    const ctx = this.ctx, posts = wadiPosts(g.map, g.buildings);
    const team = dragUnit?.u ?? (app.selected.size === 1 ? g.units[app.selected.values().next().value] : null);
    const underPointer = dragUnit ? [dragUnit.x, dragUnit.y] : cursor ? app.s2w(cursor.x, cursor.y) : null;
    const nearby = underPointer ? wadiPostAt(posts, ...underPointer, 16 / z) : null;
    const own = team ? g.map.positions[team.position] ?? g.buildings[team.bld] : null;
    const focus = nearby ?? deploymentPost ?? own;
    ctx.save();
    let label = null;
    for (const post of posts) {
      const building = post === g.buildings[post.id];
      const used = g.men.filter(m => m.side === side && m.state === OK &&
        (building ? m.unit.bld : m.unit.position) === post.id);
      const ready = team && g.deployCheck(side, team.id, post.x, post.y).ok;
      const x = X(post.x), y = Y(post.y);
      const colour = ready ? '#efc979' : used.length ? '#6fb1e6' : '#a7a89a';
      ctx.strokeStyle = colour;
      ctx.lineWidth = post === focus ? 2 : 1.35;
      ctx.beginPath();
      if (post.kind === 'wall') {
        const [ax, ay] = post.slots[0], [bx, by] = post.slots.at(-1);
        const r = Math.max(2.5, z * 0.85);
        ctx.moveTo(X(ax), Y(ay)); ctx.lineTo(X(bx), Y(by));
        ctx.moveTo(X(ax) + r, Y(ay)); ctx.arc(X(ax), Y(ay), r, 0, 2 * Math.PI);
        ctx.moveTo(X(bx) + r, Y(by)); ctx.arc(X(bx), Y(by), r, 0, 2 * Math.PI);
      } else ctx.arc(x, y, Math.max(9, z * (building ? 4 : 3.6)), 0, 2 * Math.PI);
      ctx.stroke();
      if (post === focus && !dragUnit) label = [post, building, used.length, colour];
    }
    if (label) {
      const [post, building, used, colour] = label;
      const count = `${post.capacity - used} of ${post.capacity} places free`;
      const height = post.kind === 'tower' ? ' · Elevated view' : post.kind === 'wall' ? ' · Parapet cover' : building ? ' · Building cover' : '';
      this.aimLabel([post.name, count + height], X(post.x), Y(post.y) - 46, colour);
    }
    ctx.restore();
  }

  drawPositions(app, X, Y, z) {
    const ctx = this.ctx, g = app.game;
    ctx.save();
    for (const p of g.map.positions || []) {
      const own = g.units.filter(u => u.side === app.side && u.alive && !u.path && !u.fleeing && u.position === p.id);
      const used = own.reduce((sum, u) => sum + u.men.filter(m => m.state === OK).length, 0);
      // Position shapes are public map features; occupancy only reports our own troops.
      ctx.strokeStyle = used ? '#6fb1e6' : '#d5bd8b'; ctx.lineWidth = Math.max(1.5, z * 0.5);
      if (p.kind === 'foxholes') { ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), Math.max(4, 2.8 * z), 0, Math.PI * 2); ctx.stroke(); }
      for (let i = 1; p.kind !== 'foxholes' && i < p.slots.length; i++) {
        const a = p.slots[i - 1], b = p.slots[i];
        ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke();
      }
      for (const s of p.slots) { ctx.beginPath(); ctx.arc(X(s[0]), Y(s[1]), Math.max(2, z), 0, Math.PI * 2); ctx.stroke(); }
      if ((app.deploying && g.sides[app.side].role === 'defend') || own.some(u => app.selected.has(u.uid))) {
        const text = `${p.name.toUpperCase()} · ${used}/${p.capacity}`;
        ctx.font = '600 10px sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = '#10170f'; ctx.fillStyle = '#e9e6d6';
        ctx.strokeText(text, X(p.x), Y(p.y) - Math.max(13, 6 * z)); ctx.fillText(text, X(p.x), Y(p.y) - Math.max(13, 6 * z));
      }
    }
    if (app.deploying) for (const b of g.buildings) {
      if (!b.capacity || b.state === 2) continue;
      const used = g.men.filter(m => m.side === app.side && m.state === OK && m.unit.bld === b.id).length;
      const text = `${b.name.toUpperCase()} · ${used}/${b.capacity}`;
      const y = Y(b.y) - Math.max(13, (b.h / 2 + 2) * z);
      ctx.font = '600 10px sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = '#10170f'; ctx.fillStyle = '#e9e6d6';
      ctx.strokeText(text, X(b.x), y); ctx.fillText(text, X(b.x), y);
    }
    ctx.restore();
  }

  drawFireLanes(app, X, Y) {
    const ctx = this.ctx, { cell, nx, ny, counts, screened } = app.lanes;
    const type = k => counts[k] >= 2 ? 2 : counts[k] ? 1 : screened[k] ? 3 : 0;
    const colours = ['', 'rgba(111,177,230,.19)', 'rgba(255,199,87,.32)', 'rgba(186,190,177,.12)'];
    ctx.save();
    // Join adjacent cells into strips; the field stays cheap to draw at every zoom and either orientation.
    for (let j = 0; j < ny; j++) {
      const ay = Y(j * cell), by = Y(Math.min(app.game.T.h, (j + 1) * cell)), y = Math.min(ay, by), h = Math.abs(by - ay);
      if (y + h < 0 || y > this.h) continue;
      for (let i = 0; i < nx;) {
        const kind = type(j * nx + i), start = i++;
        while (i < nx && type(j * nx + i) === kind) i++;
        if (!kind) continue;
        const ax = X(start * cell), bx = X(Math.min(app.game.T.w, i * cell));
        ctx.fillStyle = colours[kind]; ctx.fillRect(Math.min(ax, bx), y, Math.abs(bx - ax), h);
        if (kind === 3) {
          ctx.fillStyle = 'rgba(186,190,177,.65)';
          for (let c = start; c < i; c++) ctx.fillRect(X((c + .5) * cell) - 1, y + h / 2 - 1, 2, 2);
        }
      }
    }
    ctx.restore();
  }

  // Read the live terrain, so blasted gaps and flattened walls lose their highlight.
  drawTerrain(app, X, Y, z) {
    const ctx = this.ctx, { map, T } = app.game;
    if (this.terrainPaths?.map !== map || this.terrainPaths.revision !== T.revision) {
      const paths = [];
      for (const [lines, flag, colour] of [[map.hedges, F.HEDGE, '#a7d888'], [map.walls, F.WALL, '#e6d8aa']]) {
        // Store map-space geometry because it is the same at every zoom and orientation.
        const path = typeof Path2D === 'undefined' ? null : new Path2D();
        const segments = [];
        for (const pts of lines) for (let i = 1; i < pts.length; i++) {
          const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.ceil(Math.hypot(bx - ax, by - ay) / 3);
          const dx = bx - ax, dy = by - ay;
          for (let j = 0; j < n; j++) {
            const t = (j + 0.5) / n;
            if (!(T.flagsAt(ax + dx * t, ay + dy * t) & flag)) continue;
            const x0 = ax + dx * j / n, y0 = ay + dy * j / n;
            const x1 = ax + dx * (j + 1) / n, y1 = ay + dy * (j + 1) / n;
            if (path) { path.moveTo(x0, y0); path.lineTo(x1, y1); }
            else segments.push([x0, y0, x1, y1]);
          }
        }
        paths.push({ path, segments, colour });
      }
      this.terrainPaths = { map, revision: T.revision, paths };
    }
    ctx.save();
    for (const { path, segments, colour } of this.terrainPaths.paths) {
      ctx.strokeStyle = colour; ctx.globalAlpha = 0.62;
      if (path) {
        ctx.save();
        ctx.translate(X(0), Y(0)); ctx.scale(app.viewSign * z, app.viewSign * z);
        ctx.lineWidth = 2.5 / z; ctx.stroke(path);
        ctx.restore();
      } else {
        ctx.lineWidth = 2.5; ctx.beginPath();
        for (const [x0, y0, x1, y1] of segments) { ctx.moveTo(X(x0), Y(y0)); ctx.lineTo(X(x1), Y(y1)); }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 0.9; ctx.strokeStyle = AMBER; ctx.lineWidth = 1.5;
    if (z < 5) for (const c of map.crossings || []) {
      const x = X(c.x), y = Y(c.y);
      if (x < 0 || y < 0 || x > this.w || y > this.h) continue;
      ctx.beginPath(); ctx.arc(x, y, Math.max(4, 3 * z), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  // Deployment: the ground outside the player's zone dimmed and the zone's edge marked; and for a unit being
  // dragged, where it would stand (a ring for each man, or the building's outline) or why it may not stand there.
  drawDeploy(app, X, Y, z) {
    const ctx = this.ctx, g = app.game, zn = g.zone(app.side);
    const x0 = Math.min(X(zn[0]), X(zn[2])), y0 = Math.min(Y(zn[1]), Y(zn[3])), x1 = Math.max(X(zn[0]), X(zn[2])), y1 = Math.max(Y(zn[1]), Y(zn[3]));
    ctx.fillStyle = 'rgba(12, 14, 9, 0.36)';
    ctx.beginPath(); ctx.rect(0, 0, this.w, this.h); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.fill('evenodd');
    ctx.strokeStyle = AMBER; ctx.lineWidth = 2; ctx.globalAlpha = 0.9; ctx.setLineDash([10, 7]); ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]);
    // its name along whichever of its long edges faces the enemy, where that edge is on the screen.
    // Wadi has no single threat edge: attacks can arrive from every sector.
    if (!g.wave) {
      const th = g.defaultThreat(app.side), ey = Y(th.y < zn[1] ? zn[1] : zn[3]);
      const lx = Math.min(Math.max(this.w / 2, x0 + 90), x1 - 90);
      const ly = ey + (ey === y0 ? 14 : -14);
      if (ly > 60 && ly < this.h - 150) {
        const label = 'YOUR DEPLOYMENT ZONE';
        ctx.font = '700 11px sans-serif'; ctx.fillStyle = AMBER; ctx.strokeStyle = 'rgba(15,18,10,0.85)'; ctx.lineWidth = 3;
        ctx.strokeText(label, lx, ly); ctx.fillText(label, lx, ly);
      }
    }
    ctx.globalAlpha = 1;
    if (app.mineMode && app.mineMode !== 'remove' && app.cursor) {
      const { x, y } = app.cursor, [wx, wy] = app.s2w(x, y);
      const check = mineCheck(g, app.side, app.mineMode, wx, wy);
      ctx.strokeStyle = check.ok ? AMBER : '#e8705a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.font = '700 9px sans-serif'; ctx.fillText(app.mineMode.toUpperCase(), x, y + .5);
    }
    const d = app.dragUnit; if (!d) return;
    const planned = app.deploymentView?.uid === d.u.uid ? app.deploymentView : null;
    const px = X(d.x), py = Y(d.y), ok = d.check.ok, col = ok ? '#cfe6f7' : '#e8705a';
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([4, 6]); ctx.globalAlpha = 0.7;
    ctx.beginPath(); ctx.moveTo(X(d.u.x), Y(d.u.y)); ctx.lineTo(px, py); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 0.95;
    if (ok && d.check.bld >= 0) {
      const b = g.buildings[d.check.bld];
      ctx.save(); ctx.translate(X(b.x), Y(b.y)); ctx.rotate(b.rot); ctx.lineWidth = 2.5; ctx.setLineDash([5, 4]);
      ctx.strokeRect(-(b.w / 2 + 1) * z, -(b.h / 2 + 1) * z, (b.w + 2) * z, (b.h + 2) * z); ctx.restore(); ctx.setLineDash([]);
      if (planned) for (const m of planned.men) if (m.state === OK) { ctx.beginPath(); ctx.arc(X(m.x), Y(m.y), Math.max(3, .5 * z), 0, Math.PI * 2); ctx.stroke(); }
    } else if (planned && planned.men.length) {
      for (const m of planned.men) if (m.state === OK) { ctx.beginPath(); ctx.arc(X(m.x), Y(m.y), Math.max(3, .5 * z), 0, Math.PI * 2); ctx.stroke(); }
    } else if (ok && d.check.places.length) {
      for (const p of d.check.places) { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), Math.max(3, 0.5 * z), 0, 6.2832); ctx.stroke(); }
    } else { ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, Math.max(9, (VEHICLES[d.u.kind]?.len / 2 || 1.4) * z), 0, 6.2832); ctx.stroke(); }
    if (!ok) { ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(px - 7, py - 7); ctx.lineTo(px + 7, py + 7); ctx.moveTo(px + 7, py - 7); ctx.lineTo(px - 7, py + 7); ctx.stroke(); }
    if (planned && ok) {
      const observer = unitObserver(g.T, planned);
      if (observer) {
        ctx.fillStyle = '#cfe6f7'; ctx.beginPath(); ctx.arc(X(observer.x), Y(observer.y), 4, 0, Math.PI * 2); ctx.fill();
        if (planned.fireMode === 'ambush') this.ambushSector(app, planned, X(observer.x), Y(observer.y), planned.facing);
      }
    }
    const post = d.check.position >= 0 ? g.map.positions[d.check.position] : g.buildings[d.check.bld];
    const destination = post ? ` · ${g.wave ? '' : 'into '}${post.name || 'the building'}` : '';
    const preview = planned ? (g.wave ? ' · Sight preview' : ' · SIGHT PREVIEW') : '';
    const txt = ok ? d.u.id + destination + preview : `${d.u.id}${g.wave ? ' ·' : ':'} ${d.check.why}`;
    ctx.font = '700 11px sans-serif'; const w = ctx.measureText(txt).width + 10;
    ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(20,23,15,0.88)'; ctx.beginPath(); ctx.roundRect(px - w / 2, py - 34, w, 16, 3); ctx.fill(); ctx.fillStyle = col; ctx.fillText(txt, px, py - 25.5);
  }

  // The order being considered (app.preview), before it is given: each unit's way there, where its men would
  // stand or the building they would man, the way they would face and about how long it would take; and why not,
  // for a unit that would refuse.
  drawPreview(app, X, Y, z) {
    const pv = app.preview; if (!pv) return;
    const ctx = this.ctx, g = app.game, col = pv.kind === 'rush' ? AMBER : pv.kind === 'sneak' ? '#9fc77a' : '#cfe6f7', no = [];
    const tag = (txt, x, y, ink) => {
      ctx.font = '700 11px sans-serif'; const w = ctx.measureText(txt).width + 10;
      ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(20,23,15,0.86)'; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 8, w, 16, 3); ctx.fill(); ctx.fillStyle = ink; ctx.fillText(txt, x, y + 0.5);
    };
    for (const it of pv.items) {
      if (!it.ok) { no.push(`${it.u.id}: ${it.why}`); continue; }
      const ex = X(it.end[0]), ey = Y(it.end[1]);
      if (pv.kind === 'ambush') this.ambushSector(app, it.u, ex, ey, it.facing);
      ctx.strokeStyle = col; ctx.globalAlpha = 0.9; ctx.lineWidth = 2;
      if (it.path.length > 1) {
        ctx.setLineDash(pv.kind === 'sneak' ? [2, 6] : pv.kind === 'rush' ? [12, 6] : [7, 5]);
        ctx.beginPath(); ctx.moveTo(X(it.path[0][0]), Y(it.path[0][1])); for (let i = 1; i < it.path.length; i++) ctx.lineTo(X(it.path[i][0]), Y(it.path[i][1])); ctx.stroke(); ctx.setLineDash([]);
      }
      if (it.route) {
        ctx.strokeStyle = AMBER; ctx.lineWidth = 3; ctx.setLineDash([4, 4]); ctx.beginPath();
        for (const part of it.route.parts) if (part.exposed) { ctx.moveTo(X(part.from[0]), Y(part.from[1])); ctx.lineTo(X(part.to[0]), Y(part.to[1])); }
        ctx.stroke(); ctx.setLineDash([]); ctx.strokeStyle = col;
      }
      if (it.bld >= 0) {      // into a building: its outline
        const b = g.buildings[it.bld];
        ctx.save(); ctx.translate(X(b.x), Y(b.y)); ctx.rotate(b.rot); ctx.lineWidth = 2.5; ctx.setLineDash([5, 4]);
        ctx.strokeRect(-(b.w / 2 + 1) * z, -(b.h / 2 + 1) * z, (b.w + 2) * z, (b.h + 2) * z); ctx.restore(); ctx.setLineDash([]);
      } else if (it.places.length) {      // in the open: a ring where each man would stand, and the way they would face
        ctx.lineWidth = 1.5;
        for (const p of it.places) { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), Math.max(3, 0.5 * z), 0, 6.2832); ctx.stroke(); }
        const fl = Math.max(20, 9 * z * (it.places.length > 4 ? 1 : 0.6));
        ctx.lineWidth = 2; ctx.globalAlpha = pv.kind === 'defend' || pv.kind === 'ambush' ? 0.9 : 0.45;
        ctx.beginPath(); ctx.arc(ex, ey, fl, it.facing + (app.viewSign === -1 ? Math.PI : 0) - 0.55, it.facing + (app.viewSign === -1 ? Math.PI : 0) + 0.55); ctx.stroke();
      } else { ctx.beginPath(); ctx.arc(ex, ey, Math.max(9, 3.6 * z), 0, 6.2832); ctx.stroke(); }      // a tank
      const eta = it.path.length > 1 ? (it.eta >= 100 ? ` · ${Math.round(it.eta / 60)} min` : ` · ${Math.max(5, Math.round(it.eta / 5) * 5)} s`) : '';
      const post = it.position >= 0 ? g.map.positions[it.position] : null;
      const afterLull = g.lullUntil > g.t && post?.kind === 'wall' && it.eta > g.lullUntil - g.t;
      const ground = isVehicle(it.u.kind) ? null : groundInfo(g.T, it.end[0], it.end[1], it.bld);
      const place = post ? ` · into ${post.name}` : it.bld >= 0 ? ` · into ${g.buildings[it.bld].name || 'the building'}` : ground ? ` · ${ground.label}` : '';
      tag(it.u.id + eta + place + (afterLull ? ' · After lull' : ''), ex, ey - Math.max(16, 1.4 * z) - 6, afterLull ? AMBER : col);
      if (pv.kind === 'sneak') {
        const formation = formationInfo(it.u, it.form);
        if (formation) tag(formation.text, ex, ey - Math.max(16, 1.4 * z) - 25, formation.wide ? AMBER : col);
      }
    }
    no.forEach((txt, i) => tag(txt, X(pv.x), Y(pv.y) + 16 + i * 18, '#e8705a'));
    if (pv.face) {      // the facing being dragged out
      const to = app.faceDrag ? app.faceDrag.to : pv.face, x0 = X(pv.x), y0 = Y(pv.y), x1 = X(to[0]), y1 = Y(to[1]), a = Math.atan2(y1 - y0, x1 - x0);
      ctx.globalAlpha = 0.95; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      ctx.moveTo(x1, y1); ctx.lineTo(x1 - 11 * Math.cos(a - 0.45), y1 - 11 * Math.sin(a - 0.45)); ctx.moveTo(x1, y1); ctx.lineTo(x1 - 11 * Math.cos(a + 0.45), y1 - 11 * Math.sin(a + 0.45)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  ambushSector(app, u, x, y, facing, { range = u.ambushRange, label = true, active = true } = {}) {
    const ctx = this.ctx, angle = facing + (app.viewSign === -1 ? Math.PI : 0), r = range * app.cam.zoom;
    ctx.save(); ctx.strokeStyle = active ? AMBER : INK; ctx.lineWidth = 1.5; ctx.setLineDash([5, 6]);
    if (!active) ctx.globalAlpha = 0.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, angle - RULES.ambushArc, angle + RULES.ambushArc); ctx.closePath();
    if (active) { ctx.fillStyle = 'rgba(230,180,85,.045)'; ctx.fill(); }
    ctx.stroke();
    if (label) {
      ctx.setLineDash([]); ctx.font = '600 11px sans-serif'; ctx.fillStyle = AMBER;
      const tx = x + Math.cos(angle) * r, ty = y + Math.sin(angle) * r;
      ctx.strokeStyle = '#10170f'; ctx.lineWidth = 3;
      ctx.strokeText(`TRIGGER LIMIT ${range} m`, tx, ty - 10); ctx.fillText(`TRIGGER LIMIT ${range} m`, tx, ty - 10);
    }
    ctx.restore();
  }

  ambushRangeLabel(u, range, x, y, tx = null, ty = null) {
    if (x < 0 || x > this.w || y < 0 || y > this.h) return;
    const atTip = tx != null && tx >= 0 && tx <= this.w && ty >= 0 && ty <= this.h;
    const state = u.sprung ? (u.ambushReport?.forced ? ' · Disrupted' : ' · Sprung') : '';
    this.aimLabel([`Trigger ${range} m${state}`], atTip ? tx : x, atTip ? ty - 35 : y + 16, u.sprung ? INK : AMBER);
  }

  facingArrow(app, x, y, facing, preview, u = null, range = null) {
    const ctx = this.ctx, angle = facing + (app.viewSign === -1 ? Math.PI : 0);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    // Keep the drag handle near the unit at any zoom. The wedge shows the actual map distance.
    const rangeScale = range == null ? 0 : 0.4;
    const base = u ? Math.max(60, ((VEHICLES[u.kind]?.hullLength ?? 5.2) / 2) * app.cam.zoom + 25) : 35;
    const r = range == null ? base : 60 + (range - RULES.ambushRangeLimits.min) * rangeScale;
    const tx = x + r * dx, ty = y + r * dy;
    const colour = preview ? '#fff' : range == null ? '#cfe6f7' : AMBER;
    const tipX = u ? tx + 5 * dx : tx, tipY = u ? ty + 5 * dy : ty;
    if (u) {
      this.facingHandle = { u, x, y, tx, ty, angle: facing, range, rangeScale };
      ctx.beginPath(); ctx.arc(tx, ty, 12, 0, 2 * Math.PI);
      ctx.fillStyle = '#161b13'; ctx.fill();
      ctx.strokeStyle = colour; ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(x + 18 * dx, y + 18 * dy); ctx.lineTo(tipX, tipY);
    ctx.moveTo(tipX - 10 * dx + 5 * dy, tipY - 10 * dy - 5 * dx); ctx.lineTo(tipX, tipY);
    ctx.lineTo(tipX - 10 * dx - 5 * dy, tipY - 10 * dy + 5 * dx);
    ctx.strokeStyle = '#161b13'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = colour; ctx.lineWidth = 2; ctx.stroke();
    if (u?.fireMode === 'ambush') this.ambushRangeLabel(u, range ?? u.ambushRange, x, y, tx, ty);
  }

  // a selected unit's order: the way it is going, what it fires on, what it faces
  orderMarks(app, u, X, Y, x, y, turn = null, hasHandle = false) {
    const ctx = this.ctx, o = u.order;
    if (app.deploying && app.dragUnit?.u.uid === u.uid) return;
    const aimingFlare = app.armed === 'flare' || app.armed === 'illumination' || app.hud?.actionMenu?.kind === 'flare';
    if (u.fireMode === 'ambush') {
      const range = turn?.range ?? u.ambushRange;
      if (!aimingFlare && !u.fleeing && u.state !== 'broken') {
        this.ambushSector(app, u, x, y, turn?.angle ?? u.facing, { range, label: false, active: ambushWaiting(u) });
      }
      if (!hasHandle) this.ambushRangeLabel(u, range, x, y);
    }
    if (u.path) {
      ctx.strokeStyle = o.type === 'rush' ? AMBER : o.type === 'sneak' ? '#9fc77a' : '#cfe6f7'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 6]); ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(x, y); for (let i = u.pathI; i < u.path.length; i++) ctx.lineTo(X(u.path[i][0]), Y(u.path[i][1])); ctx.stroke(); ctx.setLineDash([]);
      const e = u.path[u.path.length - 1]; ctx.beginPath(); ctx.arc(X(e[0]), Y(e[1]), 5, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (o.type === 'fire' && o.fx !== null) {
      ctx.strokeStyle = '#e8705a'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 6]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(X(o.fx), Y(o.fy)); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(X(o.fx), Y(o.fy), 7, 0, 6.2832); ctx.stroke();
    } else if (!hasHandle && u.heldFacing == null && !u.path && !isVehicle(u.kind) && (o.type === 'defend' || o.type === 'hold')) {
      ctx.strokeStyle = 'rgba(207,230,247,0.7)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 26, u.facing + (app.viewSign === -1 ? Math.PI : 0) - 0.7, u.facing + (app.viewSign === -1 ? Math.PI : 0) + 0.7); ctx.stroke();
    }
    if (!hasHandle && u.heldFacing != null && !u.path) this.facingArrow(app, x, y, u.heldFacing, false);
  }
}
