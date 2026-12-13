// WebGPU renderer: one fullscreen terrain pass over the heightfield texture, a persistent decal layer, a half-res
// cast-shadow mask, and instanced sprites (alpha pass, then additive pass). Knows nothing about the game.
import { MAT_LAYERS, MAT_TILE_SLOTS, MAX_ROADS, TERRAIN_WGSL, SPRITE_WGSL, DECAL_WGSL, MIP_WGSL } from './shaders.js';
import { f16 } from '../util.js';
import { F } from '../world/terrain.js';
import { buildRoadIndex, tramSections } from './road-index.js';
import { surfaceTones } from './ground-detail.js';

export const IFLOATS = 16;
export const MAX_LIGHTS = 6;      // each light costs a loop iteration per pixel
// Mean colours of the materials in assets/tex/manifest.json order: a 1x1 stand-in so the ground still renders if
// the textures fail to load.
export const MAT_FALLBACK = [[0.36, 0.42, 0.22], [0.66, 0.60, 0.42], [0.42, 0.33, 0.24], [0.60, 0.53, 0.42], [0.55, 0.54, 0.52],
  [0.28, 0.26, 0.17], [0.56, 0.53, 0.48], [0.20, 0.18, 0.16], [0.62, 0.36, 0.26], [0.34, 0.36, 0.40], [0.57, 0.49, 0.32], [0.45, 0.47, 0.47], [0.56, 0.53, 0.46],
  [0.57, 0.54, 0.48], [0.45, 0.36, 0.27], [0.37, 0.39, 0.38], [0.46, 0.47, 0.45], [0.62, 0.58, 0.49],
  [0.56, 0.39, 0.33], [0.46, 0.51, 0.47], [0.59, 0.51, 0.38], [0.54, 0.50, 0.43], [0.56, 0.50, 0.40], [0.58, 0.50, 0.38], [0.56, 0.50, 0.40]];
const ROADS_AT = 24 + MAT_TILE_SLOTS + MAX_LIGHTS * 8;
const SKY_AT = ROADS_AT + MAX_ROADS * 4 + MAX_ROADS;      // then the sky: cloud cover, cloud shade, mist, viewshed blend; wind x, y (m/s), cloud size (m), water height
const CROSSINGS_AT = SKY_AT + 8;
const SURFACE_AT = CROSSINGS_AT + 8;
const FARM_LANE_AT = SURFACE_AT + 4;
const FOOTBRIDGE_AT = FARM_LANE_AT + 4;
const TRAM_AT = FOOTBRIDGE_AT + 4;
const MARKET_AT = TRAM_AT + 4;
const FIELD_ROWS_AT = MARKET_AT + 4;
const GRAVEL_BAR_AT = FIELD_ROWS_AT + 4;
const QUARRY_CUT_AT = GRAVEL_BAR_AT + 4;
const RELAY_APPROACH_AT = QUARRY_CUT_AT + 4;
const EAST_SADDLE_AT = RELAY_APPROACH_AT + 4;
const WADI_AT = EAST_SADDLE_AT + 4;
const UFLOATS = WADI_AT + 4;

export class InstanceList {
  constructor(cap = 4096) { this.data = new Float32Array(cap * IFLOATS); this.n = 0; }
  clear() { this.n = 0; }
  ensure(extra) {
    if ((this.n + extra) * IFLOATS > this.data.length) {
      const d = new Float32Array(Math.max(this.data.length * 2, (this.n + extra) * IFLOATS));
      d.set(this.data); this.data = d;
    }
  }
  push(x, y, hw, hh, rot, kind, p0 = 0, p1 = 0, r = 1, g = 1, b = 1, a = 1, p2 = 0, p3 = 0, p4 = 0, p5 = 0) {
    if ((this.n + 1) * IFLOATS > this.data.length) this.ensure(1);
    const d = this.data, o = this.n * IFLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = hw; d[o + 3] = hh; d[o + 4] = rot; d[o + 5] = kind; d[o + 6] = p0; d[o + 7] = p1;
    d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = a; d[o + 12] = p2; d[o + 13] = p3; d[o + 14] = p4; d[o + 15] = p5;
    this.n++;
  }
  // copy instance i of another list, optionally with a different alpha
  copy(src, i, alpha) {
    if ((this.n + 1) * IFLOATS > this.data.length) this.ensure(1);
    const o = this.n * IFLOATS;
    this.data.set(src.data.subarray(i * IFLOATS, (i + 1) * IFLOATS), o);
    if (alpha !== undefined) this.data[o + 11] = alpha;
    this.n++;
  }
}

const loadImage = (url) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('failed to load ' + url)); im.src = url; });
const mipLevels = (w, h) => Math.floor(Math.log2(Math.max(w, h))) + 1;

export class Renderer {
  static async create(canvas, { timing = false } = {}) {
    if (!navigator.gpu) throw new Error('This browser does not support WebGPU.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter is available on this device.');
    const feats = timing && adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
    const device = await adapter.requestDevice({ requiredFeatures: feats });
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Could not get a WebGPU canvas context.');
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'opaque' });
    return new Renderer(device, ctx, format, canvas);
  }
  constructor(device, ctx, format, canvas) {
    this.device = device; this.ctx = ctx; this.format = format; this.canvas = canvas;
    this.lost = false;
    this.shaderErrors = [];     // WGSL compile errors, for the dev harness
    device.lost.then((info) => { this.lost = true; console.error('WebGPU device lost', info && info.message); });
    this.uniformData = new Float32Array(UFLOATS);
    this.tiles = new Float32Array(MAT_LAYERS).fill(8);     // metres per repeat of each material layer
    this.ubuf = device.createBuffer({ size: this.uniformData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.mipModule = device.createShaderModule({ code: MIP_WGSL, label: 'mips' });
    this.mipPipes = {};
    const tex = (binding, viewDimension = '2d') => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension } });
    const smp = (binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } });
    this.bgl = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      tex(1),                 // terrain: ground, obstacle height, vegetation, rubble
      tex(2),                 // decals
      smp(3),
      tex(4), smp(5),         // noise
      tex(6), smp(7),         // cast-shadow mask (screen space)
      tex(8, '2d-array'),     // material albedo
      tex(9, '2d-array'),     // material normals
      smp(10),
      tex(11),                // sprite atlas: albedo + alpha
      tex(12),                // sprite atlas: normal xy, height, AO
      smp(13),
      tex(14),                // static surface weights (splat)
      tex(15),                // viewshed of the selected unit
      tex(16),                // preceding mask, for a short transition between views
      { binding: 17, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      tex(18),                // per-plot field tones
      tex(19),                // interpolated river banks and railway
      tex(20),                // local battlefield light
      tex(21),                // direction of the strongest local light
    ] });
    const tiny = (format, bytes) => {
      const t = device.createTexture({ size: [1, 1], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture: t }, new Uint8Array(bytes), { bytesPerRow: bytes.length }, [1, 1]);
      return t;
    };
    this.blankTex = tiny('r8unorm', [0]);         // stands in for the shadow mask while the mask itself is the render target
    this.whiteTex = tiny('r8unorm', [255]);       // "everything visible" viewshed
    this.shadowTex = null;
    this.visTex = null; this.previousVisTex = null; this.visRev = null; this.visOn = false;
    this.matSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', maxAnisotropy: 4 });
    this.makeMaterialFallback();
    this.atlasSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.atlasA = this.atlasN = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.spriteMan = null;   // manifest of the loaded sprite atlas
    this.makeNoise();
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.bgl] });
    const module = (code, label) => {
      const m = device.createShaderModule({ code, label });
      m.getCompilationInfo?.().then((info) => { for (const msg of info.messages) if (msg.type === 'error') { const s = `${label} shader, line ${msg.lineNum}: ${msg.message}`; this.shaderErrors.push(s); console.error(s); } });
      return m;
    };
    const tmod = module(TERRAIN_WGSL, 'terrain'), smod = module(SPRITE_WGSL, 'sprites'), dmod = module(DECAL_WGSL, 'decals');
    this.terrainPipe = device.createRenderPipeline({
      layout, label: 'terrain',
      vertex: { module: tmod, entryPoint: 'vs' },
      fragment: { module: tmod, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    const instLayout = { arrayStride: IFLOATS * 4, stepMode: 'instance', attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' },
      { shaderLocation: 2, offset: 32, format: 'float32x4' }, { shaderLocation: 3, offset: 48, format: 'float32x4' },
    ] };
    const mk = (blend, label) => device.createRenderPipeline({
      layout, label,
      vertex: { module: smod, entryPoint: 'vs', buffers: [instLayout] },
      fragment: { module: smod, entryPoint: 'fs', targets: [{ format, blend }] },
      primitive: { topology: 'triangle-list' },
    });
    // premultiplied alpha; the additive pass leaves destination alpha alone
    this.alphaPipe = mk({ color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } }, 'alpha');
    this.addPipe = mk({ color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } }, 'add');
    // Cast shadows: every caster writes its swept silhouette into an r8 screen mask with MAX blending, so overlapping
    // shadows never double-darken; terrain and ground-level sprites then read the mask.
    this.shadowPipe = device.createRenderPipeline({
      layout, label: 'shadows',
      vertex: { module: smod, entryPoint: 'vsShadow', buffers: [instLayout] },
      fragment: { module: smod, entryPoint: 'fsShadow', targets: [{ format: 'r8unorm', blend: {
        color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' }, alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' } } }] },
      primitive: { topology: 'triangle-list' },
    });
    // decals
    this.decalBgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
    this.decalPipe = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.decalBgl] }), label: 'decal',
      vertex: { module: dmod, entryPoint: 'vs', buffers: [{ arrayStride: 32, stepMode: 'instance', attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }] }] },
      fragment: { module: dmod, entryPoint: 'fs', targets: [{ format: 'rgba8unorm', blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
      primitive: { topology: 'triangle-list' },
    });
    this.decalUbuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.decalBG = device.createBindGroup({ layout: this.decalBgl, entries: [{ binding: 0, resource: { buffer: this.decalUbuf } }] });
    this.alphaBuf = null; this.addBuf = null; this.shadowBuf = null; this.decalBuf = null;
    this.alphaCap = 0; this.addCap = 0; this.shadowCap = 0; this.decalCap = 0;
    this.pendingDecals = [];
    // Sample each stage at intervals to keep readbacks off most frames.
    this.gpuMs = 0;
    if (device.features.has('timestamp-query')) {
      this.qset = device.createQuerySet({ type: 'timestamp', count: 8 });
      this.qres = device.createBuffer({ size: 64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      this.qread = device.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      this.qbusy = false;
      this.nextTimingAt = 0;
    }
  }

  // Tileable smooth value noise (32x32 lattice, smoothstep-interpolated to 256x256), 4 independent channels.
  makeNoise() {
    const N = 256, L = 32, cell = N / L;
    const data = new Uint8Array(N * N * 4);
    let seed = 1234567;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let ch = 0; ch < 4; ch++) {
      const lat = new Float32Array(L * L);
      for (let i = 0; i < lat.length; i++) lat[i] = rnd();
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const fx = x / cell, fy = y / cell;
        const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const g = (a, b) => lat[((b + L) % L) * L + ((a + L) % L)];
        const v = (g(ix, iy) * (1 - sx) + g(ix + 1, iy) * sx) * (1 - sy) + (g(ix, iy + 1) * (1 - sx) + g(ix + 1, iy + 1) * sx) * sy;
        data[(y * N + x) * 4 + ch] = Math.round(v * 255);
      }
    }
    this.noiseTex = this.device.createTexture({ size: [N, N], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: this.noiseTex }, data, { bytesPerRow: N * 4 }, [N, N]);
    this.noiseSampler = this.device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
  }

  // Mip chain generation by successive 2x2 bilinear downsampling on the GPU.
  mipChain(tex, format, layer = 0) {
    let pipe = this.mipPipes[format];
    if (!pipe) pipe = this.mipPipes[format] = this.device.createRenderPipeline({
      layout: 'auto', label: 'mip-' + format,
      vertex: { module: this.mipModule, entryPoint: 'vs' },
      fragment: { module: this.mipModule, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    const steps = [];
    for (let l = 1; l < tex.mipLevelCount; l++) {
      const src = tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: l - 1, mipLevelCount: 1 });
      const dst = tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: l, mipLevelCount: 1 });
      steps.push({ dst, bg: this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.mipSampler }] }) });
    }
    return { pipe, steps };
  }
  runMips(enc, chain, timing) {
    for (const [i, s] of chain.steps.entries()) {
      const first = i === 0 && timing?.beginningOfPassWriteIndex !== undefined;
      const last = i === chain.steps.length - 1 && timing?.endOfPassWriteIndex !== undefined;
      const timestampWrites = first || last ? {
        querySet: timing.querySet,
        ...(first ? { beginningOfPassWriteIndex: timing.beginningOfPassWriteIndex } : {}),
        ...(last ? { endOfPassWriteIndex: timing.endOfPassWriteIndex } : {}),
      } : undefined;
      const p = enc.beginRenderPass({ colorAttachments: [{ view: s.dst, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }], timestampWrites });
      p.setPipeline(chain.pipe); p.setBindGroup(0, s.bg); p.draw(3); p.end();
    }
  }

  resize(w, h) {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  // A new map (or a new match on the same one): fresh terrain and splat uploads, an empty decal layer.
  setMap(map) {
    // the roads' centre lines, a segment at a time: (ax, ay, bx, by), then each segment's half width
    this.roadData = new Float32Array(MAX_ROADS * 5); this.nRoads = 0;
    for (const r of map.roads || []) for (let k = 0; k + 1 < r.pts.length && this.nRoads < MAX_ROADS; k++) {
      this.roadData.set([r.pts[k][0], r.pts[k][1], r.pts[k + 1][0], r.pts[k + 1][1]], this.nRoads * 4);
      this.roadData[MAX_ROADS * 4 + this.nRoads++] = r.w / 2;
    }
    const roadTiles = buildRoadIndex(map.w, map.h, map.roads || []);
    const tramTiles = map.tramways?.length ? buildRoadIndex(map.w, map.h, tramSections(map.tramways)) : null;
    this.uniformData[TRAM_AT] = tramTiles ? roadTiles.length : 0;
    const court = map.scenery?.courtTones?.[0];
    this.uniformData[TRAM_AT + 1] = court?.[4] ?? 0;
    this.uniformData.set(court ? court.slice(0, 4) : [0, 0, 0, 0], MARKET_AT);
    this.uniformData.set(map.scenery?.fieldRowBend ?? [0, 0, 0, 0], FIELD_ROWS_AT);
    this.uniformData.set(map.scenery?.gravelBar ?? [0, 0, 0, 0], GRAVEL_BAR_AT);
    this.uniformData.set(map.scenery?.quarryCut ?? [0, 0, 0, 0], QUARRY_CUT_AT);
    this.uniformData.set(map.scenery?.relayApproach ?? [0, 0, 0, 0], RELAY_APPROACH_AT);
    this.uniformData.set(map.scenery?.eastSaddle ?? [0, 0, 0, 0], EAST_SADDLE_AT);
    this.uniformData[WADI_AT] = map.scenery?.wadi ? 1 : 0;
    const lane = map.roads?.find(road => road.profile === 1);
    this.uniformData.set(lane ? [...lane.pts[0], ...lane.pts.at(-1)] : [0, 0, 0, 0], FARM_LANE_AT);
    this.crossingData = new Float32Array(8);
    const crossings = [map.ford, map.bridges?.find(bridge => !bridge.foot)];
    for (const [i, crossing] of crossings.entries()) {
      if (crossing) this.crossingData.set([crossing.x0, crossing.x1, crossing.y, crossing.width * 0.5], i * 4);
    }
    const footbridge = map.scenery?.riverRows && map.bridges?.find(bridge => bridge.foot);
    this.uniformData.set(footbridge ? [footbridge.x0, footbridge.x1, footbridge.y, footbridge.width / 2] : [0, 0, 0, 0], FOOTBRIDGE_AT);
    const T = map.terrain, d = this.device;
    this.map = map;
    this.lightTex?.destroy();
    this.lightDirectionTex?.destroy();
    this.lightTex = this.lightDirectionTex = this.uploadedLightMap = null;
    for (const resource of [this.terrTex, this.splatTex, this.decalTex, this.fieldTex, this.riverTex, this.roadBuf]) resource?.destroy();
    this.roadBuf = d.createBuffer({ size: roadTiles.byteLength + (tramTiles?.byteLength || 0), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'road and tram tiles' });
    d.queue.writeBuffer(this.roadBuf, 0, roadTiles);
    if (tramTiles) d.queue.writeBuffer(this.roadBuf, roadTiles.byteLength, tramTiles);
    this.roadCount = roadTiles[2];
    const plots = surfaceTones(map);
    this.fieldTex = d.createTexture({ size: [plots.nx, plots.ny], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: 'surface tones' });
    d.queue.writeTexture({ texture: this.fieldTex }, plots.data, { bytesPerRow: plots.nx, rowsPerImage: plots.ny }, [plots.nx, plots.ny]);
    const river = map.scenery?.riverRows;
    const rows = river ? river.length / 4 : 1;
    this.riverTex = d.createTexture({ size: [1, rows], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: 'river profile' });
    const banks = river ? Uint16Array.from(river, f16) : new Uint16Array(4);
    d.queue.writeTexture({ texture: this.riverTex }, banks, { bytesPerRow: 8, rowsPerImage: rows }, [1, rows]);
    const rt = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
    this.terrTex = d.createTexture({ size: [T.nx, T.ny], format: 'rgba16float', mipLevelCount: mipLevels(T.nx, T.ny), usage: rt, label: 'terrain' });
    this.terrMips = this.mipChain(this.terrTex, 'rgba16float');
    this.uploadTerrain(T, 0, 0, T.nx - 1, T.ny - 1);
    T.dirty = null;
    // static surface weights, uploaded once per map
    this.splatTex = d.createTexture({ size: [T.nx, T.ny], format: 'rgba8unorm', mipLevelCount: mipLevels(T.nx, T.ny), usage: rt, label: 'splat' });
    d.queue.writeTexture({ texture: this.splatTex }, T.splat, { bytesPerRow: T.nx * 4, rowsPerImage: T.ny }, [T.nx, T.ny]);
    // decal layer: 0.5 m texels on a 1 km map, never more than 2048 texels across
    const dm = Math.max(map.w / 2048, map.h / 2048, 0.5);
    this.decalM = dm;
    const dw = Math.ceil(map.w / dm), dh = Math.ceil(map.h / dm);
    this.decalTex = d.createTexture({ size: [dw, dh], format: 'rgba8unorm', mipLevelCount: mipLevels(dw, dh), usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT, label: 'decals' });
    this.decalView = this.decalTex.createView({ baseMipLevel: 0, mipLevelCount: 1 });
    this.decalMips = this.mipChain(this.decalTex, 'rgba8unorm');
    this.decalScale = [2 / (dw * dm), 2 / (dh * dm)]; this.decalSun = null;      // (the sun's place is written with the first decals: flushDecals)
    const enc = d.createCommandEncoder();
    enc.beginRenderPass({ colorAttachments: [{ view: this.decalView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] }).end();
    this.runMips(enc, this.mipChain(this.splatTex, 'rgba8unorm'));
    d.queue.submit([enc.finish()]);
    if (this.updateWadiAtlas()) this.buildAtlasMips();
    this.makeBindGroups();
    this.pendingDecals = (map.decals || []).slice();
    this.terrMipsDirty = true; this.decalMipsDirty = true; this.mapJustSet = true;
  }

  makeBindGroups() {
    if (!this.terrTex) return;
    const mk = (shadowView) => this.device.createBindGroup({ layout: this.bgl, entries: [
      { binding: 0, resource: { buffer: this.ubuf } },
      { binding: 1, resource: this.terrTex.createView() },
      { binding: 2, resource: this.decalTex.createView() },
      { binding: 3, resource: this.sampler },
      { binding: 4, resource: this.noiseTex.createView() },
      { binding: 5, resource: this.noiseSampler },
      { binding: 6, resource: shadowView },
      { binding: 7, resource: this.mipSampler },
      { binding: 8, resource: this.matAlb.createView({ dimension: '2d-array' }) },
      { binding: 9, resource: this.matNrm.createView({ dimension: '2d-array' }) },
      { binding: 10, resource: this.matSampler },
      { binding: 11, resource: this.atlasA.createView() },
      { binding: 12, resource: this.atlasN.createView() },
      { binding: 13, resource: this.atlasSampler },
      { binding: 14, resource: this.splatTex.createView() },
      { binding: 15, resource: (this.visTex || this.whiteTex).createView() },
      { binding: 16, resource: (this.previousVisTex || this.whiteTex).createView() },
      { binding: 17, resource: { buffer: this.roadBuf } },
      { binding: 18, resource: this.fieldTex.createView() },
      { binding: 19, resource: this.riverTex.createView() },
      { binding: 20, resource: (this.lightTex || this.blankTex).createView() },
      { binding: 21, resource: (this.lightDirectionTex || this.blankTex).createView() },
    ] });
    const blank = this.blankTex.createView();
    this.shadowPassBG = mk(blank);
    this.bindGroup = mk(this.shadowTex ? this.shadowTex.createView() : blank);
  }
  makeMaterialFallback() {
    const L = MAT_FALLBACK.length, d = this.device;
    const mk = () => d.createTexture({ size: [1, 1, L], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.matAlb = mk(); this.matNrm = mk();
    const a = new Uint8Array(L * 4), n = new Uint8Array(L * 4);
    MAT_FALLBACK.forEach((c, i) => { a.set([c[0] * 255, c[1] * 255, c[2] * 255, 255], i * 4); n.set([128, 128, 255, 255], i * 4); });
    d.queue.writeTexture({ texture: this.matAlb }, a, { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, L]);
    d.queue.writeTexture({ texture: this.matNrm }, n, { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, L]);
  }
  // Loads the material set into two texture arrays (layer = position in the manifest) and the tile sizes into the
  // uniform; mip chains are box-filtered on the GPU (a 2D canvas downscale aliases into a visible dot lattice).
  async loadMaterials(base) {
    const man = await (await fetch(base + 'manifest.json')).json();
    const N = man.size, L = man.materials.length, levels = Math.log2(N) + 1, d = this.device;
    if (L > MAT_LAYERS) throw new Error('too many terrain materials');
    const imgs = await Promise.all(man.materials.flatMap(m => [loadImage(base + m.name + '_d.webp'), loadImage(base + m.name + '_n.webp')]));
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
    const alb = d.createTexture({ size: [N, N, L], format: 'rgba8unorm', mipLevelCount: levels, usage, label: 'mat albedo' });
    const nrm = d.createTexture({ size: [N, N, L], format: 'rgba8unorm', mipLevelCount: levels, usage, label: 'mat normal' });
    const enc = d.createCommandEncoder();
    for (let i = 0; i < L; i++) {
      for (const [tex, im] of [[alb, imgs[i * 2]], [nrm, imgs[i * 2 + 1]]]) {
        d.queue.copyExternalImageToTexture({ source: im }, { texture: tex, mipLevel: 0, origin: [0, 0, i] }, [N, N]);
        this.runMips(enc, this.mipChain(tex, 'rgba8unorm', i));
      }
    }
    d.queue.submit([enc.finish()]);
    this.matAlb.destroy(); this.matNrm.destroy();
    this.matAlb = alb; this.matNrm = nrm;
    man.materials.forEach((m, i) => { this.tiles[i] = m.tile || 8; });
    this.materials = man.materials.map(m => m.name);
    this.makeBindGroups();
  }
  // Pre-rendered sprite atlas; mips box-filtered on the GPU. Colour is bled into transparent texels offline so the
  // mips do not fringe.
  async loadSprites(base) {
    const man = await (await fetch(base + 'manifest.json')).json();
    const files = ['atlas_a.webp', 'atlas_n.webp'];
    if (man.wadiStrip) files.push('wadi_a.webp', 'wadi_n.webp');
    const [ia, inn, wadiA, wadiN] = await Promise.all(files.map(file => loadImage(base + file)));
    const d = this.device, [W, H] = man.size;
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
    const mk = (label) => d.createTexture({ size: [W, H], format: 'rgba8unorm', mipLevelCount: mipLevels(W, H), usage, label });
    const A = mk('atlas albedo'), N = mk('atlas normal');
    // straight (not premultiplied) alpha: the shader premultiplies after filtering
    d.queue.copyExternalImageToTexture({ source: ia }, { texture: A, premultipliedAlpha: false }, [W, H]);
    d.queue.copyExternalImageToTexture({ source: inn }, { texture: N, premultipliedAlpha: false }, [W, H]);
    this.atlasA = A; this.atlasN = N; this.spriteMan = man;
    this.baseSprites = [ia, inn]; this.wadiSprites = [wadiA, wadiN]; this.wadiAtlasActive = false;
    this.updateWadiAtlas();
    this.buildAtlasMips();
    this.makeBindGroups();
  }

  updateWadiAtlas() {
    const strip = this.spriteMan?.wadiStrip, wadi = !!this.map?.scenery?.wadi;
    if (!strip || this.wadiAtlasActive === wadi) return false;
    const sources = wadi ? this.wadiSprites : this.baseSprites;
    const textures = [this.atlasA, this.atlasN], size = [this.spriteMan.size[0], strip.height];
    const origin = [0, strip.y];
    for (let i = 0; i < textures.length; i++) {
      this.device.queue.copyExternalImageToTexture({ source: sources[i], origin: wadi ? [0, 0] : origin },
        { texture: textures[i], origin, premultipliedAlpha: false }, size);
    }
    this.wadiAtlasActive = wadi;
    return true;
  }

  buildAtlasMips() {
    const enc = this.device.createCommandEncoder();
    this.runMips(enc, this.mipChain(this.atlasA, 'rgba8unorm'));
    this.runMips(enc, this.mipChain(this.atlasN, 'rgba8unorm'));
    this.device.queue.submit([enc.finish()]);
  }
  ensureShadowTex(W, H) {
    if (this.shadowTex && this.shadowTex.width === W && this.shadowTex.height === H) return;
    if (this.shadowTex) this.shadowTex.destroy();
    this.shadowTex = this.device.createTexture({ size: [W, H], format: 'r8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.shadowView = this.shadowTex.createView();
    this.makeBindGroups();
  }

  uploadLightMap(lightMap) {
    if (!lightMap || lightMap === this.uploadedLightMap) return;
    const { width, height, data, direction } = lightMap;
    const size = [width, height];
    if (!this.lightTex) {
      const makeTexture = label => this.device.createTexture({ size, format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label });
      this.lightTex = makeTexture('local light map');
      this.lightDirectionTex = makeTexture('local light direction');
      this.makeBindGroups();
    }
    const layout = { bytesPerRow: width * 4 };
    this.device.queue.writeTexture({ texture: this.lightTex }, data, layout, size);
    this.device.queue.writeTexture({ texture: this.lightDirectionTex }, direction, layout, size);
    this.uploadedLightMap = lightMap;
  }

  // Ground, obstacle height, vegetation, rubble. Negative vegetation values mark structures and wet surfaces.
  uploadTerrain(T, x0, y0, x1, y1) {
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const buf = new Uint16Array(w * h * 4);
    let o = 0;
    for (let y = y0; y <= y1; y++) {
      let i = y * T.nx + x0;
      for (let x = 0; x < w; x++, i++) {
        const flags = T.flags[i];
        const surface = flags & F.WATER ? -2.5 : (flags & F.FOOT_ONLY) && !(flags & F.BRIDGE) ? -1.8
          : flags & F.BUILDING ? -1 : flags & F.WRECK ? -0.5 : T.veg[i];
        buf[o++] = f16(T.ground[i]); buf[o++] = f16(T.obj[i]); buf[o++] = f16(surface); buf[o++] = f16(T.rubble[i]);
      }
    }
    this.device.queue.writeTexture({ texture: this.terrTex, origin: [x0, y0] }, buf, { bytesPerRow: w * 8, rowsPerImage: h }, [w, h]);
  }
  // re-upload the cells the sim changed since the last call (craters, collapses, crushed hedges)
  syncTerrain(T) {
    if (!T.dirty) return;
    const d = T.dirty; T.dirty = null;
    this.uploadTerrain(T, d.x0, d.y0, d.x1, d.y1);
    this.terrMipsDirty = true;
  }
  // vis: null, or {data: Uint8Array(nx * ny * 2), nx, ny, channels: 2, rev}; uploaded again only when rev changes
  setVis(vis, time = 0) {
    this.visOn = !!vis;
    this.visMix = vis?.blendAt != null ? Math.min(1, Math.max(0, (time - vis.blendAt) / (vis.blendUntil - vis.blendAt))) : 1;
    if (!vis || (vis.rev === this.visRev && this.visTex)) return;
    const d = this.device;
    const makeTexture = () => d.createTexture({ size: [vis.nx, vis.ny], format: 'rg8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: 'viewshed' });
    if (!this.visTex || this.visTex.width !== vis.nx || this.visTex.height !== vis.ny) {
      this.visTex?.destroy();
      this.previousVisTex?.destroy();
      this.visTex = makeTexture();
      this.previousVisTex = null;
      this.visMix = 1;
      this.makeBindGroups();
    } else if (this.visMix < 1) {
      const previous = this.visTex;
      this.visTex = this.previousVisTex || makeTexture();
      this.previousVisTex = previous;
      this.makeBindGroups();
    }
    let data = vis.data;
    if (vis.channels !== 2) { data = new Uint8Array(vis.nx * vis.ny * 2); for (let i = 0; i < vis.data.length; i++) { data[i * 2] = vis.data[i]; data[i * 2 + 1] = 255; } }
    d.queue.writeTexture({ texture: this.visTex }, data, { bytesPerRow: vis.nx * 2, rowsPerImage: vis.ny }, [vis.nx, vis.ny]);
    this.visRev = vis.rev;
  }
  addDecal(k, x, y, hw, hh, rot = 0, p0 = Math.random(), alpha = 1) { this.pendingDecals.push({ k, x, y, hw, hh, rot, p0, alpha }); }

  // sun: the way to the sun (env.sun), so that a crater's lip and bowl are lit from where the light comes
  flushDecals(enc, sun, timestampWrites) {
    const list = this.pendingDecals;
    if (!this.decalSun || (sun && (sun[0] !== this.decalSun[0] || sun[1] !== this.decalSun[1]))) {
      this.decalSun = sun ? [sun[0], sun[1]] : [-0.64, -0.77];
      const l = Math.hypot(this.decalSun[0], this.decalSun[1]) || 1;
      this.device.queue.writeBuffer(this.decalUbuf, 0, new Float32Array([this.decalScale[0], this.decalScale[1], this.decalSun[0] / l, this.decalSun[1] / l]));
    }
    if (!list.length) return;
    const n = list.length;
    const data = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      const d = list[i], o = i * 8;
      data[o] = d.x; data[o + 1] = d.y; data[o + 2] = d.hw; data[o + 3] = d.hh;
      data[o + 4] = d.rot || 0; data[o + 5] = d.k; data[o + 6] = d.p0 ?? 0.5; data[o + 7] = d.alpha ?? 1;
    }
    if (n * 32 > this.decalCap) {
      if (this.decalBuf) this.decalBuf.destroy();
      this.decalCap = Math.max(n * 32, 65536);
      this.decalBuf = this.device.createBuffer({ size: this.decalCap, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    }
    this.device.queue.writeBuffer(this.decalBuf, 0, data);
    const p = enc.beginRenderPass({ colorAttachments: [{ view: this.decalView, loadOp: 'load', storeOp: 'store' }], timestampWrites });
    p.setPipeline(this.decalPipe); p.setBindGroup(0, this.decalBG); p.setVertexBuffer(0, this.decalBuf);
    p.draw(6, n);
    p.end();
    this.pendingDecals = [];
    this.decalMipsDirty = true;
  }

  ensureBuf(which, bytes) {
    const capKey = which + 'Cap', bufKey = which + 'Buf';
    if (bytes > this[capKey]) {
      if (this[bufKey]) this[bufKey].destroy();
      this[capKey] = Math.max(bytes, this[capKey] * 2, 1 << 18);
      this[bufKey] = this.device.createBuffer({ size: this[capKey], usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    }
    return this[bufKey];
  }

  // cam: {x, y, zoom (device px per m)}; env: {time, tint[3], ambient, sun[3], shadow, contours 0..1,
  // lights: [{x, y, r, i, c: [r, g, b]}]}; alpha, additive: InstanceLists of sprites; shadows: InstanceList of
  // shadow casters (see vsShadow)
  render(cam, env, alpha, additive, shadows) {
    if (this.lost || !this.bindGroup) return;
    const d = this.device;
    const U = this.uniformData;
    const W = this.canvas.width, H = this.canvas.height;
    this.ensureShadowTex(Math.ceil(W / 2), Math.ceil(H / 2));   // half-res mask, read back with bilinear filtering
    this.uploadLightMap(env.lightMap);
    const nl = Math.min(MAX_LIGHTS, env.lights.length);
    U[0] = cam.x; U[1] = cam.y; U[2] = cam.zoom; U[3] = env.time;
    U[4] = W; U[5] = H; U[6] = 1 / W; U[7] = 1 / H;
    U[8] = this.map.w; U[9] = this.map.h; U[10] = this.map.terrain.cell; U[11] = this.decalM;
    U[12] = env.tint[0]; U[13] = env.tint[1]; U[14] = env.tint[2]; U[15] = env.ambient;
    U[16] = env.contours || 0; U[17] = nl; U[18] = this.visOn && this.visTex ? 1 : 0; U[19] = this.nRoads || 0;
    U[20] = env.sun[0]; U[21] = env.sun[1]; U[22] = env.sun[2]; U[23] = env.shadow ?? 1;
    U.set(this.tiles, 24);
    if (this.roadData) U.set(this.roadData, ROADS_AT);
    const sky = env.sky || {};
    U[SKY_AT] = sky.cloud || 0; U[SKY_AT + 1] = sky.shade || 0; U[SKY_AT + 2] = sky.mist || 0; U[SKY_AT + 3] = this.visMix ?? 1;
    U[SKY_AT + 4] = sky.wind ? sky.wind[0] : 0; U[SKY_AT + 5] = sky.wind ? sky.wind[1] : 0; U[SKY_AT + 6] = sky.size || 160; U[SKY_AT + 7] = this.map.terrain.water ?? 0;
    U[WADI_AT + 1] = sky.desaturation ?? 0;
    U[WADI_AT + 2] = env.lightMap ? 1 : 0;
    if (this.crossingData) U.set(this.crossingData, CROSSINGS_AT);
    U[SURFACE_AT] = this.map.urban ? 1 : 0;
    U[SURFACE_AT + 1] = env.terrainDetail === false ? 0 : 1;
    U[SURFACE_AT + 2] = this.map.scenery?.fields?.length || this.map.scenery?.courtTones?.length ? 1 : 0;
    U[SURFACE_AT + 3] = this.roadCount || 0;
    for (let i = 0; i < nl; i++) {
      const l = env.lights[i], o = 24 + MAT_TILE_SLOTS + i * 8;
      U[o] = l.x; U[o + 1] = l.y; U[o + 2] = l.r; U[o + 3] = l.i;
      U[o + 4] = l.c[0]; U[o + 5] = l.c[1]; U[o + 6] = l.c[2]; U[o + 7] = 0;
    }
    d.queue.writeBuffer(this.ubuf, 0, U);
    if (alpha.n) d.queue.writeBuffer(this.ensureBuf('alpha', alpha.n * IFLOATS * 4), 0, alpha.data, 0, alpha.n * IFLOATS);
    if (additive.n) d.queue.writeBuffer(this.ensureBuf('add', additive.n * IFLOATS * 4), 0, additive.data, 0, additive.n * IFLOATS);
    const nShadow = shadows && (env.shadow ?? 1) > 0.02 ? shadows.n : 0;
    if (nShadow) d.queue.writeBuffer(this.ensureBuf('shadow', nShadow * IFLOATS * 4), 0, shadows.data, 0, nShadow * IFLOATS);
    const nowMs = performance.now();
    const timing = this.qset && !this.qbusy && nowMs >= this.nextTimingAt;
    const queries = timing ? {} : null;
    let count = 0;
    const measure = name => {
      if (!queries) return undefined;
      queries[name] = count;
      return { querySet: this.qset, beginningOfPassWriteIndex: count++, endOfPassWriteIndex: count++ };
    };
    const enc = d.createCommandEncoder();
    this.flushDecals(enc, env.sun, this.pendingDecals.length ? measure('decals') : undefined);
    // Rebuild changed mip chains at most every 0.4 s.
    if ((this.terrMipsDirty || this.decalMipsDirty) && (nowMs - (this.lastMips || 0) > 400 || this.mapJustSet)) {
      this.lastMips = nowMs; this.mapJustSet = false;
      const chains = [];
      if (this.terrMipsDirty) chains.push(this.terrMips);
      if (this.decalMipsDirty) chains.push(this.decalMips);
      this.terrMipsDirty = this.decalMipsDirty = false;
      const nonempty = chains.filter(chain => chain.steps.length);
      const stamp = nonempty.length ? measure('mips') : undefined;
      for (const [i, chain] of nonempty.entries()) this.runMips(enc, chain, stamp && {
        querySet: stamp.querySet,
        beginningOfPassWriteIndex: i === 0 ? stamp.beginningOfPassWriteIndex : undefined,
        endOfPassWriteIndex: i === nonempty.length - 1 ? stamp.endOfPassWriteIndex : undefined,
      });
    }
    // shadow mask pass (always cleared, so a frame without casters leaves no stale shadows)
    const sp = enc.beginRenderPass({ colorAttachments: [{ view: this.shadowView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
      timestampWrites: measure('shadow') });
    if (nShadow) { sp.setBindGroup(0, this.shadowPassBG); sp.setPipeline(this.shadowPipe); sp.setVertexBuffer(0, this.shadowBuf); sp.draw(6, nShadow); }
    sp.end();
    const view = this.ctx.getCurrentTexture().createView();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0.05, g: 0.06, b: 0.05, a: 1 } }],
      timestampWrites: measure('main') });
    pass.setBindGroup(0, this.bindGroup);
    pass.setPipeline(this.terrainPipe);
    pass.draw(3);
    if (alpha.n) { pass.setPipeline(this.alphaPipe); pass.setVertexBuffer(0, this.alphaBuf); pass.draw(6, alpha.n); }
    if (additive.n) { pass.setPipeline(this.addPipe); pass.setVertexBuffer(0, this.addBuf); pass.draw(6, additive.n); }
    pass.end();
    if (timing) { enc.resolveQuerySet(this.qset, 0, count, this.qres, 0); enc.copyBufferToBuffer(this.qres, 0, this.qread, 0, count * 8); }
    d.queue.submit([enc.finish()]);
    if (timing) {
      this.qbusy = true;
      this.nextTimingAt = nowMs + 125;
      this.qread.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(this.qread.getMappedRange());
        const sample = { at: nowMs, width: W, height: H, decals: 0, mips: 0, shadow: 0, main: 0, total: 0 };
        for (const [name, i] of Object.entries(queries)) {
          sample[name] = Math.max(0, Number(t[i + 1] - t[i]) / 1e6);
          sample.total += sample[name];
        }
        if (sample.total > 0 && sample.total < 1000) {
          this.gpuSample = sample;
          this.gpuMs = this.gpuMs ? this.gpuMs * 0.85 + sample.total * 0.15 : sample.total;
        }
        this.qread.unmap(); this.qbusy = false;
      }).catch(() => { this.qbusy = false; });
    }
  }
}
