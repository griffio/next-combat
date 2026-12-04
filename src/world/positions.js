// Fixed earthworks: slots define capacity, the heightfield supplies protection for either side.
import { F } from './terrain.js';
import { distToSeg, clamp } from '../util.js';

const CROSSROADS_POSITIONS = [
  ['Farm trench', 'trench', 320, 510, 1.9, 7],
  ['Village trench', 'trench', 592, 580, 1.9, 7],
  ['Orchard trench', 'trench', 808, 430, 2.1, 7],
  ['West foxholes', 'foxholes', 194, 514, 1.4, 2],
  ['Garden foxholes', 'foxholes', 454, 616, 1.6, 2],
  ['East foxholes', 'foxholes', 844, 398, 2.2, 2],
];

export function makePositions(specs = CROSSROADS_POSITIONS) {
  return specs.map(([name, kind, x, y, facing, capacity], id) => {
    const ca = Math.cos(facing), sa = Math.sin(facing);
    const slots = Array.from({ length: capacity }, (_, i) => {
      const side = (i - (capacity - 1) / 2) * (kind === 'foxholes' ? 1.8 : 3);
      const back = kind === 'trench' && i % 3 === 1 ? -1.5 : 0;
      return [x + ca * back - sa * side, y + sa * back + ca * side];
    });
    return { id, name, kind, x, y, facing, capacity, slots };
  });
}

export function digPositions(T, positions) {
  for (const p of positions) {
    const radius = p.capacity * 1.5 + 6, ca = Math.cos(p.facing), sa = Math.sin(p.facing);
    T.stampRect(p.x, p.y, radius * 2, radius * 2, 0, k => {
      const x = (k % T.nx + 0.5) * T.cell, y = (Math.floor(k / T.nx) + 0.5) * T.cell;
      let d = p.kind === 'foxholes' ? Math.hypot(x - p.x, y - p.y) * 1.25 : Infinity;
      if (p.kind !== 'foxholes') for (let i = 1; i < p.slots.length; i++) d = Math.min(d, distToSeg(x, y, ...p.slots[i - 1], ...p.slots[i]));
      if (d > 4.5 || (T.flags[k] & (F.BUILDING | F.ROAD | F.WALL | F.HEDGE | F.ROCK))) return;
      const front = (x - p.x) * ca + (y - p.y) * sa;
      const floor = clamp((3.4 - d) / 1.4, 0, 1);
      const bank = front > 1 ? Math.max(0, 1 - Math.abs(d - 3.5)) * 0.22 : 0;
      T.ground[k] += bank - floor * (p.kind === 'nest' ? 0.22 : 0.65);
      T.veg[k] = 0;
      T.splat[k * 4] = 0; T.splat[k * 4 + 1] = 0; T.splat[k * 4 + 2] = Math.round(220 * Math.max(floor, bank));
      if (d <= 2.5) { T.flags[k] |= F.PREPARED; T.position[k] = p.id; }
    });
  }
}
