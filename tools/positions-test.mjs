import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { Terrain, F } from '../src/world/terrain.js';
import { makePositions, digPositions } from '../src/world/positions.js';
import { makeCrossroads } from '../src/world/crossroads.js';
import { MC } from '../src/sim/nav.js';
import { explode } from '../src/sim/combat.js';
import { W } from '../src/sim/data.js';
import { OK, DEAD } from '../src/sim/data.js';

const g = new Game({ seed: 7, blueRole: 'defend' });
assert.equal(g.map.positions.length, 6);
const gun = g.unit(0, 'G1');
assert.ok(gun.position >= 0 && g.units.every(u => u === gun || u.position === -1), 'the machine-gun team starts in prepared cover');
for (const p of g.map.positions) {
  assert.equal(p.slots.length, p.capacity);
  for (const s of p.slots) {
    assert.ok(g.T.flagsAt(...s) & F.PREPARED, `${p.name}: slot is inside the excavation`);
    assert.equal(g.T.position[g.T.idx(...s)], p.id);
    assert.ok(g.nav.passable(MC.INF, ...s));
    assert.ok(!g.nav.passable(MC.TRACK, ...s));
  }
  assert.equal(g.deployCheck(0, p.capacity === 7 ? 'R1' : 'S1', p.x, p.y).ok, p.id !== gun.position);
  assert.ok(!g.deployCheck(0, 'T1', p.x, p.y).ok);
  assert.ok(!g.deployCheck(0, 'M1', p.x, p.y).ok);
}
// Every position must actually command useful ground when its occupants rise to fire.
const approaches = [[250, 515], [600, 630], [755, 480], [250, 515], [500, 620], [860, 450]];
for (const p of g.map.positions) {
  const target = approaches[p.id], base = g.T.groundAt(...target);
  const clear = p.slots.filter(s => {
    const L = g.T.los(...s, g.T.groundAt(...s) + 1.6, ...target, base, base + 1.75);
    return L.frac > 0.15 && L.conceal < 1.2;
  }).length;
  assert.ok(clear >= Math.ceil(p.capacity / 2), `${p.name}: no useful field of fire`);
}
const trench = g.map.positions[0], hole = g.map.positions[3];
assert.ok(!g.deployCheck(0, 'R1', hole.x, hole.y).ok, 'a rifle squad cannot overflow two foxholes');
assert.ok(g.deploy(0, 'R1', trench.x, trench.y).ok);
assert.equal(g.unit(0, 'R1').position, trench.id);
assert.deepEqual(g.unit(0, 'R1').men.map(m => [m.x, m.y]), trench.slots);
assert.ok(!g.deployCheck(0, 'S1', trench.x, trench.y).ok, 'a full trench refuses another team');
assert.ok(g.deploy(0, 'R1', 330, 540).ok);
assert.ok(g.deploy(0, 'S1', trench.x, trench.y).ok, 'leaving releases the slots');
assert.ok(g.deploy(0, 'C1', trench.x, trench.y).ok, 'two men and four commandos may share seven places');
const occupants = [g.unit(0, 'S1'), g.unit(0, 'C1')].flatMap(u => u.men.map(m => `${m.sx},${m.sy}`));
assert.equal(new Set(occupants).size, 6, 'shared teams never reserve the same slot');
assert.ok(!g.deployCheck(0, 'K1', trench.x, trench.y).ok, 'one spare place cannot hold a two-man team');
g.unit(0, 'S1').men.forEach(m => { m.state = DEAD; });
assert.ok(g.deploy(0, 'K1', trench.x, trench.y).ok, 'casualties release their slots');

// Preview must reserve nothing and must agree with a subsequent movement order.
const h = new Game({ seed: 4, blueRole: 'attack' }), u = h.unit(0, 'R1'), p = h.map.positions[0];
const before = h.hash(), preview = h.plan(0, u.id, { type: 'defend', x: p.x, y: p.y });
assert.ok(preview.ok && preview.position === p.id);
assert.deepEqual(preview.end, [p.x, p.y], 'prepared positions bypass formation stopping distance');
assert.equal(h.hash(), before, 'preview is read only');
assert.ok(h.order(0, u.id, { type: 'defend', x: p.x, y: p.y }).ok, 'attackers can order an approach to an empty position');
assert.deepEqual(u.path.at(-1), preview.end);
// Settle at the destination as arrival does; exercise real reservation and release for both sides.
u.path = null; u.x = p.x; u.y = p.y; h.settle(u);
assert.equal(u.position, p.id);
assert.ok(h.order(0, u.id, { type: 'move', x: 350, y: 540 }).ok);
assert.equal(u.position, -1);
const defender = h.units.find(o => o.side === 1 && o.kind === 'rifle');
defender.path = null; defender.x = p.x; defender.y = p.y; h.settle(defender);
assert.equal(defender.position, p.id, 'opponent can reuse abandoned works');
assert.ok(defender.men.every(m => m.state === OK));
assert.ok(h.positionPlan(u, p.x, p.y).ok, 'preview must not reveal an unseen enemy occupying a position');
defender.visT = h.t + 5;
assert.ok(!h.positionPlan(u, p.x, p.y).ok, 'a visible occupied position is not shown as free');

// Two teams ordered toward an empty trench do not acquire overlapping places on arrival.
const arrivals = new Game({ seed: 1, blueRole: 'defend' }), site = arrivals.map.positions[0];
for (const id of ['R1', 'R2']) {
  const team = arrivals.unit(0, id); team.path = null; team.x = site.x; team.y = site.y; arrivals.settle(team);
}
assert.equal(arrivals.unit(0, 'R1').position, site.id);
assert.equal(arrivals.unit(0, 'R2').position, -1);
assert.ok(arrivals.unit(0, 'R2').men.every(m => !(arrivals.T.flagsAt(m.sx, m.sy) & F.PREPARED)));
// A shell landing on an occupant uses the normal damage path, including casualties and crater damage.
const hit = arrivals.unit(0, 'R1').men[0];
hit.x = hit.sx; hit.y = hit.sy;
const originalRng = arrivals.rng; arrivals.rng = Object.assign(() => 0, { range: originalRng.range });
explode(arrivals, hit.x, hit.y, W.shell, null);
assert.notEqual(hit.state, OK, 'prepared cover must not make a direct shell hit harmless');

// Physical geometry, independent of map slope: cover is directional and not invulnerability.
const T = new Terrain(100, 100); T.ground.fill(5);
const model = { ...makePositions()[0], id: 0, x: 50, y: 50, facing: Math.PI / 2,
  slots: [[41, 50], [44, 48.5], [47, 50], [50, 50], [53, 48.5], [56, 50], [59, 50]] };
digPositions(T, [model]);
const base = T.groundAt(50, 50);
assert.ok(base < 4.5, 'earth is excavated, not a cosmetic cover icon');
const exposure = (x, y, height, eye = 6.6) => T.los(x, y, eye, 50, 50, base, base + height, 1.2, 1.2).frac;
const frontal = exposure(50, 90, 1), enfilade = exposure(90, 50, 1);
assert.ok(frontal < 0.65 && enfilade > frontal + 0.2, 'fire along the trench defeats its forward cover');
assert.ok(exposure(50, 90, 0.42) < frontal, 'ducking below the lip hides more of the body');
assert.ok(exposure(50, 90, 1.75) > frontal, 'standing to shoot exposes more of the body');
assert.ok(T.los(50, 50, base + 1.6, 50, 90, 5, 6.75).frac > 0.15, 'occupants can fire over the lip');
assert.equal(exposure(50, 50, 1, base + 0.6), 1, 'a burst inside the position is not screened by the parapet');
const intact = T.groundAt(50, 50); T.addCrater(50, 50, 3, 0.6);
assert.ok(T.groundAt(50, 50) < intact, 'shell craters reshape the excavation');
const a = makeCrossroads(7), b = makeCrossroads(7);
a.positions[0].slots[0][0] += 5; a.terrain.position.fill(-1);
assert.notDeepEqual(a.positions[0].slots, b.positions[0].slots);
assert.ok(b.terrain.position.some(id => id >= 0), 'matches do not share mutable position state');
console.log('PASS: optional deployment, capacity, shared slots, casualties, previews, release/reoccupation, physical protection and map isolation');
