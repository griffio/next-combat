// Renderer harness: a whole match, both sides on the scripted commander, drawn through Gfx. No HUD, no audio.
// URL: ?seed=1&role=attack|defend&x=500&y=480&zoom=4&t=0&reveal=1&speed=1&sel=R1&vis=1&contours=1&pause=1&hud=0
//   t: pre-step the sim to t seconds before the first frame    sel: unit id (Blue) to select
//   vis: shade what the selected unit cannot see               pause: freeze the sim after the pre-step
//   again: after the pre-step, start a second match through setGame()
// Mouse: drag pans, wheel zooms. Keys: space pause, c contours, r reveal, v viewshed, 1/2/4 speed, n new match.
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES } from '../src/sim/data.js';
import { Gfx } from '../src/gpu/gfx.js';

const P = new URLSearchParams(location.search), num = (k, d) => (P.has(k) ? +P.get(k) : d);
const hud = document.getElementById('hud'), canvas = document.getElementById('c');
const fail = (e) => { window.__error = String(e && e.message || e); hud.textContent = 'ERROR: ' + window.__error; document.title = 'ERROR ' + window.__error; };
window.addEventListener('error', (e) => fail(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => fail(e.reason));

let g = new Game({ seed: num('seed', 1), blueRole: P.get('role') || 'attack' });
let cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
const gfx = await Gfx.create(canvas, g, { timing: true });
window.gfx = gfx; window.game = g;

const cam = { x: num('x', 500), y: num('y', 500), zoom: num('zoom', 1) };
let reveal = P.get('reveal') === '1', contours = P.get('contours') === '1', paused = P.get('pause') === '1', speed = num('speed', 1), showVis = P.get('vis') === '1';
let selUnit = P.get('sel') ? g.unit(0, P.get('sel')) : null;
const selected = new Set(selUnit ? [selUnit.uid] : []);
const dpr = Math.min(2, window.devicePixelRatio || 1);
const resize = () => gfx.resize(Math.round(innerWidth * dpr), Math.round(innerHeight * dpr));
resize(); addEventListener('resize', resize);

// viewshed of the selected unit on a 4 m grid (dev only: the page has its own): a man-high target seen from the unit
let vis = null, visT = -99;
function viewshed() {
  const T = g.T, nx = 250, ny = 250, data = new Uint8Array(nx * ny), u = selUnit;
  const ez = T.groundAt(u.x, u.y) + 1.6;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i + 0.5) * g.map.w / nx, y = (j + 0.5) * g.map.h / ny, b = T.groundAt(x, y);
    const L = T.los(u.x, u.y, ez, x, y, b, b + 1.75, 3.2, 1.2);
    data[j * nx + i] = L.frac > 0.2 && L.conceal < 2.5 ? 255 : 0;
  }
  vis = { data, nx, ny, rev: (vis ? vis.rev : 0) + 1 };
}

const view = () => ({ cam, px: dpr, k: 1, side: 0, selected, dt: 0, time: performance.now() / 1000, reveal, contours, terrainDetail: P.get('terrain') !== '0', vis: showVis && selUnit ? vis : null });
const step = (events) => {
  cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g.step();
  if (events) for (const e of g.events) gfx.event(e);
  g.events.length = 0;
};
// Pre-step to ?t: events are fed all the way so the decals build up; the particles of all but the last seconds
// are thrown away by one long frame, then the last seconds are drawn step by step so the effects are mid-flight.
const T0 = num('t', 0), TAIL = 8;
if (T0 > 0) {
  while (g.t < T0 - TAIL && !g.over) step(true);
  gfx.frame({ ...view(), dt: 120 });
  while (g.t < T0 && !g.over) { step(true); gfx.frame({ ...view(), dt: RULES.dt }); }
}
// ?again=1: throw that match away and start another, to see setGame() leave nothing behind
function newGame() {
  g = new Game({ seed: g.seed + 1, blueRole: g.sides[0].role });
  cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
  if (selUnit) selUnit = g.unit(0, selUnit.id);
  gfx.setGame(g); window.game = g; visT = -99;
}
if (P.get('again') === '1') newGame();

let last = performance.now(), acc = 0, frames = 0, fps = 0, fpsT = last, peakShake = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.1, (now - last) / 1000); last = now;
  let dt = 0;
  if (!paused && !g.over) {
    acc += real * speed; dt = real * speed;
    let n = 0;
    while (acc >= RULES.dt && n++ < 12) { step(true); acc -= RULES.dt; }
    if (acc > RULES.dt) acc = RULES.dt;
  }
  if (showVis && selUnit && g.t - visT > 1) { visT = g.t; viewshed(); }
  gfx.frame({ ...view(), k: paused ? 1 : Math.min(1, acc / RULES.dt), dt });
  frames++;
  peakShake = Math.max(peakShake, Math.hypot(gfx.shake.x, gfx.shake.y) * cam.zoom);
  if (now - fpsT > 500) { fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
  const sc = gfx.scene;
  window.__info = `t=${g.t.toFixed(1)} fps=${fps.toFixed(0)} gpu=${gfx.r.gpuMs.toFixed(2)}ms sprites=${sc.alpha.n}+${sc.add.n} shadows=${sc.shadows.n} particles=${sc.fx.p.length} atlas=${gfx.placeholder ? 'placeholder' : 'real'} peakShake=${peakShake.toFixed(1)}px shaderErrors=${gfx.r.shaderErrors.length}`;
  if (P.get('hud') !== '0') hud.textContent = window.__info + `\ncam ${cam.x.toFixed(0)},${cam.y.toFixed(0)} zoom ${cam.zoom.toFixed(2)}${paused ? '  PAUSED' : ''}${g.over ? '  OVER' : ''}` + (gfx.r.shaderErrors.length ? '\n' + gfx.r.shaderErrors.join('\n') : '');
  if (gfx.r.shaderErrors.length && !window.__error) fail(gfx.r.shaderErrors[0]);
  if (!window.__ready && ++window.__frames > 3) window.__ready = true;
}
window.__frames = 0;
requestAnimationFrame(frame);

// ---- camera
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => { if (!drag) return; cam.x -= (e.clientX - drag.x) * dpr / cam.zoom; cam.y -= (e.clientY - drag.y) * dpr / cam.zoom; drag = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerup', () => { drag = null; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const z = Math.min(32, Math.max(0.7, cam.zoom * Math.exp(-e.deltaY * 0.0015)));
  const wx = cam.x + (e.clientX - innerWidth / 2) * dpr / cam.zoom, wy = cam.y + (e.clientY - innerHeight / 2) * dpr / cam.zoom;
  cam.x = wx - (e.clientX - innerWidth / 2) * dpr / z; cam.y = wy - (e.clientY - innerHeight / 2) * dpr / z; cam.zoom = z;
}, { passive: false });
addEventListener('keydown', (e) => {
  if (e.key === ' ') paused = !paused; else if (e.key === 'c') contours = !contours; else if (e.key === 'r') reveal = !reveal; else if (e.key === 'v') showVis = !showVis;
  else if (e.key === '1' || e.key === '2' || e.key === '4') speed = +e.key;
  else if (e.key === 'n') newGame();
});
