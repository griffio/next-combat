// The page's one way into the renderer: create it for a game, feed it the sim's events, draw a frame from a view.
import { Renderer, MAX_LIGHTS } from './renderer.js';
import { Scene, spriteNames } from './scene.js';

const ASSETS = new URL('../../assets/', import.meta.url).href;
const SUN = [-0.5, -0.6, 0.58];      // toward the sun: north-west and fairly low, for long shadows
const TINT = [1, 1, 1];

export class Gfx {
  // Device, pipelines, the game's map, materials and the sprite atlas (assets/atlas). Throws an Error with a
  // readable message if WebGPU is missing or the atlas cannot be loaded.
  static async create(canvas, game) {
    const r = await Renderer.create(canvas);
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
    this.scene = new Scene(renderer);
    this.scene.setMap(game.map);
    this.shake = { x: 0, y: 0 };                // current camera shake in metres (frame() applies it itself)
    this.amp = 0;                               // its amplitude in device px
    this.cam = null; this.vw = 1000; this.lastT = 0;
  }
  get lost() { return this.r.lost; }
  get spriteNames() { return spriteNames(); }

  // a new match: fresh terrain upload, decals cleared, particles cleared, static lists rebuilt
  setGame(game) {
    this.game = game;
    this.r.setMap(game.map);
    this.scene.setMap(game.map);
    this.amp = 0; this.shake.x = this.shake.y = 0;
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
    if (this.amp > 0.3) {
      this.shake.x = (Math.random() - 0.5) * 2 * this.amp / cam.zoom; this.shake.y = (Math.random() - 0.5) * 2 * this.amp / cam.zoom;
      this.amp *= Math.exp(-real * 7);
    } else { this.amp = 0; this.shake.x = this.shake.y = 0; }
    this.cam = cam; this.vw = W / cam.zoom;
    const cx = cam.x + this.shake.x, cy = cam.y + this.shake.y, vw = W / cam.zoom, vh = H / cam.zoom;
    const rect = [cx - vw / 2, cy - vh / 2, cx + vw / 2, cy + vh / 2];
    r.syncTerrain(g.T);
    r.setVis(view.vis || null);
    this.scene.build(g, view, rect);
    const env = { time: view.time || 0, tint: TINT, ambient: 1, sun: SUN, shadow: 1, contours: view.contours ? 1 : 0, lights: this.scene.lights(g, rect, MAX_LIGHTS) };
    r.render({ x: cx, y: cy, zoom: cam.zoom }, env, this.scene.alpha, this.scene.add, this.scene.shadows);
  }
}
