// The page's one way into the renderer: create it for a game, feed it the sim's events, draw a frame from a view.
import { Renderer, MAX_LIGHTS } from './renderer.js';
import { Scene, spriteNames } from './scene.js';
import { LightMap } from './light-map.js';
import { clamp, lerp } from '../util.js';

const ASSETS = new URL('../../assets/', import.meta.url).href;
// The light. Each sky: where the sun stands (the compass bearing it shines from, and how high, in degrees), the
// colour and strength of the light, how dark cast shadows are, cloud (cover, how dark a cloud's shadow is, how big
// the clouds are in metres), mist in the low ground, and the wind that carries the clouds (m/s, x east, y south).
// It changes how a battle looks, not how it is fought. The sun stays in the north or west half of the sky: lit from
// the top or left, hills read as hills; lit from below they read as hollows.
export const SKIES = {
  dawn:      { name: 'Dawn',      az: 40,  el: 21, tint: [1.07, 0.98, 0.90], ambient: 0.97, shadow: 0.90, cloud: 0.26, shade: 0.20, size: 170, mist: 0.6,  wind: [3.0, -1.0] },
  midday:    { name: 'Midday',    az: 335, el: 60, tint: [1.02, 1.02, 1.00], ambient: 1.05, shadow: 1.00, cloud: 0.36, shade: 0.24, size: 190, mist: 0,    wind: [4.5, -1.5] },
  afternoon: { name: 'Afternoon', az: 320, el: 37, tint: [1.00, 1.00, 1.00], ambient: 1.00, shadow: 1.00, cloud: 0.30, shade: 0.22, size: 180, mist: 0,    wind: [4.0, -1.4] },
  dusk:      { name: 'Dusk',      az: 285, el: 18, tint: [1.13, 0.94, 0.76], ambient: 0.98, shadow: 1.00, cloud: 0.24, shade: 0.18, size: 200, mist: 0.18, wind: [2.5, -0.8] },
  overcast:  { name: 'Overcast',  az: 320, el: 45, tint: [0.90, 0.93, 0.97], ambient: 0.94, shadow: 0.28, cloud: 0.85, shade: 0.10, size: 240, mist: 0.12, wind: [6.0, -2.0] },
};
export const SKY_NAMES = Object.keys(SKIES);
const sunOf = (s) => { const a = s.az * Math.PI / 180, e = s.el * Math.PI / 180; return [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)]; };

function battleSky(sky, game) {
  const night = game.lighting?.nightSky;
  if (!night) return sky;
  const daylight = game.lighting.ambient.at(-1)[1];
  const darkness = clamp((daylight - game.ambientLight) / Math.max(0.01, daylight - night.light), 0, 1);
  if (!darkness) return sky;
  return {
    ...sky,
    tint: sky.tint.map((channel, i) => lerp(channel, night.tint[i], darkness)),
    ambient: lerp(sky.ambient, night.ambient, darkness),
    desaturation: night.desaturation * darkness,
    shadow: lerp(sky.shadow, night.shadow, darkness),
    shade: lerp(sky.shade, night.shade, darkness),
    mist: lerp(sky.mist, night.mist, darkness),
  };
}

export class Gfx {
  // Device, pipelines, the game's map, materials and the sprite atlas (assets/atlas). Throws an Error with a
  // readable message if WebGPU is missing or the atlas cannot be loaded.
  static async create(canvas, game, { timing = false } = {}) {
    const r = await Renderer.create(canvas, { timing });
    r.setMap(game.map);
    const sprites = async () => { try { await r.loadSprites(ASSETS + 'atlas/'); } catch (e) { throw new Error('Could not load the sprite atlas (' + e.message + ').'); } };
    await Promise.all([
      r.loadMaterials(ASSETS + 'tex/').catch(e => console.warn('Terrain textures unavailable, using flat colours:', e.message)),
      sprites(),
    ]);
    return new Gfx(r, game);
  }
  constructor(renderer, game) {
    this.r = renderer; this.game = game;
    this.lightMap = this.makeLightMap(game);
    this.scene = new Scene(renderer);
    this.scene.setMap(game.map);
    this.shake = { x: 0, y: 0 };                // current camera shake in metres (frame() applies it itself)
    this.amp = 0;                               // its amplitude in device px
    this.cam = null; this.vw = 1000; this.lastT = 0;
    this.setSky('afternoon');
  }
  // the light for the battle: a name from SKIES
  setSky(name) { const s = SKIES[name] || SKIES.afternoon; this.sky = { ...s, sun: sunOf(s) }; this.skyName = SKIES[name] ? name : 'afternoon'; }
  get lost() { return this.r.lost; }
  get spriteNames() { return spriteNames(); }

  // a new match: fresh terrain upload, decals cleared, particles cleared, static lists rebuilt
  setGame(game, effectsSeed = null) {
    this.game = game;
    this.lightMap = this.makeLightMap(game);
    this.r.setMap(game.map);
    this.scene.setMap(game.map, effectsSeed);
    this.amp = 0; this.shake.x = this.shake.y = 0;
  }
  makeLightMap(game) {
    const rules = game.lighting?.localLight;
    return rules ? new LightMap(game.map, rules.cell) : null;
  }
  // canvas backing-store size in device pixels
  resize(w, h) { this.r.resize(w, h); }

  // one sim event -> particles, tracers, flash lights, decals, camera shake
  event(e) {
    const fx = this.scene.fx;
    fx.handle(e, this.game, this.cam, this.vw);
    if (fx.shake > 0) { this.amp = Math.max(this.amp, fx.shake); fx.shake = 0; }
  }

  // view: { cam: {x, y, zoom}, k, side, selected, dt, time, reveal, contours, vis }
  frame(view) {
    const r = this.r, g = this.game;
    if (r.lost) return;
    const cam = view.cam, W = r.canvas.width, H = r.canvas.height;
    // the shake decays in real time, so it also settles while the game is paused
    const now = performance.now(), real = Math.min(0.1, (now - this.lastT) / 1000); this.lastT = now;
    if (this.amp > 0.3 && !view.fixedCamera) {
      this.shake.x = (Math.random() - 0.5) * 2 * this.amp / cam.zoom; this.shake.y = (Math.random() - 0.5) * 2 * this.amp / cam.zoom;
      this.amp *= Math.exp(-real * 7);
    } else { this.amp = 0; this.shake.x = this.shake.y = 0; }
    this.cam = cam; this.vw = W / cam.zoom;
    const cx = cam.x + this.shake.x, cy = cam.y + this.shake.y, vw = W / cam.zoom, vh = H / cam.zoom;
    const rect = [cx - vw / 2, cy - vh / 2, cx + vw / 2, cy + vh / 2];
    r.syncTerrain(g.T);
    const sky = battleSky(this.sky, g);
    r.setVis(view.vis || null, view.time);
    this.scene.build(g, view, rect, sky.sun);
    const env = { time: view.time || 0, tint: sky.tint, ambient: sky.ambient, sun: sky.sun, shadow: sky.shadow, sky, contours: view.contours ? 1 : 0, terrainDetail: view.terrainDetail,
      lights: this.lightMap ? [] : this.scene.lights(g, rect, MAX_LIGHTS), lightMap: view.localLighting !== false ? this.lightMap?.sample(g) : null };
    r.render({ x: cx, y: cy, zoom: cam.zoom }, env, this.scene.alpha, this.scene.add, this.scene.shadows);
  }
}
