import assert from 'node:assert/strict';
import { Terrain, F } from '../src/world/terrain.js';
import { makeCrossroads } from '../src/world/crossroads.js';
import { groundInfo } from '../src/ui/terrain-info.js';
import { Nav, MC } from '../src/sim/nav.js';
const T = new Terrain(60, 60);
assert.equal(groundInfo(T, 30, 30).kind, 'open');
T.veg[T.idx(30, 30)] = 0.7;
assert.equal(groundInfo(T, 30, 30).kind, 'conceal');
T.stampLine(33, 20, 33, 40, 2.2, k => { T.flags[k] |= F.WALL; T.obj[k] = 1.2; });
assert.equal(groundInfo(T, 30, 30).kind, 'cover');
T.stampRect(30, 30, 8, 8, 0, k => { T.flags[k] |= F.BUILDING; });
assert.equal(groundInfo(T, 30, 30).kind, 'hard');
for (const seed of [1, 7, 30]) {
  const map = makeCrossroads(seed), nav = new Nav(map.terrain);
  assert.ok(map.crossings.length > 0);
  for (const { x, y } of map.crossings) {
    assert.equal(map.terrain.flagsAt(x, y) & (F.HEDGE | F.WALL | F.BUILDING), 0, `blocked crossing ${x},${y}`);
    assert.ok(nav.passable(MC.INF, x, y));
    assert.ok(nav.passable(MC.TRACK, x, y));
  }
}
console.log('PASS: cover distinguishes concealment; field entrances are clear and passable across three seeds');

// These fixtures describe the intended battlefield, independently of its implementation.
// Use real, outward-facing window slots: a building centre can give a false clear line through its own walls.
const approaches = [
  { name: 'Farm', posts: [[230, 442], [274, 428]], crossing: [[250, 500], [250, 515], [265, 525]], flank: [[150, 560], [160, 500]], route: [[148, 660], [150, 560], [160, 500], [182, 474]] },
  { name: 'Village', posts: [[476, 584], [526, 592]], crossing: [[500, 620], [500, 570], [500, 550]], flank: [[420, 615], [420, 555]], route: [[420, 690], [420, 615], [420, 555], [430, 520]] },
  { name: 'Orchard', posts: [[726, 400], [780, 394]], crossing: [[750, 470], [755, 480], [760, 490]], flank: [[885, 575], [875, 490], [842, 438]], route: [[890, 690], [885, 575], [875, 490], [842, 438]] },
];
const visible = (map, building, p, height) => {
  const T = map.terrain, base = T.groundAt(...p);
  return Math.max(...building.slots.filter(s => s[2] * (p[0] - building.x) + s[3] * (p[1] - building.y) > 0).map(s => {
    const L = T.los(s[0], s[1], T.groundAt(s[0], s[1]) + 1.5, ...p, base, base + height, 8, 1.2);
    return L.frac * Math.exp(-1.2 * L.conceal);
  }));
};
for (const seed of [1, 4, 6, 7, 11, 18, 21, 30]) {
  const map = makeCrossroads(seed), nav = new Nav(map.terrain);
  for (const a of approaches) {
    const posts = a.posts.map(p => map.buildings.find(b => b.x === p[0] && b.y === p[1]));
    assert.ok(posts.every(Boolean), `${a.name}: missing firing position`);
    for (const p of a.crossing) {
      for (const b of posts) {
        assert.ok(Math.hypot(b.x - p[0], b.y - p[1]) < 200, `${a.name}: crossing outside effective rifle range`);
        assert.ok(visible(map, b, p, 1.75) > 0.2, `${a.name}, seed ${seed}: crossing ${p} lacks overlapping fire`);
      }
      const vectors = posts.map(b => [b.x - p[0], b.y - p[1]]);
      const cosine = (vectors[0][0] * vectors[1][0] + vectors[0][1] * vectors[1][1]) / (Math.hypot(...vectors[0]) * Math.hypot(...vectors[1]));
      assert.ok(cosine < Math.cos(20 * Math.PI / 180), `${a.name}: firing positions must have separated angles`);
    }
    for (const p of a.flank) for (const b of posts)
      assert.ok(visible(map, b, p, 0.42) < 0.15, `${a.name}, seed ${seed}: low flank ${p} is exposed to ${b.name}`);
    let masked = 0, samples = 0;
    for (let i = 1; i < a.route.length; i++) {
      const path = nav.find(MC.INF, ...a.route[i - 1], ...a.route[i]);
      assert.ok(path && !path.partial, `${a.name}: flanking route is unreachable`);
      const [from, to] = [a.route[i - 1], a.route[i]], steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 10);
      for (let j = 0; j <= steps; j++) {
        const p = [from[0] + (to[0] - from[0]) * j / steps, from[1] + (to[1] - from[1]) * j / steps];
        samples++; if (posts.every(b => visible(map, b, p, 0.42) < 0.15)) masked++;
      }
    }
    assert.ok(masked / samples > 0.75, `${a.name}, seed ${seed}: too much of the low route is exposed`);
  }
}
console.log('PASS: three approaches have separated overlapping fire, masked low movement and reachable flanks across eight seeds');
