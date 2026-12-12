import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAT_FALLBACK } from '../src/gpu/renderer.js';
import { MAT_LAYERS, TERRAIN_WGSL, WADI_LAYERS } from '../src/gpu/shaders.js';

const read = path => readFileSync(new URL(path, import.meta.url));
const manifest = JSON.parse(read('../assets/tex/manifest.json'));
const credits = read('../assets/CREDITS.md').toString();

const first20 = ['meadow', 'stubble', 'ploughed', 'dirt', 'cobble', 'forest', 'rubble', 'scorched',
  'roof_tile', 'roof_slate', 'roof_thatch', 'roof_tin', 'stone_wall', 'ford_gravel', 'bridge_oak',
  'bridge_steel', 'ward_setts', 'ward_flagstones', 'market_stall', 'ward_tram'];
const wadi = ['wadi_alluvium', 'wadi_scree', 'wadi_gravel', 'wadi_track'];
const tiles = { wadi_alluvium: 6, wadi_scree: 4, wadi_gravel: 3, wadi_track: 6 };
const means = { wadi_alluvium: [154, 137, 106], wadi_scree: [142, 132, 114], wadi_gravel: [146, 133, 110], wadi_track: [153, 134, 103] };
const references = {
  wadi_alluvium: 'SCR-20261129-jwys.jpeg',
  wadi_scree: 'SCR-20261129-jtyw.jpeg',
  wadi_gravel: 'construction-site-from-above.jpg',
  wadi_track: 'SCR-20261129-kibw.jpeg',
};

function webpSize(buffer) {
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buffer.toString('ascii', 8, 12), 'WEBP');
  const type = buffer.toString('ascii', 12, 16);
  if (type === 'VP8X') return [1 + buffer.readUIntLE(24, 3), 1 + buffer.readUIntLE(27, 3)];
  if (type === 'VP8 ') return [buffer.readUInt16LE(26) & 0x3fff, buffer.readUInt16LE(28) & 0x3fff];
  if (type === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  throw new Error(`unknown WebP chunk ${type}`);
}

assert.equal(MAT_LAYERS, 24);
assert.equal(MAT_FALLBACK.length, 24, 'the fallback material array has the same layer count');
assert.deepEqual(WADI_LAYERS, { alluvium: 20, scree: 21, gravel: 22, track: 23 });
assert.equal(manifest.size, 512);
assert.equal(manifest.materials.length, 24);
assert.deepEqual(manifest.materials.slice(0, 20).map(m => m.name), first20, 'existing layer indices are unchanged');
assert.deepEqual(manifest.materials.slice(20).map(m => m.name), wadi, 'Wadi materials occupy the four appended layers');

for (const [i, name] of wadi.entries()) {
  const entry = manifest.materials[20 + i];
  assert.equal(entry.tile, tiles[name], `${name} has a real-world tile scale`);
  assert.deepEqual(entry.mean, means[name], `${name} is graded to the documented palette`);
  assert.equal(entry.reference, references[name], `${name} records its owner reference`);
  assert.match(entry.source, /procedural fallback|Cloudflare Workers AI @cf\/black-forest-labs\/flux-2-klein-4b/i);
  assert.ok(credits.includes(name) && credits.includes(references[name]), `${name} provenance is in the art credits`);
  for (const suffix of ['d', 'n']) {
    const file = `../assets/tex/${name}_${suffix}.webp`;
    const data = read(file);
    assert.ok(data.length > 1000, `${file} is a real encoded asset`);
    assert.deepEqual(webpSize(data), [512, 512], `${file} is 512 px`);
  }
}

const wadiShader = TERRAIN_WGSL.slice(TERRAIN_WGSL.indexOf('fn wadiGround'), TERRAIN_WGSL.indexOf('struct GroundSurface'));
for (const layer of Object.values(WADI_LAYERS)) assert.ok(wadiShader.includes(`WADI_${Object.keys(WADI_LAYERS).find(key => WADI_LAYERS[key] === layer).toUpperCase()}`));
assert.ok(wadiShader.includes('MPX, 13,') && wadiShader.includes('MPX, 3,'),
  'Wadi blends Mill Crossing gravel and shared road dirt with local materials');
assert.ok(!wadiShader.includes('bedding ='), 'the repetitive procedural rock-bedding overlay is gone');
assert.ok(TERRAIN_WGSL.includes('fn wadiMaterial'), 'Wadi materials use the anti-repetition sampler');
assert.ok(TERRAIN_WGSL.includes('let far = smoothstep(0.08, 0.35, MPX)'), 'anti-repetition is limited to tactical/wide views');
assert.ok(TERRAIN_WGSL.includes('p * 0.73 + offset'), 'the second sample breaks single-scale repetition');

console.log('Wadi materials passed: four 512 px albedo/normal pairs, 24 stable layers, tuned scales, provenance and shader assignments.');
