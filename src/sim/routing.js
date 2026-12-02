// Local, lazy risk estimates. Inputs are public terrain/likely defensive ground and our own contact reports.
import { RULES, STANCE_H, VEHICLES } from './data.js';
import { movementPosture } from './sight.js';
import { clamp } from '../util.js';
export class TacticalRoutes {
  constructor(game) { this.game = game; this.caches = new Map(); }
  describe(side, type, kind, path) {
    const options = this.options(side, type === 'rush' ? 'move' : type, kind), parts = [];
    let exposedM = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], length = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.ceil(length / 8));
      for (let j = 0; j < steps; j++) {
        const from = [a[0] + (b[0] - a[0]) * j / steps, a[1] + (b[1] - a[1]) * j / steps];
        const to = [a[0] + (b[0] - a[0]) * (j + 1) / steps, a[1] + (b[1] - a[1]) * (j + 1) / steps];
        const risk = options.dangerAt(this.game.nav.idx((from[0] + to[0]) / 2, (from[1] + to[1]) / 2));
        const exposed = risk > 0.25; if (exposed) exposedM += length / steps;
        parts.push({ from, to, exposed });
      }
    }
    return { parts, exposedM };
  }
  options(side, type, kind = 'rifle') {
    if (type === 'rush') return {};
    const g = this.game, T = g.T, nav = g.nav, sneak = type === 'sneak', vehicle = VEHICLES[kind];
    const contacts = g.contacts(side).filter(c => c.age <= 30);
    const key = JSON.stringify([T.revision, contacts.map(c => [c.id, Math.round(c.x / 4), Math.round(c.y / 4), Math.floor(c.age / 5), c.kind, c.inBuilding]), T.smokes.map(s => [Math.round(s.x / 2), Math.round(s.y / 2), Math.round(s.r), s.k])]);
    const profile = `${side}:${vehicle ? kind : 'foot'}:${sneak}`;
    // Stance and the terrain revision govern geometry. Contact weights and smoke can change
    // between orders without making the same observer-to-cell ray cross different ground.
    let cache = this.caches.get(profile);
    if (!cache || cache.key !== key || cache.T !== T || cache.nav !== nav) {
      const columns = Math.ceil(nav.nx / 2), size = columns * Math.ceil(nav.ny / 2);
      const previous = cache?.T === T && cache.nav === nav ? cache.rays : null;
      const rays = new Map(), values = new Float64Array(size).fill(NaN);
      const prior = !g.control && g.sides[side].role === 'attack' ? g.map.flags.flatMap(f => f.def.map(p => ({ x: p[0], y: p[1], eyeH: 1.5, ignore: 8, weight: 0.6 / (g.map.flags.length * f.def.length), range: 800 }))) : [];
      const observers = [...prior, ...contacts.map(c => ({ x: c.x, y: c.y, eyeH: VEHICLES[c.kind]?.height ?? 1.6,
        ignore: c.inBuilding || T.bldAt(c.x, c.y) >= 0 ? RULES.building.ignore + 4 : 1.2,
        weight: (1 - c.age / 35) * (c.kind === 'tank' ? 1.3 : 1), range: VEHICLES[c.kind]?.sight ?? (c.kind === 'sniper' ? 600 : 400) }))];
      for (const o of observers) {
        const id = `${o.x}:${o.y}:${o.eyeH}:${o.ignore}:${o.range}`;
        o.eye = T.groundAt(o.x, o.y) + o.eyeH;
        o.rays = rays.get(id) || previous?.get(id) || new Float64Array(size * 4);
        rays.set(id, o.rays);
      }
      const height = vehicle?.height ?? STANCE_H[movementPosture(type)];
      const evaluate = n => {
        const tx = (n % nav.nx) >> 1, ty = ((n / nav.nx) | 0) >> 1, tile = ty * columns + tx;
        if (!Number.isNaN(values[tile])) return values[tile];
        const x = Math.min(T.w - 1, (tx * 2 + 1) * nav.cell), y = Math.min(T.h - 1, (ty * 2 + 1) * nav.cell), ground = T.groundAt(x, y);
        let risk = 0, r = tile * 4;
        for (const o of observers) {
          const ray = o.rays;
          if (ray[r] === -2) continue; // range is independent of terrain
          if (ray[r] === 0 || T.sightChanged(ray[r + 3], o.x, o.y, x, y)) {
            const distance = Math.hypot(x - o.x, y - o.y);
            if (distance > o.range) { ray[r] = -2; continue; }
            const L = T.los(o.x, o.y, o.eye, x, y, ground, ground + height, o.ignore, 1.2, false);
            ray[r] = L.frac || -1;
            ray[r + 1] = L.conceal;
            ray[r + 2] = distance;
          }
          ray[r + 3] = T.revision;
          if (ray[r] < 0) continue;
          const d = ray[r + 2];
          const smoke = T.smokes.length && d >= 0.5 ? T.smokeAlong(o.x, o.y, x - o.x, y - o.y, d) : 0;
          risk += o.weight * ray[r] * Math.exp(-1.6 * (ray[r + 1] + smoke)) * (0.35 + 0.65 * (1 - d / o.range));
        }
        return values[tile] = clamp(risk, 0, 2);
      };
      cache = { key, T, nav, rays, evaluate };
      this.caches.set(profile, cache);
    }
    return { dangerAt: cache.evaluate, dangerW: RULES.coverRoute * (sneak ? RULES.sneakRoute : 1), coverW: vehicle ? 0 : sneak ? RULES.routeConceal.sneak : RULES.routeConceal.move };
  }
}
