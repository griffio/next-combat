// Planning estimates from selected friendly infantry and public terrain. No contacts or enemy state are read.
import { OK, STANCE_H, W } from '../sim/data.js';
import { ambushWaiting, mayEngage } from '../sim/fire-control.js';
import { firingPosture, manObserver } from '../sim/sight.js';

export const LANE_CELL = 8;
export function fireLaneSources(T, units, side, includeMachineGuns = false) {
  const sources = [], seen = new Set();
  const kinds = includeMachineGuns ? ['rifle', 'commando', 'sniper', 'mg'] : ['rifle', 'commando', 'sniper'];
  for (const u of units) {
    if (!u || u.side !== side || seen.has(u.uid) || !u.alive || u.carrierUid != null || !kinds.includes(u.kind) || u.state === 'broken' || u.fleeing || u.path || u.resite || u.moving || u.fireMode === 'hold' || u.men.some(m => m.state === OK && m.moving)) continue;
    seen.add(u.uid);
    const fit = u.men.filter(m => m.state === OK);
    const m = fit.find(m => m.leader) || fit[0];
    if (!m || !W[m.w]) continue;
    const observer = manObserver(T, { ...m, stance: firingPosture(m) });
    sources.push({ uid: u.uid, id: u.id, ...observer, facing: u.facing, fireMode: u.fireMode, sprung: u.sprung,
      range: Math.min(W[m.w].eff, ambushWaiting(u) ? u.ambushRange : Infinity), ambushRange: u.ambushRange });
  }
  return sources;
}

export function fireLanes(T, sources, target = 0) {
  const cell = LANE_CELL, nx = Math.ceil(T.w / cell), ny = Math.ceil(T.h / cell);
  const counts = new Uint8Array(nx * ny), screened = new Uint8Array(nx * ny);
  // A team counts once, regardless of how many men it has. Its lead observer estimates the firing position.
  for (const s of sources) {
    const x0 = Math.max(0, Math.floor((s.x - s.range) / cell)), x1 = Math.min(nx - 1, Math.floor((s.x + s.range) / cell));
    const y0 = Math.max(0, Math.floor((s.y - s.range) / cell)), y1 = Math.min(ny - 1, Math.floor((s.y + s.range) / cell));
    const eye = T.groundAt(s.x, s.y) + s.eyeH;
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const x = Math.min(T.w - .01, (i + .5) * cell), y = Math.min(T.h - .01, (j + .5) * cell);
      if (Math.hypot(x - s.x, y - s.y) > s.range || !mayEngage(s, x, y, s.x, s.y)) continue;
      const base = T.groundAt(x, y), L = T.los(s.x, s.y, eye, x, y, base, base + STANCE_H[target], s.ignore, 1.2);
      if (L.frac <= .15) continue;
      if (L.conceal > 1.2) screened[j * nx + i]++;
      else counts[j * nx + i]++;
    }
  }
  return { cell, nx, ny, counts, screened, teams: sources.length };
}

export class FireLaneCache {
  get(T, units, side, target = 0, now = Infinity, includeMachineGuns = false) {
    const sources = fireLaneSources(T, units, side, includeMachineGuns);
    const key = JSON.stringify([T.revision, target, sources, T.smokes.length]);
    const smokeKey = JSON.stringify(T.smokes.map(s => [s.x, s.y, s.r, s.k]));
    const changed = T !== this.terrain || key !== this.key;
    // Drifting/growing smoke changes every simulation tick. Refresh it at most four times per real second;
    // orders, posture, selection, new/expired clouds and destroyed terrain still refresh immediately.
    if (changed || (smokeKey !== this.smokeKey && now >= this.smokeAt)) {
      this.value = fireLanes(T, sources, target); this.key = key; this.terrain = T; this.smokeKey = smokeKey;
      this.smokeAt = Number.isFinite(now) ? now + .25 : -Infinity;
    }
    return this.value;
  }
}
