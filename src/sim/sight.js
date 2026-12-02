// Shared eye heights: a crawling observer never gets an invisible standing-height view.
import { OK, STANCE_EYE, STAND, CROUCH, PRONE, RULES, VEHICLES } from './data.js';
export const POSTURE_NAME = ['standing', 'crouching', 'prone'];
// The highest a man is allowed to rise when firing; pinned men must stay flat.
export const firingPosture = m => m.supp >= RULES.supp.pinned || m.unit.state === 'pinned' ? PRONE : m.supp >= RULES.supp.suppressed ? CROUCH : STAND;
export function manObserver(T, m) {
  return { x: m.x, y: m.y, eyeH: m.inB ? 1.5 : STANCE_EYE[m.stance], ignore: m.inB ? RULES.building.ignore : 1.2, stance: m.stance };
}
export function unitObserver(T, u) {
  if (u.carrierUid != null) return null;
  const vehicle = VEHICLES[u.kind];
  if (vehicle) return { x: u.x, y: u.y, eyeH: vehicle.height, ignore: 2.5, stance: STAND, range: vehicle.sight, label: u.kind === 'tank' ? 'tank optics' : 'vehicle optics' };
  const m = u.men.find(m => m.state === OK && m.leader) || u.men.find(m => m.state === OK);
  if (!m) return null;
  return { ...manObserver(T, m), range: RULES.spot.R, label: m.inB ? 'window observer' : `${POSTURE_NAME[m.stance]} observer` };
}
export function movementPosture(type, tank = false) { return tank ? STAND : type === 'sneak' ? PRONE : STAND; }
