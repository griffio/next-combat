// Eight coarse world bearings from rounds actually suppressing a team. No source position or identity is kept.
import { RULES } from './data.js';
import { normAngle } from '../util.js';
const COMPASS = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];

export function noteIncomingFire(u, time, x, y, fromX, fromY, amount) {
  if (!(amount > 0) || ![time, x, y, fromX, fromY, amount].every(Number.isFinite) || (fromX - x) ** 2 + (fromY - y) ** 2 < 1) return;
  const sector = (Math.round(Math.atan2(fromY - y, fromX - x) / (Math.PI / 4)) + 8) % 8;
  const bins = u.incomingFire || (u.incomingFire = Array(8).fill(null)), old = bins[sector];
  const pressure = old ? old.pressure * Math.exp(-Math.max(0, time - old.t) / RULES.incomingFire.decay) : 0;
  bins[sector] = { t: time, pressure: Math.min(100, pressure + amount) };
}

export function incomingFire(u, time) {
  const sectors = [], R = RULES.incomingFire;
  if (u?.alive) for (let i = 0; i < (u.incomingFire?.length || 0); i++) {
    const p = u.incomingFire[i]; if (!p || time < p.t || time - p.t >= R.life) continue;
    const pressure = p.pressure * Math.exp(-(time - p.t) / R.decay);
    // Keep a significant warning readable until its fading bearing itself disappears.
    if (pressure >= R.visible) sectors.push({ sector: i, angle: i * Math.PI / 4, bearing: COMPASS[i], pressure, strong: p.pressure >= R.warning });
  }
  const strong = sectors.filter(s => s.strong);
  const crossfire = strong.some((a, i) => strong.slice(i + 1).some(b => Math.abs(normAngle(a.angle - b.angle)) >= Math.PI / 2 - 1e-6));
  const flanked = strong.some(s => Math.abs(normAngle(s.angle - (u.facing || 0))) > 1.75);
  return { sectors, crossfire, flanked, bearings: sectors.map(s => s.bearing).join(' / ') };
}
