import { FIREFIGHT, FirefightReplay } from './firefight-replay.js';
import { RULES } from '../sim/data.js';
import { builtinNames } from '../sim/names.js';

const PHASE_MS = 3600;
const WARMUP_MS = 800;
const FIREFIGHT_MS = (FIREFIGHT.end - FIREFIGHT.start + FIREFIGHT.warmup) * 1000;
const CROSSROADS_VIEWS = [
  { name: 'wide', x: 490, y: 498, dx: 20, dy: 4, span: 1120 },
  { name: 'tactical', x: 156, y: 488, dx: 100, dy: -17, span: 210, minZoom: 2 },
  { name: 'close', x: 249, y: 477, dx: 1.5, dy: -20, span: 43, minZoom: 10 },
];
const comparisonViews = map => map.scenery?.perfViews ?? (map.scenery?.groundCover ? CROSSROADS_VIEWS : null);
const OPEN_COMPARISON = 'Open Crossroads, Mill Crossing, Market Ward or Hold the Wadi to run the comparison.';
const round = value => Number(value.toFixed(2));

// Only the direct performance URL starts here. The ordinary scenario opens at dusk.
export function prepareWadiNight(game) {
  const [darkest] = game.lighting.ambient.reduce((lowest, sample) => sample[1] < lowest[1] ? sample : lowest);
  game.t = darkest - game.lighting.flares.illumination.delay;
  game.order(game.defender, null, { type: 'illumination', x: 446, y: 408 });
  game.t = darkest;
  game.tickN = Math.round(darkest / RULES.dt);
  game.roster.push(...builtinNames(game.seed, 14, new Set(game.roster.map(name => name.last.toLowerCase()))));
  game.spawn(game.defender, 'R1', 'rifle', 510, 405, Math.PI / 2);
  const contact = game.spawn(game.attacker, 'R1', 'rifle', 538, 558, -Math.PI / 2);
  contact.lastSeen = { x: 457, y: 380, t: darkest - 12, men: contact.fit };
  game.fires.push({ x: 563, y: 373, r: 3, start: darkest - 5, until: darkest + 20 });
  game.ev({ type: 'shot', x: 510, y: 405, tx: 510, ty: 488, n: 1, side: game.defender });
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return round(sorted[Math.ceil(sorted.length * fraction) - 1]);
}

function summarize(frames, frameMs, worldMs, overlayMs, gpu, maxCover, mode) {
  const stats = {
    mode, frames, fps: frameMs.length ? round(1000 * frameMs.length / frameMs.reduce((sum, ms) => sum + ms, 0)) : null,
    frame_p95: percentile(frameMs, 0.95), world_cpu_p95: percentile(worldMs, 0.95), overlay_cpu_p95: percentile(overlayMs, 0.95),
    ground_cover_max: maxCover, gpu_samples: gpu.length,
  };
  if (gpu.length) {
    const times = key => percentile(gpu.map(sample => sample[key]), 0.95);
    stats.gpu_total_p95 = times('total');
    stats.gpu_main_p95 = times('main');
    stats.gpu_shadow_p95 = times('shadow');
  }
  return stats;
}

export class TerrainPerf {
  constructor(app, panel, { firefight = false } = {}) {
    this.app = app;
    this.firefight = firefight;
    const el = selector => panel.querySelector(selector);
    this.start = el('#perf-run'); this.detail = el('#perf-detail');
    this.send = el('#perf-send'); this.copy = el('#perf-copy');
    this.status = el('#perf-status'); this.output = el('#perf-output');
    this.start.addEventListener('click', () => this.run ? this.finish('Comparison cancelled.') : this.begin());
    this.detail.addEventListener('click', () => {
      if (this.lightingComparison) app.localLighting = !app.localLighting;
      else app.terrainDetail = !app.terrainDetail;
      app.viewRevision++;
      this.updateDetail();
    });
    this.send.addEventListener('click', () => this.sendReport());
    this.copy.addEventListener('click', () => this.copyReport());
    if (firefight) {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.finish('Comparison interrupted. Keep this tab visible while it runs.');
      });
    }
    this.updateDetail();
    panel.hidden = false;
  }

  get lightingComparison() { return !this.firefight && !!this.app.game?.lighting?.localLight; }

  updateDetail() {
    const lighting = this.lightingComparison;
    const enabled = lighting ? this.app.localLighting : this.app.terrainDetail;
    this.detail.textContent = `${lighting ? 'Local lights' : 'Terrain detail'} ${enabled ? 'on' : 'off'}`;
    this.detail.setAttribute('aria-pressed', String(enabled));
  }

  clearReport() {
    this.report = null;
    this.output.value = '';
    this.output.hidden = true;
    this.send.hidden = true;
    this.copy.hidden = true;
  }

  setMap(map) {
    if (this.run) this.finish('Comparison interrupted by a new battle.');
    this.clearReport();
    if (this.firefight) {
      this.start.textContent = 'Run firefight';
      this.status.textContent = 'Compare 15 seconds of combat in each terrain mode.';
      return;
    }
    const views = comparisonViews(map);
    this.start.textContent = this.lightingComparison ? 'Run lighting comparison' : 'Run comparison';
    this.updateDetail();
    if (views) this.status.textContent = `Compare ${views.length} views in about ${Math.round(views.length * 2 * PHASE_MS / 1000)} seconds.`;
    else this.status.textContent = OPEN_COMPARISON;
  }

  begin() {
    const app = this.app, g = app.game, r = app.gfx?.r;
    const views = this.firefight ? [FIREFIGHT.camera] : g && comparisonViews(g.map);
    if (!r || app.screen !== 'battle' || !views) {
      this.status.textContent = OPEN_COMPARISON;
      return;
    }
    this.clearReport();
    const now = performance.now();
    this.run = {
      game: g, cam: { ...app.cam }, paused: app.paused, fly: app.fly, terrainDetail: app.terrainDetail, localLighting: app.localLighting,
      compareLighting: this.lightingComparison,
      index: 0, since: now, visualTime: app.time, results: [], views,
      duration: this.firefight ? FIREFIGHT_MS : PHASE_MS,
      warmup: this.firefight ? FIREFIGHT.warmup * 1000 : WARMUP_MS,
      meta: { map: g.map.name, scenario: g.scenario, seed: g.seed, time: round(g.t), sky: app.gfx.skyName,
        screen: [app.viewW, app.viewH], render: [app.gl.width, app.gl.height], dpr: app.dpr, render_scale: app.scale,
        fps_cap: app.lowPower ? 30 : 'display', gpu_timestamps: !!r.qset, road_segments: r.roadCount,
        browser: navigator.userAgent },
    };
    if (this.run.compareLighting) {
      const active = sources => sources.filter(source => source.start <= g.t && g.t < source.until).length;
      Object.assign(this.run.meta, { comparison: 'local-lighting', ambient_light: round(g.ambientLight), terrain_detail: app.terrainDetail,
        sources: { flares: active(g.flares), flashes: active(g.lightFlashes), fires: active(g.fires) } });
    }
    if (this.firefight) {
      this.run.meta.segment = { id: FIREFIGHT.id, start_s: FIREFIGHT.start, end_s: FIREFIGHT.end, warmup_s: FIREFIGHT.warmup, camera: FIREFIGHT.camera };
      this.run.meta.time = FIREFIGHT.start;
    }
    app.paused = true;
    app.fly = null;
    app.frameDue = 0;
    this.start.textContent = 'Cancel';
    this.detail.disabled = true;
    this.phase(now);
  }

  phase(now) {
    const run = this.run;
    const view = run.views[Math.floor(run.index / 2)].name, enhanced = run.index % 2 === 1;
    const mode = enhanced ? 'enhanced' : 'baseline';
    run.since = now;
    run.current = { view, mode, frames: 0, frameMs: [], worldMs: [], overlayMs: [], simMs: [], gpu: [], maxCover: 0, lastDraw: null, lastGpu: null };
    if (run.compareLighting) this.app.localLighting = enhanced;
    else this.app.terrainDetail = enhanced;
    this.updateDetail();
    const label = run.compareLighting ? (enhanced ? 'local lights' : 'ambient only') : mode;
    this.status.textContent = `${view} · ${label} (${run.index + 1}/${run.views.length * 2})`;
    if (this.firefight) {
      run.replay = new FirefightReplay();
      run.replayFrame = null;
      run.since = null;
      run.elapsed = 0;
      this.status.textContent = `Preparing ${mode} firefight (${run.index + 1}/2)…`;
    }
  }

  frame(now) {
    const run = this.run;
    if (!run) return false;
    const app = this.app, { meta } = run;
    if (app.screen !== 'battle' || app.game !== (run.mountedGame ?? run.game) || app.gl.width !== meta.render[0] || app.gl.height !== meta.render[1] ||
        app.lowPower !== (meta.fps_cap === 30) || app.gfx.lost) {
      this.finish('Comparison interrupted. Run again with the same battle, orientation and FPS setting.');
      return false;
    }
    if (run.replay) {
      if (run.since === null) {
        const prepared = run.replay.prepare(8);
        if (run.replay.game.over) { this.finish('The scripted battle ended before the capture.'); return false; }
        if (!prepared) return true;
        run.mountedGame = run.replay.game;
        app.setPerfBattle(run.mountedGame, FIREFIGHT.seed);
        run.since = performance.now();
        this.status.textContent = `Mill Bridge firefight · ${run.current.mode} (${run.index + 1}/2)`;
      }
      const elapsed = Math.max(0, Math.min(run.duration, now - run.since));
      const started = performance.now();
      const k = run.replay.advance(elapsed / 1000, event => app.gfx.event(event));
      if (run.replay.game.over) { this.finish('The scripted battle ended before the capture finished.'); return false; }
      run.replayFrame = { k, dt: (elapsed - run.elapsed) / 1000, simMs: performance.now() - started };
      run.visualTime = FIREFIGHT.start - FIREFIGHT.warmup + elapsed / 1000;
      run.elapsed = elapsed;
    }
    if (now - run.since >= run.duration) {
      const { view, mode, frames, frameMs, worldMs, overlayMs, simMs, gpu, maxCover, zoom } = run.current;
      const pass = { view, zoom, ...summarize(frames, frameMs, worldMs, overlayMs, gpu, maxCover, mode) };
      if (run.compareLighting) pass.local_lighting = this.app.localLighting;
      if (run.replay) {
        pass.sim_cpu_p95 = percentile(simMs, 0.95);
        pass.activity = run.replay.activity;
      }
      run.results.push(pass);
      if (++run.index === run.views.length * 2) { this.finish(); return false; }
      this.phase(now);
      if (run.replay) return true;
    }
    const progress = Math.max(0, now - run.since - run.warmup) / (run.duration - run.warmup);
    const short = Math.min(app.viewW, app.viewH);
    const { x, y, dx, dy, span, minZoom = app.minZoom() } = run.views[Math.floor(run.index / 2)];
    const zoom = Math.min(30, Math.max(minZoom, short / span));
    run.current.zoom = round(zoom);
    Object.assign(app.cam, { x: x + dx * progress, y: y + dy * progress, zoom });
    return true;
  }

  draw(now) {
    const run = this.run;
    if (!run || run.since === null || now < run.since + run.warmup) return;
    const app = this.app, current = run.current;
    if (current.lastDraw !== null) current.frameMs.push(now - current.lastDraw);
    current.lastDraw = now;
    current.frames++;
    current.worldMs.push(app.frameStats.worldMs);
    current.overlayMs.push(app.frameStats.overlayMs);
    if (run.replayFrame) current.simMs.push(app.frameStats.simMs);
    current.maxCover = Math.max(current.maxCover, app.gfx.scene.groundCount);
    const gpu = app.gfx.r.gpuSample;
    if (gpu && gpu !== current.lastGpu && gpu.at >= run.since + run.warmup && gpu.width === run.meta.render[0] && gpu.height === run.meta.render[1]) {
      current.lastGpu = gpu;
      current.gpu.push(gpu);
    }
  }

  finish(message) {
    const run = this.run;
    if (!run) return;
    this.run = null;
    const app = this.app;
    if (app.game === (run.mountedGame ?? run.game) && app.screen === 'battle') {
      if (run.mountedGame) app.setPerfBattle(run.game);
      Object.assign(app.cam, run.cam);
      app.paused = run.paused;
      app.fly = run.fly;
    }
    app.terrainDetail = run.terrainDetail;
    app.localLighting = run.localLighting;
    app.viewRevision++;
    this.start.textContent = this.firefight ? 'Run firefight' : this.lightingComparison ? 'Run lighting comparison' : 'Run comparison';
    this.detail.disabled = false;
    this.updateDetail();
    if (message) { this.status.textContent = message; return; }
    this.status.textContent = 'Comparison complete. Send the report when ready.';
    this.report = { version: 1, completedAt: new Date().toISOString(), meta: run.meta, results: run.results };
    this.output.value = [`Next Combat ${run.compareLighting ? 'lighting' : 'terrain'} comparison (ms, except FPS)`,
      JSON.stringify(run.meta),
      ...run.results.map(result => JSON.stringify(result))].join('\n');
    this.output.hidden = false;
    this.send.textContent = 'Send report';
    this.send.disabled = false;
    this.send.hidden = false;
    this.copy.hidden = false;
  }

  async sendReport() {
    const report = this.report;
    if (!report || this.send.disabled) return;
    this.send.disabled = true;
    this.status.textContent = 'Sending report…';
    let failure = 'Could not send. Try again or copy the report.';
    try {
      const response = await fetch('/perf-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 404 || response.status === 405) failure = 'Open the local game server to send the report, or copy it here.';
      if (!response.ok) throw new Error('Report was not accepted');
      const { id } = await response.json();
      if (typeof id !== 'string' || !id) throw new Error('Missing receipt');
      if (this.report !== report) return;
      this.send.textContent = 'Sent';
      this.status.textContent = `Report sent · ${id}`;
    } catch {
      if (this.report !== report) return;
      this.send.disabled = false;
      this.status.textContent = failure;
    }
  }

  async copyReport() {
    try {
      await navigator.clipboard.writeText(this.output.value);
      this.status.textContent = 'Report copied.';
    } catch {
      this.output.focus();
      this.output.select();
      this.output.setSelectionRange(0, this.output.value.length);
      this.status.textContent = 'Report selected. Use Copy in the selection menu.';
    }
  }
}
