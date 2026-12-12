// Run the existing placement rules on a private team and RNG. Only our own troops may affect a preview.
import { unitObserver } from '../sim/sight.js';
import { isVehicle } from '../sim/data.js';
import { dist, distToSeg } from '../util.js';

export function wadiPosts(map, buildings) {
  return [...map.positions, ...buildings.filter(b => b.capacity && b.state !== 2)];
}

export function wadiPostAt(posts, x, y, radius) {
  let closest = null, best = Infinity;
  for (const post of posts) {
    const wall = post.kind === 'wall';
    const d = wall ? distToSeg(x, y, ...post.slots[0], ...post.slots.at(-1)) : dist(x, y, post.x, post.y);
    if (d > (wall ? Math.max(radius, 8) : radius) || d > best) continue;
    closest = post;
    best = d;
  }
  return closest;
}

export function wadiOrderPost(game, x, y, radius) {
  const bay = game.buildings[game.T.bldAt(x, y)];
  return game.map.positions[bay?.wallPost] ?? wadiPostAt(game.map.positions, x, y, radius);
}

export function deploymentPreview(g, drag, side) {
  const u = drag?.u;
  if (!u || !u.alive || u.carrierUid != null || u.side !== side || g.started || g.tickN > 0 || !drag.check?.ok || !Number.isFinite(drag.x) || !Number.isFinite(drag.y) || typeof g.rng.clone !== 'function') return null;
  const team = { ...u, x: drag.x, y: drag.y, px: drag.x, py: drag.y, path: null, bld: -1, position: -1, moving: false, settled: false };
  team.men = u.men.map(m => ({ ...m, unit: team, moving: false }));
  const world = Object.create(g);
  world.rng = g.rng.clone();
  world.units = g.units.filter(o => o.side === side).map(o => o === u ? team : o);
  world.men = world.units.flatMap(o => o.men);
  team.order = world.startOrder(team);
  if (!isVehicle(u.kind)) {
    world.settle(team);
    for (const m of team.men) {
      m.x = m.px = m.sx; m.y = m.py = m.sy;
      m.inB = team.bld >= 0 && g.T.bldAt(m.x, m.y) === team.bld;
    }
  } else team.facing = drag.check.facing ?? u.facing;
  return team;
}

// An invalid drop has no prospective observer; showing the old position would make it look valid.
export function deploymentObserver(g, selected, deploying, drag, preview) {
  if (selected.size !== 1) return null;
  const u = g.units[[...selected][0]];
  if (!u?.alive) return null;
  if (deploying && drag?.u.uid === u.uid) return preview ? unitObserver(g.T, preview) : null;
  return unitObserver(g.T, u);
}

export function deploymentLaneUnits(g, selected, deploying, drag, preview) {
  return [...selected].flatMap(uid => {
    if (deploying && drag?.u.uid === uid) return preview ? [preview] : [];
    return g.units[uid] ? [g.units[uid]] : [];
  });
}
