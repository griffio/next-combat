// The page: boots the renderer and sound, runs the fixed-step sim with interpolation, turns mouse and touch into
// selection and orders, runs the enemy commander (LLM with the scripted one standing in), and moves between the
// lobby (with a scripted battle playing behind it), the battle and the debrief.
//   ?autoplay=1  both sides on the script      ?role=attack|defend   ?tier=recruit|regular|veteran|elite
//   ?seed=N      the dice                      ?speed=4              ?reveal=1  show every unit
import { STANCE_H } from './sim/data.js';
import { ContactAlerts, contactStopReport } from './ui/contact-alerts.js';
import { ambushWaiting, supportsFireControl } from './sim/fire-control.js';
import { viewSignForRole, screenToWorld, anchorCamera, frameContact } from './ui/camera.js';
import { clamp, dist, lerp, smoothstep } from './util.js';
import { Game } from './sim/game.js';
import { distanceToHull } from './sim/vehicle-cover.js';
import { SPECIAL, specialPlan } from './sim/specialists.js';
import { SCENARIOS } from './sim/scenarios.js';
import { MINES, minesLeft, placeMine, removeMine } from './sim/mines.js';
import { ScriptedCommander } from './sim/scripted.js';
import { RULES, OK, W, KINDS, PRESETS, DEFAULT_FORCE, isVehicle, checkForce, formSlots } from './sim/data.js';
import { RemoteCommander } from './ai/remote.js';
import { cleanNames } from './sim/names.js';
import { Overlay } from './ui/overlay.js';
import { Hud, FORM_NAME } from './ui/hud.js';
import { viewshed, viewshedTerrainUpdate } from './ui/viewshed.js';
import { FireLaneCache } from './ui/fire-lanes.js';
import { deploymentPreview, deploymentObserver, deploymentLaneUnits, wadiPosts, wadiPostAt, wadiOrderPost } from './ui/deployment-preview.js';
import { Minimap } from './ui/minimap.js';
import { BattleReview, saveDeployment, restoreDeployment } from './ui/battle-review.js';
import { prepareWadiNight, TerrainPerf } from './ui/terrain-perf.js';
import { FIREFIGHT } from './ui/firefight-replay.js';
import { handFlareAim } from './ui/flare-aim.js';
import { canRestoreWadiPower, wadiPowerPhase } from './sim/wadi-power.js';

const Q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const startViewshedWorker = () => new Worker(new URL('./ui/viewshed-worker.js', import.meta.url), { type: 'module' });
// the sim events that are cues for the player's own side (the radio net, the squelch of a team in trouble, the battery, the
// stings), sounded only in the battle the player is in: the lobby's backdrop match is heard as a battle, no more
const NET = new Set(['mortar', 'spotted', 'ambush', 'underfire', 'casualty', 'state', 'wiped', 'artycall', 'flag', 'end', 'wadi-relief']);
const WADI_RUNS_KEY = 'nc.wadiRuns';
const PREVIEWED = new Set(['move', 'sneak', 'rush', 'defend', 'ambush']);      // orders whose route and places are shown before they are given
const FORM_KEYS = { KeyV: 'wedge', KeyB: 'line', KeyI: 'file' };      // V an arrowhead, B abreast, I a file
const ORDER_KEYS = { KeyM: 'move', KeyN: 'sneak', KeyR: 'rush', KeyD: 'defend', KeyA: 'ambush', KeyF: 'fire', KeyH: 'hold', KeyS: 'smoke', KeyG: 'arty', KeyY: 'flare', KeyU: 'illumination' };
// an intercepted transmission arrives late and with words missing
const garble = (s) => s.split(' ').map(w => Math.random() < 0.3 ? '▒'.repeat(Math.min(6, Math.max(2, w.length))) : w).join(' ');

class App {
  constructor() {
    this.sightTarget = 0; this.contactAlerts = new ContactAlerts(0); this.viewSign = 1; this.side = 0; this.cam = { x: 500, y: 520, zoom: 2.4 }; this.selected = new Set();
    this.speed = +Q.get('speed') || 1; this.paused = false; this.armed = null; this.contours = false; this.tactics = true; this.losTool = false; this.muted = false;
    this.runningToContact = false;
    this.contactStop = null;
    this.review = null;
    this.deployment = null;
    this.deploying = false; this.mineMode = null; this.dragUnit = null; this.deploymentView = null; this.deploymentPost = null; this.startOpts = null;
    this.lanesOn = false; this.lanes = null; this.laneCache = new FireLaneCache();
    this.reveal = Q.has('reveal'); this.k = 1; this.time = 0; this.acc = 0; this.last = 0; this.keys = new Set(); this.cursor = null; this.fly = null;
    this.game = null; this.gfx = null; this.sound = null; this.remote = null; this.scripted = [null, null]; this.tier = 'recruit';
    this.downLog = []; this.intercepts = []; this.vis = null; this.visAt = null; this.visRev = 0; this.hudT = 0; this.screen = 'boot';
    this.mapOn = true; try { this.mapOn = localStorage.getItem('nc.map') !== '0'; } catch { /* no storage: the minimap is shown */ }
    this.gl = $('gl'); this.ov = $('ov'); this.overlay = new Overlay(this.ov); this.hud = new Hud(this); this.minimap = new Minimap($('minimap'), this);
    this.viewW = 1; this.viewH = 1; this.dpr = 1; this.scale = 0;
    this.terrainDetail = Q.get('terrain') !== '0';
    this.localLighting = Q.get('lightmap') !== '0';
    const perfMode = Q.get('perf');
    this.perf = perfMode === '1' || perfMode === 'firefight'
      ? new TerrainPerf(this, $('terrain-perf'), { firefight: perfMode === 'firefight' }) : null;
    if (this.perf) document.body.classList.add('terrain-perf-mode');
    if (this.perf?.firefight) {
      this.reveal = true;
      document.body.classList.add('terrain-firefight-perf');
    }
    this.frameStats = Q.has('gpuTiming') || this.perf ? { simMs: 0, worldMs: 0, overlayMs: 0, gpu: null } : null;
    this.viewRevision = 0; this.frameDue = 0; this.fxTime = 0;
    this.lowPower = Q.get('fps') === '30';
    if (!Q.has('fps')) try { this.lowPower = localStorage.getItem('nc.lowPower') === '1'; } catch { /* storage is optional */ }
    this.runFrame = t => this.frame(t);
  }

  async boot() {
    this.resize();
    try { const { Sound } = await import('./audio/audio.js'); this.sound = await Sound.create(); } catch (e) { console.warn('sound unavailable:', e); }
    this.game = new Game({ seed: 1, blueRole: 'attack' });
    try { const { Gfx, SKY_NAMES } = await import('./gpu/gfx.js'); this.gfx = await Gfx.create(this.gl, this.game, { timing: true }); this.skies = SKY_NAMES; }
    catch (e) { console.error(e); return this.hud.fatal(`${e && e.message ? e.message : e} This game needs WebGPU: Chrome or Edge on a desktop, or Safari 26 or later on an iPad (over HTTPS).`); }
    this.resize();
    if (!this.perf?.firefight) this.bindInput();
    for (const button of $('lobby').querySelectorAll('[data-scenario]')) button.disabled = false;
    window.addEventListener('resize', () => this.resize());
    // force=2,1,1,2,1,1,1: rifle, commando, sniper, rocket, mortar, tank, machine-gun team
    const force = Q.has('force') ? Object.fromEntries(KINDS.map((k, i) => [k, Math.floor(+Q.get('force').split(',')[i]) || 0])) : null;
    // straight into a battle: both sides on the script (autoplay) with the built-in names, or the player's with a roster asked for now (names=0: the built-in names)
    if (this.perf?.firefight) {
      this.startScenario(FIREFIGHT.scenario);
      const { x, y, span } = FIREFIGHT.camera;
      Object.assign(this.cam, { x, y, zoom: Math.min(30, Math.min(this.viewW, this.viewH) / span) });
    }
    else if (SCENARIOS.has(Q.get('scenario'))) {
      this.startScenario(Q.get('scenario'), force);
      if (this.perf && this.game.scenario === 'fob-wadi') {
        prepareWadiNight(this.game);
        this.hud.newGame(this.game);
        this.hud.update();
      }
    }
    else if (Q.has('autoplay')) this.start({ role: Q.get('role') || 'attack', tier: Q.get('tier') || 'recruit', force, sky: Q.get('sky') });
    else if (Q.has('role')) { if (Q.get('names') !== '0') this.muster(); this.begin({ role: Q.get('role'), tier: Q.get('tier') || 'recruit', force, sky: Q.get('sky') }); }
    else if (this.perf) {
      this.start({ role: 'attack', tier: 'recruit', seed: 7, sky: 'midday' });
      this.paused = true;
      Object.assign(this.cam, { x: 220, y: 467, zoom: Math.max(2, Math.min(this.viewW, this.viewH) / 210) });
      this.hud.update();
    }
    else this.toLobby();
    requestAnimationFrame((t) => { this.last = t; this.frame(t); });
  }

  // ---- screens ---------------------------------------------------------------------------------------------------
  // The men's names for the next battle are asked of the model (POST /names) while the lobby is up, so they are
  // there when the battle starts. this.roster: a promise of [{ first, last }], or of null if there is no answer
  // (the game then uses its own names). One roster to a battle; a failed call is not tried again for a minute.
  muster() {
    if (this.roster || performance.now() < (this.musterAfter || 0)) return;
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 20000);
    const p = this.roster = fetch('/names', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ count: 170 }), signal: ctl.signal })
      .then(r => r.ok ? r.json() : null).then(j => { const names = cleanNames(j && j.names); return names.length >= 20 ? names : null; }).catch(() => null)
      .then(names => { clearTimeout(to); if (!names && this.roster === p) { this.roster = null; this.musterAfter = performance.now() + 60000; } return names; });
  }
  // start a battle once the roster is in, or after 6 s without it
  async begin(opts) {
    if (this.starting) return;
    this.starting = true; this.hud.starting(true);
    const names = this.roster ? await Promise.race([this.roster, new Promise(r => setTimeout(() => r(null), 6000))]) : null;
    this.roster = null; this.starting = false; this.hud.starting(false);
    this.start({ ...opts, names });
  }
  // the lobby has a scripted battle playing behind it
  toLobby() {
    this.wadiRelief = null;
    this.setViewRole('attack');
    if (this.remote) this.remote.stop();
    this.deploying = false; this.mineMode = null; this.dragUnit = null; this.hud.deploying(false);
    this.paused = false;
    if (this.runningToContact) this.speed = 1;
    this.runningToContact = false;
    this.contactStop = null;
    this.review = null;
    this.deployment = null;
    if ($('crossroads-options').open) this.muster();
    const pick = (role) => PRESETS[role][Math.floor(Math.random() * PRESETS[role].length)], blueRole = Math.random() < 0.5 ? 'attack' : 'defend';
    this.game = new Game({ seed: 1 + Math.floor(Math.random() * 9999), blueRole, forces: [pick(blueRole), pick(blueRole === 'attack' ? 'defend' : 'attack')] });
    this.scripted = [new ScriptedCommander(this.game, 0), new ScriptedCommander(this.game, 1)]; this.remote = null;
    this.gfx.setSky(this.skies[Math.floor(Math.random() * this.skies.length)]);
    this.gfx.setGame(this.game); this.selected.clear(); this.armed = null; this.acc = 0; this.ended = false;
    this.clearVis(); this.preview = this.previewJob = null;
    this.screen = 'lobby'; this.hud.screen('lobby'); this.overlay.clear();
    if (this.sound) this.sound.setVolume(this.muted ? 0 : 0.25);
    fetch('/commander').then(r => r.ok ? r.json() : null).then(j => this.hud.lobbyNote(j && j.ok ? '' : 'The commander server is not answering: only Recruit will play. Start the game with "node serve.mjs".')).catch(() => this.hud.lobbyNote('The commander server is not answering: only Recruit will play. Start the game with "node serve.mjs".'));
  }
  startScenario(scenario, force = null, newRun = false) {
    const setup = SCENARIOS.get(scenario);
    if (!setup || this.starting) return;
    let seed = setup.seed, wadiVariants = false, newWadiRun = false;
    if (setup.wadiObjective && !this.perf) {
      const explicitSeed = !newRun && Q.has('seed') ? Number(Q.get('seed')) : NaN;
      if (Number.isSafeInteger(explicitSeed)) {
        seed = explicitSeed;
        wadiVariants = seed !== setup.seed;
      } else if (newRun || !Q.has('autoplay')) {
        if (this.wadiRuns === undefined) {
          let saved = 0;
          try { saved = Number(localStorage.getItem(WADI_RUNS_KEY)); } catch { /* storage is optional */ }
          this.wadiRuns = Number.isSafeInteger(saved) && saved > 0 && saved < Number.MAX_SAFE_INTEGER - setup.seed ? saved : 0;
        }
        if (newRun) this.wadiRuns = Math.max(1, this.wadiRuns);
        seed += this.wadiRuns;
        wadiVariants = this.wadiRuns > 0;
        newWadiRun = true;
      }
    }
    this.start({ scenario, role: setup.blueRole ?? 'attack', tier: 'recruit', seed, sky: setup.sky,
      force: setup.marineForce ? force : null, wadiVariants, newWadiRun });
  }
  retryDeployment() {
    if (this.screen === 'debrief' && this.deployment) this.start(this.startOpts, this.deployment);
  }
  // force: the player's, from the lobby ({ rifle: 4, ... }); the standard one if it is missing or not allowed. The
  // enemy brings one of the computer's forces for its role, which one depending on the seed. names: the roster
  // (muster), or null for the game's own names. sky: the light (a name from gfx.js SKIES); any other value, one by the seed.
  // The battle opens with the player deploying: nothing moves, and he may put his units anywhere in his zone until
  // he presses Start (finishDeploy). Not when both sides are on the script, nor with deploy=0 in the URL.
  // seed: given when the same battle is set up again (the Standard positions button).
  start({ role, tier, force = null, names = null, sky = null, seed = null, scenario = null,
    wadiVariants = false, newWadiRun = false }, deployment = null) {
    const setup = SCENARIOS.get(scenario);
    tier = setup?.commanderTier ?? tier;
    if (this.remote) this.remote.stop();
    if (this.runningToContact) this.speed = 1;
    this.runningToContact = false;
    this.contactStop = null;
    this.review = null;
    this.deployment = null;
    this.wadiRelief = null;
    if (seed === null) seed = Q.has('seed') ? +Q.get('seed') : 1 + Math.floor(Math.random() * 99999);
    this.contactAlerts = new ContactAlerts(this.side);
    this.setViewRole(role);
    this.startOpts = { scenario, role, tier, force, names, sky, seed, wadiVariants, newWadiRun: newWadiRun && !deployment };
    const theirs = PRESETS[role === 'attack' ? 'defend' : 'attack'];
    const g = this.game = new Game({ scenario, seed, blueRole: role, forces: [force && checkForce(force, role) === null ? force : DEFAULT_FORCE[role], theirs[Math.abs(Math.floor(seed)) % theirs.length]], names, marineForce: force, wadiVariants });
    if (this.perf) {
      this.tactics = false;
      this.perf.setMap(g.map);
    }
    const autoplay = (!setup || g.control || g.wave) && Q.has('autoplay') && !this.perf?.firefight;
    this.tier = tier; this.scripted = [autoplay ? new ScriptedCommander(g, 0) : null, new ScriptedCommander(g, 1)];
    if (deployment) restoreDeployment(g, deployment);
    this.remote = null; this.downLog = []; this.intercepts = [];
    this.deploying = (!setup || setup.manualDeployment === true) && !deployment && !this.perf && !Q.has('autoplay') && Q.get('deploy') !== '0'; this.mineMode = null; this.dragUnit = null; this.deploymentView = null; this.deploymentPost = null;
    this.gfx.setSky(this.skies.includes(sky) ? sky : this.skies[Math.abs(Math.floor(seed)) % this.skies.length]);
    this.gfx.setGame(g); this.hud.newGame(g); this.minimap.setGame(g);
    this.selected.clear(); this.armed = null; this.acc = 0; this.paused = false; this.ended = false; this.fly = null;
    this.clearVis(); this.preview = this.previewJob = null;
    if (setup) {
      this.paused = !this.deploying && !this.scripted[0];
      if (this.paused) this.speed = 1;
      this.frameScenario(this.deploying ? setup.deploymentCamera ?? setup.camera : setup.camera);
    } else {
      const mine = g.units.filter(u => u.side === this.side);
      this.cam.x = mine.reduce((s, u) => s + u.x, 0) / mine.length; this.cam.y = mine.reduce((s, u) => s + u.y, 0) / mine.length + (role === 'attack' ? -90 : 40);
      this.cam.zoom = clamp(this.viewH / 420, this.minZoom(), 6);
    }
    if (deployment && !this.scripted[0]) {
      this.paused = true;
      this.speed = 1;
    }
    this.screen = 'battle'; this.hud.screen('battle'); this.hud.update();
    if (this.sound) this.sound.setVolume(this.muted ? 0 : 1);
    this.hud.deploying(this.deploying);
    if (this.deploying && setup?.deploymentCamera && this.viewH <= 540) {
      const top = $('deploy').getBoundingClientRect().bottom + 8;
      const bottom = $('cards').getBoundingClientRect().top - 8;
      const [left, north, right, south] = g.zone(this.side);
      const span = Math.max(right - left, south - north);
      this.cam.zoom = clamp((bottom - top) / span, this.minZoom(), this.cam.zoom);
      const middle = (top + bottom) / 2;
      this.cam.y = setup.deploymentCamera.y + this.viewSign * (this.viewH / 2 - middle) / this.cam.zoom;
    }
    if (!this.deploying) this.openBattle();
  }
  frameScenario({ x, y, width, height }) {
    Object.assign(this.cam, { x, y, zoom: Math.min(this.viewW / width, this.viewH / height, 4) });
  }
  // the enemy's commander takes up his post and the clock starts
  openBattle() {
    const g = this.game;
    if (this.startOpts.newWadiRun) {
      this.startOpts.newWadiRun = false;
      this.wadiRuns++;
      try { localStorage.setItem(WADI_RUNS_KEY, String(this.wadiRuns)); } catch { /* storage is optional */ }
    }
    const tier = SCENARIOS.get(g.scenario)?.commanderTier ?? this.tier;
    this.tier = tier;
    this.deployment = saveDeployment(g);
    this.review = new BattleReview(this.side);
    g.startBattle();
    this.remote = tier === 'recruit' ? null : new RemoteCommander(g, 1, { tier });
    if (this.remote) {
      this.remote.onPlan = (plan) => { if (plan.radio) this.intercepts.push({ at: g.t + 40, text: garble(plan.radio), plan }); };
      this.remote.onDown = (why) => { this.downLog.push({ t: g.t, text: `The enemy commander stopped answering (${why}); the scripted commander took over.` }); this.hud.feed('Enemy HQ has gone quiet: their scripted commander is in charge', 'warn'); };
      this.remote.onUp = () => { this.downLog.push({ t: g.t, text: 'The enemy commander is answering again.' }); };
    }
    const objective = g.sides[this.side].role === 'attack' ? 'Take the flags: all three, or two by the end.' : 'Hold the flags: keep two of them to the end.';
    this.hud.feed(SCENARIOS.get(g.scenario)?.briefing ?? objective, 'good');
  }
  endBattle(g) {
    this.ended = true;
    this.selected.clear();
    if (g.wadiObjective && g.over.winner === g.defender && !this.perf) {
      this.fly = null;
      this.wadiRelief = { start: this.time, from: { ...this.cam }, reduced: !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches };
      this.hud.showWadiRelief(g.wadiObjective.rules.reliefLine);
      this.overlay.clear();
    } else setTimeout(() => this.showDebrief(g), 3500);
  }
  updateWadiRelief(g) {
    const { start, from, reduced } = this.wadiRelief;
    const elapsed = this.time - start;
    if (elapsed >= 6) return this.showDebrief(g);
    const centre = g.flags[0], zoom = Math.min(this.viewW / 370, this.viewH / 290, 4);
    const progress = reduced ? 1 : smoothstep(0, 1.4, elapsed);
    Object.assign(this.cam, { x: lerp(from.x, centre.x, progress), y: lerp(from.y, centre.y, progress),
      zoom: lerp(from.zoom, zoom, progress) });
  }
  showDebrief(g = this.game) {
    if (this.game !== g || this.screen !== 'battle' || !g.over) return;
    if (this.wadiRelief) this.ui('win');
    this.wadiRelief = null;
    this.screen = 'debrief';
    this.hud.debrief(this);
  }
  setPerfBattle(game, effectsSeed = null) {
    this.game = game;
    this.gfx.setGame(game, effectsSeed);
    this.minimap.setGame(game);
    this.hud.newGame(game);
    this.clearVis();
    this.fxTime = 0;
    this.k = 1;
  }
  // ---- deployment ------------------------------------------------------------------------------------------------
  finishDeploy() {
    if (!this.deploying) return;
    this.deploying = false; this.mineMode = null; this.dragUnit = null; this.armed = null; this.hud.hint(''); this.hud.deploying(false); this.ui('order');
    if (this.game.wave) this.frameScenario(SCENARIOS.get(this.game.scenario).camera);
    this.openBattle(); this.hud.update();
  }
  // back to where the game put everyone: the same battle set up again
  resetDeploy() { if (this.deploying) this.start({ ...this.startOpts }); }
  armMine(mode) {
    if (!this.deploying || this.side !== this.game.defender) return;
    this.armed = null;
    this.mineMode = this.mineMode === mode ? null : mode;
    this.hud.hint(this.mineMode === 'remove' ? 'Select a mine to return it to your supply' : this.mineMode ? `Select clear ground to place an ${MINES[this.mineMode].name.toLowerCase()}` : '', 3000);
    this.hud.drawMineControls(); this.ui('select');
  }
  editMine(x, y) {
    const g = this.game, mode = this.mineMode;
    const mine = mode === 'remove' ? g.mines.filter(m => m.side === this.side && dist(x, y, m.x, m.y) <= 14 / this.cam.zoom)
      .sort((a, b) => dist(x, y, a.x, a.y) - dist(x, y, b.x, b.y))[0] : null;
    const result = mode === 'remove' ? removeMine(g, this.side, mine) : placeMine(g, this.side, mode, x, y);
    if (result.ok) {
      if (mode === 'remove' ? !g.mines.length : !minesLeft(g, this.side, mode)) this.mineMode = null;
      this.viewRevision++;
      this.minimap.acc = 1;
    }
    this.hud.hint(result.ok ? mode === 'remove' ? 'Mine returned to supply' : `${MINES[mode].name} placed` : result.why, 1700);
    this.hud.drawMineControls(); this.ui(result.ok ? 'order' : 'deny');
  }
  // put the selected units at a place: each where it would stand to the others, facing where the enemy is expected
  placeSelected(wx, wy) {
    const g = this.game, us = [...this.selected].map(uid => g.units[uid]).filter(u => u.alive), th = g.defaultThreat(this.side);
    if (!us.length) return;
    const d = dist(wx, wy, th.x, th.y) || 1, places = this.groupPlaces(us, wx, wy, [wx + (th.x - wx) / d * 400, wy + (th.y - wy) / d * 400]);
    let no = null;
    us.forEach((u, i) => { const r = g.deploy(this.side, u.id, places[i][0], places[i][1]); if (!r.ok) no = `${u.id}: ${r.why}`; });
    if (no) this.hud.hint(no, 2200);
    this.visAt = null; this.ui(no ? 'deny' : 'order'); this.hud.update();
  }
  quit() { if (this.game && !this.game.over && !confirm('End this battle?')) return; this.toLobby(); }

  // ---- controls ---------------------------------------------------------------------------------------------------
  setSpeed(s) {
    if (s === 0) {
      if (this.runningToContact) this.speed = 1;
      this.paused = !this.paused;
    } else {
      this.speed = s;
      this.paused = false;
    }
    this.runningToContact = false;
    this.hud.update();
  }
  toggleRunUntilContact() {
    if (this.screen !== 'battle' || this.deploying || this.game.over) return;
    if (this.runningToContact) {
      this.setSpeed(1);
      return;
    }
    this.runningToContact = true;
    this.contactStop = null;
    this.speed = 4;
    this.paused = false;
    this.hud.update();
  }
  showContactStop() {
    const report = this.contactStop;
    if (this.screen !== 'battle' || this.game.over || !report) return;
    const unit = this.game.units[report.uid];
    if (unit?.alive && unit.side === this.side) {
      this.select(unit.uid, false);
      const frame = frameContact(this.cam, this.viewW, this.viewH, unit);
      this.cam.zoom = frame.zoom;
      this.centreOn(frame);
    } else {
      this.centreOn(report);
      this.ui('select');
    }
  }
  setLowPower(on) {
    this.lowPower = on;
    this.frameDue = 0;
    this.resetGpuTiming();
    try { localStorage.setItem('nc.lowPower', on ? '1' : '0'); } catch { /* storage is optional */ }
    this.hud.update();
  }
  toggle(key) { this[key] = !this[key]; if (key === 'mapOn') { try { localStorage.setItem('nc.map', this.mapOn ? '1' : '0'); } catch { /* no storage */ } } if (key === 'muted' && this.sound) this.sound.setVolume(this.muted ? 0 : 1); if (key === 'losTool') this.hud.hint(this.losTool ? 'Sight ruler: select one unit, then point (or drag) to a place' : ''); this.hud.update(); }
  ui(name) { if (this.sound && this.sound.ui) this.sound.ui(name); }
  select(uid, add) {
    const unit = this.game.units[uid];
    this.deploymentPost = null;
    if (this.armed === 'load') {
      if (unit?.kind === 'rifle') return this.transportAction('load', unit.id);
      this.armed = null; this.hud.hint('');
    }
    uid = unit?.carrierUid ?? uid;
    if (!add) this.selected.clear();
    if (this.selected.has(uid) && add) this.selected.delete(uid); else this.selected.add(uid);
    this.ui('select'); this.hud.update();
  }
  centreOn(u) { this.fly = { x: u.x, y: u.y }; }
  setFireMode(mode, range = null) {
    let changed = 0;
    for (const uid of this.selected) {
      const u = this.game.units[uid]; if (!u || !u.alive || !supportsFireControl(u)) continue;
      const r = this.game.setFireMode(this.side, u.id, mode, range);
      if (r.ok) changed++; else this.hud.hint(r.why, 2400);
    }
    this.ui(changed ? 'order' : 'deny'); this.hud.update();
  }
  smokers() { return [...this.selected].map(uid => this.game.units[uid]).filter(u => u.alive && u.carrierUid == null && (u.smokes > 0 || (['mortar', 'humvee'].includes(u.kind) && u.smk > 0))); }
  fireUnits() { return [...this.selected].map(uid => this.game.units[uid]).filter(u => u.alive && u.carrierUid == null && u.kind !== 'apc' && (u.kind !== 'humvee' || u.he > 0)); }
  selectedUnit() {
    if (this.selected.size !== 1) return null;
    const u = this.game.units[this.selected.values().next().value];
    return u?.alive ? u : null;
  }
  selectedAPC() {
    const u = this.selectedUnit();
    return u?.kind === 'apc' ? u : null;
  }
  transportAction(type, squad, u = this.selectedAPC()) {
    if (!u) return;
    const result = this.game.order(this.side, u.id, { type, squad });
    if (result.ok) {
      this.armed = null; this.visAt = null; this.minimap.acc = 1;
      if (!this.selected.has(u.uid)) {
        this.selected.clear();
        this.selected.add(u.uid);
      }
      this.hud.hint(type === 'load' ? `${result.squad.id} aboard ${u.id}` : `${result.squad.id} unloaded from ${u.id}`, 2300);
    } else this.hud.hint(result.why, 2800);
    this.ui(result.ok ? 'order' : 'deny'); this.hud.update();
  }
  arm(kind) {
    if (kind === 'unload') return this.transportAction(kind);
    if (kind === 'load') {
      const carrier = this.selectedAPC(), rifle = this.selectedUnit()?.kind === 'rifle';
      if (!carrier && !rifle) return;
      this.mineMode = null;
      this.armed = this.armed === kind ? null : kind;
      this.hud.hint(this.armed ? (rifle ? 'Select a friendly APC for the selected rifle squad' : `Select a friendly rifle squad within ${RULES.transport.loadRange} m of the stopped APC`) : '');
      this.ui('select'); this.hud.update(); return;
    }
    const flareOrder = kind === 'flare' || kind === 'illumination';
    const { game: g, side } = this;
    if (flareOrder && (!g.illumination || side !== g.defender || g.over)) return;
    if (this.deploying) { this.hud.hint('Orders wait until the battle has begun: place your units, then press Start', 2400); this.ui('deny'); return; }
    if (flareOrder) {
      if (this.armed === kind) {
        this.armed = null; this.hud.hint(''); this.hud.update(); return;
      }
      const toc = g.flags[0];
      const aim = kind === 'flare' ? handFlareAim(g, side, this.selected).aim
        : g.plan(side, null, { type: kind, x: toc.x, y: toc.y + g.lighting.flares.illumination.minRange });
      if (!aim.ok) { this.hud.hint(aim.why, 2400); this.ui('deny'); return; }
      this.armed = kind;
      this.hud.hint(kind === 'flare' ? 'Hand flare · Drag to aim, release to throw'
        : 'Aim beyond the wire. Tap to launch or drag to aim.');
      this.hud.update();
      return;
    }
    if (kind !== 'arty' && ![...this.selected].some(id => this.game.units[id]?.alive)) { this.hud.hint('Select a surviving team to give an order', 2400); this.ui('deny'); return; }
    if (kind === 'hold') { this.issue('hold'); return; }
    if (kind === 'smoke' && !this.smokers().length) { this.hud.hint('No smoke in the selection', 2400); this.ui('deny'); return; }
    if (kind === 'fire' && !this.fireUnits().length) { this.hud.hint('Select an armed unit with HE available', 2400); this.ui('deny'); return; }
    if (kind === 'arty' && this.game.sides[this.side].arty.left <= 0) return;
    this.armed = this.armed === kind ? null : kind;
    const only = this.selected.size === 1 ? this.game.units[this.selected.values().next().value] : null;
    if (only?.kind === 'humvee' && (this.armed === 'smoke' || this.armed === 'fire')) {
      this.hud.hint(`Aim MK19 ${this.armed === 'smoke' ? 'smoke' : 'HE'} at a clear target ${W.mk19.min}–${W.mk19.range} m away`);
      this.hud.update(); return;
    }
    this.hud.hint(SPECIAL[this.armed]?.hint ?? (this.armed === 'arty' ? 'Tap the map to call the fire mission: first shell in 25 s, on target if one of your units can see the place, wide if not' : this.armed === 'smoke' ? 'Smoke: inner ring = scatter; outer = full cloud. Drag to aim, release to throw. Conceals both sides.' : this.armed === 'sneak' ? 'Sneak crawls and holds fire. Use File (I) for narrow cover, then tap a destination.' : this.armed === 'defend' || this.armed === 'ambush' ? `Tap the map to ${this.armed} there, or press and drag to choose the way they face` : this.armed ? `Tap the map: ${this.armed}` : ''));
    this.hud.update();
  }

  facingHandleUnit() {
    if (this.screen !== 'battle' || this.armed || this.mineMode || this.dragUnit || this.hud.actionMenu?.target) return null;
    const u = this.selectedUnit();
    return u?.side === this.side && this.game.faceCheck(this.side, u.id).ok ? u : null;
  }
  facingHandleAt(x, y, pointerType) {
    const handle = this.overlay?.facingHandle;
    if (!handle || dist(x, y, handle.tx, handle.ty) > (pointerType === 'mouse' ? 15 : 22)) return null;
    return handle.u === this.facingHandleUnit() ? handle : null;
  }
  updateTurnDrag(x, y) {
    const drag = this.turnDrag, handle = this.overlay?.facingHandle;
    if (!drag || handle?.u !== drag.u) return false;
    const dx = x - handle.x, dy = y - handle.y, radius = Math.hypot(dx, dy);
    if (radius < 12) return false;
    const rangeStep = drag.initialRange != null ? 10 * handle.rangeScale : 0;
    const radialChange = radius - drag.initialRadius;
    if (!drag.moved && dist(drag.x, drag.y, x, y) <= 6 && (!rangeStep || Math.abs(radialChange) < rangeStep)) return false;
    drag.moved = true;
    drag.angle = Math.atan2(this.viewSign * dy, this.viewSign * dx) + drag.offset;
    if (rangeStep) {
      const { min, max } = RULES.ambushRangeLimits;
      drag.range = clamp(drag.initialRange + 10 * Math.round(radialChange / rangeStep), min, max);
    }
    return true;
  }

  // the selected teams take a formation: arrow (wedge), abreast (line) or single file. They keep their orders.
  setForm(form) {
    const g = this.game, us = [...this.selected].map(uid => g.units[uid]).filter(u => u.alive && !isVehicle(u.kind) && u.carrierUid == null);
    let done = 0;
    for (const u of us) {
      const r = g.setFormation(this.side, u.id, form);
      if (r.ok) { done++; if (this.deploying) g.deploy(this.side, u.id, u.x, u.y); }      // deploying, the men take their new places at once
      else this.hud.feed(`${u.id}: ${r.why}`, 'warn');
    }
    if (done && !this.armed && !this.losTool) this.hud.hint(`${us.length === 1 ? us[0].id : done + ' teams'}: ${FORM_NAME[form]}`, 1600);
    this.ui(done ? 'order' : 'deny'); this.hud.update();
  }
  // Several units sent to one place stand to one another in the formation their teams are in: an arrowhead, abreast
  // or in file, facing the way they are going. Each unit takes the nearest place still free, so they do not cross.
  // face: a point they are to face (a Defend with its facing dragged out): then they stand to one another facing it.
  groupPlaces(us, wx, wy, face = null) {
    if (us.length < 2) {
      const g = this.game;
      const post = g.wave && this.side === g.defender && ['rifle', 'sniper', 'mg'].includes(us[0]?.kind)
        ? wadiOrderPost(g, wx, wy, 15 / this.cam.zoom) : null;
      return us.map(() => [post?.x ?? wx, post?.y ?? wy]);
    }
    const lead = us.find(u => !isVehicle(u.kind)), form = lead ? lead.form : 'wedge', gap = RULES.form.unitGap[form], slots = formSlots(form, us.length);
    const cx = us.reduce((s, u) => s + u.x, 0) / us.length, cy = us.reduce((s, u) => s + u.y, 0) / us.length;
    const fx = face ? face[0] : wx, fy = face ? face[1] : wy, ox = face ? wx : cx, oy = face ? wy : cy;      // the way they face: the point given, or the way they are going
    const far = dist(ox, oy, fx, fy) > 5, ca = far ? (fx - ox) / dist(ox, oy, fx, fy) : 0, sa = far ? (fy - oy) / dist(ox, oy, fx, fy) : -1;
    const W = g => clamp(g, 6, this.game.map.w - 6), free = new Set(us), out = new Map();
    for (const s of slots) {
      const px = W(wx + (s[0] * ca - s[1] * sa) * gap), py = W(wy + (s[0] * sa + s[1] * ca) * gap);
      let best = null; for (const u of free) if (!best || dist(u.x, u.y, px, py) < dist(best.x, best.y, px, py)) best = u;
      free.delete(best); out.set(best, [px, py]);
    }
    return us.map(u => out.get(u));
  }
  // ---- the order being considered: where the selected units would go and how they would stand, before it is given.
  // The place is the pointer while an order is armed, the tapped place while the order menu is up (the order the
  // pointer or keyboard is previewing), and the place pressed while a Defend's facing is being dragged out. this.preview:
  // { kind, x, y, face, items: [{ u, ...Game.plan() }] }, drawn by the overlay; null when there is nothing to show.
  updatePreview() {
    this.previewRetryAt = null;
    const g = this.game; let kind = null, at = null, face = null;
    const menu = this.hud.actionMenu;
    if (this.screen === 'battle' && !g.over && this.selected.size) {
      if (this.faceDrag) { kind = this.armed; at = this.faceDrag.at; face = this.faceTo(this.faceDrag); }
      else if (menu?.target) { ({ kind, target: at } = menu); }
      else if (this.cursor && PREVIEWED.has(this.armed)) { kind = this.armed; at = this.s2w(this.cursor.x, this.cursor.y); }
    }
    const us = at && PREVIEWED.has(kind) && at[0] >= 0 && at[1] >= 0 && at[0] <= g.map.w && at[1] <= g.map.h
      ? [...this.selected].map(uid => g.units[uid]).filter(u => u?.alive && u.carrierUid == null) : [];
    if (!us.length) { this.preview = this.previewJob = null; return; }
    const group = [kind, menu?.target?.join(','), ...us.map(u => u.uid)].join('|');
    const worldKey = [g.T.revision, ...us.map(u => u.form + u.state)].join('|');
    const key = [group, Math.round(at[0] / 2), Math.round(at[1] / 2), face ? Math.round(face[0] / 3) + ',' + Math.round(face[1] / 3) : '', worldKey, Math.floor(g.t * 2)].join('|');
    const now = performance.now();
    if (this.preview?.game !== g || this.preview.group !== group) this.preview = null;
    if (this.previewJob?.game !== g || this.previewJob.group !== group || this.previewJob.worldKey !== worldKey) this.previewJob = null;
    if (this.preview?.key === key) { this.previewJob = null; return; }
    if (!this.previewJob) {
      if (this.preview && now - this.preview.made < 90) {
        this.previewRetryAt = this.preview.made + 90;  // finish updating even if a paused cursor stops here
        return;
      }
      this.previewJob = { game: g, group, worldKey, key, kind, x: at[0], y: at[1], face, items: [], units: us, places: this.groupPlaces(us, ...at, face) };
    }
    // One route search per rendered frame. Finish the group even if the pointer is still moving.
    const job = this.previewJob, i = job.items.length, u = job.units[i], [x, y] = job.places[i];
    const plan = g.plan(this.side, u.id, { type: kind === 'ambush' ? 'defend' : kind, x, y, fx: job.face?.[0], fy: job.face?.[1] });
    job.items.push({ u, ...plan });
    if (job.items.length < job.units.length) { this.previewRetryAt = now; return; }
    this.preview = { game: g, group, key: job.key, made: now, kind, x: job.x, y: job.y, face: job.face, items: job.items };
    this.previewJob = null;
    if (job.key !== key) this.previewRetryAt = now + 90;
  }
  // A facing dragged out from a place is a direction, not a spot: the point to face is put far off that way, so
  // that several units told to face it stand side by side and look the same way. Null for a drag too short to mean one.
  faceTo(f) {
    const d = dist(f.at[0], f.at[1], f.to[0], f.to[1]);
    return d > 3 ? [f.at[0] + (f.to[0] - f.at[0]) / d * 400, f.at[1] + (f.to[1] - f.at[1]) / d * 400] : null;
  }
  // face: [x, y] for a Defend or an Ambush to face, or null to face where the enemy is expected
  issue(kind, wx, wy, foe, face = null) {
    if (kind === 'flare' || kind === 'illumination') return this.issueFlare(kind, wx, wy);
    const g = this.game, us = kind === 'fire' ? this.fireUnits() : [...this.selected].map(uid => g.units[uid]).filter(u => u.alive && u.carrierUid == null);
    if (!us.length) { this.hud.hint('Select a surviving team to give an order', 2400); this.ui('deny'); return; }
    let deny = false;
    if (kind === 'smoke') {      // thrown on top of whatever the team is doing
      for (const u of this.smokers()) {
        const r = g.throwSmoke(this.side, u.id, wx, wy);
        if (!r.ok) { deny = true; this.hud.feed(`${u.id}: ${r.why}`, 'warn'); }
        else if (r.aim) this.hud.feed(`${u.id}: smoke thrown${r.aim.clipped ? ' short of the aim' : ''}; full cloud size in ~${Math.ceil(r.aim.readyIn)} s`, r.aim.clipped ? 'warn' : '');
      }
      this.armed = null; this.hud.hint(''); this.ui(deny ? 'deny' : 'order'); this.hud.update(); return;
    }
    if (Object.hasOwn(SPECIAL, kind)) {
      const choices = us.filter(u => u.kind === SPECIAL[kind].kind).map(u => ({ u, plan: specialPlan(g, u, kind, wx, wy) }));
      const ready = choices.find(choice => choice.plan.ok);
      const result = ready ? g.order(this.side, ready.u.id, { type: kind, x: wx, y: wy }) : choices[0]?.plan;
      this.armed = null;
      this.hud.hint(result?.ok ? '' : result?.why || 'Select a team that can use this order', 2500);
      this.ui(result?.ok ? 'order' : 'deny'); this.hud.update(); return;
    }
    const places = kind === 'hold' || kind === 'fire' ? null : this.groupPlaces(us, wx, wy, face);
    us.forEach((u, i) => {
      const o = kind === 'hold' ? { type: 'hold' } : kind === 'fire' ? { type: 'fire', x: foe ? foe.x : wx, y: foe ? foe.y : wy }
        : { type: kind === 'ambush' ? 'defend' : kind, x: places[i][0], y: places[i][1], ambush: kind === 'ambush', ...(face && (kind === 'defend' || kind === 'ambush') ? { fx: face[0], fy: face[1] } : {}) };
      const r = g.order(this.side, u.id, o);
      if (!r.ok) { deny = true; this.hud.feed(`${u.id}: ${r.why}`, 'warn'); }
    });
    this.armed = null; this.hud.hint(''); this.ui(deny ? 'deny' : 'order'); this.hud.update();
  }
  issueFlare(type, x, y) {
    const { game: g, side } = this;
    const order = { type, x, y };
    const plan = type === 'flare' ? handFlareAim(g, side, this.selected, x, y)
      : { unit: null, aim: g.plan(side, null, order) };
    const result = plan.aim.ok ? g.order(side, plan.unit?.id ?? null, order) : plan.aim;
    this.armed = null;
    this.hud.hint(result.ok ? (result.aim.clipped ? 'Hand flare thrown short of the aim' : '') : result.why, 2500);
    this.ui(result.ok ? 'order' : 'deny'); this.hud.update();
    return result;
  }
  restoreWadiLights() {
    const { game: g, side } = this, squad = this.selectedUnit();
    if (g.over || side !== g.defender || wadiPowerPhase(g.wadiPower, g.t) !== 'off' || !canRestoreWadiPower(squad, side)) return;
    const site = g.map.powerSite;
    const order = { type: 'defend', x: site.x, y: site.y };
    const plan = g.plan(side, squad.id, order);
    const result = plan.ok && !plan.path.partial ? g.order(side, squad.id, order) : { ok: false, why: plan.why || 'No clear route to the service yard' };
    this.armed = null;
    this.hud.actionMenu?.close(false);
    this.hud.hint(result.ok ? `${squad.id} ordered to restore the east gate lights` : result.why, 2700);
    if (result.ok) this.centreOn(site);
    this.ui(result.ok ? 'order' : 'deny');
    this.hud.update();
    return result;
  }

  // ---- input ------------------------------------------------------------------------------------------------------
  setViewRole(role) {
    this.viewSign = viewSignForRole(role);
    // Rotate the rendered world; labels and controls are drawn separately and stay upright.
    this.gl.style.transform = this.viewSign === -1 ? 'rotate(180deg)' : '';
  }
  s2w(sx, sy) { return screenToWorld(this.cam, this.viewW, this.viewH, sx, sy, this.viewSign); }
  minZoom() { return Math.min(this.viewW, this.viewH) / 1120; }
  zoomAt(sx, sy, f) {
    const [wx, wy] = this.s2w(sx, sy);
    this.cam.zoom = clamp(this.cam.zoom * f, this.minZoom(), 30);
    anchorCamera(this.cam, this.viewW, this.viewH, sx, sy, wx, wy, this.viewSign);
  }
  // the unit of a side under a point: a man within reach when close in, the unit's counter when far out
  pick(wx, wy, side, kind = null) {
    const g = this.game, z = this.cam.zoom, reach = Math.max(1.4, 18 / z);
    let best = null, bd = reach;
    for (const u of g.units) {
      if (u.side !== side || !u.alive || u.carrierUid != null || (kind && u.kind !== kind) || (side !== this.side && u.visT <= g.t && !this.reveal)) continue;
      const vehicle = isVehicle(u.kind);
      let d = vehicle ? distanceToHull(u, wx, wy) : dist(wx, wy, u.x, u.y);
      if (!vehicle && z >= 3.2) for (const m of u.men) if (m.state === OK) d = Math.min(d, dist(wx, wy, m.x, m.y));
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }
  tap(sx, sy, add, pointerType) {
    if (this.screen !== 'battle' || this.game.over) return;
    const g = this.game, [wx, wy] = this.s2w(sx, sy);
    if (this.deploying && this.mineMode) return this.editMine(wx, wy);
    if (this.armed === 'flare' || this.armed === 'illumination') return this.issueFlare(this.armed, wx, wy);
    if (wx < 0 || wy < 0 || wx > g.map.w || wy > g.map.h) return;
    if (this.armed === 'load') {
      const selected = this.selectedUnit();
      if (selected?.kind === 'rifle') {
        const carrier = this.pick(wx, wy, this.side, 'apc');
        if (!carrier) return;
        const result = g.order(this.side, selected.id, { type: 'load', carrier: carrier.id });
        if (result.ok) {
          this.armed = null; this.visAt = null;
          this.hud.hint(result.approaching ? `${selected.id} moving to ${carrier.id} to board` : `${selected.id} aboard ${carrier.id}`, 2600);
        } else this.hud.hint(result.why, 2800);
        this.ui(result.ok ? 'order' : 'deny'); this.hud.update(); return;
      }
      return this.transportAction('load', this.pick(wx, wy, this.side, 'rifle')?.id);
    }
    if (this.armed === 'arty') {
      const r = g.callArtillery(this.side, wx, wy);
      if (r.ok) this.ui('arty'); else { this.ui('deny'); this.hud.feed('Artillery: ' + r.why, 'warn'); }
      this.armed = null; this.hud.hint(''); this.hud.update(); return;
    }
    const touchPoint = pointerType === 'touch' ? [sx, sy] : null;
    const own = this.pick(wx, wy, this.side);
    if (this.deploying && g.wave && !add) {
      const post = wadiPostAt(wadiPosts(g.map, g.buildings), wx, wy, 15 / this.cam.zoom);
      if (post && (!own || dist(wx, wy, post.x, post.y) + 0.2 < dist(wx, wy, own.x, own.y))) {
        this.deploymentPost = post;
        if (this.selected.size === 1) return this.placeSelected(post.x, post.y);
        if (!this.selected.size) return;
      }
    }
    if (own && !this.armed) {
      if (own.kind === 'apc' && !this.deploying && !add) {
        const rifle = this.selectedUnit();
        if (rifle?.kind === 'rifle' && g.plan(this.side, own.id, { type: 'load', squad: rifle.id }).ok) {
          return this.openActionMenu(own.x, own.y, null, { loadTarget: own, touchPoint });
        }
      }
      return this.select(own.uid, add);
    }
    if (!this.selected.size) return;
    if (this.deploying) return this.placeSelected(wx, wy);
    const foe = this.pick(wx, wy, 1 - this.side);
    if (this.armed) return this.issue(this.armed, wx, wy, foe);
    this.openActionMenu(wx, wy, foe, { touchPoint });
  }
  openActionMenu(x, y, foe = null, options = {}) {
    const g = this.game;
    if (this.deploying || this.armed || g.over || !g.T.inBounds(x, y)
      || ![...this.selected].some(uid => g.units[uid]?.alive && g.units[uid].carrierUid == null)) return;
    this.hud.update(false);
    this.hud.actionMenu.open(foe ? [foe.x, foe.y] : [x, y], { ...options, enemy: !!foe });
  }
  context(sx, sy) {      // right-click: the obvious order, at once
    if (this.screen !== 'battle' || this.game.over) return;
    if (this.deploying && this.mineMode) return this.armMine(this.mineMode);
    if (this.armed === 'load') return this.arm('load');
    if (this.armed === 'flare' || this.armed === 'illumination') return this.arm(this.armed);
    if (!this.selected.size) return;
    if (this.deploying) { const p = this.s2w(sx, sy); return this.placeSelected(p[0], p[1]); }
    const [wx, wy] = this.s2w(sx, sy), foe = this.pick(wx, wy, 1 - this.side);
    this.issue(foe && this.fireUnits().length ? 'fire' : 'move', wx, wy, foe);
  }
  bindInput() {
    const el = this.ov, P = new Map();
    const aiming = () => ['smoke', 'flare', 'illumination'].includes(this.armed) ||
      (this.armed === 'fire' && [...this.selected].some(uid => this.game.units[uid]?.kind === 'humvee'));
    let gesture = 'none', pinch = null, lp = null, down = null;
    const endTurnDrag = () => { this.turnDrag = null; el.style.cursor = ''; };
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (this.screen !== 'battle' || this.wadiRelief) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still works */ }
      if (this.hud.actionMenu?.target) {
        if (this.turnDrag) endTurnDrag();
        this.hud.actionMenu.close(); gesture = 'consumed'; P.set(e.pointerId, { x: e.clientX, y: e.clientY }); return;
      }
      P.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture === 'pinch') return;
      if (P.size >= 2) {
        clearTimeout(lp);
        if (this.turnDrag) endTurnDrag();
        const [a, b] = [...P.values()], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.cam.zoom, w: this.s2w(cx, cy) }; gesture = 'pinch'; return;
      }
      down = { x: e.clientX, y: e.clientY, button: e.button, type: e.pointerType, add: e.shiftKey || e.metaKey || e.ctrlKey };
      const handle = e.button === 0 && !down.add && this.facingHandleAt(down.x, down.y, down.type);
      if (handle) {
        const a = Math.atan2(this.viewSign * (down.y - handle.y), this.viewSign * (down.x - handle.x));
        this.turnDrag = {
          u: handle.u, angle: handle.angle, initialAngle: handle.angle, offset: handle.angle - a, x: down.x, y: down.y,
          range: handle.range, initialRange: handle.range, initialRadius: dist(handle.x, handle.y, down.x, down.y),
        };
        this.fly = null; gesture = 'turn'; el.style.cursor = 'grabbing'; return;
      }
      if (aiming()) this.cursor = { x: e.clientX, y: e.clientY };
      if (this.deploying && !this.mineMode && !this.armed && e.button !== 2) { const w = this.s2w(e.clientX, e.clientY); down.unit = this.pick(w[0], w[1], this.side); }      // deploying: a press on a unit may become a drag of it
      gesture = 'pending';
      if (e.pointerType !== 'mouse' && !this.mineMode && this.armed !== 'load' && !aiming()) { clearTimeout(lp); lp = setTimeout(() => { if (gesture === 'pending') { gesture = 'consumed'; if (navigator.vibrate) navigator.vibrate(15); this.tap(down.x, down.y, true, down.type); } }, 520); }
    });
    el.addEventListener('pointermove', (e) => {
      const p = P.get(e.pointerId);
      if (gesture !== 'pinch' && (e.pointerType === 'mouse' || this.losTool || aiming())) this.cursor = { x: e.clientX, y: e.clientY };
      if (e.pointerType === 'mouse' && el.style && !p) el.style.cursor = this.facingHandleAt(e.clientX, e.clientY, e.pointerType) ? 'grab' : '';
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (gesture === 'pinch' && P.size >= 2) {       // the ground under the fingers' midpoint stays under it
        const [a, b] = [...P.values()], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        this.cam.zoom = clamp(pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(10, pinch.d), this.minZoom(), 30);
        anchorCamera(this.cam, this.viewW, this.viewH, cx, cy, pinch.w[0], pinch.w[1], this.viewSign); this.fly = null; return;
      }
      if (gesture === 'turn') {
        this.updateTurnDrag(e.clientX, e.clientY);
        return;
      }
      if (gesture === 'pending' && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) {
        clearTimeout(lp);
        // deploying, a drag that began on a unit carries the unit
        if (this.deploying && down.unit) {
          gesture = 'deploy';
          if (!this.lanesOn || !this.selected.has(down.unit.uid)) this.select(down.unit.uid, false);
          this.dragUnit = { u: down.unit, x: down.unit.x, y: down.unit.y, check: { ok: true, bld: -1, places: [] } };
        }
        // with Defend or Ambush armed a drag is not a pan: the press is the place, the drag the way to face
        else if ((this.armed === 'defend' || this.armed === 'ambush') && this.selected.size && down.button !== 2) { gesture = 'face'; this.faceDrag = { at: this.s2w(down.x, down.y), to: this.s2w(e.clientX, e.clientY) }; }
        else if (aiming() && down.button !== 2) gesture = 'aim';
        else gesture = this.losTool && down.type !== 'mouse' && this.selected.size === 1 ? 'ruler' : 'pan';
      }
      if (gesture === 'face' && this.faceDrag) this.faceDrag.to = this.s2w(e.clientX, e.clientY);
      if (gesture === 'deploy' && this.dragUnit) {
        const w = this.s2w(e.clientX, e.clientY), d = this.dragUnit;
        const g = this.game;
        const post = g.wave ? wadiPostAt(wadiPosts(g.map, g.buildings), ...w, 15 / this.cam.zoom) : null;
        d.x = post?.x ?? w[0]; d.y = post?.y ?? w[1];
        d.check = g.deployCheck(this.side, d.u.id, d.x, d.y);
      }
      if (gesture === 'pan') { this.cam.x -= this.viewSign * dx / this.cam.zoom; this.cam.y -= this.viewSign * dy / this.cam.zoom; this.fly = null; }
    });
    const up = (e) => {
      const p = P.get(e.pointerId); P.delete(e.pointerId); clearTimeout(lp);
      if (e.pointerType !== 'mouse' && aiming() && !P.size) this.cursor = null;
      if (!p) return;
      if (gesture === 'pinch') { if (!P.size) { gesture = 'none'; if (e.pointerType !== 'mouse') this.cursor = null; } return; }
      if (gesture === 'turn') {
        const drag = this.turnDrag;
        const commit = e.type === 'pointerup' && this.updateTurnDrag(e.clientX, e.clientY);
        endTurnDrag(); gesture = 'none';
        if (commit && this.facingHandleUnit() === drag.u) {
          // A range-only drag leaves the garrison at its current windows.
          const angle = Math.cos(drag.angle - drag.initialAngle) < 1 - 1e-9 ? drag.angle : null;
          const range = drag.range !== drag.initialRange && ambushWaiting(drag.u) ? drag.range : null;
          if (angle !== null || range !== null) {
            const result = this.game.faceUnit(this.side, drag.u.id, angle, range);
            if (angle !== null && result.ok) this.visAt = null;
            this.ui(result.ok ? 'order' : 'deny'); this.hud.update();
          }
        }
        return;
      }
      if (gesture === 'aim') {
        if (e.type === 'pointerup' && aiming()) this.tap(e.clientX, e.clientY, false);
        if (e.pointerType !== 'mouse') this.cursor = null;
        gesture = 'none'; return;
      }
      if (gesture === 'deploy') {
        const d = this.dragUnit; this.dragUnit = null; gesture = 'none';
        if (d && e.type === 'pointerup' && this.deploying) {
          const r = this.game.deploy(this.side, d.u.id, d.x, d.y);
          if (!r.ok) this.hud.hint(`${d.u.id}: ${r.why}`, 2200);
          this.visAt = null; this.ui(r.ok ? 'order' : 'deny'); this.hud.update();
        }
        return;
      }
      if (gesture === 'face') {
        const f = this.faceDrag; this.faceDrag = null; gesture = 'none';
        if (f && e.type === 'pointerup' && this.armed) this.issue(this.armed, f.at[0], f.at[1], null, this.faceTo(f));
        return;
      }
      if (gesture === 'pending' && e.type === 'pointerup') {
        if (down.type === 'mouse' && down.button === 2) this.context(e.clientX, e.clientY);
        else this.tap(e.clientX, e.clientY, down.add, down.type);
      }
      gesture = 'none';
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', (e) => { if (gesture === 'turn') up(e); });
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.cursor = null;
      if (el.style && !this.turnDrag) el.style.cursor = '';
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); if (this.screen === 'battle' && !this.wadiRelief && !this.hud.actionMenu?.target) { this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); this.fly = null; } }, { passive: false });
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault());      // iOS Safari: no page zoom
    const unlock = () => { if (this.sound) this.sound.unlock(); };
    document.addEventListener('pointerup', unlock, true); document.addEventListener('click', unlock, true); document.addEventListener('keydown', unlock, true);
    window.addEventListener('keydown', (e) => {
      if (this.screen !== 'battle' || e.metaKey || e.ctrlKey) return;
      if (this.wadiRelief) {
        if (e.code === 'Escape') { e.preventDefault(); this.showDebrief(); }
        return;
      }
      if (this.hud.actionMenu?.target) { this.hud.actionMenu.keydown(e); return; }
      if (e.code === 'Escape' && this.turnDrag) { endTurnDrag(); return; }
      if (e.target?.closest?.('#terrain-perf')) return;
      if (e.target && e.target.matches && e.target.matches('input, select, textarea')) return;
      if (!e.repeat && (e.code === 'KeyO' || e.code === 'ContextMenu' || (e.shiftKey && e.code === 'F10'))) {
        if (!this.deploying && !this.armed && this.selected.size) {
          e.preventDefault();
          const { x, y } = this.cursor ?? { x: this.viewW / 2, y: this.viewH / 2 };
          const point = this.s2w(x, y);
          this.openActionMenu(...point, this.pick(...point, 1 - this.side));
        }
        return;
      }
      this.keys.add(e.code);
      if (e.code === 'Enter' && this.deploying && !e.target?.closest('#deploy button')) { e.preventDefault(); this.finishDeploy(); }
      else if (e.code === 'Space') { e.preventDefault(); this.setSpeed(0); }
      else if (e.code === 'Digit1') this.setSpeed(1); else if (e.code === 'Digit2') this.setSpeed(2); else if (e.code === 'Digit3' || e.code === 'Digit4') this.setSpeed(4);
      else if (ORDER_KEYS[e.code] && !e.repeat && (this.selected.size || e.code === 'KeyG' || e.code === 'KeyU')) this.arm(ORDER_KEYS[e.code]);
      else if (FORM_KEYS[e.code] && !e.repeat && this.selected.size) this.setForm(FORM_KEYS[e.code]);
      else if (e.code === 'KeyZ') this.toggle('mapOn');
      else if (e.code === 'KeyT') this.toggle('tactics');
      else if (e.code === 'KeyJ' && !e.repeat) this.toggle('lanesOn');
      else if (e.code === 'KeyC') this.toggle('contours'); else if (e.code === 'KeyL') this.toggle('losTool');
      else if (e.code === 'Escape') { if (this.mineMode) this.armMine(this.mineMode); else if (this.armed) { this.armed = null; this.hud.hint(''); } else this.selected.clear(); this.hud.update(); }
      else if (e.code === 'Tab') {
        e.preventDefault();
        const mine = this.game.units.filter(u => u.side === this.side && u.alive && u.carrierUid == null), cur = mine.findIndex(u => this.selected.has(u.uid));
        const u = mine[(cur + (e.shiftKey ? mine.length - 1 : 1)) % mine.length]; if (u) { this.select(u.uid, false); this.centreOn(u); }
      } else if (e.code === 'Equal') this.zoomAt(this.viewW / 2, this.viewH / 2, 1.25); else if (e.code === 'Minus') this.zoomAt(this.viewW / 2, this.viewH / 2, 0.8);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => {
      this.keys.clear();
      this.resetGpuTiming();
      if (document.hidden) this.perf?.finish('Comparison interrupted. Keep this tab visible while it runs.');
      if (document.hidden && this.screen === 'battle' && !this.paused) { this.paused = true; this.autoPaused = true; }
      else if (!document.hidden && this.autoPaused) { this.autoPaused = false; this.paused = false; }
    });
  }

  // ---- frame ------------------------------------------------------------------------------------------------------
  resize() {
    this.viewRevision++;
    this.viewW = window.innerWidth; this.viewH = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Without timestamps use a fixed pixel budget instead of interpreting CPU stalls as GPU load.
    const limit = this.gfx && !this.gfx.r.qset
      ? clamp(Math.sqrt(3_000_000 / Math.max(1, this.viewW * this.viewH)), Math.min(this.dpr, .75), this.dpr) : this.dpr;
    this.scale = !this.scale || (this.gfx && !this.gfx.r.qset) ? limit : Math.min(this.scale, limit);
    const w = Math.max(1, Math.round(this.viewW * this.scale)), h = Math.max(1, Math.round(this.viewH * this.scale));
    if (this.gl.width !== w || this.gl.height !== h) {
      if (this.gfx) this.gfx.resize(w, h); else { this.gl.width = w; this.gl.height = h; }
      this.resetGpuTiming();
    }
    this.overlay.resize(this.viewW, this.viewH, this.dpr);
  }
  resetGpuTiming() {
    this.gpuWindow = null;
    this.gpuTimingSince = performance.now();
  }
  adapt(now) {
    const sample = this.gfx.r.gpuSample;
    if (!sample || sample === this.gpuSample) return;
    this.gpuSample = sample;
    if (sample.width !== this.gl.width || sample.height !== this.gl.height || sample.at < this.gpuTimingSince || now - sample.at > 500) return;
    const samples = this.gpuWindow ??= { start: sample.at, sum: 0, count: 0 };
    samples.sum += sample.total; samples.count++;
    if (sample.at - samples.start < 1500 || samples.count < 4) return;
    const avg = samples.sum / samples.count, budget = 1000 / (this.lowPower ? 30 : 60);
    this.gpuWindow = null;
    let next = this.scale;
    if (avg > budget * .85) next = Math.max(Math.min(this.dpr, .75), this.scale - .25);
    else if (avg < budget * .55) next = Math.min(this.dpr, this.scale + .125);
    if (next !== this.scale) { this.scale = next; this.resize(); }
  }
  stepSim(dt) {
    const g = this.game;
    if (this.remote) this.remote.tick(dt);
    if (!this.remote || this.remote.standIn) this.scripted[1]?.tick(dt);
    if (this.scripted[0]) this.scripted[0].tick(dt);
    g.step(dt);
    const battle = this.screen === 'battle';
    if (battle) this.review?.record(g);
    const stop = battle && this.runningToContact && contactStopReport(g, this.side);
    const churchCaptured = battle && g.church && g.events.some(e => e.type === 'churchhold');
    for (const e of g.events) {
      this.gfx.event(e);
      if (this.sound && (battle || !NET.has(e.type))) this.sound.event(e, g);      // the lobby's backdrop battle is heard, not spoken for
      if (battle) this.contactAlerts.push(e, this.time);
      if (battle && e.type === 'flag') this.ui(e.side === this.side ? 'flag_won' : 'flag_lost');
      if (battle && e.type === 'end' && e.winner !== null && !(g.wadiObjective && e.winner === g.defender)) {
        this.ui(e.winner === this.side ? 'win' : 'lose');
      }
    }
    g.events.length = 0;
    if (stop) {
      this.contactStop = stop;
      this.setSpeed(1);
      return true;
    }
    if (churchCaptured) this.hud.update(false);
    return false;
  }
  clearVis() {
    this.vis = this.visAt = this.visFor = this.visResult = null;
    this.visBlendUntil = null;
  }
  applyVis(data, request) {
    const prev = this.visFor;
    const blend = this.vis && prev && prev.eyeH === request.eyeH && prev.ignore === request.ignore && prev.range === request.range
      && dist(prev.x, prev.y, request.x, request.y) <= (request.preview ? 2 : 6)
      && this.vis.nx === data.nx && this.vis.ny === data.ny;
    this.visBlendUntil = blend ? this.time + .12 : null;
    this.vis = { ...data, rev: ++this.visRev, blendAt: blend ? this.time : null, blendUntil: this.visBlendUntil };
    this.visFor = request;
  }
  updateVis() {
    this.visRetryAt = null;
    if (this.visBlendUntil != null && this.time >= this.visBlendUntil) this.visBlendUntil = null;
    if (this.screen !== 'battle' || this.lanesOn || this.selected.size !== 1) { this.clearVis(); return; }
    const g = this.game, u = g.units[[...this.selected][0]];
    if (!u?.alive) { this.clearVis(); return; }
    const observer = deploymentObserver(g, this.selected, this.deploying, this.dragUnit, this.deploymentView);
    if (!observer) { this.clearVis(); return; }
    const preview = this.deploying && this.dragUnit?.u.uid === u.uid, tolerance = preview ? .5 : 3;
    const a = this.visAt, smoke = g.smokes.map(s => `${Math.round(s.x)},${Math.round(s.y)},${Math.round(s.r)},${Math.round(s.k * 50)}`).join('|');
    const sameObserver = a && a.game === g && a.uid === u.uid && a.preview === preview && a.target === this.sightTarget;
    // Keep the last completed mask visible while the same view is recalculated.
    if (!sameObserver) this.clearVis();
    const current = sameObserver && !a.failed && a.eyeH === observer.eyeH && a.ignore === observer.ignore && a.range === observer.range
      && a.terrain === g.T.revision && dist(a.x, a.y, observer.x, observer.y) < tolerance;
    if (this.visResult) {
      if (current && this.visBlendUntil != null) return;
      const data = this.visResult;
      this.visResult = null;
      // Smoke can drift throughout a worker request. Apply the result and queue a newer smoke snapshot below.
      if (current) this.applyVis(data, a);
    }
    if (current && a.smoke === smoke) return;
    if (this.visPending || (!this.visWorker && this.visBlendUntil != null)) return;
    if (preview && sameObserver && !a.failed && this.time - a.at < .12) { this.visRetryAt = a.at + .12; return; }
    const args = [observer.x, observer.y, observer.eyeH, observer.ignore, observer.range, STANCE_H[this.sightTarget]];
    const request = this.visAt = { game: g, uid: u.uid, x: observer.x, y: observer.y, eyeH: observer.eyeH, ignore: observer.ignore, range: observer.range, preview, target: this.sightTarget, terrain: g.T.revision, smoke, at: this.time };
    if (this.visWorker === undefined && typeof Worker !== 'undefined') {
      try { this.visWorker = startViewshedWorker(); }
      catch { this.visWorker = null; }
    }
    if (!this.visWorker) {
      this.applyVis(viewshed(g.T, ...args), request);
      return;
    }
    const T = g.T, worker = this.visWorker;
    const update = viewshedTerrainUpdate(T, this.visTerrain === T ? this.visTerrainRevision : null);
    this.visPending = true;
    const failed = () => {
      worker.terminate(); this.visWorker = null; this.visPending = false; request.failed = true; this.viewRevision++;
    };
    worker.onmessage = ({ data }) => {
      this.visPending = false;
      // Validate against the live observer and terrain immediately before drawing.
      if (this.game === g && this.visAt === request) this.visResult = data;
      this.viewRevision++;
    };
    worker.onerror = failed;
    worker.onmessageerror = failed;
    try {
      worker.postMessage({ ...update, smokes: T.smokes, args }, update.patches.map(p => p.data.buffer));
      this.visTerrain = T; this.visTerrainRevision = T.revision;
    } catch { failed(); }
  }
  frame(now) {
    requestAnimationFrame(this.runFrame);
    const dtReal = Math.min(0.1, Math.max(0, (now - this.last) / 1000)); this.last = now;
    if (document.hidden) return;
    this.time += dtReal;
    const stats = this.frameStats;
    if (stats) stats.simMs = stats.worldMs = stats.overlayMs = 0;
    const comparingTerrain = this.perf?.frame(now);
    const replayFrame = this.perf?.run?.replayFrame;
    const preparingReplay = comparingTerrain && this.perf.run.since === null;
    const g = this.game, battle = this.screen === 'battle', lobby = this.screen === 'lobby';
    // camera
    if (battle && !comparingTerrain && !this.wadiRelief) {
      const pan = this.viewSign * 420 / this.cam.zoom * dtReal, K = this.keys;
      if (K.has('ArrowLeft')) this.cam.x -= pan; if (K.has('ArrowRight')) this.cam.x += pan; if (K.has('ArrowUp')) this.cam.y -= pan; if (K.has('ArrowDown')) this.cam.y += pan;
      if (K.has('ArrowLeft') || K.has('ArrowRight') || K.has('ArrowUp') || K.has('ArrowDown')) this.fly = null;
      if (this.fly) { const f = 1 - Math.exp(-dtReal * 6); this.cam.x += (this.fly.x - this.cam.x) * f; this.cam.y += (this.fly.y - this.cam.y) * f; if (dist(this.cam.x, this.cam.y, this.fly.x, this.fly.y) < 1) this.fly = null; }
    } else if (!battle) { this.cam.x = 500 + 190 * Math.sin(this.time * 0.045); this.cam.y = 500 + 130 * Math.sin(this.time * 0.031 + 1); this.cam.zoom = clamp(this.viewH / 300, 2, 5); }
    this.cam.zoom = clamp(this.cam.zoom, this.minZoom(), 30);
    this.cam.x = clamp(this.cam.x, -60, g.map.w + 60); this.cam.y = clamp(this.cam.y, -60, g.map.h + 60);
    // sim
    const running = (battle || lobby) && !comparingTerrain && !this.paused && !g.over && !(battle && this.deploying);
    if (running) {
      this.acc += dtReal * (lobby ? 2 : this.speed);
      const t0 = performance.now(); let n = 0;
      while (this.acc >= RULES.dt && n < 12) {
        const stoppedAtContact = this.stepSim(RULES.dt);
        this.acc -= RULES.dt;
        n++;
        if (stoppedAtContact || g.over) { this.acc = 0; break; }
        if (performance.now() - t0 > 28) { this.acc = Math.min(this.acc, RULES.dt); break; }
      }
      this.k = clamp(this.acc / RULES.dt, 0, 1);
      if (stats) stats.simMs = performance.now() - t0;
    } else {
      this.k = replayFrame?.k ?? 1;
      if (stats && replayFrame) stats.simMs = replayFrame.simMs;
    }
    if (lobby && g.over) this.toLobby();
    if (battle && g.over && !this.ended) this.endBattle(g);
    if (battle && this.wadiRelief) {
      this.updateWadiRelief(g);
      if (this.screen === 'debrief') return;
    }
    // intercepted enemy radio
    if (battle) for (let i = this.intercepts.length - 1; i >= 0; i--) {
      const intercept = this.intercepts[i];
      if (g.t < intercept.at) continue;
      this.review.intercepts.push({ ...intercept, heardAt: g.t });
      this.hud.intercept(intercept.text); this.ui('radio'); this.intercepts.splice(i, 1);
    }
    if (running !== this.wasRunning) this.resetGpuTiming();
    this.wasRunning = running;
    const cursor = battle && (this.armed || this.losTool || this.mineMode || (this.deploying && g.wave)) ? this.cursor : null;
    const state = running ? null : [g, this.screen, g.tickN, g.T.revision, this.viewRevision, this.deploying, this.paused, this.armed,
      this.cam.x, this.cam.y, this.cam.zoom, cursor?.x, cursor?.y, this.dragUnit?.u.uid, this.dragUnit?.x, this.dragUnit?.y, this.deploymentPost,
      this.faceDrag?.to[0], this.faceDrag?.to[1], this.turnDrag?.angle, this.turnDrag?.range,
      this.hud.actionMenu.kind, this.hud.actionMenu.target, this.lanesOn, this.sightTarget];
    const dirty = !!state && (!this.staticView || state.some((value, i) => value !== this.staticView[i]));
    if (running) this.staticView = null;
    const pulse = battle && this.contactAlerts.pulses.length > 0; // includes the last draw that clears an expired pulse
    const speed = lobby ? 2 : this.speed;
    this.fxTime = replayFrame ? this.fxTime + replayFrame.dt : running ? this.fxTime + dtReal * speed : 0;
    const needsDraw = !preparingReplay && (comparingTerrain || running || dirty || pulse || this.wadiRelief || this.gfx.amp > 0 || this.gfx.scene.roofFading || this.visBlendUntil != null
      || (this.visRetryAt != null && this.time >= this.visRetryAt)
      || (this.previewRetryAt != null && now >= this.previewRetryAt));
    const cadence = this.lowPower || (!running && !comparingTerrain) ? 1000 / 30 : 0;
    const previousDraw = this.lastDraw;
    if (needsDraw && now + 0.8 >= this.frameDue) {
      if (running) this.adapt(now);
      const next = this.frameDue + cadence;
      this.frameDue = now > next ? now + cadence : next;
      this.lastDraw = now;
      this.staticView = state;
      this.drawView(running, battle, Math.min(0.12, (now - (previousDraw ?? this.last)) / 1000));
      if (comparingTerrain) this.perf.draw(now);
    }
    if (battle) {
      this.hudT += dtReal;
      if (this.hudT > 0.25 && (running || needsDraw || this.remote || this.contactAlerts.flushAt <= this.time)) { this.hudT = 0; this.hud.update(false); }
    }
    if (this.sound) this.sound.frame({ cam: this.cam, viewSign: this.viewSign, game: g, dt: dtReal, paused: !running && !this.wadiRelief, speed, viewW: this.viewW, viewH: this.viewH });
    if (this.gfx.lost && !this.lostShown) { this.lostShown = true; this.hud.fatal('The graphics device was lost. Reload the page to carry on.'); }
    window.__ready = true;      // a frame has been drawn (dev/shot.mjs waits for this)
  }
  drawView(running, battle, dtReal) {
    const g = this.game;
    const stats = this.frameStats, started = stats ? performance.now() : 0;
    const plannedBefore = !!this.deploymentView, lanesBefore = this.lanes?.teams;
    this.deploymentView = battle && this.deploying ? deploymentPreview(g, this.dragUnit, this.side) : null;
    this.lanes = battle && this.lanesOn ? this.laneCache.get(g.T, deploymentLaneUnits(g, this.selected, this.deploying, this.dragUnit, this.deploymentView), this.side, this.sightTarget, this.time, g.map.scenery?.wadi) : null;
    this.updateVis();
    const worldStart = stats ? performance.now() : 0;
    this.gfx.frame({ cam: { x: this.cam.x, y: this.cam.y, zoom: this.cam.zoom * this.scale }, px: this.scale, k: this.k, side: this.side, selected: this.selected, dt: this.fxTime,
      time: this.perf?.run?.visualTime ?? this.time, fixedCamera: !!this.wadiRelief || this.perf?.run?.replayFrame != null,
      reveal: this.reveal || !battle || !!g.over, contours: !this.wadiRelief && this.contours,
      vis: this.wadiRelief ? null : this.vis, terrainDetail: this.terrainDetail, localLighting: this.localLighting });
    this.fxTime = 0;
    const worldEnd = stats ? performance.now() : 0;
    if (battle && !this.wadiRelief) {
      this.updatePreview(); this.overlay.draw(this);
      this.minimap.draw(running ? dtReal : 0.12);
      const dragging = !!this.dragUnit;
      if (dragging !== !!this.hudDragging || plannedBefore !== !!this.deploymentView || lanesBefore !== this.lanes?.teams) {
        this.hudDragging = dragging; this.hudT = 0; this.hud.update(false);
      }
    }
    if (stats) {
      stats.worldMs = worldEnd - worldStart;
      stats.overlayMs = worldStart - started + performance.now() - worldEnd;
      stats.gpu = this.gfx.r.gpuSample ?? null;
    }
  }
}

const app = new App();
window.nextCombat = app;      // for the console and the test harness
app.boot();
