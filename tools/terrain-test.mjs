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
