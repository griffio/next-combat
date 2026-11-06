// WGSL shaders: textured terrain with relief shading, atlas sprites, shader-drawn roofs, effects, cast shadows,
// ground decals. Layouts match renderer.js (one bind group, one 16-float instance format).

const COMMON = /* wgsl */`
struct U {
  cam: vec4f,    // cx, cy, zoom (device px per m), time
  view: vec4f,   // w, h, 1/w, 1/h (device px)
  map: vec4f,    // mapW, mapH, cell, decal m/texel
  amb: vec4f,    // tint rgb, ambient
  misc: vec4f,   // contour strength 0..1, nLights, viewshed on, number of road segments
  sun: vec4f,    // sun dir xyz, shadow strength
  tiles: array<vec4f, 3>,    // metres per repeat of each material layer (assets/tex/manifest.json)
  lights: array<vec4f, 12>,  // 6 lights: (x, y, radius, intensity), (r, g, b, unused)
  roads: array<vec4f, 16>,   // road centre lines, a segment each: (ax, ay, bx, by)
  roadW: array<vec4f, 4>,    // each segment's half width (m)
  sky: vec4f,    // cloud cover 0..1, how dark a cloud's shadow is 0..1, ground mist 0..1, unused
  wind: vec4f,   // the clouds' drift x, y (m/s), their size (m), unused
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
@group(0) @binding(15) var visTex: texture_2d<f32>;    // viewshed of the selected unit over the whole map (r)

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
fn lighting(p: vec2f, base: vec3f, emissive: f32) -> vec3f {
  var l = u.amb.rgb * u.amb.w * mix(vec3f(1.0), vec3f(0.96, 0.985, 1.05) * (1.0 - u.sky.y), cloudAt(p));      // a cloud's shadow is dimmer and a little cooler
  let n = i32(u.misc.y);
  for (var i = 0; i < n; i++) {
    let a = u.lights[i * 2]; let c = u.lights[i * 2 + 1];
    let d = distance(p, a.xy);
    if (d < a.z) {
      let f = 1.0 - d / a.z;
      l += c.rgb * a.w * f * f * 0.3;     // daylight: a flash only lifts the ground a little
    }
  }
  return base * l + base * emissive;
}
// ground the selected unit cannot see, soft-edged by the bilinear lookup
fn visDim(c: vec3f, p: vec2f) -> vec3f {
  if (u.misc.z < 0.5) { return c; }
  let v = textureSampleLevel(visTex, samp, p / u.map.xy, 0.0).r;
  // out of its sight the ground is greyer and a little darker (it was heavily darkened, which hid the map); a pale
  // line marks where its sight ends
  let k = 1.0 - smoothstep(0.0, 0.6, v);
  let l = dot(c, vec3f(0.3, 0.55, 0.15));
  let shaded = mix(c, mix(vec3f(l), c, 0.42) * 0.87, k);
  let rim = smoothstep(0.16, 0.30, v) * smoothstep(0.46, 0.30, v);
  return mix(shaded, vec3f(0.92, 0.95, 0.88), rim * 0.22);
}
`;

export const TERRAIN_WGSL = COMMON + /* wgsl */`
@group(0) @binding(1) var terr: texture_2d<f32>;       // ground m, obstacle height m, vegetation 0..1 (-1 in buildings, -0.5 under wrecks), rubble 0..1
@group(0) @binding(2) var decal: texture_2d<f32>;
@group(0) @binding(14) var splatTex: texture_2d<f32>;  // stubble field, ploughed earth, dirt track, cobbled road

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
  let fade = smoothstep(10.0, 36.0, tile / MPX);
  let mean = textureSampleLevel(matAlb, matSamp, vec2f(0.5), i, 9.0).rgb;
  if (fade <= 0.0) { ACC_C += mean * w; return; }
  let uvt = MP / tile;
  let g = MPX / tile;
  let l = MK * 7.0; let fi = floor(l); let f = fract(l);
  // stubble rows and furrows run along x: shift those only along the rows; the cobbles' courses not at all
  let am = select(select(vec2f(0.37), vec2f(0.37, 0.0), i == 1 || i == 2), vec2f(0.0), i == 4);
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
fn roadAt(p: vec2f) -> vec4f {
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
fn contour(h: f32, iv: f32, hw: f32, wpx: f32) -> f32 {
  return 1.0 - smoothstep(wpx * 0.5, wpx * 0.5 + 1.0, abs(fract(h / iv + 0.5) - 0.5) * iv / hw);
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
  let t = T(uv);       // warped lookup: vegetation, rubble, hedges, walls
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
  let eN = (n3 - 0.5) * 0.5 + (n2 - 0.5) * 0.22;        // breaks the edges up
  let stubW = smoothstep(0.34, 0.66, sp.r + eN);
  let plowW = smoothstep(0.34, 0.66, sp.g + eN);
  let dirtW = smoothstep(0.30, 0.70, sr.b + eN * 0.6);
  let cobW = smoothstep(0.40, 0.60, sr.a + (n2 - 0.5) * 0.12);
  let forW = smoothstep(0.36, 0.64, veg + (n1 - 0.5) * 0.35 + eN * 0.4);   // forest floor under the woods, meadow at their edges
  let rubW = smoothstep(0.22, 0.55, rub + eN * 0.7);
  // effective weights = own weight x what every later layer leaves visible
  let k6 = 1.0 - rubW;
  let k4 = k6 * (1.0 - cobW);
  let k3 = k4 * (1.0 - dirtW);
  let k5 = k3 * (1.0 - forW);
  let k2 = k5 * (1.0 - plowW);
  let k1 = k2 * (1.0 - stubW);
  matSample(0, k1);
  matSample(1, k2 * stubW);
  matSample(2, k5 * plowW);
  matSample(5, k3 * forW);
  matSample(3, k4 * dirtW);
  matSample(4, k6 * cobW);
  matSample(6, rubW);
  // broad colour variation: brightness, and warm (dry) against cool (lush) patches on open ground
  var land = ACC_C * (0.92 + 0.16 * n1);
  land *= mix(vec3f(1.07, 1.0, 0.86), vec3f(0.93, 1.0, 1.03), big.x) * (0.93 + 0.14 * big.y);

  // ---------- pasture: patches twenty metres across, lusher and darker or drier and paler; close in, tufts a
  // pace across and the blades themselves; closer still, drifts of small flowers ----------
  let meadowW = k1;
  if (meadowW > 0.02) {
    let pch = fbm(p * 0.045 + vec2f(13.0, 5.0));
    land = mix(land, land * vec3f(0.84, 0.95, 0.78), smoothstep(0.54, 0.74, pch) * 0.6 * meadowW);
    land = mix(land, land * vec3f(1.13, 1.07, 0.82), smoothstep(0.46, 0.26, pch) * 0.55 * meadowW);
    let fdt = detailFade(3.0);
    if (fdt > 0.0) {
      let tuft = vnoiseR(p * 2.6 + vec2f(7.0, 1.0));
      let blade = textureSampleLevel(noiseTex, nsamp, (p * 6.3 + vec2f(2.0, 9.0)) * NS, 0.0).g;
      land *= 1.0 + ((tuft - 0.5) * 0.26 + (blade - 0.5) * 0.18 * detailFade(6.5)) * fdt * meadowW;
      land = mix(land, land * vec3f(1.13, 1.07, 0.78), smoothstep(0.62, 0.86, tuft) * 0.32 * fdt * meadowW);     // seed heads and dry blades
      let ffl = detailFade(9.0) * meadowW * smoothstep(0.5, 0.7, fbm2(p * 0.031 + vec2f(31.0, 7.0)));
      if (ffl > 0.0) {
        let fc = p * 2.3; let id = floor(fc);
        let r4 = textureSampleLevel(noiseTex, nsamp, (id * 3.31 + 0.5) / 256.0, 0.0);
        let bloom = smoothstep(0.13, 0.06, length(fract(fc) - 0.5 - (r4.xy - 0.5) * 0.6)) * step(0.7, r4.z);
        land = mix(land, mix(vec3f(0.92, 0.90, 0.78), vec3f(0.93, 0.78, 0.22), step(0.55, r4.w)), bloom * 0.85 * ffl);
      }
    }
  }
  // the edge of a field: a rough headland where the plough turns, darker than the crop or the pasture
  let headland = max(stubW * (1.0 - stubW), plowW * (1.0 - plowW)) * 4.0;
  land = mix(land, land * vec3f(0.80, 0.88, 0.70), headland * 0.5 * k5);

  // ---------- roads: wheel ruts and a grassy crown on a track, a kerb and worn wheel lines on cobbles, a rough
  // verge alongside ----------
  if (sr.b + sr.a > 0.02 && u.misc.w > 0.5) {
    let rd = roadAt(p + warp * 0.35);
    let hw = rd.y; let dd = rd.x + (n3 - 0.5) * 0.35;        // (the ruts wander a little)
    // where a road runs through a paved square or a trodden yard it has no edge: no kerb, no gutter, no verge
    let past = textureSampleLevel(splatTex, samp, (p + rd.zw * (hw - rd.x + 1.7)) / u.map.xy, LOD);
    let edged = 1.0 - smoothstep(0.25, 0.6, max(past.a, past.b));
    let lane = min(hw * 0.42, 1.05);                          // the wheels run this far either side of the middle
    let onRoad = smoothstep(hw + 0.3, hw - 0.3, dd);
    let rut = smoothstep(0.46, 0.12, abs(dd - lane)) * onRoad;
    let crown = smoothstep(lane * 0.8, 0.0, dd) * onRoad;
    let track = k4 * dirtW; let paved = k6 * cobW;
    // a track: ruts darker and damp, here and there a puddle; grass between them and along the sides
    let grass = textureSampleLevel(matAlb, matSamp, vec2f(0.5), 0, 9.0).rgb * (0.85 + 0.3 * n2);
    land = mix(land, grass, crown * smoothstep(0.42, 0.62, n3 + (n2 - 0.5) * 0.4) * 0.6 * track);
    land = mix(land, grass, smoothstep(hw - 1.1, hw - 0.1, dd) * smoothstep(0.38, 0.6, n2 + (n3 - 0.5) * 0.5) * 0.5 * track * edged);
    land = mix(land, land * vec3f(0.60, 0.58, 0.56), rut * 0.75 * track);
    let puddle = rut * smoothstep(0.70, 0.78, vnoise(p * 0.13 + vec2f(5.0, 2.0))) * smoothstep(0.3, 0.6, n2) * track;
    land = mix(land, vec3f(0.22, 0.25, 0.28), puddle * 0.7);
    // cobbles: the middle a little higher and lighter, the wheel lines worn smooth, a kerb of long stones, dirt in the gutter
    land *= 1.0 + (0.07 * crown + 0.06 * rut - 0.16 * smoothstep(hw - 1.3, hw - 0.5, dd) * edged) * paved;
    land = mix(land, land * 0.6, smoothstep(0.2, 0.07, abs(dd - (hw - 0.3))) * paved * edged * detailFade(1.5));
    // the verge: rough grass, with earth thrown up from the road
    let verge = smoothstep(hw - 0.2, hw + 0.5, dd) * smoothstep(hw + 2.8, hw + 0.9, dd) * (1.0 - dirtW) * (1.0 - cobW) * edged;
    land = mix(land, land * vec3f(0.80, 0.86, 0.66), verge * 0.55);
    land = mix(land, textureSampleLevel(matAlb, matSamp, vec2f(0.5), 3, 9.0).rgb * 0.9, verge * smoothstep(0.55, 0.75, n2 + (n3 - 0.5) * 0.6) * 0.5);
  }
  let tn = ACC_N;
  // ambient occlusion from local relief: hollows and craters darken, crests catch light
  let ao = clamp(1.0 + (h - hMean) * 0.5, 0.6, 1.08);
  // the lie of the land over about 60 m: gullies and the feet of slopes darker, crests and spurs lighter
  let hBroad = textureSampleLevel(terr, samp, uv0, max(LOD + 1.0, 5.0)).x;
  let crest = clamp((h - hBroad) * RELIEF_CREST, -0.2, 0.14);
  // height tint: high ground drier and lighter, low ground lusher and darker
  land *= mix(vec3f(0.9, 0.96, 0.93), vec3f(1.1, 1.06, 0.93), smoothstep(RELIEF_LOW, RELIEF_HIGH, h));
  // relief shading: how far the ground tilts toward or away from the sun, strongly exaggerated (these hills rise a
  // few metres in a hundred) and softly limited so a crater's steep sides go neither black nor white; the
  // material's micro-normals ride on top
  let sun = normalize(u.sun.xyz);
  let tilt = -dot(grad, sun.xy) / sun.z * RELIEF;
  let relief = tilt / (1.0 + 0.55 * abs(tilt));
  let micro = dot(normalize(vec3f(tn.x * 0.5, -tn.y * 0.5, 1.0)), sun) / sun.z;
  let shade = clamp(micro * 0.94 * (1.0 + 0.62 * relief) * (1.0 + crest), 0.3, 1.5) * ao;
  var col = land * shade;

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
  let wallM = smoothstep(0.96, 1.06, ob + (n2 - 0.5) * 0.07) * lowM * (1.0 - smoothstep(0.1, 0.3, t.z)) * smoothstep(-0.05, -0.01, t.z) * (1.0 - rubW);
  if (rubW > 0.0) {
    // rubble: heaps that catch the light on one side, dark gaps between them, here and there a fallen beam
    let heap = vnoiseR(p * 0.5 + vec2f(3.0, 8.0));
    let fr = detailFade(0.5);
    var rc = col * (1.0 + 0.4 * facing) * mix(1.0, 0.66 + 0.62 * heap, fr);
    let bp = vec2f(p.x * 0.83 + p.y * 0.56, -p.x * 0.56 + p.y * 0.83);
    let beam = smoothstep(0.075, 0.03, abs(fract(bp.y * 0.42) - 0.5)) * step(0.6, vnoise(vec2f(bp.x * 0.16, floor(bp.y * 0.42) * 7.3))) * smoothstep(0.5, 0.9, rub) * detailFade(1.2);
    rc = mix(rc, vec3f(0.15, 0.11, 0.08) * (0.8 + 0.4 * n2), beam * 0.85);
    col = mix(col, rc, rubW);
  }
  if (hedgeM > 0.0) {
    let bush = vnoiseR(p * 0.8 + vec2f(11.0, 3.0)) * 0.55 + n2 * 0.45;
    var hc = mix(vec3f(0.085, 0.15, 0.05), vec3f(0.22, 0.33, 0.11), bush);
    hc *= 0.82 + 0.5 * facing + 0.25 * smoothstep(0.55, 0.9, bush) * max(facing, 0.0);   // lit along the sunward side
    hc *= 1.0 - 0.5 * dc.a;                                                               // scorched where shells fell
    col = mix(col, hc, hedgeM);
  }
  if (wallM > 0.0) {
    // dry stone: cap stones in staggered courses, each its own grey, dark joints between them
    let fst = detailFade(2.0);
    var sq = (p + (vec2f(n3, n2) - 0.5) * 0.25) * vec2f(1.7, 2.3);
    sq.x += 0.5 * floor(sq.y) + 0.37 * sin(floor(sq.y) * 2.4);
    let id = floor(sq); let sf = fract(sq);
    let tone = textureSampleLevel(noiseTex, nsamp, (id * 5.37 + 0.5) / 256.0, 0.0).rg;
    let joint = smoothstep(0.0, 0.14, min(min(sf.x, 1.0 - sf.x), min(sf.y, 1.0 - sf.y)));
    var wc = mix(vec3f(0.60, 0.58, 0.53), mix(vec3f(0.47, 0.455, 0.42), vec3f(0.78, 0.76, 0.70), tone.x) * (0.94 + 0.12 * tone.y) * mix(0.5, 1.0, joint), fst);
    wc *= 0.9 + 0.22 * facing;
    col = mix(col, wc, wallM);
  }
  // building footprints: a dark floor, seen through a fading or holed roof
  let floorM = smoothstep(-0.72, -0.92, t0.z);          // (vegetation is -1 inside a building: well inside its footprint)
  col = mix(col, vec3f(0.095, 0.085, 0.075) * (0.8 + 0.4 * n2), floorM);

  // ---------- elevation contours: every 5 m, bold every 20 m; with the contour view on, every metre as well ----------
  let cs = u.misc.x;
  let c5 = contour(h, 5.0, hw, 1.2) * mix(0.17, 0.62, cs);
  let c20 = contour(h, 20.0, hw, 2.2) * mix(0.3, 0.85, cs);
  let c1 = contour(h, 1.0, hw, 1.0) * 0.3 * cs * smoothstep(0.22, 0.07, hw);   // fades where lines would crowd
  col = mix(col, vec3f(0.20, 0.12, 0.06), max(max(c5, c20), c1) * (1.0 - floorM) * step(outside, 0.0));

  // cast shadows: the mask, and the short shadows of hedges and walls read off the heightfield
  // (buildings and wrecks, marked by negative vegetation, cast theirs through the mask)
  let lowSh = max(smoothstep(0.5, 1.05, oS) * smoothstep(-0.05, -0.01, tS.z), 0.55 * smoothstep(0.6, 1.1, tS2.y) * smoothstep(-0.05, -0.01, tS2.z));
  // (under the trees the crowns hide most of the ground: their massed shadow there is lighter)
  let sh = max(shadowAt(in.pos.xy) * (1.0 - 0.45 * forW), lowSh * (1.0 - max(hedgeM, wallM)) * 0.8 * u.sun.w) * (1.0 - 0.55 * cloudAt(p));      // under a cloud the light is flat
  col *= shadowTint(sh);
  if (u.sky.z > 0.0) {
    // ground mist: it lies in the low ground and thins up the slopes, in slow drifting banks
    let bank = textureSampleLevel(noiseTex, nsamp, (p * 0.014 + u.wind.xy * u.cam.w * 0.004) * NS, 0.0).a * 0.6 + textureSampleLevel(noiseTex, nsamp, (p * 0.05 + vec2f(3.0, 7.0) - u.wind.xy * u.cam.w * 0.006) * NS, 0.0).r * 0.4;
    let low = smoothstep(RELIEF_HIGH * 0.55, RELIEF_LOW - 1.0, h);
    col = mix(col, vec3f(0.80, 0.82, 0.83), u.sky.z * (0.25 + 0.75 * low) * smoothstep(0.25, 0.75, bank) * 0.5 * step(outside, 0.0));
  }
  col = visDim(col, p);
  col = mix(col, vec3f(0.085, 0.10, 0.07), 0.82 * smoothstep(0.0, 14.0, outside));   // beyond the map edge
  return vec4f(lighting(p, col, 0.0), 1.0);
}
`;

export const SPRITE_WGSL = COMMON + /* wgsl */`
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
// tree crowns (atlas sprites with p1 = 1) sway a little: a slow turn and drift, phase by position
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
  if (kind == 1 && inst.b.w > 0.5) { let s = sway(ctr); ctr += s.xy; r += s.z; }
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

// A building seen from above. hs: half footprint with its eaves; prm: state (1 damaged), seed, material layer, rise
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
    // a ruin: lengths of the walls left standing in stumps round the heap, the rest fallen (the heap is the ground's)
    let side = abs(q.x) / hs.x > abs(q.y) / hs.y;
    let per = select(q.x, q.y, side) + select(0.0, 17.0, side) + select(0.0, 9.0, select(q.y, q.x, side) > 0.0);      // along the wall, each wall its own stretch
    let stands = smoothstep(0.40, 0.56, vnoise(vec2f(per * 0.45 + seed * 23.0, seed * 7.0)) + (vnoise(vec2f(per * 2.1, seed * 3.0)) - 0.5) * 0.25);
    let ring = smoothstep(-0.82, -0.68, d) * stands;
    if (ring * cov <= 0.01) { return vec4f(0.0); }
    let course = 0.74 + 0.26 * step(0.5, fract(per * 1.5 + 0.3 * floor(-d * 3.3)));
    var wl = vec3f(0.64, 0.61, 0.55) * (0.74 + 0.4 * vnoise(q * 2.6 + seed * 13.0)) * course;
    wl = mix(wl, vec3f(0.16, 0.14, 0.12), 0.55 * smoothstep(0.5, 0.75, vnoise(q * 0.9 + seed * 5.0)));                  // smoke-blackened lengths
    wl *= 1.0 - 0.35 * smoothstep(-0.2, 0.0, d);
    let al = ring * cov;
    return vec4f(lighting(wp, visDim(wl * shadowTint(shadowAt(fp) * 0.6), wp), 0.0) * al, al);
  }
  if (extra.x > 0.5) {
    // the inside, exact to the footprint: stone walls round a dark boarded floor
    let wall = smoothstep(-0.7, -0.56, d);
    let boards = 0.86 + 0.14 * step(0.5, fract(q.y * 1.3 + seed * 7.0));
    let fl = vec3f(0.12, 0.105, 0.09) * boards * (0.8 + 0.4 * vnoise(q * 0.8 + seed * 31.0));
    let wl = vec3f(0.60, 0.57, 0.51) * (0.82 + 0.3 * vnoise(q * 2.3 + seed * 13.0)) * (1.0 - 0.3 * smoothstep(-0.12, 0.0, d));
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
  if (prm.x > 0.5) {
    // shell damage: holes open to a dark interior with the rafters showing, charring round them
    let n = fbm2(q * 0.4 + seed * 37.0) + (vnoise(q * 1.9 + seed * 11.0) - 0.5) * 0.14;
    lit = mix(lit, vec3f(0.065, 0.058, 0.052), smoothstep(0.43, 0.60, n) * 0.8);
    let raft = smoothstep(0.13, 0.06, abs(fract(a * 0.85 + seed * 3.0) - 0.5));
    let inside = mix(vec3f(0.04, 0.036, 0.032), vec3f(0.19, 0.14, 0.09), raft * 0.8);
    lit = mix(lit, inside, smoothstep(0.585, 0.63, n));
  }
  lit = visDim(lit, wp);
  let al = cov * col.a;
  return vec4f(lighting(wp, lit, 0.0) * al, al);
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
    case 1: { // atlas sprite. p0: 1 burnt-out wreck, 2 soldier (kept bright); p1: 1 tree crown (sways, takes no cast
      // shadow); p2..p5: atlas rect; colour: tint and alpha
      let rect = vec4f(prm.z, prm.w, in.extra.x, in.extra.y);
      let uv = rect.xy + (q / hs * 0.5 + 0.5) * rect.zw;
      let sc = rect.zw / (2.0 * hs);
      let A = textureSampleGrad(atlasA, atlasS, uv, dqx * sc, dqy * sc);
      if (A.a < 0.02) { return vec4f(0.0); }
      let Nm = textureSampleGrad(atlasN, atlasS, uv, dqx * sc, dqy * sc);
      let nl = Nm.xy * 2.0 - 1.0;
      let cs = cos(in.rot); let sn = sin(in.rot);
      let nw = vec3f(nl.x * cs - nl.y * sn, nl.x * sn + nl.y * cs, sqrt(max(0.0, 1.0 - dot(nl, nl))));
      let diff = max(dot(nw, normalize(u.sun.xyz)), 0.0);
      let soldier = prm.x > 1.5;
      let crown = prm.y > 0.5;
      var c = A.rgb * col.rgb;
      if (prm.x > 0.5 && prm.x < 1.5) {   // burnt-out wreck: charred paint, soot, rust
        let n = fbm2(q * 2.2 + vec2f(prm.z * 50.0, 0.0));
        c = mix(c * 0.32, vec3f(0.10, 0.09, 0.08), smoothstep(0.35, 0.7, n));
        c = mix(c, vec3f(0.36, 0.20, 0.11), smoothstep(0.62, 0.8, fbm2(q * 4.0 + 3.0)) * 0.6);
      }
      // soldiers keep a high floor so they stay readable in shade
      let shade = (select(0.5, 0.85, soldier) + select(0.72, 0.3, soldier) * diff) * select(Nm.a, 0.5 + 0.5 * Nm.a, soldier);
      let sh = shadowAt(in.pos.xy) * select(1.0, 0.0, crown) * select(1.0, 0.6, soldier);
      c = c * shade * shadowTint(sh);
      if (crown) { c = visDim(c, in.wp); }
      let a = A.a * col.a;
      return vec4f(lighting(in.wp, c, 0.0) * a, a);
    }
    case 2: { return roof(q, hs, prm, col, in.extra, in.rot, in.wp, dqx, dqy, in.pos.xy); }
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
    case 2: { // tank tracks: two pressed strips with the grousers' bars
      let y = abs(in.q.y);
      let bars = 0.72 + 0.28 * step(0.5, fract(in.q.x * in.hs.x * 2.6));
      a = smoothstep(0.52, 0.62, y) * smoothstep(1.0, 0.9, y) * smoothstep(1.0, 0.8, abs(in.q.x)) * 0.5 * (0.6 + 0.4 * n) * bars;
      c = vec3f(0.24, 0.20, 0.15);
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
