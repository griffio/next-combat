// WGSL shaders: textured terrain with relief shading, atlas sprites, shader-drawn roofs, effects, cast shadows,
// ground decals. Layouts match renderer.js (one bind group, one 16-float instance format).
import { ROAD_TILE, ROAD_SEGMENT_WORDS } from './road-index.js';
import { K } from '../kinds.js';

export const MAX_ROADS = 56;
export const MAT_LAYERS = 25;
export const MAT_TILE_SLOTS = Math.ceil(MAT_LAYERS / 4) * 4;
export const WADI_LAYERS = { alluvium: 20, scree: 21, gravel: 22, track: 23, gateGrit: 24 };
const COMMON = /* wgsl */`
const WADI_ALLUVIUM: i32 = ${WADI_LAYERS.alluvium};
const WADI_SCREE: i32 = ${WADI_LAYERS.scree};
const WADI_GRAVEL: i32 = ${WADI_LAYERS.gravel};
const WADI_TRACK: i32 = ${WADI_LAYERS.track};
const WADI_GATE_GRIT: i32 = ${WADI_LAYERS.gateGrit};
struct U {
  cam: vec4f,    // cx, cy, zoom (device px per m), time
  view: vec4f,   // w, h, 1/w, 1/h (device px)
  map: vec4f,    // mapW, mapH, cell, decal m/texel
  amb: vec4f,    // tint rgb, ambient
  misc: vec4f,   // contour strength 0..1, nLights, viewshed on, number of road segments
  sun: vec4f,    // sun dir xyz, shadow strength
  tiles: array<vec4f, ${MAT_TILE_SLOTS / 4}>,    // metres per repeat of each material layer, padded to whole vec4s
  lights: array<vec4f, 12>,  // 6 lights: (x, y, radius, intensity), (r, g, b, unused)
  roads: array<vec4f, ${MAX_ROADS}>,   // road centre lines, a segment each: (ax, ay, bx, by)
  roadW: array<vec4f, ${MAX_ROADS / 4}>,    // each segment's half width (m)
  sky: vec4f,    // cloud cover, cloud shadow strength, ground mist, viewshed blend weight
  wind: vec4f,   // the clouds' drift x, y (m/s), their size (m), water height (m)
  ford: vec4f,   // west/east texture bounds, centre y, half width
  bridge: vec4f, // west/east abutments, centre y, half width
  surface: vec4f, // special paving, terrain detail, surface tones, indexed road count
  farmLane: vec4f, // the ends of the farm lane, or zero
  footbridge: vec4f, // west/east abutments, centre y, half width
  tram: vec4f, // tram index offset and market paving orientation
  market: vec4f, // centre and dimensions of the market court
  fieldRows: vec4f, // active bounds for the ploughed field's curved rows, or zero
  gravelBar: vec4f, // first, widest and last rows of the bend, then the maximum east-bank inset
  quarryCut: vec4f, // rock face centre, half length, cut depth
  relayApproach: vec4f, // bounds of the south approach to Relay Hut, or zero
  eastSaddle: vec4f, // bounds between East Saddle and South Pine Draw, or zero
  wadi: vec4f,   // use the Wadi terrain palette, night desaturation, local light map enabled
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(3) var samp: sampler;               // clamp, trilinear
@group(0) @binding(4) var noiseTex: texture_2d<f32>;   // 256x256 tileable value noise, 4 independent channels
@group(0) @binding(5) var nsamp: sampler;              // repeat addressing
@group(0) @binding(6) var shadowTex: texture_2d<f32>;  // screen-space cast-shadow mask (r), half resolution
@group(0) @binding(7) var shadowSamp: sampler;         // clamp, bilinear
@group(0) @binding(8) var matAlb: texture_2d_array<f32>;   // materials, layer order of assets/tex/manifest.json
@group(0) @binding(9) var matNrm: texture_2d_array<f32>;
@group(0) @binding(10) var matSamp: sampler;
@group(0) @binding(15) var visTex: texture_2d<f32>;    // selected observer: visible body fraction (r), transmission through concealment (g)
@group(0) @binding(16) var previousVisTex: texture_2d<f32>;
@group(0) @binding(20) var localLightTex: texture_2d<f32>;
@group(0) @binding(21) var localLightDirectionTex: texture_2d<f32>;

fn surfaceMaterial(p: vec2f, metresPerPixel: f32, layer: i32, fallback: vec3f, sun: vec2f) -> vec3f {
  if (textureNumLayers(matAlb) <= u32(layer)) { return fallback; }
  let tile = u.tiles[layer / 4][layer % 4];
  let uv = p / tile;
  let lod = max(0.0, log2(f32(textureDimensions(matAlb).x) * metresPerPixel / tile));
  let col = textureSampleLevel(matAlb, matSamp, uv, layer, lod).rgb;
  let n = textureSampleLevel(matNrm, matSamp, uv, layer, lod).rg * 2.0 - 1.0;
  let relief = smoothstep(4.0, 18.0, tile / metresPerPixel);
  return col * (1.0 + relief * 0.32 * dot(vec2f(n.x, -n.y), sun));
}

// Capstones and the exposed tops of building walls are horizontal in the map view.
fn masonry(p: vec2f, metresPerPixel: f32) -> vec3f {
  return surfaceMaterial(p, metresPerPixel, 12, vec3f(0.56, 0.53, 0.46), normalize(u.sun.xyz).xy);
}

// cast shadow at a framebuffer pixel, scaled by shadow strength
const SHADOW_DIM: f32 = 0.5;
fn shadowAt(fp: vec2f) -> f32 {
  if (textureDimensions(shadowTex).x < 2u) { return 0.0; }
  return textureSampleLevel(shadowTex, shadowSamp, fp * u.view.zw, 0.0).r * u.sun.w;
}
// shaded colour: slightly cool, like skylight filling the shade
fn shadowTint(sh: f32) -> vec3f { return mix(vec3f(1.0), vec3f(1.0 - SHADOW_DIM * 1.06, 1.0 - SHADOW_DIM, 1.0 - SHADOW_DIM * 0.84), sh); }

// Value noise from a pre-baked texture: one lattice cell per unit of p (the texture tiles every 32 units).
// (Integer hashing per pixel is slow on Apple GPUs; a filtered fetch is nearly free.)
const NS: f32 = 1.0 / 32.0;
fn vnoise(p: vec2f) -> f32 { return textureSampleLevel(noiseTex, nsamp, p * NS, 0.0).r; }
fn fbm(p: vec2f) -> f32 {
  let a = textureSampleLevel(noiseTex, nsamp, p * NS, 0.0).r;
  let b = textureSampleLevel(noiseTex, nsamp, (p * 2.03 + vec2f(1.7, 9.2)) * NS, 0.0).g;
  let c = textureSampleLevel(noiseTex, nsamp, (p * 4.12 + vec2f(5.1, 2.3)) * NS, 0.0).b;
  let d = textureSampleLevel(noiseTex, nsamp, (p * 8.36 + vec2f(8.4, 4.7)) * NS, 0.0).a;
  return (a * 0.5 + b * 0.25 + c * 0.125 + d * 0.0625) / 0.9375;
}
fn fbm2(p: vec2f) -> f32 { return textureSampleLevel(noiseTex, nsamp, p * NS, 0.0).r * 0.6667 + textureSampleLevel(noiseTex, nsamp, (p * 2.03 + vec2f(1.7, 9.2)) * NS, 0.0).g * 0.3333; }
// detail of freq features per metre fades out when a feature is smaller than about 2 px
fn detailFade(freq: f32) -> f32 { return clamp(1.5 - freq / u.cam.z * 3.0, 0.0, 1.0); }

// How far a point on the map is under a cloud, 0..1. The clouds are three sizes of noise drifting with the wind.
fn cloudAt(p: vec2f) -> f32 {
  if (u.sky.x <= 0.0) { return 0.0; }
  let q = (p - u.wind.xy * u.cam.w) / max(u.wind.z, 1.0);
  let n = textureSampleLevel(noiseTex, nsamp, q * NS, 0.0).r * 0.58 + textureSampleLevel(noiseTex, nsamp, (q * 2.3 + vec2f(5.1, 2.7)) * NS, 0.0).g * 0.30
    + textureSampleLevel(noiseTex, nsamp, (q * 5.3 + vec2f(1.3, 8.9)) * NS, 0.0).b * 0.12;
  let edge = mix(0.74, 0.30, u.sky.x);
  return smoothstep(edge - 0.09, edge + 0.09, n);
}
fn lightingWithCloud(p: vec2f, base: vec3f, emissive: f32, cloud: f32, relief: f32) -> vec3f {
  let ambient = u.amb.rgb * u.amb.w * mix(vec3f(1.0), vec3f(0.96, 0.985, 1.05) * (1.0 - u.sky.y), cloud);    // a cloud's shadow is dimmer and a little cooler
  var l = ambient;
  let n = i32(u.misc.y);
  for (var i = 0; i < n; i++) {
    let a = u.lights[i * 2]; let c = u.lights[i * 2 + 1];
    let d = distance(p, a.xy);
    if (d < a.z) {
      let f = 1.0 - d / a.z;
      l += c.rgb * a.w * f * f * 0.3;     // daylight: a flash only lifts the ground a little
    }
  }
  var colour = base * l + base * emissive;
  if (u.wadi.y > 0.0) {
    // Desaturate the ambient contribution, leaving colour in fires and other independent lights.
    let grey = dot(base, vec3f(0.2126, 0.7152, 0.0722));
    colour += (vec3f(grey) - base) * u.wadi.y * ambient;
  }
  if (u.wadi.z > 0.0 && all(p >= vec2f(0.0)) && all(p <= u.map.xy)) {
    colour += base * textureSampleLevel(localLightTex, samp, p / u.map.xy, 0.0).rgb * relief;
  }
  return colour;
}
fn lighting(p: vec2f, base: vec3f, emissive: f32) -> vec3f {
  return lightingWithCloud(p, base, emissive, cloudAt(p), 1.0);
}
// ground the selected unit cannot see, soft-edged by the bilinear lookup
fn visDim(c: vec3f, p: vec2f) -> vec3f {
  if (u.misc.z < 0.5) { return c; }
  let uv = p / u.map.xy;
  var sight = textureSampleLevel(visTex, samp, uv, 0.0).rg;
  if (u.sky.w < 1.0) { sight = mix(textureSampleLevel(previousVisTex, samp, uv, 0.0).rg, sight, u.sky.w); }
  let v = sight.r;
  // out of its sight the ground is greyer and a little darker (it was heavily darkened, which hid the map); a pale
  // line marks where its sight ends
  let k = 1.0 - smoothstep(0.0, 0.6, v);
  let l = dot(c, vec3f(0.3, 0.55, 0.15));
  let shaded = mix(c, mix(vec3f(l), c, 0.42) * 0.87, k);
  let rim = smoothstep(0.16, 0.30, v) * smoothstep(0.46, 0.30, v);
  let edge = mix(shaded, vec3f(0.92, 0.95, 0.88), rim * 0.22);
  let conceal = (1.0 - sight.g) * smoothstep(0.1, 0.6, v);
  return mix(edge, vec3f(0.73, 0.50, 0.22), conceal * 0.18);
}
`;

export const TERRAIN_WGSL = COMMON + /* wgsl */`
@group(0) @binding(1) var terr: texture_2d<f32>;       // ground m, obstacle height m, vegetation 0..1 (-1 in buildings, -0.5 under wrecks), rubble 0..1
@group(0) @binding(2) var decal: texture_2d<f32>;
@group(0) @binding(14) var splatTex: texture_2d<f32>;  // stubble, ploughed earth, dirt track, cobbles (Wadi: scree, irrigated earth, track, gravel)
@group(0) @binding(17) var<storage, read> roadIndex: array<u32>;
@group(0) @binding(18) var plotTone: texture_2d<f32>;
@group(0) @binding(19) var riverProfile: texture_2d<f32>; // west bank, east bank, rail centre, rail slope

struct VO { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO; o.pos = vec4f(p[i], 0.0, 1.0); return o;
}

var<private> LOD: f32;
// Two value-noise lookups on rotated, rescaled lattices: one lattice alone shows its square grid as a
// checkerboard once a cell spans more than a few pixels.
fn vnoiseR(p: vec2f) -> f32 {
  let a = vnoise(vec2f(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8));
  let b = vnoise(vec2f(p.x * 0.375 + p.y * 1.24, -p.x * 1.24 + p.y * 0.375) + vec2f(17.3, 5.9));
  return clamp(0.5 + (a + b - 1.0) * 0.72, 0.0, 1.0);
}
fn T(uv: vec2f) -> vec4f { return textureSampleLevel(terr, samp, uv, LOD); }

// ---- materials: 0 meadow, 1 stubble, 2 ploughed, 3 dirt, 4 cobble, 5 forest floor, 6 rubble, 7 scorched
var<private> MP: vec2f;     // world position (m)
var<private> MPX: f32;      // metres per device pixel
var<private> MK: f32;       // anti-tiling noise
var<private> ACC_C: vec3f;  // accumulated albedo
var<private> ACC_N: vec2f;  // accumulated tangent normal (xy)
var<private> CLOSE: f32;    // 0 from far off to 1 close in: a material's own detail is stronger the closer the view
// Anti-tiled sample (two offset lookups blended by low-frequency noise, after Inigo Quilez) of material i.
fn matSample(i: i32, w: f32) {
  if (w < 0.004) { return; }
  let tile = u.tiles[i / 4][i % 4];
  // Texture detail only once a tile spans enough pixels; smaller, its repeats read as a regular dot lattice,
  // so blend toward the material's mean colour (1x1 mip) instead.
  // Irregular meadow clumps survive minification better than a grid of furrows or stones.
  let fade = smoothstep(select(10.0, 8.0, i == 0), select(36.0, 26.0, i == 0), tile / MPX);
  let mean = textureSampleLevel(matAlb, matSamp, vec2f(0.5), i, 9.0).rgb;
  if (fade <= 0.0) { ACC_C += mean * w; return; }
  let uvt = MP / tile;
  let g = MPX / tile;
  let l = MK * 7.0; let fi = floor(l); let f = fract(l);
  // stubble rows and furrows run along x: shift those only along the rows; the cobbles' courses not at all
  let am = select(select(vec2f(0.37), vec2f(0.37, 0.0), i == 1 || i == 2), vec2f(0.0), i == 4 || i == 16 || i == 17);
  let oa = sin(vec2f(3.0, 7.0) * fi) * am; let ob = sin(vec2f(3.0, 7.0) * (fi + 1.0)) * am;
  let dx = vec2f(g, 0.0); let dy = vec2f(0.0, g);
  let a = textureSampleGrad(matAlb, matSamp, uvt + oa, i, dx, dy).rgb;
  let b = textureSampleGrad(matAlb, matSamp, uvt + ob, i, dx, dy).rgb;
  let k = smoothstep(0.2, 0.8, f - 0.1 * (a.r + a.g + a.b - b.r - b.g - b.b));
  let na = textureSampleGrad(matNrm, matSamp, uvt + oa, i, dx, dy).xy;
  let nb = textureSampleGrad(matNrm, matSamp, uvt + ob, i, dx, dy).xy;
  ACC_C += max(mean + (mix(a, b, k) - mean) * fade * (1.0 + 0.6 * CLOSE), vec3f(0.0)) * w;
  ACC_N += (mix(na, nb, k) * 2.0 - 1.0) * w * fade;
}
// How strongly the lie of the land shows in the ground itself (the Relief button adds the contour lines on top).
const RELIEF = 9.0;          // slope exaggeration in the sun-facing shading (it was 3: the hills barely showed)
const RELIEF_CREST = 0.07;   // lightening per metre above, darkening per metre below, the mean height round about
const RELIEF_LOW = 2.0;      // heights (m) between which the tint runs from low, lush ground to high, dry ground
const RELIEF_HIGH = 17.0;
// 1 on a contour line of the given interval (m), about wpx pixels wide; hw = height change per pixel
// the road a point is on or beside: metres from its centre line, its half width, and the way straight out from it
fn legacyRoadAt(p: vec2f) -> vec4f {
  var bd = 1e9; var bw = 1.0; var bv = vec2f(1.0, 0.0);
  let n = i32(u.misc.w + 0.5);
  for (var i = 0; i < n; i++) {
    let s = u.roads[i]; let ba = s.zw - s.xy; let pa = p - s.xy;
    let v = pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    let d = length(v);
    let w = u.roadW[i / 4][i % 4];
    if (d - w < bd - bw) { bd = d; bw = w; bv = v / max(d, 1e-3); }
  }
  return vec4f(bd, bw, bv);
}

struct RoadHit {
  shape: vec4f, // distance, half width, outward direction
  along: f32,
  across: f32,
  profile: f32,
};
fn indexedRoadAt(p: vec2f, base: u32) -> RoadHit {
  let size = vec2u(roadIndex[base], roadIndex[base + 1u]);
  let tile = vec2u(clamp(floor(p / ${ROAD_TILE}.0), vec2f(0.0), vec2f(size - 1u)));
  let range = base + roadIndex[base + 3u] + (tile.y * size.x + tile.x) * 2u;
  let start = base + roadIndex[range]; let end = start + roadIndex[range + 1u];
  var hit = RoadHit(vec4f(1e9, 1.0, 1.0, 0.0), 0.0, 0.0, 0.0);
  for (var i = start; i < end; i++) {
    let s = base + 4u + roadIndex[i] * ${ROAD_SEGMENT_WORDS}u;
    let a = vec2f(bitcast<f32>(roadIndex[s]), bitcast<f32>(roadIndex[s + 1u]));
    let b = vec2f(bitcast<f32>(roadIndex[s + 2u]), bitcast<f32>(roadIndex[s + 3u]));
    let len = bitcast<f32>(roadIndex[s + 6u]);
    let dir = (b - a) / len;
    let rel = p - a;
    let along = clamp(dot(rel, dir), 0.0, len);
    let off = rel - dir * along;
    let d = length(off); let w = bitcast<f32>(roadIndex[s + 4u]);
    if (d - w < hit.shape.x - hit.shape.y) {
      hit = RoadHit(vec4f(d, w, off / max(d, 1e-3)), bitcast<f32>(roadIndex[s + 5u]) + along,
        dot(rel, vec2f(-dir.y, dir.x)), bitcast<f32>(roadIndex[s + 7u]));
    }
  }
  return hit;
}
fn roadHitAt(p: vec2f, enhanced: bool) -> RoadHit {
  if (enhanced) { return indexedRoadAt(p, 0u); }
  return RoadHit(legacyRoadAt(p), 0.0, 0.0, 0.0);
}

// The lane opens into both the main road and the yard. Keep this footprint independent
// from the nearest-segment choice so the turn survives a change of segment at the junction.
fn farmEntrance(p: vec2f, grain: f32, grit: f32) -> vec3f {
  let a = u.farmLane.xy; let delta = u.farmLane.zw - a;
  if (abs(p.x - a.x) > 15.0 || abs(p.y - a.y) > 47.0 || dot(delta, delta) < 0.01) { return vec3f(0.0); }
  let len = length(delta); let dir = delta / len;
  let along = dot(p - a, dir);
  let across = dot(p - a, vec2f(-dir.y, dir.x));
  let join = 1.0 - smoothstep(0.0, 11.0, abs(along - across * 0.16 - 1.0));
  let yard = smoothstep(len - 12.0, len - 2.0, along) * (1.0 - smoothstep(len + 1.0, len + 9.0, along));
  let width = 1.5 + join * 4.4 + yard * 3.9;
  let worn = (1.0 - smoothstep(width - 0.9, width + 1.5, abs(across) + (grain - 0.5) * 1.5))
    * smoothstep(-3.0, 1.0, along) * (1.0 - smoothstep(len + 4.0, len + 9.0, along));
  let bend = abs(abs(across + (grain - 0.5) * 0.46) - (0.95 + 1.65 * join + yard * 1.35));
  let curve = (1.0 - smoothstep(0.12, 0.39 + 0.13 * join + MPX * 0.55, bend)) * worn * (0.45 + 0.55 * grit)
    * smoothstep(0.0, 3.8, along) * (1.0 - smoothstep(len - 4.0, len + 6.0, along));
  // The dry surface follows the compacted lane and spreads into the foot of the yard.
  let dryWidth = max(width + 0.8, mix(2.5, 10.4, smoothstep(len - 7.0, len + 5.0, along)));
  let dryEdge = abs(across) + (grain - 0.5) * 2.2 + (grit - 0.5) * 0.6;
  let dryGround = (1.0 - smoothstep(dryWidth * 0.65, dryWidth + 1.6, dryEdge))
    * smoothstep(-1.5, 3.8, along) * (1.0 - smoothstep(len + 3.0, len + 12.0, along));
  return vec3f(worn * max(join, yard), curve, dryGround);
}

fn surfaceStroke(d: f32, radius: f32, pixel: f32) -> f32 {
  return 1.0 - smoothstep(max(0.0, radius - pixel * 0.45), radius + pixel * 0.55, d);
}

fn quarrySurface(p: vec2f, area: f32, rubble: f32, grain: f32, grit: f32, sun: vec2f) -> vec4f {
  let cut = u.quarryCut;
  let along = (p.y - cut.y) / cut.z;
  // Follow the arc cut into the map heightfield. Small variations break up the exposed edge.
  let eastOfFace = p.x - cut.x - 10.0 * along * along - 2.4 * sin(along * 5.0);
  let ends = 1.0 - smoothstep(0.65, 1.0, abs(along));
  let rockEdge = eastOfFace + (grain - 0.5) * 2.6;
  let face = ends * (1.0 - smoothstep(2.9, 5.6 + MPX, abs(rockEdge)));
  let toe = ends * smoothstep(1.7, 5.6, rockEdge) * (1.0 - smoothstep(11.0, 21.0, rockEdge + (grain - 0.5) * 6.0));
  let mask = max(rubble * area * 0.98, max(face, toe));
  if (mask < 0.004) { return vec4f(0.0); }

  let scree = surfaceMaterial(p * 0.96 + vec2f(0.8, 8.5), MPX * 0.96, 13, vec3f(0.57, 0.54, 0.48), sun);
  let dust = surfaceMaterial(p * 1.45, MPX * 1.45, 3, vec3f(0.59, 0.52, 0.40), sun);
  let deposits = smoothstep(0.29, 0.74, 0.67 * grain + 0.33 * grit);
  let loose = mix(dust * vec3f(0.91, 0.91, 0.89), scree * vec3f(1.15, 1.10, 1.01), 0.28 + 0.34 * toe + 0.26 * deposits);
  var surface = loose * (0.91 + 0.15 * deposits + 0.06 * toe);
  if (face > 0.004) {
    let stone = surfaceMaterial(p * 0.73, MPX * 0.73, 6, vec3f(0.55, 0.49, 0.45), sun);
    let strata = vnoiseR(vec2f(rockEdge * 0.47, p.y * 0.31));
    let mineral = mix(vec3f(0.86, 0.87, 0.86), vec3f(1.25, 1.19, 1.08), smoothstep(0.25, 0.76, strata));
    surface = mix(surface, stone * mineral, face);
  }
  return vec4f(surface, mask);
}

fn relayApproachSurface(p: vec2f, road: RoadHit, exposed: f32, grain: f32, grit: f32, sun: vec2f) -> vec4f {
  let bounds = u.relayApproach;
  let ends = smoothstep(bounds.y, bounds.y + 14.0, p.y) * (1.0 - smoothstep(bounds.w - 23.0, bounds.w, p.y));
  let crest = 1.0 - smoothstep(bounds.y + 19.0, bounds.y + 40.0, p.y);
  let fromEdge = road.shape.x - road.shape.y;
  if (ends < 0.005 || fromEdge > 14.0) { return vec4f(0.0); }

  let growth = vnoiseR(p * 0.17 + vec2f(8.4, 14.6));
  let deposits = smoothstep(0.30, 0.70, 0.65 * growth + 0.35 * grain);
  let worn = 1.0 - smoothstep(-0.55, 0.90 + MPX, fromEdge + (grain - 0.5) * 1.50);
  let width = mix(10.5, 13.4, exposed) * (0.77 + 0.31 * deposits);
  let margin = 1.0 - smoothstep(0.6, width, fromEdge + (grain - 0.5) * 3.6);
  let mask = ends * mix(margin * (0.40 + 0.46 * deposits), 0.96, worn);
  if (mask < 0.004) { return vec4f(0.0); }

  let meadow = surfaceMaterial(p, MPX, 0, vec3f(0.41, 0.45, 0.30), sun);
  let dirt = surfaceMaterial(p * 1.33 + vec2f(4.7, 8.4), MPX * 1.33, 3, vec3f(0.58, 0.52, 0.43), sun);
  let stones = surfaceMaterial(p * 1.04, MPX * 1.04, 13, vec3f(0.57, 0.54, 0.48), sun);
  let grassVerge = meadow * vec3f(0.90, 1.05, 0.90) * (0.88 + 0.28 * growth);
  let dryGrass = meadow * vec3f(1.26, 1.10, 0.78);
  let scree = stones * vec3f(1.24, 1.17, 1.01);
  let verge = mix(grassVerge, mix(dryGrass, scree, 0.17 + 0.65 * deposits), exposed);

  let laneOffset = min(1.05, road.shape.y * 0.42);
  let laneDistance = abs(road.shape.x - laneOffset + (grit - 0.5) * 0.27);
  let rut = 1.0 - smoothstep(0.20, 0.57 + MPX * 0.42, laneDistance);
  let grassyCrown = (1.0 - smoothstep(0.26, 0.71, road.shape.x)) * deposits * (1.0 - exposed);
  let lower = mix(dirt * vec3f(0.83, 0.86, 0.80), grassVerge, grassyCrown * 0.66);
  let upper = mix(dirt * vec3f(1.02, 0.93, 0.79), scree, 0.31 + 0.43 * deposits);
  let tread = mix(lower, upper, exposed) * (1.0 + 0.13 * crest - rut * (0.11 + grain * 0.13));
  return vec4f(mix(verge, tread, worn), mask);
}

fn eastSaddleSurface(colour: vec3f, p: vec2f, road: RoadHit, height: f32, vegetation: f32,
    shade: f32, grain: f32, sun: vec2f) -> vec3f {
  let bounds = u.eastSaddle;
  let enter = smoothstep(bounds.xy, bounds.xy + vec2f(18.0, 25.0), p);
  let leave = 1.0 - smoothstep(bounds.zw - vec2f(18.0, 27.0), bounds.zw, p);
  let area = enter.x * enter.y * leave.x * leave.y;
  let fromEdge = road.shape.x - road.shape.y;
  let onTrack = 1.0 - smoothstep(-0.7, 0.85 + MPX, fromEdge);
  let patches = vnoiseR(p * vec2f(0.132, 0.092) + vec2f(8.4, 23.1));
  let edgeBreaks = smoothstep(0.23, 0.77, patches * 0.80 + grain * 0.20);

  // Litter follows the patchy forest floor, with tongues of it spilling down to the bend.
  let underPines = smoothstep(0.07, 0.61, vegetation + (edgeBreaks - 0.5) * 0.38);
  let eastSide = smoothstep(0.0, 5.0, -road.across);
  let draw = smoothstep(15.0, 38.0, p.y - bounds.y);
  let drift = eastSide * draw * (1.0 - smoothstep(0.8, 12.0 + 12.0 * edgeBreaks, fromEdge));
  let litterWeight = area * (1.0 - onTrack * 0.98)
    * max(underPines * (0.27 + 0.63 * edgeBreaks), drift * edgeBreaks * 0.82);

  let exposed = smoothstep(15.5, 22.5, height) * (1.0 - underPines);
  let roughEdge = fromEdge + (grain - 0.5) * 1.8;
  let dryVerge = (1.0 - onTrack) * (1.0 - smoothstep(2.0, 13.0 + 17.0 * edgeBreaks, roughEdge));
  let dryGrass = colour * vec3f(1.26, 1.11, 0.80);
  var surface = mix(colour, dryGrass, area * exposed * dryVerge * (0.38 + 0.58 * edgeBreaks));

  if (litterWeight > 0.004) {
    let litter = surfaceMaterial(p * 1.24 + vec2f(4.3, 9.1), MPX * 1.24, 5, vec3f(0.30, 0.28, 0.20), sun);
    let needles = vnoise(p * vec2f(0.95, 3.7) + vec2f(6.0, 4.3));
    let catches = smoothstep(0.61, 0.85, needles) * detailFade(1.8);
    let pineFloor = litter * vec3f(1.06, 0.87, 0.73) * (0.89 + 0.22 * grain + 0.28 * catches);
    surface = mix(surface, pineFloor * shade, litterWeight);
  }

  // Gravel collects along the worn edges and in pockets beyond them, leaving the wheel lines visible.
  let deposits = smoothstep(0.38, 0.72, edgeBreaks * 0.64 + grain * 0.36);
  let shoulder = (1.0 - smoothstep(0.0, 6.0 + 6.0 * deposits, roughEdge))
    * smoothstep(-2.3, 0.5, roughEdge);
  let gravelWeight = area * exposed * (shoulder * (0.24 + 0.58 * deposits) + onTrack * deposits * 0.26);
  if (gravelWeight > 0.004) {
    let gravel = surfaceMaterial(p * 0.89 + vec2f(5.1, 14.0), MPX * 0.89, 13, vec3f(0.57, 0.54, 0.48), sun);
    let stones = gravel * vec3f(1.28, 1.20, 1.09) * clamp(shade, 0.61, 1.23);
    surface = mix(surface, stones, gravelWeight);
  }
  return surface;
}

// The rocks sit in the east-bank shallows. Positions are relative to the bank and widest row.
const BAR_ROCKS = array<vec4f, 8>(
  vec4f(-5.9, -25.0, 0.65, 0.97), vec4f(-9.9, -18.5, 1.15, 0.87),
  vec4f(-5.1, -6.0, 1.06, 1.57), vec4f(-7.1, -3.3, 0.58, 0.72),
  vec4f(-11.7, 4.0, 1.48, 1.14), vec4f(-9.3, 6.1, 0.56, 0.68),
  vec4f(-4.6, 9.0, 0.75, 1.26), vec4f(-7.3, 22.0, 0.73, 0.89)
);

fn gravelBarCurrent(colour: vec3f, p: vec2f, bank: f32, reach: f32, gravel: vec3f) -> vec3f {
  let submerged = -bank;
  let shallowWidth = mix(4.3, 11.4, reach);
  let shallow = (1.0 - smoothstep(shallowWidth - 4.0, shallowWidth, submerged)) * smoothstep(0.04, 0.42, reach);
  let depth = smoothstep(0.3, 8.2, submerged);
  let bed = mix(gravel * vec3f(0.66, 0.79, 0.73), vec3f(0.17, 0.29, 0.27), depth);
  var current = mix(colour, bed, shallow * 0.86);

  // Foam wraps the upstream face, then separates into two broken streaks in the wake.
  for (var i = 0; i < 8; i++) {
    let rock = BAR_ROCKS[i];
    let offset = vec2f(bank, p.y - u.gravelBar.y) - rock.xy;
    let q = offset / rock.zw;
    if (abs(q.x) > 2.25 || q.y < -1.8 || q.y > 5.4) { continue; }
    let chip = vnoiseR(p * 1.9 + vec2f(f32(i) * 3.71, 8.2));
    let motion = vnoise(vec2f(bank * 2.4 + q.y * 0.24, p.y * 1.1 - u.cam.w * 2.7));
    let face = vec2f(q.x + q.y * select(-0.20, 0.30, (i % 2) == 0), q.y);
    let shape = max(abs(face.x) * 0.88 + abs(face.y) * 0.32, abs(face.y) * 0.91 + abs(face.x) * 0.19) + (chip - 0.5) * 0.24;
    let aa = max(0.055, MPX * 0.68);
    let crust = 1.0 - smoothstep(0.95 - aa, 1.02 + aa, shape);
    let submergedRim = 1.0 - smoothstep(0.95, 1.40, shape);
    let cap = (1.0 - smoothstep(0.07, 0.30 + aa, abs(shape - 1.18))) * (1.0 - smoothstep(-0.30, 0.60, q.y));
    let wakeWidth = max(0.38, 0.94 - 0.12 * q.y) + (motion - 0.5) * 0.22;
    let wakeAcross = q.x - q.y * select(-0.10, 0.14, (i % 3) == 0);
    let streak = (1.0 - smoothstep(0.05, 0.29 + aa, abs(abs(wakeAcross) - wakeWidth)))
      * smoothstep(0.2, 1.05, q.y) * (1.0 - smoothstep(2.4, 5.4, q.y));
    let foam = max(cap * (0.25 + 0.54 * motion), streak * smoothstep(0.40, 0.81, motion) * 0.67);
    current *= 1.0 - 0.23 * submergedRim;
    current = mix(current, vec3f(0.82, 0.87, 0.82), foam);
    if (crust > 0.0) {
      let lit = 1.0 - smoothstep(-0.38, 0.13, dot(face, vec2f(0.53, 0.60)) + (chip - 0.5) * 0.65);
      let grain = mix(0.5, vnoiseR(p * 4.2 + vec2f(2.4, f32(i))), detailFade(2.25));
      let stone = mix(vec3f(0.33, 0.35, 0.33), vec3f(0.64, 0.61, 0.52), 0.14 + lit * 0.70)
        * (0.73 + 0.37 * chip + 0.17 * grain);
      current = mix(current, stone, crust);
    }
  }
  return current;
}

fn fordBed(p: vec2f, water: f32, bankDistance: f32, grain: f32, sun: vec2f) -> vec4f {
  let ford = u.ford;
  if (ford.w <= 0.0 || p.x < ford.x || p.x > ford.y || abs(p.y - ford.z) > ford.w + 31.0) { return vec4f(0.0); }
  let ends = smoothstep(ford.x, ford.x + 18.0, p.x) * (1.0 - smoothstep(ford.y - 18.0, ford.y, p.x));
  let road = roadHitAt(p, u.surface.y > 0.5).shape.x;
  let inWater = abs(p.y - ford.z);
  let dryBank = 1.0 - smoothstep(2.8, 7.4, road + (grain - 0.5) * 2.2);
  var riverBed = 1.0 - smoothstep(ford.w - 1.3, ford.w + 0.7, inWater + (grain - 0.5) * 1.6);
  if (u.surface.y > 0.5) {
    let shoals = vnoise(p * vec2f(0.12, 0.32));
    riverBed = 1.0 - smoothstep(ford.w - 2.1, ford.w + 2.25, inWater + (shoals - 0.48) * 3.6);
  }
  let mask = ends * mix(dryBank, riverBed, water);
  if (mask < 0.002) { return vec4f(0.0); }

  let lateral = mix(road, inWater, water) + (vnoiseR(p * 0.26) - 0.5) * 0.52;
  let fromTire = abs(lateral - 1.45);
  var rut = 1.0 - smoothstep(0.38, 0.97, fromTire);
  let raised = (1.0 - smoothstep(0.13, 0.53, abs(fromTire - 0.91))) * (1.0 - rut);
  let treadLine = abs(fract((p.x + 0.65 * fromTire) / 0.57) - 0.5) * 0.57;
  let tread = surfaceStroke(treadLine, 0.045, MPX) * detailFade(1.8) * rut;
  let grit = surfaceMaterial(p * 0.68, MPX * 0.68, 13, vec3f(0.57, 0.54, 0.48), sun);
  let stones = smoothstep(0.5, 0.82, vnoiseR(p * 2.4)) * detailFade(0.85) * (1.0 - rut * 0.7);
  if (u.surface.y > 0.5) {
    let scour = vnoiseR(p * vec2f(0.30, 0.76));
    rut *= (0.25 + 0.60 * scour) * (1.0 - 0.64 * water);
    // Fine gravel fills the bed. Current and traffic leave pockets of larger, paler pebbles.
    let fines = surfaceMaterial(p * 1.55 + vec2f(7.8, 2.1), MPX * 1.55, 13, vec3f(0.57, 0.54, 0.48), sun);
    let pockets = vnoiseR(p * vec2f(0.58, 0.53) + vec2f(8.4, 3.7));
    let coarse = smoothstep(0.42, 0.70, pockets * 0.75 + scour * 0.25) * (1.0 - 0.72 * rut);
    var gravel = mix(fines * vec3f(0.99, 0.95, 0.89), grit * vec3f(1.15, 1.11, 1.03), coarse);
    gravel *= 1.0 - 0.27 * rut + 0.08 * raised + 0.20 * stones * coarse;

    // Use the same signed shoreline as the water, with a damp strip on the exposed gravel.
    let dampWidth = mix(0.9, 3.3, scour);
    let damp = (1.0 - smoothstep(0.0, dampWidth + MPX, bankDistance)) * (1.0 - water);
    gravel *= mix(vec3f(1.0), vec3f(0.76, 0.79, 0.80), damp);
    return vec4f(gravel, mask);
  }
  // Compacted, darker tracks and the pebbles displaced into both shoulders.
  let ruts = 1.0 - rut * (0.22 + grain * 0.13) - tread * 0.1 + raised * 0.18;
  return vec4f(grit * (ruts + stones * 0.28), mask);
}

fn eastBridgeApron(p: vec2f, grain: f32, grit: f32, sun: vec2f) -> vec4f {
  let bridge = u.bridge;
  let along = p.x - bridge.y;
  let across = p.y - bridge.z;
  if (bridge.w <= 0.0 || along < -1.0 || along >= 43.0 || abs(across) > bridge.w + 5.0 + MPX) { return vec4f(0.0); }

  // Carry the deck opening onto the bank, then taper the looser shoulders into the road.
  let flare = smoothstep(-1.0, 10.0, along) * (1.0 - smoothstep(10.0, 35.0, along));
  let width = mix(5.5, bridge.w - 2.6, 1.0 - smoothstep(9.0, 37.0, along))
    + flare * select(1.9, 3.1, across > 0.0);
  let edge = width - abs(across) + (grain - 0.5) * 2.4 + (grit - 0.5) * 0.65;
  let mask = smoothstep(-1.5 - MPX, 2.0 + MPX, edge) * (1.0 - smoothstep(29.0, 43.0, along));
  if (mask < 0.002) { return vec4f(0.0); }

  let shoulder = smoothstep(3.0, width, abs(across));
  let deposits = vnoiseR(p * 0.21 + vec2f(9.2, 6.6));
  let pockets = smoothstep(0.31, 0.69, 0.72 * deposits + 0.28 * grain);
  let dirt = surfaceMaterial(p, MPX, 3, vec3f(0.59, 0.51, 0.41), sun);
  let gravel = surfaceMaterial(p * 0.92, MPX * 0.92, 13, vec3f(0.57, 0.54, 0.48), sun);
  let base = mix(dirt * vec3f(0.99, 0.96, 0.89), gravel * vec3f(1.13, 1.08, 0.96), 0.28 + 0.37 * shoulder + 0.27 * pockets);

  // The wheel lines narrow from the bridge's polished timber lanes toward the dirt road.
  let wheelLane = mix(2.1, 1.05, smoothstep(0.0, 36.0, along));
  let wheelDistance = abs(abs(across) - wheelLane + (grit - 0.5) * 0.35);
  let wear = 1.0 - smoothstep(0.28, 0.91 + MPX * 0.5, wheelDistance);
  return vec4f(base * (0.92 + 0.16 * pockets - wear * (0.16 + 0.12 * grain)), mask);
}

fn bridgeDeck(p: vec2f, sun: vec2f) -> vec4f {
  let bridge = u.bridge;
  let edge = bridge.w - abs(p.y - bridge.z);
  if (bridge.w <= 0.0 || p.x < bridge.x || p.x > bridge.y || edge < -MPX) { return vec4f(0.0); }
  let ends = smoothstep(bridge.x, bridge.x + 0.9, p.x) * (1.0 - smoothstep(bridge.y - 0.9, bridge.y, p.x));
  let mask = smoothstep(-MPX * 0.5, MPX * 0.5, edge) * ends;
  // Lay boards across the span, with the steel chords and wooden cross-braces along each side.
  let wood = surfaceMaterial(p.yx * vec2f(1.0, 0.62), MPX, 14, vec3f(0.45, 0.36, 0.27), sun.yx);
  var deck = wood * (0.98 + 0.22 * vnoiseR(vec2f(p.x * 0.36, p.y * 0.15)));
  let abutment = min(p.x - bridge.x, bridge.y - p.x);
  if (u.surface.y > 0.5) {
    // Wheel polish on the high boards, with rain-darkened edges and dirty ends.
    let along = p.x - bridge.x;
    let lane = abs(p.y - bridge.z);
    let tire = 1.0 - smoothstep(0.95, 2.3, abs(lane - 2.1 + (vnoise(p * 0.24) - 0.5) * 0.65));
    let board = fract(along / 0.64);
    let gaps = surfaceStroke(min(board, 1.0 - board) * 0.64, 0.035, MPX) * detailFade(1.35);
    let boardTone = vnoise(vec2f(floor(along / 0.64) * 2.1, floor(lane / 2.3) * 5.2));
    let damp = max(smoothstep(bridge.w - 4.4, bridge.w - 0.85, lane), 1.0 - smoothstep(0.7, 4.0, abutment));
    deck *= (1.0 + tire * 0.15 - gaps * 0.26 + (boardTone - 0.5) * 0.21 * detailFade(1.0))
      * mix(vec3f(1.0), vec3f(0.72, 0.77, 0.70), damp * 0.54);
    if (u.footbridge.w > 0.0) {
      let dust = tire * (1.0 - smoothstep(1.3, 7.5, bridge.y - p.x));
      deck *= 1.0 + dust * vec3f(0.13, 0.11, 0.05);
    }
  }
  if (abutment < 1.3) {
    let plate = surfaceMaterial(p, MPX, 15, vec3f(0.37, 0.39, 0.38), sun);
    deck = mix(deck, plate * 0.9, 1.0 - smoothstep(0.8, 1.3, abutment));
  }
  if (edge < 3.1) {
    let bayCount = max(1.0, round((bridge.y - bridge.x) / 5.0));
    let baySize = (bridge.y - bridge.x) / bayCount;
    let bay = fract((p.x - bridge.x) / baySize);
    let toPost = min(bay, 1.0 - bay) * baySize;
    let across = (edge - 0.36) / 1.88;
    let band = step(0.0, across) * step(across, 1.0);
    let diagonal = min(abs(across - bay), abs(across - (1.0 - bay))) * 1.75;
    let braces = surfaceStroke(diagonal, 0.18, MPX) * band;
    deck = mix(deck * (1.0 - band * 0.41), wood * vec3f(1.28, 1.13, 0.93), braces);

    let chord = min(abs(edge - 0.36), abs(edge - 2.24));
    let rail = max(surfaceStroke(chord, 0.26, MPX), surfaceStroke(toPost, 0.24, MPX) * band);
    let steel = surfaceMaterial(p, MPX, 15, vec3f(0.37, 0.39, 0.38), sun);
    let highlight = surfaceStroke(abs(chord - 0.11), 0.075, MPX);
    let rivet = surfaceStroke(length(vec2f(toPost, chord)), 0.16, MPX) * detailFade(0.9);
    let gloss = steel * (0.78 + highlight * 0.58) + rivet * vec3f(0.23, 0.21, 0.17);
    deck = mix(deck, gloss, rail);
  }
  return vec4f(deck, mask);
}

fn footDeck(p: vec2f, sun: vec2f) -> vec4f {
  let span = u.footbridge;
  let along = p.x - span.x;
  let lengthM = span.y - span.x;
  let across = abs(p.y - span.z);
  let edge = span.w - across;
  if (edge < -MPX || along < -MPX || along > lengthM + MPX) { return vec4f(0.0); }
  let end = min(along, lengthM - along);
  let mask = smoothstep(-MPX * 0.55, MPX * 0.55, min(edge, end));
  let steel = surfaceMaterial(p, MPX, 15, vec3f(0.37, 0.39, 0.38), sun);
  let wood = surfaceMaterial(p.yx * vec2f(0.83, 0.60), MPX, 14, vec3f(0.45, 0.36, 0.27), sun.yx);
  let plank = fract(along / 0.56);
  let joint = surfaceStroke(min(plank, 1.0 - plank) * 0.56, 0.034, MPX) * detailFade(1.6);
  let walk = 1.0 - smoothstep(1.8, 3.0, across);
  let side = smoothstep(2.85, 3.22 + MPX, across);
  let bay = fract(along / 4.4);
  let acrossSide = clamp((across - 3.18) / max(span.w - 3.45, 0.5), 0.0, 1.0);
  let brace = min(abs(bay - acrossSide), abs(1.0 - bay - acrossSide)) * 1.75;
  let band = surfaceStroke(brace, 0.13, MPX) * side;
  let handrail = surfaceStroke(min(abs(edge - 0.36), abs(across - 3.25)), 0.20, MPX);
  let steelSide = steel * vec3f(0.84, 0.96, 1.04) * (0.63 + band * 0.48 + handrail * 0.64);
  let walkway = wood * vec3f(1.02, 1.10, 1.13) * (0.85 + walk * 0.24 - joint * 0.34);
  var col = mix(walkway, steelSide, side);
  col = mix(col, steel * 0.84, 1.0 - smoothstep(0.83, 1.55, end));
  return vec4f(col, mask);
}

fn spanShade(p: vec2f, span: vec4f, sun: vec3f, height: f32) -> f32 {
  let q = p + sun.xy * (height / max(sun.z, 0.3));
  let edge = min(min(q.x - span.x, span.y - q.x), span.w - abs(q.y - span.z));
  return smoothstep(-0.72, 0.38, edge) * 0.63;
}

fn railBed(p: vec2f, distanceM: f32, slope: f32, dirt: f32, grain: f32, sun: vec2f) -> vec4f {
  if (abs(distanceM) > 5.0) { return vec4f(0.0); }
  let d = abs(distanceM);
  let ballast = surfaceMaterial(p * 0.78, MPX * 0.78, 13, vec3f(0.54, 0.52, 0.46), sun);
  let edge = 1.0 - smoothstep(1.9, 3.9, d + (grain - 0.5) * 1.7);
  let bed = mix(ballast * vec3f(0.68, 0.64, 0.57), ballast * 0.91, dirt * 0.60);
  let along = p.y + distanceM * slope;
  let repeat = fract(along / 0.78);
  let tie = surfaceStroke(min(repeat, 1.0 - repeat) * 0.78, 0.12, MPX)
    * (1.0 - smoothstep(1.32, 1.58 + MPX, d)) * detailFade(1.2) * (1.0 - dirt * 0.83);
  let rail = surfaceStroke(abs(d - 0.78), 0.10, MPX) * smoothstep(0.8, 4.0, u.cam.z);
  let tint = mix(mix(bed, vec3f(0.26, 0.21, 0.17), tie * 0.92), vec3f(0.49, 0.46, 0.40), rail);
  return vec4f(tint, max(edge, rail));
}

fn wardStreet(land: vec3f, p: vec2f, roadWeight: f32, grain: f32, dust: f32) -> vec3f {
  let hit = indexedRoadAt(p, 0u);
  let road = hit.shape;
  let offset = road.x - road.y;
  let wear = smoothstep(0.38, 0.76, grain * 0.66 + dust * 0.34)
    * (1.0 - smoothstep(road.y * 0.56, road.y * 0.96, road.x)) * roadWeight;
  var col = land * (1.0 + wear * vec3f(0.16, 0.12, 0.085));
  if (abs(offset) > 2.1 + MPX) { return col; }
  // A continuous kerb on an actual street. The edge gives way at open courts and junctions.
  let edge = p - road.zw * offset;
  let inside = textureSampleLevel(splatTex, samp, (edge - road.zw * 2.3) / u.map.xy, LOD);
  let outside = textureSampleLevel(splatTex, samp, (edge + road.zw * 4.5) / u.map.xy, LOD);
  let open = smoothstep(0.46, 0.82, inside.a) * (1.0 - smoothstep(0.16, 0.68, outside.a))
    * (1.0 - smoothstep(0.70, 0.90, outside.g));
  let close = smoothstep(0.75, 4.5, u.cam.z);
  let gutter = (1.0 - smoothstep(0.20, 0.81 + MPX * 0.52, abs(offset + 0.43))) * open;
  let moss = smoothstep(0.54, 0.81, grain * 0.45 + dust * 0.55);
  col = mix(col, col * vec3f(0.67, 0.71 + moss * 0.09, 0.63), gutter * (0.56 + 0.31 * close));
  let cap = surfaceStroke(abs(offset - 0.10), 0.20, MPX) * open;
  let repeat = fract(hit.along / 1.16);
  let seam = surfaceStroke(min(repeat, 1.0 - repeat) * 1.16, 0.035, MPX) * detailFade(1.0);
  let raised = 0.97 - dot(road.zw, u.sun.xy) * 0.20 - seam * 0.36;
  return mix(col, vec3f(0.56, 0.54, 0.48) * raised * (0.87 + dust * 0.20), cap * (0.37 + close * 0.59));
}

fn wardTram(land: vec3f, p: vec2f, grain: f32) -> vec3f {
  let hit = indexedRoadAt(p, u32(u.tram.x));
  let d = hit.shape.x;
  if (d > 4.2 + MPX) { return land; }
  let siding = hit.profile > 1.5;
  let pavement = (1.0 - smoothstep(1.65, 2.6 + MPX * 0.25, d + (grain - 0.5) * 0.44));
  var col = mix(land, land * select(vec3f(0.77, 0.80, 0.81), vec3f(0.65, 0.60, 0.51), siding), pavement * 0.70);
  let fine = smoothstep(0.95, 4.2, u.cam.z);
  let wide = (1.0 - smoothstep(0.80, 1.8 + MPX * 0.32, d)) * (1.0 - fine);
  col = mix(col, col * 0.61, wide * select(0.72, 0.50, siding));
  let flange = surfaceStroke(abs(d - 1.01), 0.20, MPX) * fine;
  let head = surfaceStroke(abs(d - 1.04), 0.073, MPX) * fine;
  let glare = 0.84 + grain * 0.27;
  col = mix(col, col * select(0.44, 0.42, siding), flange * 0.94);
  return mix(col, select(vec3f(0.57, 0.59, 0.57), vec3f(0.48, 0.39, 0.31), siding) * glare, head * 0.84);
}

fn marketPavers(land: vec3f, p: vec2f, paving: f32, grain: f32) -> vec3f {
  let rel = p - u.market.xy;
  let extent = u.market.zw * 0.5;
  if (max(abs(rel.x), abs(rel.y)) > max(extent.x, extent.y) + 5.0) { return land; }
  let angle = u.tram.y; let c = cos(angle); let s = sin(angle);
  let q = vec2f(rel.x * c + rel.y * s, -rel.x * s + rel.y * c);
  let edge = abs(q) - (extent - vec2f(4.5));
  let distanceM = max(edge.x, edge.y);
  let entry = 1.0 - smoothstep(5.0, 9.0, abs(q.x - 3.0));
  let interruptions = 1.0 - entry * step(edge.x, edge.y);
  let band = surfaceStroke(abs(distanceM), 0.62, MPX) * interruptions;
  let rim = surfaceStroke(abs(distanceM + 1.34), 0.25, MPX) * interruptions;
  let walked = (1.0 - smoothstep(3.2, 9.4, abs(q.x - 2.5 - q.y * 0.14)))
    * (1.0 - smoothstep(-1.0, 3.5, distanceM)) * paving;
  let colour = land * (1.0 + walked * (0.095 + 0.10 * grain));
  return mix(colour, colour * vec3f(0.72, 0.78, 0.82), paving * max(band * 0.88, rim * 0.56));
}

fn contour(h: f32, iv: f32, hw: f32, wpx: f32) -> f32 {
  return 1.0 - smoothstep(wpx * 0.5, wpx * 0.5 + 1.0, abs(fract(h / iv + 0.5) - 0.5) * iv / hw);
}

fn wadiMaterial(p: vec2f, layer: i32, fallback: vec3f, sun: vec2f, offset: vec2f) -> vec3f {
  let a = surfaceMaterial(p, MPX, layer, fallback, sun);
  // At tactical/wide zooms, mix in a shifted copy so the same small tile does not read as a grid.
  let far = smoothstep(0.08, 0.35, MPX);
  if (far <= 0.001) { return a; }
  let blend = far * 0.65 * smoothstep(0.20, 0.80, vnoiseR(p * 0.70 + offset));
  if (blend <= 0.001) { return a; }
  let b = surfaceMaterial(p * 0.73 + offset, MPX * 0.73, layer, fallback, sun);
  return mix(a, b, blend);
}

fn wadiGround(p: vec2f, h: f32, slope: f32, heightPerPixel: f32, weights: vec4f, veg: f32,
    rubble: f32, grain: f32, grit: f32, detail: bool) -> vec3f {
  let sun = normalize(u.sun.xyz).xy;
  let flecks = vnoiseR(p * 0.20 + vec2f(9.2, 13.6));
  let deposit = vnoiseR(p * 0.031 + vec2f(15.7, 8.3));
  let alluvium = wadiMaterial(p, WADI_ALLUVIUM, vec3f(0.59, 0.51, 0.38), sun, vec2f(11.3, 5.7));
  var surface = alluvium * (0.96 + 0.05 * grain + 0.04 * deposit);

  let screeWeight = smoothstep(0.11, 0.86, weights.r + (grain - 0.5) * 0.19);
  let gravelWeight = smoothstep(0.09, 0.87, weights.a + (grain - 0.5) * 0.13);
  if (screeWeight > 0.004) {
    let scree = wadiMaterial(p, WADI_SCREE, vec3f(0.54, 0.50, 0.43), sun, vec2f(7.1, 13.9));
    let mineral = mix(vec3f(0.94, 0.95, 0.96), vec3f(1.08, 1.04, 0.99), deposit);
    let rock = scree * mineral * (0.92 + 0.08 * grain + 0.05 * flecks);
    surface = mix(surface, rock, screeWeight);
  }
  if (gravelWeight > 0.004) {
    let washed = surfaceMaterial(p, MPX, 13, vec3f(0.57, 0.54, 0.48), sun);
    let local = wadiMaterial(p, WADI_GRAVEL, vec3f(0.56, 0.50, 0.40), sun, vec2f(17.3, 3.1));
    let gravel = mix(washed, local, smoothstep(0.28, 0.73, deposit) * 0.36);
    let bank = mix(alluvium * vec3f(0.96, 0.88, 0.77), gravel * vec3f(1.05, 1.04, 1.01), 0.54 + 0.31 * flecks);
    surface = mix(surface, bank, gravelWeight);
  }

  let field = smoothstep(0.26, 0.70, weights.g + (grain - 0.5) * 0.11);
  if (field > 0.004) {
    let tilled = surfaceMaterial(p, MPX, 2, vec3f(0.40, 0.31, 0.24), sun);
    let stubble = surfaceMaterial(p, MPX, 1, vec3f(0.61, 0.55, 0.39), sun);
    let growth = smoothstep(0.10, 0.70, veg);
    let dry = 0.62 * smoothstep(0.27, 0.72, deposit) * (1.0 - growth);
    let earth = mix(tilled * vec3f(1.29, 1.20, 1.08), stubble, dry) * (0.79 + 0.23 * grain + 0.12 * weights.g);
    let leaf = vnoiseR(p * vec2f(0.95, 0.27));
    let blades = surfaceMaterial(p * 1.6, MPX * 1.6, 5, vec3f(0.31, 0.38, 0.19), sun);
    let canopy = mix(vec3f(0.22, 0.27, 0.12), vec3f(0.40, 0.48, 0.23), smoothstep(0.22, 0.79, leaf));
    surface = mix(surface, mix(earth, mix(canopy, blades, 0.28), growth), field);
  }

  let track = smoothstep(0.15, 0.78, weights.b + (grain - 0.5) * 0.14);
  if (track > 0.004) {
    let packedDirt = surfaceMaterial(p, MPX, 3, vec3f(0.59, 0.51, 0.41), sun);
    let local = wadiMaterial(p, WADI_TRACK, vec3f(0.58, 0.50, 0.38), sun, vec2f(4.7, 19.3));
    let traffic = mix(packedDirt, local, 0.21 + 0.22 * deposit) * vec3f(1.18, 1.13, 1.03) * (0.93 + 0.09 * grit + 0.08 * flecks);
    var tread = 0.0;
    if (detail && u.surface.w > 0.0) {
      let road = indexedRoadAt(p, 0u);
      let across = road.shape.x + (flecks - 0.5) * 0.23;
      let rut = surfaceStroke(abs(across - min(1.08, road.shape.y * 0.40)), 0.36, MPX);
      let onRoad = 1.0 - smoothstep(road.shape.y - 0.3, road.shape.y + 0.3, across);
      tread = rut * onRoad * detailFade(0.78) * (0.40 + 0.60 * vnoise(vec2f(road.along * 0.27, 8.1)));
    }
    surface = mix(surface, traffic * (1.0 - 0.10 * tread), track);
  }

  let gateArea = smoothstep(560.0, 573.0, p.x) * (1.0 - smoothstep(610.0, 635.0, p.x)) *
    (1.0 - smoothstep(7.0, 13.0, abs(p.y - 500.0)));
  if (detail && gateArea > 0.004 && u.surface.w > 0.0) {
    let road = indexedRoadAt(p, 0u);
    let across = road.shape.x + (flecks - 0.5) * 0.42;
    let shoulder = smoothstep(1.55, 3.5, across) * (1.0 - smoothstep(5.5, 10.0, across));
    let scatter = 0.09 * track + shoulder * (0.58 + 0.32 * flecks);
    let stones = wadiMaterial(p, WADI_GATE_GRIT, vec3f(0.56, 0.50, 0.40), sun, vec2f(8.7, 3.4)) * vec3f(1.12, 1.10, 1.07);
    surface = mix(surface, stones, gateArea * scatter);
    let ruts = surfaceStroke(abs(across - 1.28), 0.52, MPX) * track;
    surface *= 1.0 - 0.21 * gateArea * ruts * (0.72 + 0.28 * deposit);
  }

  if (rubble > 0.004) {
    let debris = surfaceMaterial(p, MPX, 6, vec3f(0.54, 0.47, 0.42), sun);
    surface = mix(surface, debris, rubble);
  }
  return surface;
}

struct GroundSurface {
  colour: vec3f,
  dirt: f32,
  cobble: f32,
  forest: f32,
  quarry: f32,
  relayApproach: bool,
  eastSaddle: bool,
  road: RoadHit,
};

fn temperateGround(p: vec2f, warp: vec2f, sp: vec4f, sr: vec4f, veg: f32, rubW: f32,
    n1: f32, n2: f32, n3: f32, big: vec2f, eN: f32, enhanced: bool) -> GroundSurface {
  let uv0 = p / u.map.xy;
  var entrance = vec3f(0.0);
  if (enhanced && any(u.farmLane.xy != u.farmLane.zw)) { entrance = farmEntrance(p, n3, n2); }
  var quarryArea = 0.0;
  if (enhanced && u.quarryCut.w > 0.0) {
    let fromYard = (p - u.quarryCut.xy - vec2f(44.0, 1.0)) / vec2f(81.0, 88.0);
    quarryArea = 1.0 - smoothstep(0.74, 1.06, length(fromYard));
  }
  let stubW = smoothstep(0.34, 0.66, sp.r + eN);
  let plowW = smoothstep(0.34, 0.66, sp.g + eN);
  let dirtW = max(smoothstep(0.30, 0.70, sr.b + eN * 0.6), entrance.x * 0.93);
  let cobW = smoothstep(0.40, 0.60, sr.a + (n2 - 0.5) * 0.12);
  let forW = smoothstep(0.36, 0.64, veg + (n1 - 0.5) * 0.35 + eN * 0.4);   // forest floor under the woods, meadow at their edges
  // effective weights = own weight x what every later layer leaves visible
  let k6 = 1.0 - rubW;
  let k4 = k6 * (1.0 - cobW);
  let k3 = k4 * (1.0 - dirtW);
  let k5 = k3 * (1.0 - forW);
  let k2 = k5 * (1.0 - plowW);
  let k1 = k2 * (1.0 - stubW);
  matSample(0, k1);
  matSample(1, k2 * stubW);
  let urban = u.surface.x > 0.5 && textureNumLayers(matAlb) >= 18u;
  let ward = enhanced && u.tram.x > 0.0;
  let bend = u.fieldRows;
  if (enhanced && !urban && all(p >= bend.xy) && all(p < bend.zw)) {
    MP.y -= (bend.w - bend.y) * 0.63 * (1.0 - smoothstep(bend.x, bend.z, p.x));
  }
  matSample(select(2, 17, urban), k5 * plowW);
  MP = p;
  matSample(5, k3 * forW);
  let track = k4 * dirtW;
  let dryTrack = entrance.z * track;
  let dampTrack = track - 0.90 * dryTrack;
  var gritPatch = 0.0;
  if (dryTrack > 0.004) {
    let deposits = vnoiseR(p * vec2f(0.57, 0.31) + vec2f(12.1, 5.3));
    gritPatch = smoothstep(0.32, 0.72, 0.70 * deposits + 0.30 * n3);
  }
  let fines = dryTrack * mix(0.86, 0.46, gritPatch);
  let fineEarth = select(0.0, fines, fines >= 0.004);
  matSample(3, track - fineEarth);
  if (fineEarth > 0.0) {
    let pixel = MPX;
    MP = p * 1.9 + vec2f(4.2, 9.6);
    MPX = pixel * 1.9;
    matSample(3, fineEarth);
    MP = p;
    MPX = pixel;
  }
  matSample(select(4, 16, urban), k6 * cobW);
  matSample(6, rubW);
  // broad colour variation: brightness, and warm (dry) against cool (lush) patches on open ground
  var land = ACC_C * (0.92 + 0.16 * n1);
  land *= mix(vec3f(1.07, 1.0, 0.86), vec3f(0.93, 1.0, 1.03), big.x) * (0.93 + 0.14 * big.y);
  land *= 1.0 + (0.26 * (n3 - 0.5) + 0.07 * (n2 - 0.5)) * track;
  if (dryTrack > 0.004) {
    let earth = mix(vec3f(1.15, 1.06, 0.92), vec3f(0.82, 0.81, 0.78), gritPatch);
    land *= mix(vec3f(1.0), earth, dryTrack);
  }
  if (ward) {
    let paving = k5 * plowW;
    if (paving > 0.01 && u.surface.z > 0.5) {
      let tone = (textureSampleLevel(plotTone, samp, uv0, 0.0).r - 0.502) * 2.0;
      let swept = smoothstep(0.42, 0.70, n1 * 0.68 + n3 * 0.32);
      land *= 1.0 + paving * (tone * vec3f(0.66, 0.35, 0.10) - (1.0 - swept) * vec3f(0.09, 0.11, 0.13));
    }
    if (u.market.z > 0.0 && paving > 0.11) { land = marketPavers(land, p, paving, n3); }
    if (sr.a > 0.045) {
      land = wardStreet(land, p, cobW, n3, n2);
    }
    let depot = p.x > 285.0 && p.x < 515.0 && p.y > 772.0 && p.y < 871.0;
    if (sr.a > 0.06 || paving > 0.12 || depot) { land = wardTram(land, p, n3); }
  }
  if (enhanced && !urban) {
    let field = k5 * plowW + k2 * stubW;
    if (u.surface.z > 0.5 && field > 0.015) {
      let tone = (textureSampleLevel(plotTone, samp, uv0, 0.0).r - 0.502) * 2.0;
      let crop = smoothstep(0.37, 0.68, big.y * 0.58 + n1 * 0.42) - 0.5;
      land *= 1.0 + field * (vec3f(0.54, 0.40, 0.24) * tone + vec3f(0.13, 0.16, 0.11) * crop);
    }
    let litter = smoothstep(0.33, 0.70, n1 * 0.63 + n3 * 0.37);
    let damp = smoothstep(0.40, 0.73, n1 * 0.57 + big.x * 0.43) * (0.55 + 0.45 * n2);
    land *= 1.0 + (k3 * forW * (litter - 0.45)) * vec3f(0.37, 0.21, 0.08);
    land *= mix(vec3f(1.0), vec3f(0.78, 0.75, 0.71), damp * dampTrack * 0.68);
  }

  // Pasture colour varies across the field and within each patch of grass. Blades and clover come from the
  // material itself so the close-up retains their shape.
  let meadowW = k1;
  if (meadowW > 0.02) {
    let growth = fbm(p * 0.052 + vec2f(13.0, 5.0)) + (n3 - 0.5) * 0.30 + (n2 - 0.5) * 0.10;
    let dry = 1.0 - smoothstep(0.27, 0.50, growth);
    let lush = smoothstep(0.50, 0.74, growth);
    let tint = vec3f(1.0) + dry * vec3f(0.19, 0.10, -0.04) + lush * vec3f(-0.15, -0.07, -0.06);
    land *= mix(vec3f(1.0), tint, meadowW);
    if (enhanced) {
      let sparse = smoothstep(0.46, 0.77, dry * 0.50 + (1.0 - n3) * 0.34 + n2 * 0.16);
      let bareSoil = vec3f(0.43, 0.36, 0.24) * (0.88 + 0.23 * n2);
      land = mix(land, bareSoil, sparse * meadowW * mix(0.16, 0.38, CLOSE));
    }
    let flowerDetail = detailFade(9.0);
    if (flowerDetail > 0.0) {
      let ffl = flowerDetail * meadowW * smoothstep(0.5, 0.7, fbm2(p * 0.031 + vec2f(31.0, 7.0)));
      let fc = p * 2.3; let id = floor(fc);
      let r4 = textureSampleLevel(noiseTex, nsamp, (id * 3.31 + 0.5) / 256.0, 0.0);
      let bloom = (1.0 - smoothstep(0.06, 0.13, length(fract(fc) - 0.5 - (r4.xy - 0.5) * 0.6))) * step(0.7, r4.z);
      land = mix(land, mix(vec3f(0.92, 0.90, 0.78), vec3f(0.93, 0.78, 0.22), step(0.55, r4.w)), bloom * 0.85 * ffl);
    }
  }
  // the edge of a field: a rough headland where the plough turns, darker than the crop or the pasture
  let headland = max(stubW * (1.0 - stubW), select(plowW * (1.0 - plowW), 0.0, urban)) * 4.0;
  land = mix(land, land * vec3f(0.80, 0.88, 0.70), headland * 0.5 * k5);

  // ---------- roads: wheel ruts and a grassy crown on a track, a kerb and worn wheel lines on cobbles, a rough
  // verge alongside ----------
  let relayBounds = u.relayApproach;
  let onRelayApproach = enhanced && all(p >= relayBounds.xy) && all(p < relayBounds.zw);
  let saddleBounds = u.eastSaddle;
  let onEastSaddle = enhanced && all(p >= saddleBounds.xy) && all(p < saddleBounds.zw);
  let drawRoad = !ward && sr.b + sr.a + entrance.x > 0.02 && select(u.misc.w, u.surface.w, enhanced) > 0.5;
  var roadHit = RoadHit(vec4f(1e9, 1.0, 1.0, 0.0), 0.0, 0.0, 0.0);
  if (drawRoad || onRelayApproach || onEastSaddle) { roadHit = roadHitAt(p + warp * 0.35, enhanced); }
  if (drawRoad) {
    let hit = roadHit;
    let rd = hit.shape;
    let hw = rd.y; let dd = rd.x + (n3 - 0.5) * 0.35;        // (the ruts wander a little)
    // where a road runs through a paved square or a trodden yard it has no edge: no kerb, no gutter, no verge
    let past = textureSampleLevel(splatTex, samp, (p + rd.zw * (hw - rd.x + 1.7)) / u.map.xy, LOD);
    let edged = 1.0 - smoothstep(0.25, 0.6, max(past.a, past.b));
    let lane = min(hw * 0.42, 1.05);                          // the wheels run this far either side of the middle
    let onRoad = smoothstep(hw + 0.3, hw - 0.3, dd);
    var rut = smoothstep(0.46, 0.12, abs(dd - lane)) * onRoad;
    let crown = smoothstep(lane * 0.8, 0.0, dd) * onRoad
      * select(1.0, smoothstep(0.6, 2.25, lane / MPX), enhanced);
    let paved = k6 * cobW;
    // a track: ruts darker and damp, here and there a puddle; grass between them and along the sides
    let grass = textureSampleLevel(matAlb, matSamp, vec2f(0.5), 0, 9.0).rgb * (0.85 + 0.3 * n2);
    land = mix(land, grass, crown * smoothstep(0.42, 0.62, n3 + (n2 - 0.5) * 0.4) * 0.6 * track);
    land = mix(land, grass, smoothstep(hw - 1.1, hw - 0.1, dd) * smoothstep(0.38, 0.6, n2 + (n3 - 0.5) * 0.5) * 0.5 * track * edged);
    if (enhanced) {
      // Each wheel line wears unevenly along the road. Fade fine marks before they become subpixel.
      let side = step(0.0, hit.across);
      let traffic = vnoise(vec2f(hit.along * 0.22, 12.0 + side * 17.3));
      let breaks = smoothstep(0.24, 0.7, traffic * 0.7 + n3 * 0.3);
      let fine = smoothstep(0.65, 2.30, 0.50 / MPX);
      let nearTurn = max(entrance.x, select(0.0, 0.44 * (1.0 - smoothstep(3.0, 9.0, hit.along)), hit.profile > 0.5));
      rut *= (0.40 + 0.60 * breaks) * fine * (1.0 - nearTurn * 0.85);
      let loose = smoothstep(0.55, 0.83, n3 * 0.55 + n2 * 0.45);
      land *= 1.0 + loose * track * edged * (0.18 * (1.0 - rut) + 0.06 * nearTurn);
      land *= 1.0 - entrance.y * fine * (0.15 + 0.15 * n3) * (1.0 - cobW);
    }
    if (quarryArea > 0.01 && track * onRoad > 0.01) {
      let packed = surfaceMaterial(p * 1.65 + vec2f(5.5, 3.2), MPX * 1.65, 3, vec3f(0.59, 0.52, 0.40), normalize(u.sun.xyz).xy);
      land = mix(land, packed * vec3f(0.96, 0.91, 0.84) * (0.89 + 0.20 * n3), quarryArea * track * onRoad * 0.72);
    }
    land = mix(land, land * vec3f(0.60, 0.58, 0.56), rut * 0.75 * track);
    let puddle = rut * smoothstep(0.70, 0.78, vnoise(p * 0.13 + vec2f(5.0, 2.0))) * smoothstep(0.3, 0.6, n2) * dampTrack;
    land = mix(land, vec3f(0.22, 0.25, 0.28), puddle * 0.7);
    // cobbles: the middle a little higher and lighter, the wheel lines worn smooth, a kerb of long stones, dirt in the gutter
    land *= 1.0 + (0.07 * crown + 0.06 * rut - 0.16 * smoothstep(hw - 1.3, hw - 0.5, dd) * edged) * paved;
    land = mix(land, land * 0.6, smoothstep(0.2, 0.07, abs(dd - (hw - 0.3))) * paved * edged * detailFade(1.5));
    // the verge: rough grass, with earth thrown up from the road
    let verge = smoothstep(hw - 0.2, hw + 0.5, dd) * smoothstep(hw + 2.8, hw + 0.9, dd) * (1.0 - dirtW) * (1.0 - cobW) * edged;
    land = mix(land, land * vec3f(0.80, 0.86, 0.66), verge * 0.55);
    land = mix(land, textureSampleLevel(matAlb, matSamp, vec2f(0.5), 3, 9.0).rgb * 0.9, verge * smoothstep(0.55, 0.75, n2 + (n3 - 0.5) * 0.6) * 0.5);
  }
  return GroundSurface(land, dirtW, cobW, forW, quarryArea, onRelayApproach, onEastSaddle, roadHit);
}

@fragment fn fs(in: VO) -> @location(0) vec4f {
  let p = u.cam.xy + (in.pos.xy - u.view.xy * 0.5) / u.cam.z;
  let cell = u.map.z;
  // close in, the 2 m terrain grid (and the decal grid) would read as blur or blocks: warp the lookups with
  // sub-cell noise so edges turn organic instead
  let fdw = detailFade(0.6);
  var warp = vec2f(0.0);
  if (fdw > 0.0) {
    let wn = textureSampleLevel(noiseTex, nsamp, p * 0.7 * NS, 0.0);
    let wf = textureSampleLevel(noiseTex, nsamp, (p * 2.6 + vec2f(3.3, 8.1)) * NS, 0.0);
    warp = ((wn.ba - 0.5) * 1.1 + (wf.rg - 0.5) * 0.35) * fdw;
  }
  let uv0 = p / u.map.xy;
  let uv = (p + warp) / u.map.xy;
  let outside = max(max(-p.x, p.x - u.map.x), max(-p.y, p.y - u.map.y));   // metres beyond the map edge
  let texelsPerPx = 1.0 / (u.cam.z * cell);
  LOD = max(0.0, log2(texelsPerPx));
  let t0 = T(uv0);     // straight lookup: heights, contours, building floors
  var t = t0;
  if (fdw > 0.0) { t = T(uv); }  // warped lookup: vegetation, rubble, hedges, walls
  // masks vary cell to cell; blend in the next mip so close up they read as soft patches broken up by noise
  // rather than a 2 m mosaic
  let tb = textureSampleLevel(terr, samp, uv, LOD + 1.3);
  let veg = mix(t.z, tb.z, 0.6);
  let rub = mix(t.w, tb.w, 0.3);
  // hillshade from the next mip over a wider baseline: the gradient of bilinear heights is constant per cell and
  // would show the 2 m grid as a mosaic of flat facets when zoomed in
  let e = vec2f(cell, cell) * 1.5 * max(1.0, texelsPerPx) / u.map.xy;
  let gl = LOD + 1.0;
  let hL = textureSampleLevel(terr, samp, uv0 - vec2f(e.x, 0.0), gl).x; let hR = textureSampleLevel(terr, samp, uv0 + vec2f(e.x, 0.0), gl).x;
  let hU = textureSampleLevel(terr, samp, uv0 - vec2f(0.0, e.y), gl).x; let hD = textureSampleLevel(terr, samp, uv0 + vec2f(0.0, e.y), gl).x;
  let grad = vec2f(hR - hL, hD - hU) / (3.0 * cell * max(1.0, texelsPerPx));
  // local mean height (about 10 m) for ambient occlusion in craters and hollows
  let hMean = textureSampleLevel(terr, samp, uv0, LOD + 2.3).x;
  let h = t0.x;
  let hw = max(fwidth(h), 1e-5);      // (uniform control flow) for the contour lines

  // noise: n1 broad (12 m and finer), n2 about 1 m, n3 about 3 m, big slow patches
  let n1 = fbm(p * 0.08);
  var n2 = 0.5; var n3 = 0.5;
  let fd2 = detailFade(1.0); let fd3 = detailFade(0.35);
  if (fd2 > 0.0) { n2 = mix(0.5, vnoiseR(p * 1.0), fd2); }
  if (fd3 > 0.0) { n3 = mix(0.5, vnoiseR(p * 0.35), fd3); }
  let big = textureSampleLevel(noiseTex, nsamp, (p * 0.011 + vec2f(2.7, 6.1)) * NS, 0.0).ga;
  MP = p; MPX = 1.0 / u.cam.z; MK = vnoise(p * 0.11 + vec2f(4.2, 1.7));
  ACC_C = vec3f(0.0); ACC_N = vec2f(0.0); CLOSE = smoothstep(2.5, 9.0, u.cam.z);

  // ---------- ground: material weights, layered bottom to top ----------
  let sp = textureSampleLevel(splatTex, samp, uv, LOD);        // fields: ragged edges
  let sr = textureSampleLevel(splatTex, samp, uv0, LOD);       // roads: straight ones
  let enhanced = u.surface.y > 0.5;
  let wadi = u.wadi.x > 0.5;
  let eN = (n3 - 0.5) * 0.5 + (n2 - 0.5) * 0.22;
  let rubW = smoothstep(0.22, 0.55, rub + eN * 0.7);
  var ground: GroundSurface;
  if (wadi) {
    let weights = vec4f(sp.rg, sr.b, sp.a);
    ground.colour = wadiGround(p, h, length(grad), hw, weights, veg, rubW, n1, n2, enhanced);
  } else {
    ground = temperateGround(p, warp, sp, sr, veg, rubW, n1, n2, n3, big, eN, enhanced);
  }
  var land = ground.colour;
  let tn = ACC_N;
  // ambient occlusion from local relief: hollows and craters darken, crests catch light
  let ao = clamp(1.0 + (h - hMean) * 0.5, 0.6, 1.08);
  // the lie of the land over about 60 m: gullies and the feet of slopes darker, crests and spurs lighter
  let hBroad = textureSampleLevel(terr, samp, uv0, max(LOD + 1.0, 5.0)).x;
  let crest = clamp((h - hBroad) * select(RELIEF_CREST, 0.034, wadi), -0.2, 0.14);
  // height tint: high ground drier and lighter, low ground lusher and darker
  if (!wadi) {
    land *= mix(vec3f(0.9, 0.96, 0.93), vec3f(1.1, 1.06, 0.93), smoothstep(RELIEF_LOW, RELIEF_HIGH, h));
  }
  // relief shading: how far the ground tilts toward or away from the sun, strongly exaggerated (these hills rise a
  // few metres in a hundred) and softly limited so a crater's steep sides go neither black nor white; the
  // material's micro-normals ride on top
  let sun = normalize(u.sun.xyz);
  let tilt = -dot(grad, sun.xy) / sun.z * select(RELIEF, 3.8, wadi);
  let relief = tilt / (1.0 + 0.55 * abs(tilt));
  let micro = dot(normalize(vec3f(tn.x * 0.5, -tn.y * 0.5, 1.0)), sun) / sun.z;
  let shade = clamp(micro * 0.94 * (1.0 + 0.62 * relief) * (1.0 + crest), 0.3, 1.5) * ao;
  var col = land * shade;
  var debris = rubW;
  if (ground.quarry > 0.0) {
    let surface = quarrySurface(p, ground.quarry, rubW, n3, n2, sun.xy);
    // Newly collapsed walls and roofs still use the normal debris treatment.
    let quarryWeight = surface.a * (1.0 - smoothstep(0.71, 0.92, rub));
    col = mix(col, surface.rgb * clamp(shade, 0.70, 1.24), quarryWeight);
    debris *= 1.0 - quarryWeight;
  }
  if (ground.relayApproach) {
    let exposed = smoothstep(17.5, 31.0, h);
    let approach = relayApproachSurface(p, ground.road, exposed, n3, n2, sun.xy);
    let diffuse = mix(0.55, 0.73, exposed);
    col = mix(col, approach.rgb * clamp(shade, diffuse, 1.22), approach.a * (1.0 - rubW));
  }
  if (ground.eastSaddle) {
    let saddle = eastSaddleSurface(col, p, ground.road, h, veg, shade, n3, sun.xy);
    col = mix(saddle, col, rubW);
  }
  var waterM = 1.0 - smoothstep(-1.65, -1.18, t0.z);
  if (wadi) {
    // Use the interpolated bank profile to soften the simulated wet-cell boundary.
    waterM = smoothstep(-0.12, 0.33, u.wind.w - h) * smoothstep(0.22, 0.82, -t0.z);
  }
  let river = enhanced && u.footbridge.w > 0.0;
  var bankDistance = 1000.0;
  var riverAcross = 0.0;
  var barReach = 0.0;
  var barEastBank = 0.0;
  var barGravel = vec3f(0.0);
  if (river && abs(p.x - u.map.x * 0.5) < 180.0) {
    let row = textureSampleLevel(riverProfile, samp, vec2f(0.5, uv0.y), 0.0);
    let x = p.x - u.map.x * 0.5;
    riverAcross = x - (row.x + row.y) * 0.5;
    bankDistance = max(row.x - x, x - row.y) + (n3 - 0.5) * 2.25 + (n2 - 0.5) * 0.50;
    let aa = max(0.16, MPX * 0.70);
    waterM = 1.0 - smoothstep(-aa, aa, bankDistance);
    if (bankDistance > -2.0 && bankDistance < 15.0) {
      let bank = 1.0 - smoothstep(1.0, 13.0, bankDistance);
      let moss = smoothstep(0.32, 0.69, n1 * 0.48 + n3 * 0.34 + n2 * 0.18);
      var mud = mix(vec3f(0.35, 0.28, 0.19), vec3f(0.35, 0.40, 0.24), moss);
      let detail = detailFade(0.52);
      if (detail > 0.0) {
        let tile = u.tiles[0][3];
        let grad = MPX / tile;
        let silt = textureSampleGrad(matAlb, matSamp, p / tile, 3, vec2f(grad, 0.0), vec2f(0.0, grad)).rgb;
        mud *= 1.0 + (dot(silt, vec3f(0.34, 0.33, 0.33)) - 0.49) * 1.24 * detail;
      }
      let mudFlat = max(bank, 1.0 - smoothstep(0.0, 5.0, bankDistance));
      // Lower the influence of the simulation height step in the wet band.
      col = mix(col, mud * mix(clamp(shade, 0.74, 1.14), 0.91, mudFlat), bank * (1.0 - 0.68 * ground.dirt) * (1.0 - rubW));
    }
    let bar = u.gravelBar;
    let eastBank = x - row.y;
    if (bar.w > 0.0 && p.y > bar.x && p.y < bar.z && eastBank > -17.0 && eastBank < bar.w + 3.0) {
      barReach = smoothstep(bar.x, bar.y, p.y) * (1.0 - smoothstep(bar.y, bar.z, p.y));
      barEastBank = eastBank;
      let gravel = surfaceMaterial(p * 1.33, MPX * 1.33, 13, vec3f(0.57, 0.54, 0.48), sun.xy);
      let sediment = smoothstep(0.30, 0.72, 0.56 * n3 + 0.44 * vnoiseR(p * 0.21));
      barGravel = gravel * mix(vec3f(0.94, 0.89, 0.78), vec3f(1.18, 1.13, 1.02), sediment);
      let width = barReach * bar.w + (n3 - 0.5) * 2.4;
      let exposed = (1.0 - smoothstep(width - 0.9, width + 1.7 + MPX, eastBank)) * smoothstep(0.03, 0.50, barReach);
      col = mix(col, barGravel * clamp(shade, 0.76, 1.14), exposed * (1.0 - rubW));
    }
    let rail = railBed(p, (x - row.z) * inverseSqrt(1.0 + row.w * row.w), row.w, ground.dirt, n3, sun.xy);
    col = mix(col, rail.rgb * clamp(shade, 0.69, 1.30), rail.a * (1.0 - ground.cobble));
  }
  let ford = fordBed(p, waterM, bankDistance, n1, sun.xy);
  var deck = bridgeDeck(p, sun.xy);
  if (river && abs(p.y - u.footbridge.z) <= u.footbridge.w + MPX) { deck = footDeck(p, sun.xy); }
  col = mix(col, ford.rgb * clamp(shade, 0.67, 1.15), ford.a * (1.0 - waterM));
  if (u.footbridge.w > 0.0) {
    let apron = eastBridgeApron(p, n3, n2, sun.xy);
    col = mix(col, apron.rgb * clamp(shade, 0.69, 1.17), apron.a * (1.0 - waterM) * (1.0 - rubW));
  }
  col = mix(col, deck.rgb * clamp(shade, 0.82, 1.16), deck.a);

  // decals (craters, scorches, tracks): stored premultiplied; dark ones carry the scorched-ground texture
  let dm = u.map.w;
  let dc = textureSampleLevel(decal, samp, (p + warp * 0.5) / (vec2f(textureDimensions(decal)) * dm), max(0.0, log2(1.0 / (u.cam.z * dm))));
  if (dc.a > 0.01) {
    let dcol = dc.rgb / dc.a;
    MP = p; ACC_C = vec3f(0.0); ACC_N = vec2f(0.0);
    matSample(7, 1.0);
    let mean = max(textureSampleLevel(matAlb, matSamp, vec2f(0.5), 7, 9.0).rgb, vec3f(0.04));
    let burnt = mix(vec3f(1.0), ACC_C / mean, 0.75 * smoothstep(0.7, 0.2, dot(dcol, vec3f(0.333))));
    col = mix(col, dcol * burnt * shade, dc.a);
  }

  // ---------- low obstacles from the heightfield: hedges, stone walls, rubble heaps ----------
  // obstacle height a metre toward the sun and a metre away from it: which side of a strip this pixel is on,
  // and whether something low stands between it and the sun
  let sd = normalize(u.sun.xy) / u.map.xy;
  let tS = T(uv + sd * 1.0); let tS2 = T(uv + sd * 2.1);
  let oS = tS.y; let oN = T(uv - sd * 1.0).y;
  let facing = clamp((oN - oS) / 1.3, -1.0, 1.0) * (1.0 - smoothstep(2.2, 3.0, max(oN, oS)));
  let ob = t.y;
  let lowM = 1.0 - smoothstep(2.2, 3.0, ob);
  let hedgeM = smoothstep(0.5, 0.9, ob + (n2 - 0.5) * 0.35) * lowM * smoothstep(0.3, 0.55, t.z);
  // a wall has no vegetation; the rise at the edge of a building or a wreck has less than none (uploaded negative)
  let wallM = smoothstep(0.96, 1.06, ob + (n2 - 0.5) * 0.07) * lowM * (1.0 - smoothstep(0.1, 0.3, t.z)) * smoothstep(-0.05, -0.01, t.z) * (1.0 - debris);
  if (debris > 0.0) {
    // rubble: heaps that catch the light on one side, dark gaps between them, here and there a fallen beam
    let heap = vnoiseR(p * 0.5 + vec2f(3.0, 8.0));
    let fr = detailFade(0.5);
    var rc = col * (1.0 + 0.4 * facing) * mix(1.0, 0.66 + 0.62 * heap, fr);
    let bp = vec2f(p.x * 0.83 + p.y * 0.56, -p.x * 0.56 + p.y * 0.83);
    let beam = smoothstep(0.075, 0.03, abs(fract(bp.y * 0.42) - 0.5)) * step(0.6, vnoise(vec2f(bp.x * 0.16, floor(bp.y * 0.42) * 7.3))) * smoothstep(0.5, 0.9, rub) * detailFade(1.2);
    rc = mix(rc, vec3f(0.15, 0.11, 0.08) * (0.8 + 0.4 * n2), beam * 0.85);
    col = mix(col, rc, debris);
  }
  if (hedgeM > 0.0) {
    let bush = vnoiseR(p * 0.8 + vec2f(11.0, 3.0)) * 0.55 + n2 * 0.45;
    var hc = mix(vec3f(0.085, 0.15, 0.05), vec3f(0.22, 0.33, 0.11), bush);
    hc *= 0.82 + 0.5 * facing + 0.25 * smoothstep(0.55, 0.9, bush) * max(facing, 0.0);   // lit along the sunward side
    hc *= 1.0 - 0.5 * dc.a;                                                               // scorched where shells fell
    col = mix(col, hc, hedgeM);
  }
  if (wallM > 0.0) {
    let wc = masonry(p, MPX) * (0.9 + 0.22 * facing) * (0.88 + 0.24 * n2);
    col = mix(col, wc, wallM);
  }
  // building footprints: a dark floor, seen through a fading or holed roof
  // Water also uses negative vegetation. The authored river edge can run through those cells.
  var floorM = smoothstep(-0.72, -0.92, t0.z) * (1.0 - max(ford.a, deck.a));
  if (wadi) {
    // A wet-cell edge interpolates through the same values as a building floor.
    let building = 1.0 - smoothstep(0.02, 0.18, abs(t0.z + 1.0));
    floorM *= building * smoothstep(0.10, 0.70, t0.y);
    let wetBank = smoothstep(0.42, 1.38, -t0.z) * (1.0 - waterM) * (1.0 - floorM);
    col *= 1.0 - 0.19 * wetBank;
  }
  if (river && floorM > 0.0) {
    let fordEdge = (1.0 - smoothstep(u.ford.w + 1.1, u.ford.w + 3.8, abs(p.y - u.ford.z)))
      * (1.0 - smoothstep(7.8, 10.7, bankDistance));
    floorM *= smoothstep(2.0, 5.5, bankDistance) * smoothstep(-1.63, -1.17, t0.z) * (1.0 - fordEdge);
  }
  col = mix(col, vec3f(0.095, 0.085, 0.075) * (0.8 + 0.4 * n2), floorM);

  // ---------- elevation contours: every 5 m, bold every 20 m; with the contour view on, every metre as well ----------
  let cs = u.misc.x;
  let c5 = contour(h, 5.0, hw, 1.2) * mix(select(0.17, 0.033, wadi), 0.62, cs);
  let c20 = contour(h, 20.0, hw, 2.2) * mix(select(0.3, 0.08, wadi), 0.85, cs);
  let c1 = contour(h, 1.0, hw, 1.0) * 0.3 * cs * smoothstep(0.22, 0.07, hw);   // fades where lines would crowd
  col = mix(col, vec3f(0.20, 0.12, 0.06), max(max(c5, c20), c1) * (1.0 - floorM) * step(outside, 0.0));
  // Wet cells use a separate range in the vegetation channel. The ford has the same current over a pale bed.
  if (waterM > 0.0) {
    let bedDepth = u.wind.w - h;
    let depth = smoothstep(0.0, 2.7, bedDepth);
    let flow = vec2f(p.x * 0.29, p.y * 0.11 - u.cam.w * 0.31);
    let ripple = vnoiseR(flow) * 0.65 + vnoiseR(flow * 2.9 + vec2f(4.1, 7.4)) * 0.35;
    let glint = smoothstep(0.56, 0.89, ripple) * mix(0.45, 1.0, fd3);
    let shallow = mix(vec3f(0.34, 0.41, 0.34), vec3f(0.24, 0.37, 0.37), smoothstep(-0.1, 0.6, bedDepth));
    let wetGravel = mix(shallow, ford.rgb * 0.77 + vec3f(0.018, 0.055, 0.06), ford.a);
    var current = mix(wetGravel, vec3f(0.095, 0.23, 0.26), depth) + glint * vec3f(0.095, 0.12, 0.13);
    if (wadi) {
      let shallows = vec3f(0.36, 0.40, 0.29);
      let channel = mix(vec3f(0.13, 0.28, 0.28), vec3f(0.26, 0.40, 0.37), ripple);
      current = mix(shallows, channel, smoothstep(0.30, 1.0, waterM)) + glint * vec3f(0.08, 0.12, 0.11);
    }
    if (river) {
      let channel = smoothstep(0.4, 17.0, -bankDistance);
      let flowFine = vnoise(vec2f(riverAcross * 0.60, p.y * 0.17 - u.cam.w * 0.76));
      let edge = mix(vec3f(0.37, 0.37, 0.26), vec3f(0.28, 0.36, 0.31), ripple);
      let deep = mix(vec3f(0.07, 0.17, 0.19), vec3f(0.14, 0.26, 0.26), ripple * 0.87);
      let shoal = ford.rgb * vec3f(0.79, 0.85, 0.83) + vec3f(0.027, 0.066, 0.064);
      let reflection = smoothstep(0.60, 0.88, ripple * 0.69 + flowFine * 0.31);
      let foam = (1.0 - smoothstep(0.25, 2.25, abs(bankDistance + 1.4))) * smoothstep(0.59, 0.84, flowFine * 0.62 + ripple * 0.38);
      let ripples = smoothstep(0.43, 0.74, flowFine) * fd2 * (0.15 + 0.55 * reflection);
      current = mix(mix(edge, deep, channel), shoal, ford.a * (0.82 + 0.08 * reflection))
        + (reflection * mix(0.25, 0.63, fd3) + foam * 0.58 + ripples * 0.38) * vec3f(0.20, 0.22, 0.18);
      if (barReach > 0.0) { current = gravelBarCurrent(current, p, barEastBank, barReach, barGravel); }
      let spanShadow = max(spanShade(p, u.bridge, sun, 3.4), spanShade(p, u.footbridge, sun, 2.8));
      current *= shadowTint(spanShadow * u.sun.w);
    }
    col = mix(col, current, waterM * (1.0 - deck.a));
  }

  // cast shadows: the mask, and the short shadows of hedges and walls read off the heightfield
  // (buildings and wrecks, marked by negative vegetation, cast theirs through the mask)
  let lowSh = max(smoothstep(0.5, 1.05, oS) * smoothstep(-0.05, -0.01, tS.z), 0.55 * smoothstep(0.6, 1.1, tS2.y) * smoothstep(-0.05, -0.01, tS2.z));
  // (under the trees the crowns hide most of the ground: their massed shadow there is lighter)
  let cloud = cloudAt(p);
  let sh = max(shadowAt(in.pos.xy) * (1.0 - 0.45 * ground.forest), lowSh * (1.0 - max(hedgeM, wallM)) * 0.8 * u.sun.w) * (1.0 - 0.55 * cloud);      // under a cloud the light is flat
  col *= shadowTint(sh);
  if (u.sky.z > 0.0) {
    // ground mist: it lies in the low ground and thins up the slopes, in slow drifting banks
    let bank = textureSampleLevel(noiseTex, nsamp, (p * 0.014 + u.wind.xy * u.cam.w * 0.004) * NS, 0.0).a * 0.6 + textureSampleLevel(noiseTex, nsamp, (p * 0.05 + vec2f(3.0, 7.0) - u.wind.xy * u.cam.w * 0.006) * NS, 0.0).r * 0.4;
    let low = smoothstep(RELIEF_HIGH * 0.55, RELIEF_LOW - 1.0, h);
    col = mix(col, vec3f(0.80, 0.82, 0.83), u.sky.z * (0.25 + 0.75 * low) * smoothstep(0.25, 0.75, bank) * 0.5 * step(outside, 0.0));
  }
  col = visDim(col, p);
  col = mix(col, vec3f(0.085, 0.10, 0.07), 0.82 * smoothstep(0.0, 14.0, outside));   // beyond the map edge
  return vec4f(lightingWithCloud(p, col, 0.0, cloud, 1.0), 1.0);
}
`;

export const SPRITE_WGSL = COMMON + /* wgsl */`
@group(0) @binding(1) var groundHeight: texture_2d<f32>;
@group(0) @binding(2) var groundMarks: texture_2d<f32>;
@group(0) @binding(11) var atlasA: texture_2d<f32>;   // sprite atlas: albedo + alpha
@group(0) @binding(12) var atlasN: texture_2d<f32>;   // normal xy, height, ambient occlusion
@group(0) @binding(13) var atlasS: sampler;
struct VI {
  @location(0) a: vec4f,  // x, y, hw, hh
  @location(1) b: vec4f,  // rot, kind, p0, p1
  @location(2) c: vec4f,  // rgba
  @location(3) d: vec4f,  // p2, p3, p4, p5
};
struct VO {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,       // local metres (x forward)
  @location(1) wp: vec2f,      // world position
  @location(2) @interpolate(flat) kind: i32,
  @location(3) prm: vec4f,     // p0, p1, p2, p3
  @location(4) col: vec4f,
  @location(5) hs: vec2f,      // half size
  @location(6) extra: vec2f,   // p4, p5
  @location(7) @interpolate(flat) rot: f32,
};
fn isAtlasCrown(mode: f32) -> bool { return mode > 0.5 && mode < 1.5; }

// Foliage sways a little: a slow turn and drift, phased by position.
fn sway(ctr: vec2f) -> vec3f {
  let ph = u.cam.w * 0.8 + ctr.x * 0.37 + ctr.y * 0.23;
  return vec3f(sin(ph * 0.7 + 1.3) * 0.14, cos(ph * 0.53) * 0.1, sin(ph) * 0.035);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, inst: VI) -> VO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let c = corners[vi];
  let hs = inst.a.zw;
  let q = c * hs;
  let kind = i32(inst.b.y + 0.5);
  var r = inst.b.x;
  var ctr = inst.a.xy;
  if (kind == ${K.ATLAS} && isAtlasCrown(inst.b.w)) { let s = sway(ctr); ctr += s.xy; r += s.z; }
  let cs = cos(r); let sn = sin(r);
  let w = ctr + vec2f(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  let clip = (w - u.cam.xy) * u.cam.z * 2.0 * u.view.zw;
  var o: VO;
  o.pos = vec4f(clip.x, -clip.y, 0.0, 1.0);
  o.q = q; o.wp = w; o.kind = kind;
  o.prm = vec4f(inst.b.z, inst.b.w, inst.d.x, inst.d.y);
  o.col = inst.c; o.hs = hs; o.extra = inst.d.zw; o.rot = r;
  return o;
}

fn sdBox(p: vec2f, b: vec2f) -> f32 { let d = abs(p) - b; return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0); }
fn sdRBox(p: vec2f, b: vec2f, r: f32) -> f32 { return sdBox(p, b - vec2f(r)) - r; }
fn sdSeg(p: vec2f, a: vec2f, b: vec2f, r: f32) -> f32 {
  let pa = p - a; let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
fn sdEll(p: vec2f, r: vec2f) -> f32 { let k = length(p / r); return (k - 1.0) * min(r.x, r.y); }
// world -> local for a sprite turned by a
fn rot2(p: vec2f, a: f32) -> vec2f { let c = cos(a); let s = sin(a); return vec2f(p.x * c + p.y * s, -p.x * s + p.y * c); }
fn shadowVec() -> vec2f { return -u.sun.xy / max(u.sun.z, 0.2); }   // ground shadow of a point one metre up

var<private> AA: f32;    // metres per pixel, for antialiased edges

// how brightly the sun lights a roof face whose normal leans by nl in (along the ridge, across it)
fn roofLight(nl: vec2f, alongX: bool, rot: f32) -> f32 {
  let nq = select(nl.yx, nl, alongX);                                    // back to sprite axes
  let cs = cos(rot); let sn = sin(rot);
  let nw = normalize(vec3f(nq.x * cs - nq.y * sn, nq.x * sn + nq.y * cs, 1.0));
  let sun = normalize(u.sun.xyz);
  return clamp(0.54 + 0.48 * dot(nw, sun) / sun.z, 0.5, 1.34);
}

// A building seen from above. hs: half footprint with its eaves; prm: roof damage or ruin apron, seed, material layer, rise
// (m) of the ridge above the eaves; extra: x = 1 draws the floor and walls under the roof instead, 2 the stumps of
// the walls of a building that has come down; y = form + 8 * features.
// Forms: 0 gable, 1 hip (the ends slope in too), 2 lean-to (one slope), 3 pyramid, 4 church (a gabled nave with a
// square, parapeted tower at one end).
// Features, as bits: 1 a chimney, 2 a second chimney, 4 dormer windows, 8 moss on the faces away from the sun,
// 16 windmill sails, 32 thatch (a thick block ridge, rounded creases).
fn roof(q: vec2f, hs: vec2f, prm: vec4f, col: vec4f, extra: vec2f, rot: f32, wp: vec2f, dqx: vec2f, dqy: vec2f, fp: vec2f) -> vec4f {
  let d = sdBox(q, hs);
  let cov = clamp(0.5 - d / AA, 0.0, 1.0);
  if (cov <= 0.0) { return vec4f(0.0); }
  let seed = prm.y;
  if (extra.x > 1.5) {
    // A low, broken heap with fallen beams and masonry spilled past its original footprint.
    let base = hs - vec2f(prm.x);
    let footprint = sdBox(q, base);
    let chunks = fbm2(q * 0.71 + seed * 37.0);
    let spill = smoothstep(prm.x, 0.1, footprint + (chunks - 0.43) * 2.3);
    let side = abs(q.x) / base.x > abs(q.y) / base.y;
    let per = select(q.x, q.y, side) + select(0.0, 17.0, side) + select(0.0, 9.0, select(q.y, q.x, side) > 0.0);      // along the wall, each wall its own stretch
    let stands = smoothstep(0.40, 0.56, vnoise(vec2f(per * 0.45 + seed * 23.0, seed * 7.0)) + (vnoise(vec2f(per * 2.1, seed * 3.0)) - 0.5) * 0.25);
    let ring = smoothstep(-0.98, -0.7, footprint) * smoothstep(0.20, -0.09, footprint) * stands;
    let rock = masonry(wp + seed * 13.0, AA);
    var pile = rock * mix(vec3f(0.54, 0.44, 0.40), vec3f(1.2, 1.06, 0.97), smoothstep(0.27, 0.73, chunks));
    let axis = rot2(q + base * vec2f(0.13, -0.17), 0.55 + seed);
    let edge = max(0.14, AA * 0.45);
    let beam = smoothstep(0.20 + edge, 0.08, abs(axis.y)) * smoothstep(base.x * 0.64, base.x * 0.52, abs(axis.x));
    let splinter = smoothstep(0.16 + edge, 0.06, abs(axis.y + axis.x * 0.55 - 0.5)) * smoothstep(base.x * 0.50, base.x * 0.40, abs(axis.x + base.x * 0.19));
    pile = mix(pile, vec3f(0.19, 0.12, 0.075) * (0.84 + 0.30 * chunks), max(beam, splinter));
    let wall = rock * (0.94 + 0.29 * chunks) * (1.0 - 0.32 * smoothstep(-0.20, 0.10, footprint));
    let al = max(ring, spill * (0.60 + 0.35 * smoothstep(1.3, -1.0, footprint))) * cov;
    let ruin = visDim(mix(pile, wall, ring) * shadowTint(shadowAt(fp) * 0.6), wp);
    return vec4f(lighting(wp, ruin, 0.0) * al, al);
  }
  if (extra.x > 0.5) {
    // the inside, exact to the footprint: stone walls round a dark boarded floor
    let wall = smoothstep(-0.7, -0.56, d);
    let boards = 0.86 + 0.14 * step(0.5, fract(q.y * 1.3 + seed * 7.0));
    let fl = vec3f(0.12, 0.105, 0.09) * boards * (0.8 + 0.4 * vnoise(q * 0.8 + seed * 31.0));
    let wl = masonry(wp + seed * 13.0, AA) * (0.82 + 0.3 * vnoise(q * 2.3 + seed * 13.0)) * (1.0 - 0.3 * smoothstep(-0.12, 0.0, d));
    let c = visDim(mix(fl, wl, wall), wp);
    return vec4f(lighting(wp, c, 0.0) * cov, cov);
  }
  let code = i32(extra.y + 0.5); let form = code % 8; let feat = code / 8;
  let thatch = (feat & 32) != 0;
  let alongX = hs.x >= hs.y;                      // the ridge runs along the long axis
  let a = select(q.y, q.x, alongX);               // along the ridge
  let c = select(q.x, q.y, alongX);               // across it, signed
  let hc = select(hs.x, hs.y, alongX);            // half span
  let hl = select(hs.y, hs.x, alongX);
  let pitch = prm.w / hc;
  // the church: a square tower at one end, the nave a gable for the rest of its length
  var tower = false; var ta = 0.0; var th = 0.0; var seam = 0.0;
  if (form == 4) {
    th = hc * 0.8; ta = a - (th - hl);
    if (abs(ta) < th && abs(c) < th) { tower = true; } else { seam = smoothstep(1.8, 0.0, ta - th) * step(0.0, ta); }   // the nave under the tower's wall
  }
  // The face this pixel is on. dn: the way downhill, in (along, across); slope; (fu, fv): metres along its eave and
  // down from its ridge, for the roofing; crease: metres to the nearest ridge or hip line; endF: an end face.
  var dn = vec2f(0.0, sign(c)); var slope = pitch; var fu = a; var fv = abs(c); var crease = abs(c); var endF = false;
  if (tower) {
    if (abs(ta) > abs(c)) { dn = vec2f(sign(ta), 0.0); fu = c; fv = abs(ta); endF = true; } else { fu = ta; }
    slope = pitch * 1.35; crease = abs(abs(ta) - abs(c)) * 0.7071;
  } else if (form == 1 || form == 3) {
    let k = select(1.0, hl / hc, form == 3);       // a pyramid's four faces meet at one point
    let ea = (hl - abs(a)) / k; let ec = hc - abs(c);
    if (ea < ec) { endF = true; dn = vec2f(sign(a), 0.0); slope = pitch / k; fu = c; fv = hc - ea; }
    crease = min(abs(ea - ec) * 0.7071, select(1e3, abs(c), form == 1 && abs(a) < hl - hc));
  } else if (form == 2) {
    dn = vec2f(0.0, 1.0); slope = pitch * 0.5; fv = c + hc; crease = 1e3;
  }
  // roofing material in the face's own coordinates: courses running with the eave, the top of the image up the slope
  let layer = i32(prm.z + 0.5);
  let tile = u.tiles[layer / 4][layer % 4];
  let uvr = vec2f(fu, fv) / tile + vec2f(seed * 3.7, 0.0);
  let gx0 = select(dqx.yx, dqx, alongX) / tile; let gy0 = select(dqy.yx, dqy, alongX) / tile;
  let gx = select(gx0, gx0.yx, endF); let gy = select(gy0, gy0.yx, endF);
  let fade = smoothstep(6.0, 18.0, tile / AA);
  let close = smoothstep(3.0, 10.0, u.cam.z);     // close in, the courses stand out more
  let mean = textureSampleLevel(matAlb, matSamp, vec2f(0.5), layer, 9.0).rgb;
  var rc = (mean + (textureSampleGrad(matAlb, matSamp, uvr, layer, gx, gy).rgb - mean) * fade * (1.0 + 0.45 * close)) * col.rgb;
  let nm = (textureSampleGrad(matNrm, matSamp, uvr, layer, gx, gy).xy * 2.0 - 1.0) * fade;
  rc *= 0.93 + 0.14 * vnoise(vec2f(fu * 1.9 + seed * 5.0, fv * 0.27 + seed * 3.0));     // streaks run down the slope
  rc *= 0.9 + 0.2 * vnoise(q * 0.5 + seed * 17.0);                                      // weathering
  // which way the face looks, on the map: moss gathers on the faces turned from the sun
  let sun = normalize(u.sun.xyz);
  let cs = cos(rot); let sn = sin(rot);
  let dq = select(dn.yx, dn, alongX);
  let away = clamp(0.5 - 0.5 * dot(vec2f(dq.x * cs - dq.y * sn, dq.x * sn + dq.y * cs), normalize(sun.xy)), 0.0, 1.0);
  if ((feat & 8) != 0) {
    let ms = smoothstep(0.5, 0.74, fbm2(q * 0.55 + seed * 9.0)) * (0.2 + 0.8 * away) * smoothstep(0.0, 1.2, fv);
    rc = mix(rc, vec3f(0.26, 0.32, 0.17) * (0.8 + 0.4 * vnoise(q * 3.1 + seed)), ms * select(0.55, 0.7, thatch));
  }
  // ridge and hip tiles; on thatch a thick block ridge, its lower edge cut in scallops
  let rw = select(0.25, 0.62 + 0.1 * sin(fu * 5.2), thatch);
  let ridge = smoothstep(rw, rw * 0.4, crease);
  rc = mix(rc, select(rc * 1.2 + 0.02, rc * 0.74, thatch), ridge * select(0.6, 0.85, thatch));
  if (form == 2) { rc = mix(rc, rc * 1.25, smoothstep(0.4, 0.15, fv)); }                // the flashing along a lean-to's top
  rc *= 1.0 - 0.2 * smoothstep(-0.7, -0.1, d) - 0.34 * seam;                           // eaves in shade
  rc = mix(rc, rc * 0.5, smoothstep(-0.17, -0.07, d) * select(1.0, 0.5, thatch));       // gutters and bargeboards: a dark line round the edge
  let soft = clamp(crease / select(0.12, 0.4, thatch), 0.0, 1.0);
  let uDir = vec2f(abs(dn.y), abs(dn.x));                                               // along the eave
  var lit = rc * roofLight(dn * slope * soft + (uDir * nm.x - dn * nm.y) * 0.35, alongX, rot);
  let ls = rot2(shadowVec(), rot); let lsa = select(ls.yx, ls, alongX);                 // a metre of height's shadow, in (along, across)
  if (tower) {
    // the parapet round the tower's top: pale stone, a merlon and a gap by turns
    let dt = sdBox(vec2f(ta, c), vec2f(th));
    let per = select(ta, c, abs(ta) > abs(c));
    let stone = vec3f(0.66, 0.63, 0.57) * (0.84 + 0.3 * vnoise(vec2f(ta, c) * 2.1 + seed * 7.0)) * (0.8 + 0.2 * step(0.5, fract(per * 0.8 + 0.25)));
    lit = mix(lit * (1.0 - 0.3 * smoothstep(-1.5, -0.75, dt)), stone * (0.86 + 0.2 * (1.0 - away)), smoothstep(-0.75, -0.62, dt));
  } else if (form != 4) {
    // chimneys near the ridge, each with its shadow down the slope
    let rl = select(hl * 0.78, max(hl - hc, 0.6) * 0.9, form == 1);
    for (var i = 0; i < 2; i++) {
      if ((feat & (1 << u32(i))) == 0) { continue; }
      let hsh = fract(seed * (7.31 + f32(i) * 5.17) + f32(i) * 0.37);
      let pc = vec2f(select(-1.0, 1.0, i == 0) * rl * (0.3 + 0.6 * hsh), hc * 0.2 * select(-1.0, 1.0, hsh > 0.5));
      let qa = vec2f(a, c) - pc;
      lit *= 1.0 - 0.45 * clamp(0.5 - sdBox(qa - lsa * 1.1, vec2f(0.62, 0.5)) / 0.35, 0.0, 1.0);
      let dch = sdBox(qa, vec2f(0.58, 0.46));
      var top = vec3f(0.45, 0.28, 0.21) * (0.85 + 0.3 * hsh) * (0.8 + 0.4 * vnoise(qa * 6.0 + seed * 3.0));
      top = mix(top, top * 1.3, smoothstep(-0.16, -0.06, dch));                               // its capping course
      top = mix(top, vec3f(0.05, 0.045, 0.04), smoothstep(0.2, 0.12, length(qa - vec2f(0.0, 0.0))));   // the flue
      lit = mix(lit, top, clamp(0.5 - dch / AA, 0.0, 1.0));
    }
    // dormers: two little gabled windows on one slope, their ridges running down it, glass in the downhill face
    if ((feat & 4) != 0 && form < 2) {
      let sd = select(-1.0, 1.0, fract(seed * 13.7) > 0.5);
      for (var i = 0; i < 2; i++) {
        let ad = hl * 0.4 * select(-1.0, 1.0, i == 0) + (fract(seed * 3.1 + f32(i) * 0.5) - 0.5) * 0.6;
        let qd = vec2f(a - ad, (c - sd * hc * 0.56) * sd);
        lit *= 1.0 - 0.38 * clamp(0.5 - sdBox(qd - vec2f(lsa.x, lsa.y * sd) * 0.6, vec2f(0.8, 0.75)) / 0.3, 0.0, 1.0);
        let dd = sdBox(qd, vec2f(0.78, 0.72));
        if (dd < AA) {
          var dc = rc * roofLight(vec2f(clamp(qd.x / 0.1, -1.0, 1.0) * pitch * 1.1, 0.0), alongX, rot);
          dc = mix(dc, dc * 1.2, smoothstep(0.12, 0.04, abs(qd.x)));
          dc = mix(dc, vec3f(0.07, 0.085, 0.10) + vec3f(0.13, 0.15, 0.17) * smoothstep(0.3, 0.0, abs(qd.x - 0.25)), smoothstep(0.5, 0.56, qd.y));
          lit = mix(lit, dc, clamp(0.5 - dd / AA, 0.0, 1.0));
        }
      }
    }
  }
  if ((feat & 16) != 0) {
    // a windmill's sails over its cap: four lattice blades on a hub
    let R = min(hs.x, hs.y) * 0.98;
    for (var i = 0; i < 2; i++) {
      let qs = rot2(q, 0.5 + seed * 1.4 + f32(i) * 1.5708);
      let ax = abs(qs.x);
      let m = clamp(0.5 - (abs(qs.y) - 0.3) / AA, 0.0, 1.0) * step(0.45, ax) * clamp(0.5 - (ax - R) / AA, 0.0, 1.0);
      let lat = step(0.5, fract(ax * 2.3)) * step(0.06, abs(qs.y));
      lit = mix(lit, mix(vec3f(0.26, 0.20, 0.15), vec3f(0.62, 0.58, 0.49), lat), m * 0.95);
    }
    lit = mix(lit, vec3f(0.15, 0.12, 0.10), clamp(0.5 - (length(q) - 0.55) / AA, 0.0, 1.0));
  }
  if (prm.x > 0.0) {
    // A continuous jagged breach reads from far away. The light catches the cut timbers at close range.
    let severity = clamp((prm.x - 0.5) * 2.0, 0.0, 1.0);
    let face = select(-1.0, 1.0, seed > 0.5);
    let centre = vec2f(select((seed - 0.5) * hl * 0.83, hl * 0.31, form == 4), hc * 0.44 * face);
    let breach = vec2f(hl * mix(0.37, 0.60, severity), hc * mix(0.56, 0.79, severity));
    let p = vec2f(a, c) - centre;
    let ragged = (fbm2(q * 1.52 + seed * 31.0) - 0.5) * 0.37;
    let opening = 1.0 - length(p / breach) + ragged;
    let feather = min(0.22, AA / max(0.1, min(breach.x, breach.y)));
    let hole = smoothstep(-feather, feather, opening);
    let scorch = smoothstep(-0.45, -0.02, opening);
    lit *= 1.0 - 0.69 * scorch;
    let rafterGap = abs(fract(a / 1.23 + seed * 3.0) - 0.5) * 1.23;
    let rafters = smoothstep(0.12 + AA * 0.35, 0.075, rafterGap) * smoothstep(0.02, 0.32, abs(p.y / breach.y));
    let cross = smoothstep(0.13 + AA * 0.35, 0.065, abs(c - face * hc * 0.29));
    let wood = max(rafters, cross * 0.71);
    let inside = mix(vec3f(0.046, 0.040, 0.036), vec3f(0.47, 0.33, 0.19), wood);
    let tornEdge = smoothstep(-0.18, -0.06, opening) * (1.0 - hole);
    lit = mix(lit, vec3f(0.38, 0.27, 0.17), tornEdge * 0.72);
    lit = mix(lit, inside, hole);
  }
  lit = visDim(lit, wp);
  let al = cov * col.a;
  return vec4f(lighting(wp, lit, 0.0) * al, al);
}

fn groundSprite(in: VO) -> vec4f {
  let q = in.q / in.hs;
  let seed = in.prm.y;
  let kind = i32(in.prm.x + 0.5);
  let aa = AA / in.hs.x;
  var body: f32;
  var form: f32;
  var heads = 0.0;
  if (kind == 0 || kind == 1 || kind == 4) {
    // Five tapered blades or fern fronds with a common root and individual arcs.
    var blade = 2.0;
    let reed = kind == 4;
    for (var i = 0; i < 5; i++) {
      let f = f32(i) - 2.0;
      let root = vec2f(f * 0.07, 0.55 - abs(f) * 0.07);
      let tip = vec2f(f * select(0.42, 0.27, reed) + (seed - 0.5) * 0.36,
        -0.83 + abs(f) * select(0.35, 0.18, reed) + 0.11 * sin(seed * 11.0 + f * 2.0));
      let mid = mix(root, tip, 0.51) + vec2f(f * 0.065, 0.02);
      let width = select(select(0.056, 0.13, kind == 1), 0.043, reed);
      blade = min(blade, min(sdSeg(q, root, mid, width), sdSeg(q, mid, tip, width * 0.61)));
      if (reed && i % 2 == 0) {
        let head = sdSeg(q, tip, tip + vec2f(f * 0.023, -0.19), 0.052);
        heads = max(heads, clamp(0.5 - head / aa, 0.0, 1.0));
      }
    }
    body = max(heads, clamp(0.5 - blade / aa, 0.0, 1.0));
    form = 0.80 + 0.28 * (1.0 - q.y) * 0.5 + 0.11 * seed;
  } else {
    let a = q + vec2f(0.34, 0.21);
    let b = q - vec2f(0.36, 0.20);
    let c = q + vec2f(-0.20, 0.49);
    let litter = kind == 2;
    let da = sdEll(rot2(a, seed * 2.5), select(vec2f(0.27, 0.22), vec2f(0.39, 0.14), litter));
    let db = sdEll(rot2(b, 1.1 - seed), vec2f(0.24, 0.15));
    let dc = sdEll(rot2(c, seed * 3.1), vec2f(0.19, 0.12));
    body = clamp(0.5 - min(min(da, db), dc) / aa, 0.0, 1.0);
    form = 0.79 + 0.29 * smoothstep(-0.05, 0.34, select(b.y, a.y, da < db));
  }
  let contact = max(0.0, 1.0 - length((q - vec2f(0.06, 0.19)) / vec2f(0.88, 0.7))) * 0.24;
  if (body + contact < 0.005) { return vec4f(0.0); }
  let markUV = in.wp / (vec2f(textureDimensions(groundMarks)) * u.map.w);
  let wear = textureSampleLevel(groundMarks, samp, markUV, 0.0).a;
  let ground = textureSampleLevel(groundHeight, samp, in.wp / u.map.xy, 0.0);
  let intact = (1.0 - smoothstep(0.08, 0.48, wear)) * (1.0 - smoothstep(0.06, 0.35, ground.w));
  let a = in.col.a * intact;
  let c = visDim(mix(in.col.rgb, vec3f(0.43, 0.29, 0.16), heads * 0.88) * form * shadowTint(shadowAt(in.pos.xy)), in.wp);
  let color = lighting(in.wp, c, 0.0) * body * a;
  return vec4f(color, (body + contact * (1.0 - body)) * a);
}

fn sceneryProp(in: VO) -> vec4f {
  let p = in.q;
  let trough = in.prm.x < 0.5;
  let size = in.hs - vec2f(0.047);
  if (in.prm.x > 5.5) {
    let t = clamp(p.y / size.y, -1.0, 1.0);
    let turn = fract((p.x + size.x) * 0.75 - t * 0.32);
    let coil = abs(length(vec2f((turn - 0.5) * 1.5, t * 0.61)) - 0.53);
    let strand = min(coil, abs(abs(p.y) - size.y * 0.52));
    let steel = 1.0 - smoothstep(0.06, 0.10 + AA * 0.55, strand);
    let strip = (1.0 - smoothstep(0.54, 1.0, abs(t))) * 0.25;
    let a = max(steel * 0.9, strip) * in.col.a;
    let colour = visDim(mix(vec3f(0.25, 0.23, 0.19), vec3f(0.55, 0.54, 0.48), steel), in.wp);
    return vec4f(lighting(in.wp, colour, 0.0) * a, a);
  }
  if (in.prm.x > 4.5) {
    let vertical = size.y > size.x;
    let q = select(p, p.yx, vertical);
    let hs = select(size, size.yx, vertical);
    let bag = vec2f((fract((q.x + hs.x) / 0.92) - 0.5) * 0.92, q.y);
    let edge = max(sdBox(q, hs), sdRBox(bag, vec2f(0.45, hs.y), 0.22));
    let a = clamp(0.5 - edge / AA, 0.0, 1.0) * in.col.a;
    let seam = smoothstep(0.15, 0.45, abs(bag.x));
    let canvas = vec3f(0.49, 0.43, 0.30) * (0.91 + 0.18 * vnoise(p * 8.0) - 0.3 * seam);
    let colour = visDim(canvas * shadowTint(shadowAt(in.pos.xy)), in.wp);
    return vec4f(lighting(in.wp, colour, 0.0) * a, a);
  }
  if (in.prm.x > 3.5) {
    let ring = abs(length(p) - size.x * 0.87) - 0.19;
    let upright = sdRBox(vec2f(abs(p.x) - 1.55, p.y), vec2f(0.20, 2.15), 0.0);
    let bar = sdRBox(p, vec2f(1.55, 0.20), 0.0);
    let a = clamp(0.5 - min(ring, min(upright, bar)) / AA, 0.0, 1.0) * in.col.a * 0.78;
    let paint = visDim(vec3f(0.76, 0.73, 0.63), in.wp);
    return vec4f(lighting(in.wp, paint, 0.0) * a, a);
  }
  if (in.prm.x > 2.5) {
    let lip = sdRBox(p, size, 0.065);
    let a = clamp(0.5 - lip / AA, 0.0, 1.0) * in.col.a;
    let gap = fract((p.x + size.x) / 0.17);
    let slot = sdRBox(vec2f((gap - 0.5) * 0.17, p.y), vec2f(0.035, size.y * 0.64), 0.02);
    let holes = clamp(0.5 - slot / AA, 0.0, 1.0) * (1.0 - smoothstep(size.x * 0.70, size.x * 0.87, abs(p.x)));
    let rim = smoothstep(-0.12, -0.01, lip);
    let iron = mix(vec3f(0.24, 0.22, 0.19), vec3f(0.36, 0.32, 0.26), rim);
    let c = visDim(mix(iron, vec3f(0.075, 0.073, 0.067), holes) * shadowTint(shadowAt(in.pos.xy)), in.wp);
    return vec4f(lighting(in.wp, c, 0.0) * a, a);
  }
  if (in.prm.x > 1.5) {
    let row = clamp(round(p.y / (size.y * 0.61)), -1.0, 1.0);
    let local = vec2f(p.x + row * size.x * 0.08, p.y - row * size.y * 0.61);
    let beam = sdRBox(local, vec2f(size.x * (0.91 - 0.10 * abs(row)), size.y * 0.26), 0.08);
    let a = clamp(0.5 - beam / AA, 0.0, 1.0) * in.col.a;
    let grain = vnoise(local * vec2f(1.4, 10.0) + in.prm.y * 39.0);
    let bend = clamp(local.y / max(0.05, size.y * 0.27), -1.0, 1.0);
    let cut = smoothstep(size.x * (0.80 - abs(row) * 0.10), size.x * (0.88 - abs(row) * 0.10), abs(local.x));
    let timber = mix(vec3f(0.35, 0.27, 0.18), vec3f(0.62, 0.51, 0.35), cut) * (0.65 + 0.48 * grain);
    let c = visDim(timber * roofLight(vec2f(0.0, bend * 0.69), true, in.rot) * shadowTint(shadowAt(in.pos.xy)), in.wp);
    return vec4f(lighting(in.wp, c, 0.0) * a, a);
  }
  let edge = sdRBox(p, size, select(0.095, 0.18, trough));
  let a = clamp(0.5 - edge / AA, 0.0, 1.0) * in.col.a;
  if (a < 0.005) { return vec4f(0.0); }
  let grain = vnoise(p * 4.4 + in.prm.y * 37.0);
  let bevel = smoothstep(-0.21, -0.02, edge);
  let normal = normalize(p / in.hs + vec2f(1e-4)) * bevel * 0.52;
  let stone = vec3f(0.58, 0.55, 0.45) * (0.77 + 0.31 * grain);
  var c = stone * roofLight(normal, true, in.rot);
  if (trough) {
    let basin = sdRBox(p, size - vec2f(0.16, 0.13), 0.16);
    let inside = 1.0 - smoothstep(-AA * 0.4, AA * 0.4, basin);
    let water = vec3f(0.23, 0.31, 0.27) * (0.78 + 0.28 * grain);
    c = mix(c, water * (0.64 + 0.36 * smoothstep(-0.04, 0.16, -basin)), inside);
  }
  c = visDim(c * shadowTint(shadowAt(in.pos.xy) * 0.72), in.wp);
  return vec4f(lighting(in.wp, c, 0.0) * a, a);
}

@fragment fn fs(in: VO) -> @location(0) vec4f {
  let dqx = dpdx(in.q); let dqy = dpdy(in.q);   // (uniform control flow) for atlas and material mip selection
  AA = max(1.0 / u.cam.z, 0.008) * 1.2;
  let q = in.q; let hs = in.hs; let prm = in.prm; let col = in.col;
  let k = in.kind;
  switch k {
    case 0: { // soft shadow blob (under debris in flight)
      let d = sdEll(q, hs * 0.92);
      let a = clamp(0.5 - d / max(min(hs.x, hs.y) * 0.5, AA), 0.0, 1.0) * col.a;
      return vec4f(0.0, 0.0, 0.0, a * 0.4);
    }
    case ${K.ATLAS}, ${K.LIT_ATLAS}: { // p0 is wear/role, p1 is track damage (< -1.5) or crown (1)
      let rect = vec4f(prm.z, prm.w, in.extra.x, in.extra.y);
      let vehicle = prm.y < -1.5;
      let trackDamage = prm.y + 2.0;
      let slack = vehicle && abs(trackDamage) > 0.1;
      var sampleQ = q;
      var gap = 0.0;
      if (slack) {
        let f = q / hs;
        let side = sign(trackDamage);
        let track = smoothstep(0.50, 0.69, f.y * side);
        let bow = smoothstep(-0.89, -0.53, f.x) * smoothstep(0.66, 0.12, f.x);
        sampleQ.y -= side * hs.y * 0.14 * bow * track;
        let tear = abs(f.x + 0.39 + (f.y * side - 0.73) * 0.21);
        gap = smoothstep(0.13, 0.045, tear) * smoothstep(0.56, 0.67, sampleQ.y / hs.y * side);
      }
      let uv = rect.xy + (sampleQ / hs * 0.5 + 0.5) * rect.zw;
      let sc = rect.zw / (2.0 * hs);
      let A = textureSampleGrad(atlasA, atlasS, uv, dqx * sc, dqy * sc);
      if (A.a < 0.02) { return vec4f(0.0); }
      let Nm = textureSampleGrad(atlasN, atlasS, uv, dqx * sc, dqy * sc);
      let nl = Nm.xy * 2.0 - 1.0;
      let cs = cos(in.rot); let sn = sin(in.rot);
      let nw = vec3f(nl.x * cs - nl.y * sn, nl.x * sn + nl.y * cs, sqrt(max(0.0, 1.0 - dot(nl, nl))));
      var diff = max(dot(nw, normalize(u.sun.xyz)), 0.0);
      let soldier = prm.x > 1.5;
      let crown = isAtlasCrown(prm.y);
      if (crown && u.surface.y > 0.5) {
        let projected = 2.0 * min(hs.x, hs.y) * u.cam.z;
        diff = mix(0.71, diff, smoothstep(7.0, 24.0, projected));
      }
      let tank = vehicle && prm.x <= 0.0;
      var c = A.rgb * col.rgb;
      if (prm.x < 0.0) {
        let wear = smoothstep(0.12, 0.78, -prm.x);
        let soot = smoothstep(0.31, 0.71, fbm2(q * 1.35 + vec2f(prm.z * 57.0, prm.w * 23.0)));
        let scar = smoothstep(0.60, 0.82, vnoise(q * 3.4 + vec2f(prm.z, prm.w) * 93.0));
        c = mix(c, c * vec3f(0.29, 0.27, 0.24), wear * soot * 0.93);
        c = mix(c, vec3f(0.37, 0.23, 0.15), scar * wear * (0.32 + 0.55 * soot));
      }
      if (prm.x > 0.5 && prm.x < 1.5) {   // burnt-out wreck: charred paint, soot, rust
        let n = fbm2(q * 2.2 + vec2f(prm.z * 50.0, 0.0));
        c = mix(c * 0.32, vec3f(0.10, 0.09, 0.08), smoothstep(0.35, 0.7, n));
        c = mix(c, vec3f(0.36, 0.20, 0.11), smoothstep(0.62, 0.8, fbm2(q * 4.0 + 3.0)) * 0.6);
      }
      // soldiers keep a high floor so they stay readable in shade
      var shade = (select(0.5, 0.85, soldier) + select(0.72, 0.3, soldier) * diff) * select(Nm.a, 0.5 + 0.5 * Nm.a, soldier);
      if (tank) {
        let steel = pow(max(dot(nw, normalize(u.sun.xyz + vec3f(0.0, 0.0, 1.0))), 0.0), 18.0);
        shade = (0.59 + 0.78 * diff) * Nm.a + 0.13 * steel;
      }
      let sh = shadowAt(in.pos.xy) * select(1.0, 0.0, crown) * select(1.0, 0.6, soldier);
      c = c * shade * shadowTint(sh);
      if (crown) { c = visDim(c, in.wp); }
      let a = A.a * col.a * (1.0 - gap);
      var relief = 1.0;
      if (k == ${K.LIT_ATLAS} && u.wadi.z > 0.0) {
        let packed = textureSampleLevel(localLightDirectionTex, samp, in.wp / u.map.xy, 0.0);
        let direction = vec3f(packed.xy * 2.0 - packed.aa, packed.z);
        // Scale the light already present in the map. Flat faces keep their original brightness.
        relief = clamp(1.0 + dot(nw - vec3f(0.0, 0.0, 1.0), direction) * 1.25, 0.22, 1.75);
      }
      return vec4f(lightingWithCloud(in.wp, c, 0.0, cloudAt(in.wp), relief) * a, a);
    }
    case 2: { return roof(q, hs, prm, col, in.extra, in.rot, in.wp, dqx, dqy, in.pos.xy); }
    case 16: { return groundSprite(in); }
    case 17: { return sceneryProp(in); }
    case 15: { // standalone artwork with alpha, using a full material-array layer
      let layer = i32(prm.x + 0.5);
      let sc = 0.5 / hs;
      let uv = q * sc + 0.5;
      let albedo = textureSampleGrad(matAlb, matSamp, uv, layer, dqx * sc, dqy * sc);
      let n = textureSampleGrad(matNrm, matSamp, uv, layer, dqx * sc, dqy * sc).rg * 2.0 - 1.0;
      let shade = roofLight(vec2f(n.x, -n.y) * 0.55, true, in.rot);
      let burnt = mix(vec3f(1.0), vec3f(0.48, 0.42, 0.34), prm.y);
      var art = albedo.rgb;
      if (u.surface.y > 0.5 && prm.z > 0.30) {
        let dye = smoothstep(0.08, 0.30, albedo.r - max(albedo.g, albedo.b));
        let pigment = select(vec3f(0.44, 0.57, 0.64), vec3f(0.67, 0.55, 0.32), prm.z > 0.72);
        art = mix(art, pigment * clamp(albedo.r * 1.43, 0.27, 1.0), dye * 0.89);
      }
      let c = visDim(art * col.rgb * shade * burnt * shadowTint(shadowAt(in.pos.xy)), in.wp);
      let a = albedo.a * col.a;
      return vec4f(lighting(in.wp, c, 0.0) * a, a);
    }
    case 3, 4: { // smoke / dust puff
      let r = length(q / hs);
      let n = fbm2(q / hs.x * 1.6 + vec2f(prm.y * 10.0, u.cam.w * 0.05));
      let a = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.7) * col.a;
      return vec4f(lighting(in.wp, col.rgb * (0.8 + 0.3 * n), 0.0) * a, a);
    }
    case 5: { // debris: an angular chunk, lit on one side
      let n = vnoise(q / hs.x * 1.7 + prm.y * 40.0);
      let d = sdBox(q, hs * vec2f(0.75, 0.5)) + (n - 0.5) * hs.x * 0.7;
      let a = clamp(0.5 - d / AA, 0.0, 1.0) * col.a;
      let c = col.rgb * (0.7 + 0.55 * n) * (1.0 - 0.35 * smoothstep(-hs.x * 0.3, 0.0, d));
      return vec4f(lighting(in.wp, c, 0.0) * a, a);
    }
    case 6: { // tracer: a thin straight line, the same from end to end
      let s = q / hs;
      let a = smoothstep(1.0, 0.35, abs(s.y)) * smoothstep(1.0, 0.9, abs(s.x)) * col.a;
      return vec4f(col.rgb * a, a);   // drawn in the alpha pass: solid side colour on any ground
    }
    // ---------- additive effects ----------
    case 7: { // fire
      let s = q / hs;
      let n = fbm2(vec2f(s.x * 2.0, s.y * 2.0 - u.cam.w * 3.0) + prm.y * 7.0);
      let a = smoothstep(1.0, 0.1, length(s) + (n - 0.5) * 0.8) * col.a;
      let c = mix(vec3f(1.0, 0.25, 0.02), vec3f(1.0, 0.85, 0.35), n);
      return vec4f(c * a * 1.4, 0.0);
    }
    case 8, 9: { // flash / glow
      let r = length(q / hs);
      let a = pow(clamp(1.0 - r, 0.0, 1.0), select(2.0, 1.4, k == 9)) * col.a;
      return vec4f(col.rgb * a, 0.0);
    }
    case 10: { // muzzle flash: white-hot core, forward cone, two side petals; flickers per shot (p1 = seed)
      let s = q / hs;
      let core = exp(-dot(s * vec2f(2.2, 2.8), s * vec2f(2.2, 2.8)) * 2.0);
      let cone = exp(-((s.x - 0.42) * (s.x - 0.42) * 5.0 + s.y * s.y * 34.0)) * step(-0.15, s.x);
      let pa = rot2(s, 1.05); let pb = rot2(s, -1.05);
      let petals = exp(-(pa.x - 0.3) * (pa.x - 0.3) * 14.0 - pa.y * pa.y * 70.0) + exp(-(pb.x - 0.3) * (pb.x - 0.3) * 14.0 - pb.y * pb.y * 70.0);
      let fl = 0.75 + 0.5 * fract(prm.y * 7.31);
      let a = (core * 1.4 + cone * fl + petals * 0.55 * (1.5 - fl)) * col.a;
      let c = mix(col.rgb, vec3f(1.0, 1.0, 0.92), clamp(core * 1.6 - 0.3, 0.0, 1.0));
      return vec4f(c * a * 1.25, 0.0);
    }
    case 11: { // spark
      let a = smoothstep(1.0, 0.0, length(q / hs)) * col.a;
      return vec4f(col.rgb * a, 0.0);
    }
    case 12: { // rocket: a hot body, brightest at the nose
      let s = q / hs;
      let a = smoothstep(1.0, 0.3, length(s * vec2f(1.0, 1.4))) * mix(0.5, 1.0, smoothstep(-1.0, 0.6, s.x)) * col.a;
      return vec4f(mix(col.rgb, vec3f(1.0, 1.0, 0.9), smoothstep(0.5, 0.0, length(s))) * a, 0.0);
    }
    case 13: { // a ring on the ground under a selected man or vehicle: a fine band, the faintest fill inside it
      let r = length(q / hs);
      let w = max(0.07, 1.3 * AA / hs.x);                      // never thinner than a pixel or so
      let a = (smoothstep(w, w * 0.4, abs(r - (1.0 - w))) * 0.9 + (1.0 - smoothstep(0.75, 0.95, r)) * 0.10) * col.a;
      return vec4f(col.rgb * a, a);
    }
    case 14: { // continuous flame stream: a bright tapered core inside a rolling orange envelope
      let s = q / hs;
      let part = clamp(s.x * 0.5 + 0.5, 0.0, 1.0);
      let axial = mix(prm.x, prm.z, part);
      let flow = axial * 13.0 - u.cam.w * 14.0;
      let ruffle = fbm2(vec2f(flow, s.y * 2.7 + prm.y * 9.0));
      let center = sin(axial * 8.5 - u.cam.w * 15.0 + prm.y * 5.0) * axial * 0.20;
      let width = (0.15 + 0.58 * sqrt(axial)) * (0.69 + 0.71 * ruffle);
      let widthRatio = abs(s.y - center) / width;
      let ends = smoothstep(0.0, 0.10, part) * (1.0 - smoothstep(0.90, 1.0, part));
      let outer = (1.0 - smoothstep(0.54, 1.1, widthRatio)) * ends;
      let inner = (1.0 - smoothstep(0.11, 0.53, widthRatio)) * ends;
      let hot = smoothstep(0.24, 0.73, ruffle + inner * 0.35);
      let c = vec3f(1.0, 0.27, 0.025) * outer * (0.85 + ruffle * 0.65)
        + mix(vec3f(1.0, 0.57, 0.065), vec3f(1.0, 0.98, 0.72), hot) * inner * 1.48;
      return vec4f(c * col.a, 0.0);
    }
    default: { return vec4f(0.0); }
  }
}

// ---------------------------------------------------------------- cast shadows
// Caster instance: a = (x, y, hw, hh) footprint; b = (rot, shape, height m, darkness);
// c = (unused, unused, mask own footprint, extra penumbra m); d = atlas rect (shape 2).
// Shapes: 0 upright cylinder (r = hw), 1 box, 2 tree crown (the sprite's alpha at crown height, trunk underneath).
// The footprint is swept along the sun direction by its height; the mask pass keeps the darkest value per pixel.
struct VOS {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,                         // metres from the footprint centre
  @location(1) @interpolate(flat) S: vec2f,       // shadow sweep vector
  @location(2) @interpolate(flat) hs: vec2f,
  @location(3) @interpolate(flat) b: vec4f,
  @location(4) @interpolate(flat) c: vec4f,
  @location(5) @interpolate(flat) d: vec4f,
};
@vertex fn vsShadow(@builtin(vertex_index) vi: u32, inst: VI) -> VOS {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let S = shadowVec() * inst.b.z;
  let R = length(inst.a.zw) + 0.3 + inst.b.z * 0.08 + inst.c.w + 2.0 / u.cam.z;
  let lp = S * 0.5 + corners[vi] * (vec2f(R) + abs(S) * 0.5);
  var ctr = inst.a.xy; var b = inst.b;
  if (i32(b.y + 0.5) == 2) { let s = sway(ctr); b.x += s.z; }
  let clip = (ctr + lp - u.cam.xy) * u.cam.z * 2.0 * u.view.zw;
  var o: VOS;
  o.pos = vec4f(clip.x, -clip.y, 0.0, 1.0);
  o.lp = lp; o.S = S; o.hs = inst.a.zw; o.b = b; o.c = inst.c; o.d = inst.d;
  return o;
}
@fragment fn fsShadow(in: VOS) -> @location(0) vec4f {
  let pxm = 1.0 / u.cam.z;
  let h = in.b.z; let shape = i32(in.b.y + 0.5); let rot = in.b.x; let hs = in.hs; let S = in.S;
  let soft = max(pxm * 1.2, in.c.w + h * 0.05);    // the penumbra widens with the caster's height
  var d = 1e9; var d0 = 1e9;
  if (shape == 0) {
    d = sdSeg(in.lp, vec2f(0.0), S, hs.x);
    d0 = length(in.lp) - hs.x;
  } else if (shape == 2) {
    let cs = rot2(in.lp - S, rot) / hs * 0.5 + 0.5;
    var cov = 0.0;
    if (all(cs > vec2f(0.0)) && all(cs < vec2f(1.0))) { cov = textureSampleLevel(atlasA, atlasS, in.d.xy + cs * in.d.zw, 1.5).a; }
    d = (0.5 - cov) * soft * 2.0;
    d = min(d, sdSeg(in.lp, vec2f(0.0), S * 0.97, 0.2));
  } else {
    // a box swept along S is a hexagon: the box's own four sides pushed out, and two sides parallel to S
    let Sl = rot2(S, rot); let pl = rot2(in.lp, rot); let q = pl - Sl * 0.5;
    let n = vec2f(-Sl.y, Sl.x) / max(length(Sl), 1e-4);
    d = max(max(abs(q.x) - hs.x - abs(Sl.x) * 0.5, abs(q.y) - hs.y - abs(Sl.y) * 0.5), abs(dot(n, q)) - abs(n.x) * hs.x - abs(n.y) * hs.y);
    d0 = sdBox(pl, hs);
  }
  var a = clamp(0.5 - d / soft, 0.0, 1.0) * in.b.w;
  // a caster that also receives shadows must not shade itself
  if (in.c.z > 0.5) { a *= clamp(0.5 + d0 / (pxm * 1.2), 0.0, 1.0); }
  return vec4f(a, 0.0, 0.0, a);
}
`;

export const DECAL_WGSL = /* wgsl */`
struct DU { scale: vec4f };  // x, y: metres -> clip; z, w: the way to the sun on the map (unit)
@group(0) @binding(0) var<uniform> du: DU;
struct VI { @location(0) a: vec4f, @location(1) b: vec4f };  // x, y, hw, hh | rot, kind, p0, alpha
struct VO { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) k: i32, @location(2) p: vec2f, @location(3) hs: vec2f, @location(4) @interpolate(flat) cs: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32, inst: VI) -> VO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let c = corners[vi];
  let q = c * inst.a.zw;
  let cs = cos(inst.b.x); let sn = sin(inst.b.x);
  let w = inst.a.xy + vec2f(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  var o: VO;
  o.pos = vec4f(w.x * du.scale.x - 1.0, 1.0 - w.y * du.scale.y, 0.0, 1.0);
  o.q = c; o.k = i32(inst.b.y + 0.5); o.p = inst.b.zw; o.hs = inst.a.zw; o.cs = vec2f(cs, sn);
  return o;
}
// drawn once per decal, so a float hash is affordable here
fn h21(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
fn vn(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2f(1.0, 0.0)), w.x), mix(h21(i + vec2f(0.0, 1.0)), h21(i + vec2f(1.0, 1.0)), w.x), w.y);
}
@fragment fn fs(in: VO) -> @location(0) vec4f {
  let r = length(in.q);
  let n = vn(in.q * 4.0 + in.p.x * 17.0);
  let n2 = vn(in.q * 9.0 + in.p.x * 31.0);
  var c = vec3f(0.0); var a = 0.0;
  switch in.k {
    case 0: { // crater: a dark bowl, a raised lip of pale subsoil round it, and earth thrown out beyond in rays
      // that break up into clods. The lip is half way out of the quad: the rest is for what was thrown.
      let ang = atan2(in.q.y, in.q.x);
      let rr = r / (0.5 + (vn(vec2f(ang * 1.9 + 3.0, in.p.x * 9.0)) - 0.5) * 0.13);      // 1 at the lip, which is no true circle
      let reach = 1.2 + 0.8 * vn(vec2f(ang * 3.3 + in.p.x * 5.0, 1.7));                 // how far each ray was thrown, in lip radii
      let clod = smoothstep(0.35, 0.7, vn(in.q * 13.0 + in.p.x * 41.0));
      let thrown = smoothstep(reach, 1.0, rr) * step(0.98, rr) * mix(clod, 1.0, smoothstep(1.5, 1.05, rr));
      let lip = smoothstep(0.72, 0.97, rr) * smoothstep(1.28, 1.02, rr);
      let bowl = smoothstep(1.0, 0.82, rr);
      // the sun: the bowl's far wall catches it and its near wall is in shade; the lip the other way about
      let qw = vec2f(in.q.x * in.cs.x - in.q.y * in.cs.y, in.q.x * in.cs.y + in.q.y * in.cs.x) / max(r, 0.001);
      let toSun = dot(qw, du.scale.zw);
      let subsoil = vec3f(0.56, 0.48, 0.35) * (0.82 + 0.36 * n2);
      c = mix(subsoil * 0.86, vec3f(0.30, 0.25, 0.18), smoothstep(1.05, 1.9, rr));                              // thrown earth: paler near the lip
      c = mix(c, subsoil * (1.0 + 0.3 * toSun), lip);
      c = mix(c, mix(vec3f(0.085, 0.072, 0.06), vec3f(0.27, 0.22, 0.16), smoothstep(0.15, 0.95, rr)) * (1.0 - 0.38 * toSun * smoothstep(0.3, 0.9, rr)), bowl);
      a = max(max(bowl, lip) * 0.94, thrown * 0.72);
    }
    case 1: { // scorch
      let rr = r + (n - 0.5) * 0.45 + (n2 - 0.5) * 0.15;
      a = smoothstep(1.0, 0.25, rr) * 0.78;
      c = vec3f(0.075, 0.066, 0.058);
    }
    case 2: { // track stamps use matching surface IDs from vehicle-effects.js
      let surface = i32(floor(in.p.x));
      let phase = fract(in.p.x);
      let x = in.q.x * in.hs.x;
      let y = abs(in.q.y * in.hs.y);
      let dirt = vn(vec2f(x, y) * 3.6 + phase * 11.0);
      let offset = abs(y - 1.38 + (dirt - 0.5) * 0.16);
      let bars = 0.79 + 0.21 * smoothstep(0.20, 0.63, fract(x * 2.4 + phase));
      let taper = smoothstep(in.hs.x, max(0.02, in.hs.x - 0.36), abs(x));
      var width = 0.36;
      var opacity = 0.48;
      var rim = 0.18;
      c = vec3f(0.22, 0.24, 0.13);
      var ridge = vec3f(0.44, 0.42, 0.27);
      switch surface {
        case 1: { width = 0.43; opacity = 0.76; rim = 0.63; c = vec3f(0.17, 0.115, 0.08); ridge = vec3f(0.47, 0.34, 0.23); }
        case 2: { width = 0.36; opacity = 0.54; rim = 0.30; c = vec3f(0.32, 0.23, 0.15); ridge = vec3f(0.57, 0.45, 0.32); }
        case 3: { width = 0.30; opacity = 0.36; rim = 0.0; c = vec3f(0.29, 0.27, 0.24); }
        case 4: { width = 0.48; opacity = 0.86; rim = 0.65; c = vec3f(0.16, 0.105, 0.067); ridge = vec3f(0.39, 0.27, 0.16); }
        case 5: { width = 0.40; opacity = 0.46; rim = 0.30; c = vec3f(0.34, 0.30, 0.25); ridge = vec3f(0.59, 0.51, 0.43); }
        case 6: { width = 0.38; opacity = 0.53; rim = 0.32; c = vec3f(0.36, 0.28, 0.16); ridge = vec3f(0.62, 0.47, 0.28); }
        default: {}
      }
      let bed = smoothstep(width, width * 0.42, offset);
      let lip = smoothstep(width + 0.22, width * 0.70, offset) * (1.0 - bed) * rim * (0.53 + 0.47 * dirt);
      let churn = select(0.0, smoothstep(1.0, 0.15, abs(y - 0.72)) * smoothstep(0.25, 0.8, dirt) * 0.38, surface == 4);
      a = max(bed * opacity * bars * (0.73 + 0.27 * dirt), max(lip, churn)) * taper;
      c = mix(c * (0.83 + 0.22 * dirt), ridge, lip / max(lip + bed, 0.001));
    }
    case 3: { // dust and plaster thrown out by a collapse: a pale apron round the heap, thin over it
      let rr = max(abs(in.q.x), abs(in.q.y)) * 0.6 + r * 0.4 + (n - 0.5) * 0.4;
      a = smoothstep(1.0, 0.6, rr) * mix(0.16, 0.5, smoothstep(0.3, 0.6, rr)) * (0.7 + 0.3 * n2);
      c = vec3f(0.62, 0.59, 0.54);
    }
    default: { a = 0.0; }
  }
  a *= in.p.y;
  return vec4f(c, a);
}
`;

export const MIP_WGSL = /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO; o.pos = vec4f(p[i], 0.0, 1.0); o.uv = vec2f(p[i].x * 0.5 + 0.5, 0.5 - p[i].y * 0.5); return o;
}
@fragment fn fs(in: VO) -> @location(0) vec4f { return textureSampleLevel(src, smp, in.uv, 0.0); }
`;
