// Describe local terrain, not safety: protection still depends on firing direction and stance.
import { F } from '../world/terrain.js';
export function groundInfo(T, x, y, building = -1) {
  if (building >= 0 || (T.flagsAt(x, y) & F.BUILDING)) return { label: 'Building cover', kind: 'hard' };
  const physical = F.BUILDING | F.HEDGE | F.WALL | F.RUBBLE | F.WRECK;
  let hard = !!(T.flagsAt(x, y) & physical), vegetation = T.vegAt(x, y);
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6, px = x + Math.cos(angle) * 3, py = y + Math.sin(angle) * 3;
    const flags = T.flagsAt(px, py);
    hard ||= !!(flags & physical);
    vegetation = Math.max(vegetation, T.vegAt(px, py));
  }
  if (hard || T.holeAt(x, y) > 0.35) return { label: 'Cover nearby', kind: 'cover' };
  if (vegetation > 0.3) return { label: 'Concealment only', kind: 'conceal' };
  return { label: 'Open ground', kind: 'open' };
}
