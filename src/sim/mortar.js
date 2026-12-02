// The mortar team: fire missions, and how accurate they are (the numbers and the rules are in RULES.mortar).
// A mission is a few rounds at one place. Its first round is off by an aiming error that depends on who can see the
// target; each round one of ours sees land is corrected, so the error comes down; once it is small the mortar fires
// for effect and remembers the spot. Rounds nobody sees correct nothing. The crew knows only how big the error is
// likely to be (ms.sigma, which the page draws); the error itself (ms.bx, ms.by) is the game's secret.
// The team reports over the net (report(): a log line for its side, and a 'mortar' event the page speaks): the
// mission as it is called, each ranging round as it leaves and as it lands (how far off, or that nobody saw it),
// when it is ranged in, every round seen to hit, and the end of the mission with its score.
import { clamp, dist } from '../util.js';
import { W, RULES, OK, PRONE } from './data.js';
import { explode, addSmoke, bearing } from './combat.js';

const M = RULES.mortar, S = RULES.supp;
const ON_TARGET = 10;      // a round within this of the aim point is reported as on target

// who of a side can see a place: 'direct' the unit's own men (when a unit is given), 'observed' any other of that
// side, 'blind' nobody. h: the height of what is looked for: a man (1.5 m) for a target, PLUME for a burst, whose
// smoke and dust stand above a hedge or a wall (a building or a crest still hides it)
export const PLUME = 4;
export function watch(g, side, x, y, unit = null, h = 1.5) {
  const T = g.T, b = T.groundAt(x, y);
  const seen = (ex, ey, ez, ig) => { const L = T.los(ex, ey, ez, x, y, b, b + h, ig, 1.2); return L.frac > 0.2 && L.conceal < 1.5; };
  if (unit) for (const m of unit.men) if (m.state === OK && seen(m.x, m.y, T.groundAt(m.x, m.y) + 1.6, 1.2)) return 'direct';
  for (const e of g.eyes(side)) if (dist(e.x, e.y, x, y) <= e.R && seen(e.x, e.y, e.z, e.ig)) return 'observed';
  return 'blind';
}

// A word from the team to its side: in the log (type 'mortar' for the mission's turns, 'round' for one round; the
// LLM's report leaves the rounds out) and an event the page's radio speaks (what: the line to say).
function report(g, u, type, what, text, x, y) { g.say(u.side, type, text, x, y); g.ev({ type: 'mortar', what, side: u.side, id: u.id, x, y }); }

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
  const { see, registered, sigma } = mortarAim(g, u, x, y), n = kind === 'smoke' ? M.smokeRounds : M.rounds, state = sigma <= M.ranged ? 'ffe' : 'ranging';
  u.mission = { kind, x, y, left: n, fired: 0, air: 0, next: 0, see, registered, sigma, bx: g.rng.gauss() * sigma, by: g.rng.gauss() * sigma, state,
    landed: 0, hits: 0, told: false };      // landed: rounds down so far; hits: enemy men seen hit by them; told: the side under it has been told
  u.path = null; u.refused = null; u.low = false; u.fleeing = false;
  u.order = { type: 'fire', x: u.x, y: u.y, fx: x, fy: y, ambush: false, t: g.t, until: Infinity, smoke: kind === 'smoke' };
  const lands = Math.round(Math.max(0, u.readyAt - g.t) + M.flight[0] + d / M.flight[1]);
  const how = state === 'ffe' ? 'registered: firing for effect' : see === 'blind' ? 'nobody sees the target: unobserved' : (see === 'direct' ? 'the crew sees the target' : 'observed') + ': ranging';
  report(g, u, 'mortar', kind === 'smoke' ? 'mission_smoke' : state === 'ffe' ? 'mission_reg' : see === 'blind' ? 'mission_blind' : 'mission_obs',
    `${u.label}: ${kind === 'smoke' ? 'smoke' : 'fire'} mission on ${g.nearestLandmark(x, y).name}, ${n} ${kind === 'smoke' ? 'smoke' : 'HE'} rounds, ${how}; first round lands in ${lands} s`, x, y);
  return { ok: true };
}
function endMission(g, u) {
  const ms = u.mission;
  u.mission = null; u.order = { type: 'hold', x: u.x, y: u.y, fx: null, fy: null, ambush: false, t: g.t, done: true };
  if (!ms.fired) return;      // nothing went down the tube (it was out of rounds): that was said
  const score = ms.kind === 'smoke' ? `${ms.fired} smoke rounds` : `${ms.fired} rounds, ${ms.hits ? `${ms.hits} enemy ${ms.hits === 1 ? 'man' : 'men'} hit` : 'no hits seen'}`;
  report(g, u, 'mortar', 'complete', `${u.label}: mission on ${g.nearestLandmark(ms.x, ms.y).name} complete: ${score}`, ms.x, ms.y);
}

// one round down the tube when the crew is ready for it
export function stepMortar(g, u) {
  const ms = u.mission;
  if (u.state === 'broken') { u.mission = null; report(g, u, 'mortar', 'abandon', `${u.label} broke: the mission is abandoned`, u.x, u.y); return; }
  if (ms.left <= 0) { if (ms.air <= 0) endMission(g, u); return; }
  if (u.moving || g.t < u.readyAt || g.t < ms.next || u.state === 'pinned') return;
  const crew = u.men.filter(m => m.state === OK && m.supp < S.pinned);
  if (!crew.length) return;            // heads down: nobody serves the tube
  if ((ms.kind === 'smoke' ? u.smk : u.he) <= 0) { ms.left = 0; report(g, u, 'mortar', ms.kind === 'smoke' ? 'empty_smoke' : 'empty_he', `${u.label} is out of ${ms.kind === 'smoke' ? 'smoke' : 'HE'} rounds`, u.x, u.y); return; }
  const range = dist(u.x, u.y, ms.x, ms.y), sr = M.disp[0] + M.disp[1] * range, fl = M.flight[0] + range / M.flight[1];
  g.rounds.push({ t: g.t + fl, kind: ms.kind, side: u.side, by: u, ms, warned: false, ranging: ms.state === 'ranging',
    x: clamp(ms.x + ms.bx + g.rng.gauss() * sr, 1, g.map.w - 1), y: clamp(ms.y + ms.by + g.rng.gauss() * sr, 1, g.map.h - 1) });
  if (ms.kind === 'smoke') u.smk--; else u.he--;
  ms.left--; ms.fired++; ms.air++;
  for (const m of crew) m.firedT = g.t;
  u.firedAt = g.t;
  g.ev({ type: 'launch', w: 'mortar', side: u.side, x: u.x, y: u.y, tx: ms.x, ty: ms.y });
  // "shot": for each ranging round, which is watched down on its own, and for the first of a mission that is not
  if (ms.fired === 1 || ms.state === 'ranging') g.ev({ type: 'mortar', what: 'shot', side: u.side, id: u.id, x: u.x, y: u.y });
  // ranging, it waits to see the round land before the next; firing for effect, or blind, it keeps up its rate
  ms.next = g.t + (ms.state === 'ranging' ? fl + M.adjust : M.gap * (crew.length < 2 ? 1.6 : 1));
}

// rounds in the air come down: the whistle, the burst or the smoke, the correction if one of ours saw it fall,
// and the team's word on it
export function stepRounds(g) {
  for (let i = g.rounds.length - 1; i >= 0; i--) {
    const r = g.rounds[i];
    if (!r.warned && g.t >= r.t - M.warn) {
      r.warned = true; g.ev({ type: 'incoming', x: r.x, y: r.y });
      for (const m of g.men) if (m.state === OK && m.unit.carrierUid == null && !m.inB && dist(m.x, m.y, r.x, r.y) < M.duck) { m.supp = Math.max(m.supp, S.pinned + 6); if (!m.moving) m.stance = PRONE; }
    }
    if (g.t < r.t) continue;
    g.rounds.splice(i, 1);
    const ms = r.ms, u = r.by, k0 = u.kills;
    // whether one of ours sees it fall: its plume, judged before the burst digs its crater and lowers the spot
    const seen = u.alive && watch(g, u.side, r.x, r.y, u, PLUME) !== 'blind';
    if (r.kind === 'smoke') addSmoke(g, r.x, r.y, M.smokeR, M.smokeLife); else explode(g, r.x, r.y, W.mortar, u);
    const hit = u.kills - k0;      // enemy men this round put out of the fight
    ms.air--; ms.landed++;
    // the side under it is told once a mission, when a round lands near its men
    if (!ms.told && r.kind !== 'smoke' && g.men.some(m => m.side !== r.side && m.state === OK && m.unit.carrierUid == null && dist(m.x, m.y, r.x, r.y) < M.duck * 2)) { ms.told = true; g.say(1 - r.side, 'shelling', `Mortar fire falling on ${g.nearestLandmark(r.x, r.y).name}`, r.x, r.y); }
    if (u.mission !== ms || !u.alive) continue;
    const lm = g.nearestLandmark(ms.x, ms.y).name;
    if (seen) ms.hits += hit;
    let rangedIn = false;
    if (ms.state !== 'ffe') {
      if (seen) {
        const k = M.correct * g.rng.range(0.8, 1.2);
        ms.bx *= k; ms.by *= k; ms.sigma *= M.correct; ms.state = 'ranging';
        if (ms.sigma <= M.ranged) {
          ms.state = 'ffe'; rangedIn = true;      // the last correction is laid on in the usual time, then the rate picks up
          u.reg.push({ x: ms.x, y: ms.y }); if (u.reg.length > 4) u.reg.shift();
        }
      } else if (ms.state === 'ranging') {      // nobody saw it fall: nothing to correct by
        ms.state = 'blind'; ms.next = Math.min(ms.next, g.t + 1);
        report(g, u, 'round', 'unobserved', `${u.label}: nobody saw the round land: firing blind`, r.x, r.y);
      }
    }
    // the word on a round: every ranging round, the first round down, and any round seen to hit
    if (seen && (hit > 0 || r.ranging || ms.landed === 1)) {
      const dx = r.x - ms.x, dy = r.y - ms.y, off = Math.hypot(dx, dy);
      if (hit > 0) report(g, u, 'round', 'hit', `${u.label}: round on ${lm}: ${hit} enemy ${hit === 1 ? 'man' : 'men'} hit`, r.x, r.y);
      else if (off <= ON_TARGET) report(g, u, 'round', 'on_target', `${u.label}: round on target at ${lm}`, r.x, r.y);
      else {
        // the crew's word is short, long, left or right along the line from the tube to the target; the text gives the bearing
        const d = dist(u.x, u.y, ms.x, ms.y) || 1, ux = (ms.x - u.x) / d, uy = (ms.y - u.y) / d, along = dx * ux + dy * uy, across = dy * ux - dx * uy;
        const what = Math.abs(along) >= Math.abs(across) ? (along < 0 ? 'short' : 'long') : (across < 0 ? 'left' : 'right');
        report(g, u, 'round', what, `${u.label}: round ${Math.round(off)} m ${bearing(ms.x, ms.y, r.x, r.y)} of ${lm}${ms.state === 'ranging' ? ', correcting' : ''}`, r.x, r.y);
      }
    }
    if (rangedIn) report(g, u, 'mortar', 'ffe', `${u.label} is ranged in on ${lm}: firing for effect`, ms.x, ms.y);
  }
}
