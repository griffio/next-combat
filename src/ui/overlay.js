// The tactical markings drawn over the world on a 2D canvas: flags and their capture rings, unit labels and far-zoom
// counters, selection, order paths, last-known enemy markers, artillery reticles, the sight ruler, landmark names.
import { groundInfo } from './terrain-info.js';
import { F } from '../world/terrain.js';
import { RULES, UNITS, OK, W } from '../sim/data.js';
import { sightLine } from './viewshed.js';
import { artilleryAim } from '../sim/combat.js';
import { mortarAim } from '../sim/mortar.js';

const COL = ['#6fb1e6', '#e8705a'], AMBER = '#e6b455', INK = '#e9e6d6';
const STATE_COL = { steady: '#9fc77a', shaken: AMBER, pinned: '#e8705a', broken: '#ff4d3a' };
const KIND = Object.fromEntries(Object.entries(UNITS).map(([k, u]) => [k, u.letter]));

export class Overlay {
  constructor(canvas) { this.c = canvas; this.ctx = canvas.getContext('2d'); this.w = 0; this.h = 0; this.dpr = 1; }
  resize(w, h, dpr) { this.w = w; this.h = h; this.dpr = dpr; this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); }
  clear() { this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.clearRect(0, 0, this.c.width, this.c.height); }

  draw(app) {
    const g = app.game, ctx = this.ctx, cam = app.cam, z = cam.zoom, k = app.k, me = app.side;
    const sh = app.gfx && app.gfx.shake ? app.gfx.shake : { x: 0, y: 0 };
    const X = (wx) => (wx - cam.x - sh.x) * z + this.w / 2, Y = (wy) => (wy - cam.y - sh.y) * z + this.h / 2;
    this.clear(); ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const far = z < 3.2, t = g.t;
    const ux = (u) => u.px + (u.x - u.px) * k, uy = (u) => u.py + (u.y - u.py) * k;

    if (app.screen === 'battle' && app.tactics) this.drawTerrain(app, X, Y, z);

    // landmark names, while the view is wide enough for them to help
    if (z < 9) {
      ctx.font = '600 11px "Avenir Next Condensed", "Arial Narrow", sans-serif'; ctx.fillStyle = 'rgba(233,230,214,0.55)'; ctx.strokeStyle = 'rgba(15,18,10,0.6)'; ctx.lineWidth = 3;
      for (const l of g.map.landmarks) { if (l.kind === 'flag') continue; const s = l.name.toUpperCase(); ctx.strokeText(s, X(l.x), Y(l.y) - 14); ctx.fillText(s, X(l.x), Y(l.y) - 14); }
    }

    // flags
    for (const f of g.flags) {
      const x = X(f.x), y = Y(f.y), r = Math.max(10, f.r * z), c = COL[f.owner];
      ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5; ctx.strokeStyle = c; ctx.globalAlpha = 0.8;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]);
      if (f.capBy >= 0 && f.prog > 0) { ctx.strokeStyle = COL[f.capBy]; ctx.lineWidth = 4; ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r, -1.5708, -1.5708 + f.prog * 6.2832); ctx.stroke(); }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#1a1d12'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x, y - 20); ctx.stroke();
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x + 1, y - 20); ctx.lineTo(x + 17, y - 15 + Math.sin(app.time * 3 + f.x) * 1.5); ctx.lineTo(x + 1, y - 9); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.font = '700 12px sans-serif'; ctx.fillStyle = INK; ctx.strokeStyle = 'rgba(15,18,10,0.8)'; ctx.lineWidth = 3;
      ctx.strokeText(f.name.toUpperCase(), x, y + 16); ctx.fillText(f.name.toUpperCase(), x, y + 16);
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
    const aimed = app.cursor ? [cam.x + (app.cursor.x - this.w / 2) / z, cam.y + (app.cursor.y - this.h / 2) / z] : null;
    const preview = (p) => p.registered ? 'REGISTERED' : p.see === 'blind' ? 'UNOBSERVED' : p.see === 'direct' ? 'CREW SEES IT' : 'OBSERVED';
    if (app.armed === 'arty' && aimed) { const p = artilleryAim(g, me, aimed[0], aimed[1]); reticle(app.cursor.x, app.cursor.y, p.sigma, A.disp, `FIRE MISSION · ${preview(p)} ±${Math.round(p.sigma)} m`, AMBER, false, 0.75); }
    if ((app.armed === 'fire' || app.armed === 'smoke') && aimed) for (const uid of app.selected) {
      const u = g.units[uid]; if (!u || !u.alive || u.kind !== 'mortar') continue;
      const p = mortarAim(g, u, aimed[0], aimed[1]);
      reticle(app.cursor.x, app.cursor.y, p.sigma, RULES.mortar.disp[0] + RULES.mortar.disp[1] * p.d, p.inRange ? `${u.id} · ${preview(p)} ±${Math.round(p.sigma)} m` : `${u.id} · OUT OF RANGE`, p.inRange ? AMBER : '#e8705a', false, 0.75);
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

    // where enemy units were last seen
    ctx.font = '700 11px sans-serif';
    for (const u of g.units) {
      if (u.side === me || !u.alive || app.reveal || u.visT > t || !u.lastSeen || t - u.lastSeen.t > RULES.spot.lastSeen) continue;
      const a = 1 - (t - u.lastSeen.t) / RULES.spot.lastSeen, x = X(u.lastSeen.x), y = Y(u.lastSeen.y);
      ctx.globalAlpha = 0.25 + 0.6 * a; ctx.strokeStyle = COL[1]; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y - 9); ctx.lineTo(x + 9, y); ctx.lineTo(x, y + 9); ctx.lineTo(x - 9, y); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = COL[1]; ctx.fillText('?', x, y + 0.5); ctx.globalAlpha = 1;
    }

    // units
    for (const u of g.units) {
      const own = u.side === me, seen = own || app.reveal || u.visT > t;
      if (!u.alive || !seen) continue;
      const x = X(ux(u)), y = Y(uy(u)), sel = app.selected.has(u.uid), c = COL[u.side];
      if (sel) {
        this.orderMarks(app, u, X, Y, x, y);      // (the rings under its men are drawn with the men: gpu/scene.js)
        if (u.kind === 'mortar' && (app.armed === 'fire' || app.armed === 'smoke')) {      // the mortar's reach: no nearer, no farther
          ctx.strokeStyle = 'rgba(230,180,85,0.75)'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 6]);
          for (const R of [W.mortar.min, W.mortar.range]) { ctx.beginPath(); ctx.arc(x, y, R * z, 0, 6.2832); ctx.stroke(); }
          ctx.setLineDash([]);
        }
        if (app.armed === 'smoke' && u.smokes > 0) {      // how far it can be thrown
          ctx.strokeStyle = 'rgba(233,230,214,0.7)'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 6]);
          ctx.beginPath(); ctx.arc(x, y, RULES.grenade.smokeRange * z, 0, 6.2832); ctx.stroke(); ctx.setLineDash([]);
        }
      }
      if (far) {
        ctx.fillStyle = c; ctx.strokeStyle = sel ? '#fff' : STATE_COL[u.state] || '#1a1d12'; ctx.lineWidth = sel ? 2.5 : 2;
        ctx.beginPath(); ctx.roundRect(x - 13, y - 9, 26, 18, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#10130b'; ctx.font = '700 11px sans-serif'; ctx.fillText(own ? u.id : KIND[u.kind], x, y + 0.5);
      } else if (own) {
        const ly = y - Math.max(16, (u.kind === 'tank' ? 4.5 : 2.6) * z) - 4;
        const txt = u.state === 'steady' ? u.id : `${u.id} ${u.state.toUpperCase()}`;
        ctx.font = '700 11px sans-serif'; const w = ctx.measureText(txt).width + 10;
        ctx.fillStyle = 'rgba(20,23,15,0.78)'; ctx.beginPath(); ctx.roundRect(x - w / 2, ly - 8, w, 16, 3); ctx.fill();
        ctx.fillStyle = STATE_COL[u.state] || INK; if (u.state === 'steady') ctx.fillStyle = COL[0];
        ctx.fillText(txt, x, ly + 0.5);
        if (u.suppAvg > 8) { ctx.fillStyle = '#e8705a'; ctx.fillRect(x - w / 2, ly + 9, w * Math.min(1, u.suppAvg / 100), 2.5); }
      }
    }

    this.drawPreview(app, X, Y, z);
    if (app.deploying) this.drawDeploy(app, X, Y, z);

    // the sight ruler: from the selected unit to the pointer, green as far as it runs clear, red beyond
    if (app.losTool && app.cursor && app.selected.size === 1) {
      const u = g.units[[...app.selected][0]];
      if (u && u.alive) {
        const wx = cam.x + (app.cursor.x - this.w / 2) / z, wy = cam.y + (app.cursor.y - this.h / 2) / z;
        const L = sightLine(g.T, u.x, u.y, u.kind === 'tank' ? 2.4 : 1.6, wx, wy, u.bld >= 0 ? RULES.building.ignore : 1.5);
        const x0 = X(u.x), y0 = Y(u.y), x1 = app.cursor.x, y1 = app.cursor.y, kb = L.blockD > 0 ? Math.min(1, L.blockD / L.d) : 1;
        ctx.lineWidth = 2; ctx.strokeStyle = '#9fc77a'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + (x1 - x0) * kb, y0 + (y1 - y0) * kb); ctx.stroke();
        if (kb < 1) { ctx.strokeStyle = '#e8705a'; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(x0 + (x1 - x0) * kb, y0 + (y1 - y0) * kb); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]); }
        const txt = `${Math.round(L.d)} m · ${L.state}`; ctx.font = '700 12px sans-serif'; const w = ctx.measureText(txt).width + 12;
        ctx.fillStyle = 'rgba(20,23,15,0.85)'; ctx.beginPath(); ctx.roundRect(x1 - w / 2, y1 - 30, w, 18, 3); ctx.fill();
        ctx.fillStyle = L.state === 'clear' ? '#9fc77a' : L.state === 'blocked' ? '#e8705a' : AMBER; ctx.fillText(txt, x1, y1 - 21);
      }
    }
  }

  // Read the live terrain, so blasted gaps and flattened walls lose their highlight.
  drawTerrain(app, X, Y, z) {
    const ctx = this.ctx, { map, T } = app.game;
    ctx.save();
    for (const [lines, flag, colour] of [[map.hedges, F.HEDGE, '#a7d888'], [map.walls, F.WALL, '#e6d8aa']]) {
      ctx.strokeStyle = colour; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.62;
      ctx.beginPath();
      for (const pts of lines) for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.ceil(Math.hypot(bx - ax, by - ay) / 3);
        for (let j = 0; j < n; j++) {
          const t = (j + 0.5) / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
          if (!(T.flagsAt(x, y) & flag)) continue;
          ctx.moveTo(X(ax + (bx - ax) * j / n), Y(ay + (by - ay) * j / n));
          ctx.lineTo(X(ax + (bx - ax) * (j + 1) / n), Y(ay + (by - ay) * (j + 1) / n));
        }
      }
      ctx.stroke();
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
    const x0 = X(zn[0]), y0 = Y(zn[1]), x1 = X(zn[2]), y1 = Y(zn[3]);
    ctx.fillStyle = 'rgba(12, 14, 9, 0.36)';
    ctx.beginPath(); ctx.rect(0, 0, this.w, this.h); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.fill('evenodd');
    ctx.strokeStyle = AMBER; ctx.lineWidth = 2; ctx.globalAlpha = 0.9; ctx.setLineDash([10, 7]); ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]);
    // its name along whichever of its long edges faces the enemy, where that edge is on the screen
    const th = g.defaultThreat(app.side), ey = th.y < zn[1] ? y0 : y1, ly = ey + (th.y < zn[1] ? 14 : -14);
    if (ly > 60 && ly < this.h - 150) {
      ctx.font = '700 11px sans-serif'; ctx.fillStyle = AMBER; ctx.strokeStyle = 'rgba(15,18,10,0.85)'; ctx.lineWidth = 3;
      const lx = Math.min(Math.max(this.w / 2, x0 + 90), x1 - 90); ctx.strokeText('YOUR DEPLOYMENT ZONE', lx, ly); ctx.fillText('YOUR DEPLOYMENT ZONE', lx, ly);
    }
    ctx.globalAlpha = 1;
    const d = app.dragUnit; if (!d) return;
    const px = X(d.x), py = Y(d.y), ok = d.check.ok, col = ok ? '#cfe6f7' : '#e8705a';
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([4, 6]); ctx.globalAlpha = 0.7;
    ctx.beginPath(); ctx.moveTo(X(d.u.x), Y(d.u.y)); ctx.lineTo(px, py); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 0.95;
    if (ok && d.check.bld >= 0) {
      const b = g.buildings[d.check.bld];
      ctx.save(); ctx.translate(X(b.x), Y(b.y)); ctx.rotate(b.rot); ctx.lineWidth = 2.5; ctx.setLineDash([5, 4]);
      ctx.strokeRect(-(b.w / 2 + 1) * z, -(b.h / 2 + 1) * z, (b.w + 2) * z, (b.h + 2) * z); ctx.restore(); ctx.setLineDash([]);
    } else if (ok && d.check.places.length) {
      for (const p of d.check.places) { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), Math.max(3, 0.5 * z), 0, 6.2832); ctx.stroke(); }
    } else { ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, Math.max(9, (d.u.kind === 'tank' ? 3.6 : 1.4) * z), 0, 6.2832); ctx.stroke(); }
    if (!ok) { ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(px - 7, py - 7); ctx.lineTo(px + 7, py + 7); ctx.moveTo(px + 7, py - 7); ctx.lineTo(px - 7, py + 7); ctx.stroke(); }
    const txt = ok ? d.u.id + (d.check.bld >= 0 ? ` · into ${g.buildings[d.check.bld].name || 'the building'}` : '') : `${d.u.id}: ${d.check.why}`;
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
      ctx.strokeStyle = col; ctx.globalAlpha = 0.9; ctx.lineWidth = 2;
      if (it.path.length > 1) {
        ctx.setLineDash(pv.kind === 'sneak' ? [2, 6] : pv.kind === 'rush' ? [12, 6] : [7, 5]);
        ctx.beginPath(); ctx.moveTo(X(it.path[0][0]), Y(it.path[0][1])); for (let i = 1; i < it.path.length; i++) ctx.lineTo(X(it.path[i][0]), Y(it.path[i][1])); ctx.stroke(); ctx.setLineDash([]);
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
        ctx.beginPath(); ctx.arc(ex, ey, fl, it.facing - 0.55, it.facing + 0.55); ctx.stroke();
      } else { ctx.beginPath(); ctx.arc(ex, ey, Math.max(9, 3.6 * z), 0, 6.2832); ctx.stroke(); }      // a tank
      const eta = it.path.length > 1 ? (it.eta >= 100 ? ` · ${Math.round(it.eta / 60)} min` : ` · ${Math.max(5, Math.round(it.eta / 5) * 5)} s`) : '';
      const ground = it.u.kind === 'tank' ? null : groundInfo(g.T, it.end[0], it.end[1], it.bld);
      tag(it.u.id + eta + (it.bld >= 0 ? ` · into ${g.buildings[it.bld].name || 'the building'}` : ground ? ` · ${ground.label}` : ''), ex, ey - Math.max(16, 1.4 * z) - 6, col);
    }
    no.forEach((txt, i) => tag(txt, X(pv.x), Y(pv.y) + 16 + i * 18, '#e8705a'));
    if (pv.face) {      // the facing being dragged out
      const to = app.faceDrag ? app.faceDrag.to : pv.face, x0 = X(pv.x), y0 = Y(pv.y), x1 = X(to[0]), y1 = Y(to[1]), a = Math.atan2(y1 - y0, x1 - x0);
      ctx.globalAlpha = 0.95; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      ctx.moveTo(x1, y1); ctx.lineTo(x1 - 11 * Math.cos(a - 0.45), y1 - 11 * Math.sin(a - 0.45)); ctx.moveTo(x1, y1); ctx.lineTo(x1 - 11 * Math.cos(a + 0.45), y1 - 11 * Math.sin(a + 0.45)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // a selected unit's order: the way it is going, what it fires on, what it faces
  orderMarks(app, u, X, Y, x, y) {
    const ctx = this.ctx, o = u.order;
    if (u.path) {
      ctx.strokeStyle = o.type === 'rush' ? AMBER : o.type === 'sneak' ? '#9fc77a' : '#cfe6f7'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 6]); ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(x, y); for (let i = u.pathI; i < u.path.length; i++) ctx.lineTo(X(u.path[i][0]), Y(u.path[i][1])); ctx.stroke(); ctx.setLineDash([]);
      const e = u.path[u.path.length - 1]; ctx.beginPath(); ctx.arc(X(e[0]), Y(e[1]), 5, 0, 6.2832); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (o.type === 'fire' && o.fx !== null) {
      ctx.strokeStyle = '#e8705a'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 6]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(X(o.fx), Y(o.fy)); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(X(o.fx), Y(o.fy), 7, 0, 6.2832); ctx.stroke();
    } else if (!u.path && u.kind !== 'tank' && (o.type === 'defend' || o.type === 'hold')) {
      ctx.strokeStyle = 'rgba(207,230,247,0.7)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 26, u.facing - 0.7, u.facing + 0.7); ctx.stroke();
    }
  }
}
