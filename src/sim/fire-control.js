// Fire discipline is independent of movement. A silent team still observes and reports contacts.
import { RULES, isVehicle } from './data.js';
import { normAngle } from '../util.js';
export const FIRE_MODES = ['free', 'ambush', 'hold'];
export const supportsFireControl = u => !isVehicle(u.kind) && u.kind !== 'mortar' && u.carrierUid == null;
export const ambushWaiting = u => u.fireMode === 'ambush' && !u.sprung;
const AMBUSH_REASONS = {
  target: 'opened fire on a visible target in the trigger sector',
  close: 'opened fire in close self-defence',
  suppression: 'heavy incoming fire released fire discipline',
  casualty: 'a casualty released fire discipline',
  blast: 'a close blast released fire discipline',
};
// Report only the transition, at our own position. Incoming fire never reveals an unseen shooter's position.
export function springAmbush(g, u, reason) {
  if (!ambushWaiting(u)) return false;
  u.sprung = true;
  const forced = reason !== 'target' && reason !== 'close', explanation = AMBUSH_REASONS[reason];
  const at = g.nearestLandmark(u.x, u.y).name;
  const text = `${u.id} ambush ${forced ? 'disrupted' : 'sprung'} near ${at}: ${explanation}`;
  u.ambushReport = { t: g.t, reason, forced, explanation };
  g.ev({ type: 'ambush', side: u.side, uid: u.uid, id: u.id, x: u.x, y: u.y, at, reason, forced, text });
  g.say(u.side, 'ambush', text, u.x, u.y);
  return true;
}
export function mayEngage(u, x, y, fromX = u.x, fromY = u.y) {
  if (u.fireMode === 'hold') return false;
  if (!ambushWaiting(u)) return true;
  const d = Math.hypot(x - fromX, y - fromY);
  return d <= RULES.ambushClose || (d <= u.ambushRange && Math.abs(normAngle(Math.atan2(y - fromY, x - fromX) - u.facing)) <= RULES.ambushArc);
}
