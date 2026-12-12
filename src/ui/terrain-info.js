// Describe local terrain, not safety: protection still depends on firing direction and stance.
import { F } from '../world/terrain.js';
export function groundInfo(T, x, y, building = -1) {
  const here = T.flagsAt(x, y);
  if (here & F.WATER) return { label: 'Deep water', kind: 'open' };
  if ((here & (F.ROCK | F.BUILDING)) === (F.ROCK | F.BUILDING)) return { label: 'Solid structure · Impassable', kind: 'hard' };
  if (here & F.ROCK) return { label: 'Rock outcrop · Impassable', kind: 'hard' };
  if (here & F.WIRE) return { label: 'Wire · Slow on foot · Vehicles use gate', kind: 'open' };
  if (here & F.BRIDGE) return { label: here & F.FOOT_ONLY ? 'Footbridge' : 'Road bridge', kind: 'open' };
  if (here & F.FOOT_ONLY) {
    if (here & F.PREPARED) return { label: 'Prepared cover · Infantry only', kind: 'prepared' };
    return { label: here & F.ROAD ? 'Shallow ford · Infantry only' : 'Infantry only', kind: 'open' };
  }
  if (building >= 0 || (here & F.BUILDING)) return { label: 'Building cover', kind: 'hard' };
  if (here & F.PREPARED) return { label: 'Prepared cover', kind: 'prepared' };
  const physical = F.BUILDING | F.HEDGE | F.WALL | F.RUBBLE | F.WRECK | F.ROCK;
  let hard = !!(here & physical), vegetation = T.vegAt(x, y);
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
