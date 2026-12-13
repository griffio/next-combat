// Team morale (ported from Pixel Ops). A man's suppression is his seconds; a team's morale is its minutes: 0..100, down
// with casualties, sustained fire, shellfire, enemy armour it cannot answer and friends breaking nearby; back up when it
// is calm, faster in a building or near friends, never above what its strength allows. Four states with hysteresis:
// steady; shaken (aims worse); pinned (flat, refuses to advance on an enemy it can see); broken (drops its orders and runs
// for cover out of the enemy's sight, takes no order until it rallies). A team is also pinned, whatever its morale, while
// at least half its men have their heads down under fire.
import { dist } from '../util.js';
import { MC } from './nav.js';
import { RULES, UNITS, isVehicle, OK } from './data.js';

const M = RULES.morale;

export function stepMorale(g, dt) {
  const t = g.t;
  for (const u of g.units) {
    if (!u.alive || isVehicle(u.kind) || u.carrierUid != null) continue;
    const fit = u.men.filter(m => m.state === OK);
    if (!fit.length) continue;
    const fireThreshold = RULES.supp.suppressed * (u.underFire ? 0.5 : 1);
    const underFire = fit.some(m => m.supp >= fireThreshold);
    if (underFire && !u.underFire) g.ev({ type: 'underfire', side: u.side, id: u.id, x: u.x, y: u.y });
    u.underFire = underFire;
    // the nearest enemy in sight; remembered for a while after he drops out of it
    let th = null, td = M.threatRadius;
    for (const e of g.units) if (e.side !== u.side && e.alive && e.visT > t) { const d = dist(u.x, u.y, e.x, e.y); if (d < td) { td = d; th = e; } }
    if (th) { u.threat = { x: th.x, y: th.y, d: td, tank: th.kind === 'tank' }; u.threatT = t; }
    else if (u.threat && t - u.threatT > 20) u.threat = null;

    const strength = fit.length / u.men.length, weak = 1 + (1 - strength), inB = u.bld >= 0;
    let drain = (u.suppAvg / 100) * M.suppDrain;
    if (th && th.kind === 'tank' && td < M.tankRadius && !(u.kind === 'rocket' && u.rockets > 0)) drain += M.tankDrain;
    u.morale = Math.max(0, u.morale - drain * weak * (inB ? 0.6 : 1) * (UNITS[u.kind].moraleLoss || 1) * dt);
    const calm = u.suppAvg < 12 && t - u.hitAt > M.calmAfter && !fit.some(m => m.target);
    if (calm) {
      const cap = M.capBase + (100 - M.capBase) * strength;
      if (u.morale < cap) {
        const friends = g.units.some(o => o !== u && o.side === u.side && o.alive && o.carrierUid == null && o.state !== 'broken' && dist(o.x, o.y, u.x, u.y) < M.friendRadius);
        u.morale = Math.min(cap, u.morale + (u.mstate === 'broken' && !th ? M.recoverBroken : M.recover) * (inB ? M.inBuilding : friends ? M.friends : 1) * dt);
      }
    }
    const s = u.mstate, v = u.morale;
    let next = s;
    if (s === 'steady') { if (v < M.shaken[0]) next = 'shaken'; }
    else if (s === 'shaken') { if (v < M.pinned[0]) next = 'pinned'; else if (v >= M.shaken[1]) next = 'steady'; }
    else if (s === 'pinned') { if (v < M.broken[0]) next = 'broken'; else if (v >= M.pinned[1]) next = 'shaken'; }
    else if (v >= M.broken[1]) next = 'pinned';
    if (next !== s) { u.mstate = next; if (next === 'broken') breakUnit(g, u); else if (s === 'broken') rally(g, u); }

    const down = fit.filter(m => m.supp >= RULES.supp.pinned).length;
    u.pinned = u.pinned ? down * 3 >= fit.length : down * 2 >= fit.length;      // comes off only when under a third are still flat
    const prev = u.state;
    u.state = u.mstate === 'broken' ? 'broken' : (u.mstate === 'pinned' || u.pinned) ? 'pinned' : u.mstate;
    if (u.state !== prev) {
      g.ev({ type: 'state', side: u.side, id: u.id, state: u.state, was: prev, x: u.x, y: u.y });
      // said once per spell: a team under fire flickers in and out of pinned
      if ((u.state === 'pinned' || u.state === 'broken' || prev === 'broken') && !(u.saidState === u.state && g.t - u.saidT < 30)) { u.saidState = u.state; u.saidT = g.t; g.say(u.side, 'state', `${u.label} (${g.leaderName(u)}) is ${u.state}`, u.x, u.y); }
    }
    if (u.mstate === 'broken' && !u.wadiExit) flee(g, u);
  }
}

function breakUnit(g, u) {
  u.fleeing = true; u.fleeAt = -99; u.path = null; u.bld = -1; u.position = -1; u.settled = false; u.low = false; u.mission = null;
  u.heldFacing = null;
  for (const m of u.men) m.inB = false;
  u.order = { type: 'hold', x: u.x, y: u.y, fx: null, fy: null, ambush: u.fireMode === 'ambush', t: g.t };
  for (const m of u.men) m.target = null;
  for (const o of g.units) if (o !== u && o.side === u.side && o.alive && !isVehicle(o.kind) && o.carrierUid == null && dist(o.x, o.y, u.x, u.y) < M.breakRadius) o.morale = Math.max(0, o.morale - M.nearBreak * (UNITS[o.kind].moraleLoss || 1));
}
function rally(g, u) {
  if (u.wadiExit) return;     // once committed to an exit, regroup off the battlefield
  u.fleeing = false; u.path = null; u.settled = false;
  u.order = { type: 'hold', x: u.x, y: u.y, fx: null, fy: null, ambush: u.fireMode === 'ambush', t: g.t };
  for (const m of u.men) m.crossingPath = null;
}

// where a broken team runs: a spot about fleeRun metres off that the threat cannot see, away from him; if it has no
// threat in mind it stays where it is and waits to steady
function flee(g, u) {
  const th = u.threat, T = g.T;
  if (!th) { u.fleeing = false; return; }
  if (u.path && g.t - u.fleeAt < 6) return;
  if (!u.path && g.t - u.fleeAt < 2) return;
  const away = Math.atan2(u.y - th.y, u.x - th.x), ez = T.groundAt(th.x, th.y) + 1.6;
  let best = null, bs = -1e9;
  for (let k = -3; k <= 3; k++) for (const r of [M.fleeRun, M.fleeRun * 0.6]) {
    const a = away + k * 0.35, x = u.x + Math.cos(a) * r, y = u.y + Math.sin(a) * r;
    if (x < 6 || y < 6 || x > g.map.w - 6 || y > g.map.h - 6 || !g.nav.passable(MC.INF, x, y)) continue;
    const b = T.groundAt(x, y), L = T.los(th.x, th.y, ez, x, y, b, b + 1.0);
    const s = (L.frac <= 0 ? 3 : -L.frac) + Math.min(L.conceal, 2) + T.vegAt(x, y) + r / 60 - Math.abs(k) * 0.15;
    if (s > bs) { bs = s; best = [x, y]; }
  }
  if (!best) return;
  const path = g.nav.find(MC.INF, u.x, u.y, best[0], best[1]);
  if (!path || path.length < 2) return;
  fleeAlong(g, u, path);
}

export function fleeAlong(g, u, path) {
  u.path = path; u.pathI = 1; u.fleeing = true; u.fleeAt = g.t; u.bld = -1; u.position = -1; u.settled = false;
  u.heldFacing = null;
  for (const m of u.men) { m.inB = false; m.crossingPath = null; }
}
