// The mortar team: fire missions, and how accurate they are (the numbers and the rules are in RULES.mortar).
// A mission is a few rounds at one place. Its first round is off by an aiming error that depends on who can see the
// target; each round one of ours sees land is corrected, so the error comes down; once it is small the mortar fires
// for effect and remembers the spot. Rounds nobody sees correct nothing. The crew knows only how big the error is
// likely to be (ms.sigma, which the page draws); the error itself (ms.bx, ms.by) is the game's secret.
import { clamp, dist } from '../util.js';
import { W, RULES, OK, PRONE } from './data.js';
import { explode, addSmoke } from './combat.js';

const M = RULES.mortar, S = RULES.supp;

// who of a side can see a place: 'direct' the unit's own men (when a unit is given), 'observed' any other of that
// side, 'blind' nobody
export function watch(g, side, x, y, unit = null) {
  const T = g.T, b = T.groundAt(x, y);
  const seen = (ex, ey, ez, ig) => { const L = T.los(ex, ey, ez, x, y, b, b + 1.5, ig, 1.2); return L.frac > 0.2 && L.conceal < 1.5; };
  if (unit) for (const m of unit.men) if (m.state === OK && seen(m.x, m.y, T.groundAt(m.x, m.y) + 1.6, 1.2)) return 'direct';
  for (const e of g.eyes(side)) if (dist(e.x, e.y, x, y) <= e.R && seen(e.x, e.y, e.z, e.ig)) return 'observed';
  return 'blind';
}

// what a mission on a place would start with: who sees it, whether it is registered, the aiming error, the range
export function mortarAim(g, u, x, y) {
  const d = dist(u.x, u.y, x, y), see = watch(g, u.side, x, y, u), reg = u.reg.find(r => dist(r.x, r.y, x, y) < M.reg[0]);
  return { d, see, registered: !!reg, sigma: reg ? M.reg[1] + M.reg[2] * dist(reg.x, reg.y, x, y) : M.aim[see][0] + M.aim[see][1] * d, inRange: d >= W.mortar.min && d <= W.mortar.range };
}
// kind: 'he' | 'smoke'. Returns { ok } or { ok: false, why }. The mission replaces the unit's order.
export function mortarMission(g, u, kind, x, y) {
  const w = W.mortar;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, why: 'no target' };
  if ((kind === 'smoke' ? u.smk : u.he) <= 0) return { ok: false, why: kind === 'smoke' ? 'no smoke rounds left' : 'no HE rounds left' };
  x = clamp(x, 1, g.map.w - 1); y = clamp(y, 1, g.map.h - 1);
  const d = dist(u.x, u.y, x, y);
  if (d < w.min) return { ok: false, why: `too close for the mortar (under ${w.min} m)` };
  if (d > w.range) return { ok: false, why: `out of the mortar's range (${w.range} m)` };
  if (u.bld >= 0) return { ok: false, why: 'the mortar cannot fire from inside a building' };
  const { see, registered, sigma } = mortarAim(g, u, x, y);
  u.mission = { kind, x, y, left: kind === 'smoke' ? M.smokeRounds : M.rounds, fired: 0, air: 0, next: 0, see, registered,
    sigma, bx: g.rng.gauss() * sigma, by: g.rng.gauss() * sigma, state: sigma <= M.ranged ? 'ffe' : 'ranging' };
  u.path = null; u.refused = null; u.low = false; u.fleeing = false;
  u.order = { type: 'fire', x: u.x, y: u.y, fx: x, fy: y, ambush: false, t: g.t, until: Infinity, smoke: kind === 'smoke' };
  return { ok: true };
}
function endMission(g, u) { u.mission = null; u.order = { type: 'hold', x: u.x, y: u.y, fx: null, fy: null, ambush: false, t: g.t, done: true }; }

// one round down the tube when the crew is ready for it
export function stepMortar(g, u) {
  const ms = u.mission;
  if (u.state === 'broken') { u.mission = null; return; }
  if (ms.left <= 0) { if (ms.air <= 0) endMission(g, u); return; }
  if (u.moving || g.t < u.readyAt || g.t < ms.next || u.state === 'pinned') return;
  const crew = u.men.filter(m => m.state === OK && m.supp < S.pinned);
  if (!crew.length) return;            // heads down: nobody serves the tube
  if ((ms.kind === 'smoke' ? u.smk : u.he) <= 0) { ms.left = 0; g.say(u.side, 'mortar', `${u.label} is out of ${ms.kind === 'smoke' ? 'smoke' : 'HE'} rounds`, u.x, u.y); return; }
  const range = dist(u.x, u.y, ms.x, ms.y), sr = M.disp[0] + M.disp[1] * range, fl = M.flight[0] + range / M.flight[1];
  g.rounds.push({ t: g.t + fl, kind: ms.kind, side: u.side, by: u, ms, warned: false,
    x: clamp(ms.x + ms.bx + g.rng.gauss() * sr, 1, g.map.w - 1), y: clamp(ms.y + ms.by + g.rng.gauss() * sr, 1, g.map.h - 1) });
  if (ms.kind === 'smoke') u.smk--; else u.he--;
  ms.left--; ms.fired++; ms.air++;
  for (const m of crew) m.firedT = g.t;
  u.firedAt = g.t;
  g.ev({ type: 'launch', w: 'mortar', side: u.side, x: u.x, y: u.y, tx: ms.x, ty: ms.y });
  // ranging, it waits to see the round land before the next; firing for effect, or blind, it keeps up its rate
  ms.next = g.t + (ms.state === 'ranging' ? fl + M.adjust : M.gap * (crew.length < 2 ? 1.6 : 1));
}

// rounds in the air come down: the whistle, the burst or the smoke, and the correction if one of ours saw it fall
export function stepRounds(g) {
  for (let i = g.rounds.length - 1; i >= 0; i--) {
    const r = g.rounds[i];
    if (!r.warned && g.t >= r.t - M.warn) {
      r.warned = true; g.ev({ type: 'incoming', x: r.x, y: r.y });
      for (const m of g.men) if (m.state === OK && !m.inB && dist(m.x, m.y, r.x, r.y) < M.duck) { m.supp = Math.max(m.supp, S.pinned + 6); if (!m.moving) m.stance = PRONE; }
    }
    if (g.t < r.t) continue;
    g.rounds.splice(i, 1);
    if (r.kind === 'smoke') addSmoke(g, r.x, r.y, M.smokeR, M.smokeLife); else explode(g, r.x, r.y, W.mortar, r.by);
    const ms = r.ms, u = r.by;
    ms.air--;
    if (u.mission !== ms || ms.state === 'ffe' || !u.alive) continue;
    if (watch(g, u.side, r.x, r.y, u) !== 'blind') {
      const k = M.correct * g.rng.range(0.8, 1.2);
      ms.bx *= k; ms.by *= k; ms.sigma *= M.correct; ms.state = 'ranging';
      if (ms.sigma <= M.ranged) {
        ms.state = 'ffe';      // the last correction is laid on in the usual time, then the rate picks up
        u.reg.push({ x: ms.x, y: ms.y }); if (u.reg.length > 4) u.reg.shift();
        g.say(u.side, 'mortar', `${u.label} is ranged in on ${g.nearestLandmark(ms.x, ms.y).name}: firing for effect`, ms.x, ms.y);
      }
    } else if (ms.state === 'ranging') { ms.state = 'blind'; ms.next = Math.min(ms.next, g.t + 1); }      // nobody saw it fall: nothing to correct by
  }
}
