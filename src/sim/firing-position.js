// Local firing-position estimates: only terrain and the team's ordered/known direction, never enemy units.
import { W, RULES, STANCE_EYE, STANCE_H, STAND, TANK } from './data.js';
import { firingPosture } from './sight.js';
import { ambushWaiting } from './fire-control.js';

export function firingPositionTargets(T, u, threat) {
  if (u.order.type !== 'defend' || u.fireMode === 'hold' || u.low || ['tank', 'mortar'].includes(u.kind)) return [];
  const dx = threat.x - u.x, dy = threat.y - u.y, d = Math.hypot(dx, dy);
  if (d < 2) return [];
  const weapon = W[{ sniper: 'sniper', commando: 'lmg', rocket: 'rocket', mg: 'hmg' }[u.kind]] || W.rifle;
  const reach = Math.min(160, weapon.eff, ambushWaiting(u) ? u.ambushRange : Infinity, d);
  return [.4, .75, 1].map(k => ({ x: u.x + dx / d * reach * k, y: u.y + dy / d * reach * k }))
    .filter(p => T.inBounds(p.x, p.y));
}

export function firingPositionQuality(T, m, x, y, targets, window = false) {
  if (!targets.length) return 0;
  const eyeH = window || m.w === 'rocket' ? 1.5 : STANCE_EYE[firingPosture(m)];
  const eye = T.groundAt(x, y) + eyeH, height = m.w === 'rocket' ? TANK.height : STANCE_H[STAND];
  let score = 0;
  for (const p of targets) {
    const base = T.groundAt(p.x, p.y);
    const L = T.los(x, y, eye, p.x, p.y, base, base + height, window ? RULES.building.ignore : 1.2, T.bldAt(p.x, p.y) >= 0 ? RULES.building.ignore : 1.2);
    if (L.frac > .15) score += L.frac * Math.exp(-1.2 * L.conceal);
  }
  return score / targets.length;
}
