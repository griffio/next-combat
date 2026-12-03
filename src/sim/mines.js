import { dist, distToSeg } from '../util.js';
import { F } from '../world/terrain.js';
import { casualty, damageVehicle, explode } from './combat.js';
import { OK, TANK, VEHICLES } from './data.js';
import { MC } from './nav.js';

export const MINES = {
  ap: { name: 'Anti-personnel mine', count: 6, trigger: 1.8, he: { power: 1, r: 4.5 } },
  at: { name: 'Anti-tank mine', count: 3, trigger: TANK.wid / 2 + 0.65, he: { power: 1.4, r: 5.5 }, pen: 60, vsVeh: 155, immobilises: true },
};

export function minesLeft(g, side, kind) {
  if (g.map.allowMines === false) return 0;
  return MINES[kind].count - g.mines.filter(m => m.side === side && m.kind === kind).length;
}

function deploymentFailure(g, side) {
  if (g.started || g.tickN > 0) return 'the battle has begun';
  if (side !== g.defender) return 'mines are available to defenders only';
  return null;
}

export function mineCheck(g, side, kind, x, y) {
  const why = deploymentFailure(g, side);
  if (why) return { ok: false, why };
  if (!Object.hasOwn(MINES, kind)) return { ok: false, why: 'unknown mine type' };
  if (![x, y].every(Number.isFinite)) return { ok: false, why: 'no place given' };
  if (!minesLeft(g, side, kind)) return { ok: false, why: 'no mines of this type left' };
  const z = g.zone(side);
  if (x < z[0] || x > z[2] || y < z[1] || y > z[3]) return { ok: false, why: 'outside the deployment zone' };
  const cls = kind === 'at' ? MC.TRACK : MC.INF;
  if ((g.T.flagsAt(x, y) & (F.BUILDING | F.WALL | F.HEDGE | F.PREPARED)) || !g.nav.passable(cls, x, y)) return { ok: false, why: 'choose clear ground' };
  if (g.mines.some(m => dist(x, y, m.x, m.y) < 5)) return { ok: false, why: 'too close to another mine' };
  return { ok: true };
}

export function placeMine(g, side, kind, x, y) {
  const check = mineCheck(g, side, kind, x, y);
  if (!check.ok) return check;
  const mine = { side, kind, x, y, spent: false, kills: 0 };
  g.mines.push(mine);
  return { ok: true, mine };
}

export function removeMine(g, side, mine) {
  const why = deploymentFailure(g, side);
  if (why) return { ok: false, why };
  const i = g.mines.indexOf(mine);
  if (i < 0 || mine.side !== side) return { ok: false, why: 'choose one of your mines' };
  g.mines.splice(i, 1);
  return { ok: true };
}

export function stepMines(g) {
  for (const mine of g.mines) {
    if (mine.spent) continue;
    const { x, y, side, kind } = mine, spec = MINES[kind];
    const crossed = (u, r = spec.trigger) => u.side !== side && distToSeg(x, y, u.px, u.py, u.x, u.y) <= r;
    const tank = kind === 'at' ? g.vehicles.find(u => u.alive && crossed(u, VEHICLES[u.kind].wid / 2 + 0.65)) : null;
    const man = kind === 'ap' ? g.men.find(m => m.state === OK && m.unit.carrierUid == null && !m.inB && crossed(m)) : null;
    if (!tank && !man) continue;
    mine.spent = true;
    const cause = `by an ${spec.name.toLowerCase()}`;
    g.say(-1, 'mine', `${spec.name} detonated near ${g.nearestLandmark(x, y).name}`, x, y);
    if (man) casualty(g, man, 0.55, mine, cause);
    if (tank) damageVehicle(g, tank, spec, x, y, mine, false);
    explode(g, x, y, spec, mine, tank, { excludeSide: side, cause });
  }
}
