import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Scene, spriteNames } from '../src/gpu/scene.js';
import { Gfx } from '../src/gpu/gfx.js';
import { LightMap } from '../src/gpu/light-map.js';
import { IFLOATS, Renderer } from '../src/gpu/renderer.js';
import { buildRoadIndex, ROAD_TILE, ROAD_SEGMENT_WORDS } from '../src/gpu/road-index.js';
import { surfaceTones, groundCover } from '../src/gpu/ground-detail.js';
import { prepareWadiNight, TerrainPerf } from '../src/ui/terrain-perf.js';
import { stampVehicleTracks, vehicleDamage, vehicleSurface } from '../src/gpu/vehicle-effects.js';
import { DK, K } from '../src/kinds.js';
import { damageBuilding, damageVehicle } from '../src/sim/combat.js';
import { Game } from '../src/sim/game.js';
import { lightAt } from '../src/sim/light.js';
import { MINES } from '../src/sim/mines.js';
import { F } from '../src/world/terrain.js';
import { TANK, WADI_WIRE, WRECK_FIRE } from '../src/sim/data.js';

const g = new Game({ seed: 2 }), map = g.map;
const readJSON = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const spriteMan = readJSON('../assets/atlas/manifest.json');
assert.ok(spriteNames().every(name => spriteMan.sprites[name]), 'all renderer sprites are packed');
function atlasArt(scene, name) {
  const { n, data } = scene.alpha;
  const sprite = spriteMan.sprites[name], uv = sprite.uv.map(Math.fround);
  const kind = sprite.localRelief ? K.LIT_ATLAS : K.ATLAS;
  const instances = [];
  for (let i = 0; i < n; i++) {
    const start = i * IFLOATS;
    if (data[start + 5] === kind && uv.every((coordinate, j) => data[start + 12 + j] === coordinate)) {
      instances.push(data.subarray(start, start + IFLOATS));
    }
  }
  return instances;
}

assert.equal(map.props.filter(p => p.kind === 'grave').length, 9);
assert.equal(map.props.filter(p => p.kind === 'fruit').length, 3);
assert.ok(map.props.every(p => !(g.T.flagsAt(p.x, p.y) & (F.BUILDING | F.PREPARED | F.WALL | F.HEDGE))));
assert.ok(map.trees.some(t => t.orchard && t.crownY !== t.y));
assert.equal(g.T.splat[g.T.idx(746, 426) * 4 + 2] > 110, true, 'orchard lane has worn ground');

const road = (x, y) => ({ w: 4, pts: [[x, y], [x + 16, y]] });
const manyRoads = Array.from({ length: 64 }, (_, i) => road((i % 8) * 64, Math.floor(i / 8) * 64));
manyRoads.push({ w: 8, profile: 1, pts: [[511, 613], [544, 647], [580, 647]] });
const roadIndex = buildRoadIndex(640, 700, manyRoads);
const segmentsAt = (x, y) => {
  const tile = Math.floor(y / ROAD_TILE) * roadIndex[0] + Math.floor(x / ROAD_TILE);
  const range = roadIndex[3] + tile * 2;
  return roadIndex.slice(roadIndex[range], roadIndex[range] + roadIndex[range + 1]);
};
assert.equal(roadIndex[2], 66, 'the index accepts more segments than the baseline uniform held');
assert.ok(segmentsAt(512, 640).includes(64) && segmentsAt(545, 646).includes(65), 'a bend is indexed across tile boundaries');
assert.ok(!segmentsAt(40, 41).includes(64));
const indexedFloats = new Float32Array(roadIndex.buffer);
assert.ok(indexedFloats[4 + 65 * ROAD_SEGMENT_WORDS + 5] > 47, 'road wear follows cumulative distance');
const tones = surfaceTones(map);
const toneAt = (x, y) => tones.data[Math.floor(y / 4) * tones.nx + Math.floor(x / 4)];
assert.equal(toneAt(15, 15), 128);
assert.notEqual(toneAt(320, 675), toneAt(450, 675), 'neighbouring fields have distinct tones');
const cover = groundCover(map);
assert.deepEqual(cover, groundCover(map), 'ground cover is reproducible across map loads');
const coverPoints = [...cover.values()].flat();
assert.equal(new Set(coverPoints.map(p => p.type)).size, 4);
assert.ok(coverPoints.every(p => !(g.T.flagsAt(p.x, p.y) & (F.BUILDING | F.ROAD | F.WALL | F.HEDGE | F.PREPARED))));

const styles = [[425, 450], [200, 340], [745, 429], [546, 460], [250, 463], [450, 685]].map(([x, y]) => vehicleSurface(map, x, y));
assert.equal(new Set(styles.map(s => s.id)).size, styles.length, 'grass, field, dirt, cobbles, mud and stubble differ');
assert.ok(styles[1].opacity > styles[3].opacity && styles[4].muddy);
assert.ok(styles[1].dust[3] > styles[3].dust[3]);
const marks = [], r = { spriteMan, addDecal: (...args) => marks.push(args) };
const trail = { x: null }, vehicle = { x: 250, y: 470 };
stampVehicleTracks(r, map, vehicle, trail);
assert.equal(marks.length, 0, 'first sample only locates the tank');
vehicle.y = 459;
stampVehicleTracks(r, map, vehicle, trail);
assert.ok(marks.length >= 4 && marks.every(m => m[0] === DK.TRACK && Math.floor(m[6]) === styles[4].id));
const count = marks.length;
vehicle.y = 420;
stampVehicleTracks(r, map, vehicle, trail);
assert.equal(marks.length, count, 'relocating a unit cannot leave a spurious trail');

const tank = g.unit(0, 'T1'), tank2 = g.unit(1, 'T1');
Object.assign(tank, { x: 253, px: 253, y: 447, py: 447, dir: 0, pdir: 0, hp: 205 });
damageVehicle(g, tank, MINES.at, tank.x, tank.y - 2, null, false);
assert.deepEqual(vehicleDamage(tank), { wear: 1 - tank.hp / 300, track: -1, smoking: true });
damageVehicle(g, tank2, MINES.at, tank2.x, tank2.y + 2, null, false);
assert.equal(tank2.trackSide, Math.cos(tank2.dir) < 0 ? -1 : 1);
assert.equal(vehicleDamage(tank2).smoking, tank2.hp <= 120);

const barn = g.buildings.find(b => b.name === 'Barn'), shed = g.buildings.find(b => b.name === 'Gate Shed');
damageBuilding(g, barn, barn.hp0 / 2, null);
damageBuilding(g, shed, shed.hp0, null);
const scene = new Scene(r);
scene.setMap(map);
const gateRect = [218, 430, 281, 490];
const gateView = { cam: { x: 250, y: 460, zoom: 24 }, px: 1 };
const hasFarmProp = () => Array.from({ length: scene.alpha.n }, (_, i) => scene.alpha.data[i * IFLOATS + 5]).includes(K.SCENERY_PROP);
scene.build(g, gateView, gateRect);
assert.ok(scene.groundCount > 0 && scene.groundCount < 300, 'drawing close ground cover is bounded by the visible tiles');
assert.ok(hasFarmProp());
scene.build(g, { ...gateView, terrainDetail: false }, gateRect);
assert.equal(scene.groundCount, 0, 'baseline disables enhanced scenery');
assert.ok(!hasFarmProp());
scene.build(g, { ...gateView, cam: { ...gateView.cam, zoom: 3 } }, gateRect);
assert.equal(scene.groundCount, 0, 'subpixel ground cover is culled in the tactical view');
scene.build(g, { cam: { x: 250, y: 440, zoom: 4 }, dt: 0.1, side: 0 }, [190, 370, 310, 480]);
const instances = Array.from({ length: scene.alpha.n }, (_, i) => scene.alpha.data.subarray(i * IFLOATS, (i + 1) * IFLOATS));
const tankSprite = instances.find(v => v[0] === tank.x && v[1] === tank.y && v[5] === K.ATLAS && v[6] < -0.6 && v[7] === -2.25);
const tankAtlas = spriteMan.sprites.tank_blue_hull;
assert.ok(tankSprite);
const closeViewScale = 1.2;
assert.ok(Math.abs(tankSprite[2] / tankAtlas.half[0] * tankAtlas.len - TANK.hullLength * closeViewScale) < 1e-4, 'close view uses the enlarged hull length');
assert.ok(Math.abs(tankSprite[3] / tankAtlas.half[1] * tankAtlas.wid - TANK.hullWidth * closeViewScale) < 1e-4, 'close view scales the hull width proportionally');
assert.ok(scene.fx.p.some(p => p.kind === K.SMOKE && p.c[3] >= 0.5), 'critical damage emits dark smoke');
assert.ok(instances.some(v => v[0] === barn.x && v[1] === barn.y && v[5] === K.ROOF && v[6] === 0.5));
assert.ok(instances.some(v => v[0] === shed.x && v[1] === shed.y && v[5] === K.ROOF && v[2] > shed.w / 2 + 2 && v[14] === 2));

const church = g.buildings.find(b => b.name === 'Church');
const fire = { kind: 'flame', x: church.x, y: church.y, bld: church.id, r: 6, start: 0.25, until: 16.25 };
g.fires.push(fire);
const rect = [475, 390, 600, 500], view = { cam: { x: 540, y: 450, zoom: 4 }, dt: 0.3, side: 0 };
scene.fx.handle({ type: 'flame', x: 520, y: 445, tx: 535, ty: 445, building: true }, g);
const spritesOf = kind => Array.from({ length: scene.add.n }, (_, i) => scene.add.data.subarray(i * IFLOATS, (i + 1) * IFLOATS)).filter(i => i[5] === kind);
g.t = 0.3;
scene.build(g, view, rect);
const [jet] = spritesOf(K.FLAME_JET);
assert.equal(jet[2], 7.5, 'the continuous jet spans the muzzle-to-impact distance');
assert.equal(jet[12], 1, 'the stream reaches the target');
g.t = 3;
scene.build(g, { ...view, dt: 2.7 }, rect);
assert.equal(spritesOf(K.FLAME_JET).length, 0, 'the stream drains away while the target keeps burning');
assert.ok(spritesOf(K.FIRE).length >= 5, 'multiple flames burn across the ignited footprint');
assert.ok(scene.fx.p.some(p => p.kind === K.SMOKE && p.c[0] < 0.09), 'an ignited site generates dark smoke');
assert.ok(scene.lights(g, rect, 8).some(light => light.x === church.x && light.y === church.y && light.i > 0.9));
g.t = fire.until + 1;
scene.build(g, { ...view, dt: 0 }, rect);
assert.ok(!scene.lights(g, rect, 8).some(light => light.x === church.x && light.y === church.y && light.i > 0));

// Keep the Church caster when only its dusk shadow intersects the view.
const gfx = new Gfx({ ...r, canvas: { width: 486, height: 900 }, syncTerrain() {}, setVis() {}, render() {} }, g);
const camera = { x: 601.5, y: 455, zoom: 18 };
const churchCasts = () => {
  const { n, data } = gfx.scene.shadows;
  for (let i = 0; i < n * IFLOATS; i += IFLOATS) if (data[i] === church.x && data[i + 1] === church.y) return true;
  return false;
};
gfx.setSky('dusk');
gfx.frame({ cam: camera });
assert.ok(churchCasts());
gfx.setSky('midday');
gfx.frame({ cam: camera });
assert.ok(!churchCasts());

// Every pass takes 1 ms in this fake device, including each step in both mip chains.
const clock = new BigUint64Array(8);
let passTime = 0n, written = new Set();
const stamp = index => { if (index !== undefined) { written.add(index); clock[index] = passTime; } };
const enc = {
  beginRenderPass({ timestampWrites }) {
    stamp(timestampWrites?.beginningOfPassWriteIndex);
    return {
      setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {},
      end() { passTime += 1_000_000n; stamp(timestampWrites?.endOfPassWriteIndex); },
    };
  },
  resolveQuerySet(_, start, count) {
    assert.deepEqual([...written].sort(), Array.from({ length: count }, (_, i) => start + i), 'every resolved query was written');
    written = new Set();
  },
  copyBufferToBuffer() {}, finish() {},
};
globalThis.GPUMapMode = { READ: 1 };
const renderer = Object.assign(Object.create(Renderer.prototype), {
  device: { queue: { writeBuffer() {}, submit() {} }, createCommandEncoder: () => enc },
  canvas: { width: 1200, height: 800 }, ctx: { getCurrentTexture: () => ({ createView() {} }) },
  bindGroup: {}, ensureShadowTex() {}, map, uniformData: new Float32Array(176), tiles: new Float32Array(16),
  pendingDecals: [{ x: 20, y: 30, hw: 1, hh: 1, k: 0 }], decalCap: 32, decalSun: [0, 0],
  mapJustSet: true, terrMipsDirty: true, decalMipsDirty: true,
  terrMips: { steps: [{}, {}] }, decalMips: { steps: [{}, {}] },
  qset: {}, qread: { mapAsync: async () => {}, getMappedRange: () => clock.buffer, unmap() {} }, nextTimingAt: 0,
});
const env = { sun: [0, 0, 1], tint: [1, 1, 1], lights: [], ambient: 1 };
renderer.render(camera, env, { n: 0 }, { n: 0 }, { n: 0 });
await Promise.resolve();
assert.deepEqual([renderer.gpuSample.decals, renderer.gpuSample.mips, renderer.gpuSample.shadow, renderer.gpuSample.main, renderer.gpuSample.total], [1, 4, 1, 1, 7]);
renderer.nextTimingAt = 0;
renderer.render(camera, env, { n: 0 }, { n: 0 }, { n: 0 });
await Promise.resolve();
assert.deepEqual([renderer.gpuSample.decals, renderer.gpuSample.mips, renderer.gpuSample.total], [0, 0, 2]);

globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2 };
let uploads = 0;
renderer.device.createTexture = ({ size: [width, height] }) => ({ width, height });
renderer.device.queue.writeTexture = ({ texture }, data) => { texture.pixels = data.slice(); uploads++; };
renderer.makeBindGroups = () => {};

// Fixed-only light map: no flares, fires or flashes exist in this fixture.
const fixedWadi = new Game({ scenario: 'fob-wadi', seed: 41 });
const fixedMap = new LightMap(fixedWadi.map, fixedWadi.lighting.localLight.cell);
const fixedTexel = (x, y) => 4 * (Math.floor(y / fixedMap.dy) * fixedMap.width + Math.floor(x / fixedMap.dx));
const fixedPacked = (x, y) => fixedMap.data.subarray(fixedTexel(x, y), fixedTexel(x, y) + 4);
const fixedDirection = (x, y) => fixedMap.direction.subarray(fixedTexel(x, y), fixedTexel(x, y) + 4);
const gateEnds = fixedWadi.buildings.filter(b => b.art === 'gate_bastion');
assert.equal(gateEnds.length, 2);
assert.ok(gateEnds.every(b => b.x === 575 && Math.abs(b.y - 500) < 20 && b.kind === 'bastion'));
assert.ok(['wadi_bunker', 'wadi_gate_bastion', 'wadi_floodlight'].every(name => spriteMan.sprites[name].localRelief));
const unitArt = new Game({ scenario: 'fob-wadi', seed: 41, marineForce: { rifle: 1 } });
const marine = unitArt.units.find(u => u.kind === 'rifle');
unitArt.placeUnit(marine, 566, 504, 0);
unitArt.spawn(unitArt.attacker, 'T0', 'technical', 585, 500, Math.PI);
const unitArtScene = new Scene(r);
unitArtScene.setMap(unitArt.map);
for (const [stance, name] of ['stand', 'crouch', 'prone'].entries()) {
  for (const man of marine.men) man.stance = stance;
  unitArtScene.build(unitArt, { cam: { x: 575, y: 500, zoom: 17 }, reveal: true }, [540, 470, 610, 530]);
  for (const part of [`sol_marine_${name}_rifle`, 'technical_hull', 'technical_turret']) {
    const key = `wadi_${part}`;
    assert.ok(spriteMan.sprites[key].localRelief && atlasArt(unitArtScene, key).length > 0, `${part} uses the lit atlas`);
  }
}
const expectFixedTexel = (x, y) => {
  const tx = (Math.floor(x / fixedMap.dx) + 0.5) * fixedMap.dx;
  const ty = (Math.floor(y / fixedMap.dy) + 0.5) * fixedMap.dy;
  const expected = Math.max(0, Math.round((lightAt(tx, ty, fixedWadi.t, fixedWadi) - fixedWadi.ambientLight) * 255));
  assert.equal(fixedPacked(x, y)[3], expected, `fixed light map matches lightAt at ${x},${y}`);
};
fixedWadi.t = 0;
assert.ok(fixedMap.sample(fixedWadi), 'fixed FOB lights upload a light map with no transient sources');
assert.ok(lightAt(500, 500, 0, fixedWadi) > fixedWadi.ambientLight);
expectFixedTexel(500, 500);
expectFixedTexel(500, 610);
assert.equal(fixedPacked(500, 610)[3], 0, 'the approach outside the fixed pools stays dark');
const workPixel = fixedPacked(500, 500);
assert.ok(workPixel[0] > workPixel[1] && workPixel[1] > workPixel[2], 'work lights retain a warm tint');

fixedWadi.t = 50;
assert.ok(fixedMap.sample(fixedWadi), 'fixed lights remain available at the darkest point');
expectFixedTexel(500, 500);
expectFixedTexel(500, 610);
const gatePixel = fixedPacked(575, 500);
assert.ok(gatePixel[0] > gatePixel[1] && gatePixel[1] > gatePixel[2], 'perimeter lights retain a warm tint');
assert.ok(fixedDirection(575, 500)[0] < 128 && fixedDirection(555, 500)[0] > 128,
  'the two sides of the gate lamp receive opposite horizontal light directions');
fixedWadi.wadiPower.warningAt = fixedWadi.t;
fixedWadi.t += fixedWadi.wadiPower.rules.flickerTime;
assert.ok(fixedMap.sample(fixedWadi));
expectFixedTexel(575, 500);
assert.equal(fixedPacked(575, 500)[3], 0, 'the blackout removes the east light from the rendered map');
assert.deepEqual([...fixedDirection(575, 500)], [0, 0, 0, 0], 'the blackout clears directional illumination');
assert.ok(fixedPacked(425, 500)[3] > 0, 'the west gate stays lit');
fixedWadi.wadiPower.restoredAt = ++fixedWadi.t;
assert.ok(fixedMap.sample(fixedWadi));
expectFixedTexel(575, 500);
assert.ok(fixedPacked(575, 500)[3] > 0, 'the east light returns to the rendered map after repair');
const fixedRandom = fixedWadi.rng.clone()();
fixedMap.sample(fixedWadi);
lightAt(500, 500, fixedWadi.t, fixedWadi);
assert.equal(fixedWadi.rng.clone()(), fixedRandom, 'fixed-light rendering and sampling consume no RNG');

const { dawnAt, fade: fixedFade } = fixedWadi.lighting.fixedLights;
fixedWadi.t = dawnAt + fixedFade / 4;
assert.ok(fixedMap.sample(fixedWadi), 'fixed lights fade during the dawn transition');
fixedWadi.t = dawnAt + fixedFade;
assert.equal(fixedMap.sample(fixedWadi), null, 'fixed lights are off at first light');

const overlapWadi = new Game({ scenario: 'fob-wadi', seed: 41 });
overlapWadi.t = 50;
const overlapMap = new LightMap(overlapWadi.map, overlapWadi.lighting.localLight.cell);
assert.ok(overlapMap.sample(overlapWadi), 'fixed lights render before a flare exists');
overlapWadi.flares.push({ type: 'illumination', side: 0, x: 500, y: 500,
  start: 50, until: 85, phase: 0, announced: true });
assert.ok(overlapMap.sample(overlapWadi), 'a same-tick flare shares the fixed-light map');
const overlapPacked = (x, y) => overlapMap.data.subarray(
  4 * (Math.floor(y / overlapMap.dy) * overlapMap.width + Math.floor(x / overlapMap.dx)),
  4 * (Math.floor(y / overlapMap.dy) * overlapMap.width + Math.floor(x / overlapMap.dx)) + 4);
const overlapLevel = lightAt(502, 502, 50, overlapWadi);
const overlapBoost = Math.round((overlapLevel - overlapWadi.ambientLight) * 255);
assert.ok(overlapLevel > fixedWadi.fixedLights.find(light => light.id === 'toc-work').strength);
assert.equal(overlapPacked(500, 500)[3], overlapBoost);
assert.equal(overlapPacked(500, 500)[1], Math.round(overlapBoost * overlapWadi.lighting.localLight.flare[1]),
  'the stronger overlapping flare supplies the colour');

const wadi = new Game({ scenario: 'fob-wadi', seed: 41 });
wadi.startBattle();
wadi.fixedLights = []; // the transient-source assertions below isolate fires, flashes and flares
wadi.t = 46;
assert.equal(wadi.order(0, null, { type: 'illumination', x: 446, y: 406 }).ok, true);
const lightMap = new LightMap(wadi.map, wadi.lighting.localLight.cell);
assert.equal(lightMap.sample(wadi), null, 'pending illumination contributes no light');
const flareScene = new Scene(r);
flareScene.setMap(wadi.map);
wadi.events.length = 0;
const flareSpritesAt = (time, k = 1) => {
  wadi.t = time;
  flareScene.build(wadi, { cam: { x: 472, y: 451, zoom: 4 }, dt: 0, k, side: wadi.defender }, [400, 370, 530, 530]);
  const { n, data } = flareScene.add;
  return Array.from({ length: n }, (_, i) => Array.from(data.subarray(i * IFLOATS, (i + 1) * IFLOATS)));
};
const tipAt = sprites => sprites.find(i => i[5] === K.SPARK)?.slice(0, 2);
assert.equal(tipAt(flareSpritesAt(45.9)), undefined, 'no tip appears before the launch');
assert.deepEqual(tipAt(flareSpritesAt(46)), [500, 500], 'the visible flare starts at the command post');
const inFlight = flareSpritesAt(48);
assert.deepEqual(tipAt(inFlight), [473, 453], 'the visible flare flies toward the target');
assert.ok(inFlight.some(i => i[5] === K.GLOW && i[0] > 473 && i[1] > 453 && i[11] > 0), 'the glowing trail lies behind the moving flare');
assert.deepEqual(flareSpritesAt(48), inFlight, 'a paused frame redraws the same trail after the launch event is drained');
assert.ok(tipAt(flareSpritesAt(48, 0.5))[0] > 473, 'the flare moves smoothly between simulation ticks');
assert.equal(lightMap.sample(wadi), null, 'the flight effect does not light the terrain');
const ignited = flareSpritesAt(50);
assert.equal(tipAt(ignited), undefined, 'the flight ends at ignition');
assert.ok(ignited.some(i => i[5] === K.GLOW && i[0] === 446 && i[1] === 406), 'the flare lights at the aim point');
assert.ok(ignited.length > flareSpritesAt(51).length, 'the flight trail fades away after ignition');
wadi.t = 50;
const fires = [2, 102, 202, 302, 402, 502, 602, 702].map(x => ({ x, y: 602, start: 25, until: 25 + WRECK_FIRE.duration }));
wadi.fires.push(...fires, { ...fires[0], x: 446, y: 406 });
wadi.ev({ type: 'shot', x: 602, y: 606 });
wadi.events.length = 0;
const frame = lightMap.sample(wadi);
const texel = (x, y) => 4 * (Math.floor(y / lightMap.dy) * frame.width + Math.floor(x / lightMap.dx));
const packed = (x, y) => lightMap.data.subarray(texel(x, y), texel(x, y) + 4);
const expectLight = (x, y) => {
  const expected = Math.round((lightAt(x, y, wadi.t, wadi) - wadi.ambientLight) * 255);
  assert.equal(packed(x, y)[3], expected);
};
assert.deepEqual([frame.width, frame.height], [250, 250]);
assert.equal(lightMap.sample(wadi), frame, 'a second render of the same tick reuses the upload');
for (const { x, y } of fires) {
  expectLight(x, y);
  assert.ok(packed(x, y)[3] > 0, 'all fires survive the old six-light limit');
}
expectLight(14, 602); // a source near the edge still lights adjacent terrain
expectLight(446, 406); // flare wins over the overlapping fire
assert.equal(packed(446, 406)[1], Math.round(packed(446, 406)[3] * wadi.lighting.localLight.flare[1]));
assert.equal(frame.direction[texel(446, 406) + 3], 255, 'the winning flare supplies a direction');
expectLight(602, 606); // muzzle flash wins over the overlapping fire
assert.equal(packed(602, 606)[1], Math.round(packed(602, 606)[3] * wadi.lighting.localLight.flash[1]));
assert.equal(frame.direction[texel(602, 606) + 3], 0, 'the flash keeps its original nondirectional shading');
expectLight(902, 902);
renderer.uploadLightMap(frame);
renderer.uploadLightMap(frame);
assert.equal(uploads, 2, 'both textures are uploaded once per sampled state');
assert.deepEqual(renderer.lightTex.pixels, frame.data);
assert.deepEqual(renderer.lightDirectionTex.pixels, frame.direction);
wadi.t = wadi.lightFlashes[0].until;
assert.notEqual(lightMap.sample(wadi), frame);
expectLight(602, 606);
assert.equal(packed(602, 606)[1], Math.round(packed(602, 606)[3] * wadi.lighting.localLight.fire[1]));
const fullWreckLight = packed(602, 602)[3];
wadi.t = fires[0].until - WRECK_FIRE.fade / 2;
assert.ok(lightMap.sample(wadi));
expectLight(602, 602);
assert.ok(packed(602, 602)[3] > 0 && packed(602, 602)[3] < fullWreckLight, 'wreck light fades in the sim and the renderer');
wadi.t = wadi.flares[0].until;
assert.equal(lightMap.sample(wadi), null, 'expired sources return to the ambient-only pass');
uploads = 0;

const mask = (rev, blendAt = null, blendUntil = null) => ({ rev, nx: 1, ny: 1, channels: 2, data: new Uint8Array([rev, 255]), blendAt, blendUntil });
renderer.setVis(mask(1), 0);
const old = renderer.visTex;
const next = mask(2, 1, 1.125);
renderer.setVis(next, 1);
assert.equal(renderer.previousVisTex, old);
assert.equal(old.pixels[0], 1);
assert.equal(renderer.visTex.pixels[0], 2);
renderer.setVis(next, 1.0625);
assert.equal(renderer.visMix, .5);
renderer.setVis(next, 1.125);
assert.equal(renderer.visMix, 1);
assert.equal(uploads, 2, 'interpolation does not re-upload either view');
renderer.setVis(mask(3, 2, 2.125), 2);
assert.equal(renderer.visTex, old, 'the next transition reuses the older texture');

const controls = new Map();
const panel = { querySelector(selector) {
  const control = { hidden: true, addEventListener() {}, setAttribute() {} };
  controls.set(selector, control);
  return control;
} };
const testApp = {
  game: g, screen: 'battle', gfx: { r: { roadCount: 15 }, skyName: 'midday', scene: { groundCount: 8 } },
  cam: { x: 220, y: 467, zoom: 3 }, paused: false, terrainDetail: true, time: 7,
  viewW: 1024, viewH: 768, dpr: 2, scale: 1, lowPower: false, gl: { width: 1024, height: 768 },
  frameStats: { worldMs: 3, overlayMs: 1 }, minZoom: () => 768 / 1120, viewRevision: 0,
};
const perf = new TerrainPerf(testApp, panel);
perf.begin();
const start = perf.run.since;
for (let i = 0; i < 6; i++) {
  const phase = start + i * 3601;
  assert.ok(perf.frame(phase + 900));
  assert.equal(testApp.terrainDetail, i % 2 === 1);
  perf.draw(phase + 900);
  perf.draw(phase + 920);
  perf.frame(phase + 3601);
}
const report = controls.get('#perf-output').value.split('\n');
assert.equal(report.length, 8);
assert.equal(JSON.parse(report[1]).gpu_timestamps, false);
assert.equal(JSON.parse(report[2]).fps, 50);
assert.equal(JSON.parse(report[7]).mode, 'enhanced');
assert.deepEqual(testApp.cam, { x: 220, y: 467, zoom: 3 });
assert.equal(testApp.paused, false);

const fetchPerf = globalThis.fetch;
const send = controls.get('#perf-send');
try {
  assert.equal(send.hidden, false);
  globalThis.fetch = async () => new Response(null, { status: 503 });
  await perf.sendReport();
  assert.equal(send.disabled, false, 'a failed upload can be retried');
  assert.equal(controls.get('#perf-copy').hidden, false, 'copy remains available after a failed upload');
  globalThis.fetch = async (url, request) => {
    assert.equal(url, '/perf-report');
    assert.equal(request.method, 'POST');
    const submission = JSON.parse(request.body);
    assert.deepEqual(submission.meta, JSON.parse(report[1]));
    assert.deepEqual(submission.results, report.slice(2).map(line => JSON.parse(line)));
    return Response.json({ id: '2e58c5feffe37d77' });
  };
  await perf.sendReport();
  assert.equal(send.disabled, true);
  assert.match(controls.get('#perf-status').textContent, /2e58c5feffe37d77/);
} finally {
  globalThis.fetch = fetchPerf;
}

const night = new Game({ scenario: 'fob-wadi', seed: 41 });
night.startBattle();
prepareWadiNight(night);
let rendered;
const nightGfx = new Gfx({ ...r, canvas: { width: 1024, height: 768 }, syncTerrain() {}, setVis() {},
  render(_camera, env) { rendered = env; } }, night);
const nightView = { cam: camera, time: 0, terrainDetail: false, localLighting: false };
nightGfx.frame(nightView);
assert.equal(rendered.lightMap, null);
assert.equal(nightGfx.lightMap.time, null, 'ambient fallback does not rasterize a light map');
const nightExposure = rendered.ambient;
nightGfx.frame({ ...nightView, localLighting: true });
assert.ok(rendered.lightMap);
assert.equal(rendered.ambient, nightExposure, 'both modes retain the night grade');

Object.assign(testApp, { game: night, localLighting: false, terrainDetail: false, lowPower: true });
perf.setMap(night.map);
const fixtureHash = night.hash();
perf.begin();
// Drive both modes from integer timestamps so floating-point cancellation cannot shift the comparison camera.
const nightStart = perf.run.since = 1000;
let baselineCamera;
for (let i = 0; i < 6; i++) {
  const phase = nightStart + i * 3601;
  assert.ok(perf.frame(phase + 900));
  assert.equal(testApp.terrainDetail, false, 'the lighting sweep holds terrain detail fixed');
  assert.equal(testApp.localLighting, i % 2 === 1);
  if (testApp.localLighting) assert.deepEqual(testApp.cam, baselineCamera);
  else baselineCamera = { ...testApp.cam };
  perf.draw(phase + 900);
  perf.draw(phase + 933);
  perf.frame(phase + 3601);
}
assert.equal(night.hash(), fixtureHash, 'benchmarks never advance the battle');
assert.equal(testApp.localLighting, false, 'the lighting sweep restores the original setting');
assert.equal(testApp.lowPower, true);
assert.equal(perf.report.meta.fps_cap, 30);
assert.equal(perf.report.meta.ambient_light, 0.04);
assert.deepEqual(perf.report.meta.sources, { fixed: 8, flares: 1, flashes: 1, fires: 1 });
assert.deepEqual(perf.report.results.map(row => row.local_lighting), [false, true, false, true, false, true]);

const technical = night.spawn(night.attacker, 'V1', 'technical', 500, 415, -Math.PI / 2);
night.spawn(night.attacker, 'K1', 'rpg', 507, 406, -Math.PI / 2);
const wadiScene = nightGfx.scene, wadiView = { cam: { x: 500, y: 500, zoom: 8 }, reveal: true };
const wadiRect = [280, 280, 720, 720];
const countArt = name => atlasArt(wadiScene, name).length;
const caneCount = () => countArt('wadi_cane_0') + countArt('wadi_cane_1');
wadiScene.build(night, wadiView, wadiRect);
for (const name of ['technical_hull', 'technical_turret', 'sol_marine_crouch_rifle', 'sol_fighter_crouch_rocket',
  'bastion', 'sandbags', 'wire', 'barrier', 'tower', 'hut', 'container']) {
  assert.ok(countArt('wadi_' + name) > 0, `${name} uses the Wadi art`);
}
const wireSprite = spriteMan.sprites.wadi_wire, wireTiles = atlasArt(wadiScene, 'wadi_wire');
const { width: wireWidth, halfOpening } = WADI_WIRE;
for (const { id, axis, at, from, to, gate } of WADI_WIRE.sectors) {
  const across = axis === 'x' ? 0 : 1, along = 1 - across;
  const rotation = Math.fround(axis === 'x' ? Math.PI / 2 : 0);
  const tiles = wireTiles.filter(tile => tile[across] === at);
  let expectedCount = 0;
  for (const [start, end] of [[from, gate - halfOpening], [gate + halfOpening, to]]) {
    const count = Math.ceil((end - start) / wireSprite.len), length = (end - start) / count;
    const run = tiles.filter(tile => tile[along] > start && tile[along] < end);
    expectedCount += count;
    assert.equal(run.length, count, `${id} wire tiles cover the full span`);
    for (const [i, tile] of run.entries()) {
      assert.equal(tile[4], rotation, `${id} wire tile follows the belt axis`);
      assert.ok(Math.abs(tile[along] - (start + (i + 0.5) * length)) < 1e-4, `${id} wire tiles stay evenly spaced`);
      assert.ok(Math.abs(tile[2] - (wireSprite.half[0] * length / wireSprite.len)) < 1e-4);
      assert.ok(Math.abs(tile[3] - (wireSprite.half[1] * wireWidth / wireSprite.wid)) < 1e-4);
    }
  }
  assert.equal(tiles.length, expectedCount, `${id} wire leaves the gate opening clear`);
}
const bastion = night.buildings.find(b => b.kind === 'bastion');
const sandbags = countArt('wadi_sandbags');
assert.ok(bastion.parapetBlocks.length > 0);
damageBuilding(night, bastion, bastion.hp, null);
wadiScene.build(night, wadiView, wadiRect);
assert.equal(countArt('wadi_sandbags'), sandbags - bastion.parapetBlocks.length,
  'the raised parapet blocks disappear with the destroyed wall bay');
const beforeFlattening = caneCount();
assert.ok(beforeFlattening > 0);
night.T.flattenCane(320, 345, 16);
wadiScene.build(night, wadiView, wadiRect);
assert.ok(caneCount() < beforeFlattening, 'flattened cane disappears from the atlas draw');
wadiScene.build(night, { ...wadiView, terrainDetail: false }, wadiRect);
assert.equal(caneCount(), 0, 'simplified terrain draws just the existing cane terrain layer');

console.log('Battlefield graphics: scenery, terrain damage, flame rendering, Wadi light map, per-pass GPU timing and terrain comparison passed.');
