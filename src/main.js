// The page: boots the renderer and sound, runs the fixed-step sim with interpolation, turns mouse and touch into
// selection and orders, runs the enemy commander (LLM with the scripted one standing in), and moves between the
// lobby (with a scripted battle playing behind it), the battle and the debrief.
//   ?autoplay=1  both sides on the script      ?role=attack|defend   ?tier=recruit|regular|veteran|elite
//   ?seed=N      the dice                      ?speed=4              ?reveal=1  show every unit
import { clamp, dist } from './util.js';
import { Game } from './sim/game.js';
import { ScriptedCommander } from './sim/scripted.js';
import { RULES, OK, KINDS, PRESETS, DEFAULT_FORCE, checkForce, formSlots } from './sim/data.js';
import { RemoteCommander } from './ai/remote.js';
import { cleanNames } from './sim/names.js';
import { Overlay } from './ui/overlay.js';
import { Hud, FORM_NAME } from './ui/hud.js';
import { viewshed } from './ui/viewshed.js';
import { Minimap } from './ui/minimap.js';

const Q = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
// the sim events that are cues for the player's own side (the radio net, the squelch of a team in trouble, the battery, the
// stings), sounded only in the battle the player is in: the lobby's backdrop match is heard as a battle, no more
const NET = new Set(['mortar', 'spotted', 'state', 'wiped', 'artycall', 'flag', 'end']);
const PREVIEWED = new Set(['move', 'sneak', 'rush', 'defend', 'ambush']);      // orders whose route and places are shown before they are given
const FORM_KEYS = { KeyV: 'wedge', KeyB: 'line', KeyI: 'file' };      // V an arrowhead, B abreast, I a file
const ORDER_KEYS = { KeyM: 'move', KeyN: 'sneak', KeyR: 'rush', KeyD: 'defend', KeyA: 'ambush', KeyF: 'fire', KeyH: 'hold', KeyS: 'smoke', KeyG: 'arty' };
// an intercepted transmission arrives late and with words missing
const garble = (s) => s.split(' ').map(w => Math.random() < 0.3 ? '▒'.repeat(Math.min(6, Math.max(2, w.length))) : w).join(' ');

class App {
  constructor() {
    this.side = 0; this.cam = { x: 500, y: 520, zoom: 2.4 }; this.selected = new Set();
    this.speed = +Q.get('speed') || 1; this.paused = false; this.armed = null; this.contours = false; this.tactics = true; this.advanced = false; this.losTool = false; this.muted = false;
    this.deploying = false; this.dragUnit = null; this.startOpts = null;
    this.reveal = Q.has('reveal'); this.k = 1; this.time = 0; this.acc = 0; this.last = 0; this.keys = new Set(); this.cursor = null; this.fly = null;
    this.game = null; this.gfx = null; this.sound = null; this.remote = null; this.scripted = [null, null]; this.tier = 'recruit';
    this.downLog = []; this.intercepts = []; this.vis = null; this.visAt = null; this.visRev = 0; this.hudT = 0; this.screen = 'boot';
    this.mapOn = true; try { this.mapOn = localStorage.getItem('nc.map') !== '0'; } catch { /* no storage: the minimap is shown */ }
    this.gl = $('gl'); this.ov = $('ov'); this.overlay = new Overlay(this.ov); this.hud = new Hud(this); this.minimap = new Minimap($('minimap'), this);
    this.viewW = 1; this.viewH = 1; this.dpr = 1; this.scale = 0; this.ftAcc = 0; this.ftN = 0;
  }

  async boot() {
    this.resize();
    try { const { Sound } = await import('./audio/audio.js'); this.sound = await Sound.create(); } catch (e) { console.warn('sound unavailable:', e); }
    this.game = new Game({ seed: 1, blueRole: 'attack' });
    try { const { Gfx, SKY_NAMES } = await import('./gpu/gfx.js'); this.gfx = await Gfx.create(this.gl, this.game); this.skies = SKY_NAMES; }
    catch (e) { console.error(e); return this.hud.fatal(`${e && e.message ? e.message : e} This game needs WebGPU: Chrome or Edge on a desktop, or Safari 26 or later on an iPad (over HTTPS).`); }
    this.resize();
    this.bindInput();
    window.addEventListener('resize', () => this.resize());
    // force=4,2,1,2,1,1: how many of each kind (rifle, commando, sniper, rocket, mortar, tank) to start with
    const force = Q.has('force') ? Object.fromEntries(KINDS.map((k, i) => [k, Math.floor(+Q.get('force').split(',')[i]) || 0])) : null;
    // straight into a battle: both sides on the script (autoplay) with the built-in names, or the player's with a roster asked for now (names=0: the built-in names)
    if (Q.has('autoplay')) this.start({ role: Q.get('role') || 'attack', tier: Q.get('tier') || 'recruit', force, sky: Q.get('sky') });
    else if (Q.has('role')) { if (Q.get('names') !== '0') this.muster(); this.begin({ role: Q.get('role'), tier: Q.get('tier') || 'recruit', force, sky: Q.get('sky') }); }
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
    if (this.remote) this.remote.stop();
    this.deploying = false; this.dragUnit = null; this.hud.deploying(false);
    this.muster();
    const pick = (role) => PRESETS[role][Math.floor(Math.random() * PRESETS[role].length)], blueRole = Math.random() < 0.5 ? 'attack' : 'defend';
    this.game = new Game({ seed: 1 + Math.floor(Math.random() * 9999), blueRole, forces: [pick(blueRole), pick(blueRole === 'attack' ? 'defend' : 'attack')] });
    this.scripted = [new ScriptedCommander(this.game, 0), new ScriptedCommander(this.game, 1)]; this.remote = null;
    this.gfx.setSky(this.skies[Math.floor(Math.random() * this.skies.length)]);
    this.gfx.setGame(this.game); this.selected.clear(); this.armed = null; this.vis = null; this.acc = 0; this.ended = false;
    this.screen = 'lobby'; this.hud.screen('lobby'); this.overlay.clear();
    if (this.sound) this.sound.setVolume(this.muted ? 0 : 0.25);
    fetch('/commander').then(r => r.ok ? r.json() : null).then(j => this.hud.lobbyNote(j && j.ok ? '' : 'The commander server is not answering: only Recruit will play. Start the game with "node serve.mjs".')).catch(() => this.hud.lobbyNote('The commander server is not answering: only Recruit will play. Start the game with "node serve.mjs".'));
  }
  // force: the player's, from the lobby ({ rifle: 4, ... }); the standard one if it is missing or not allowed. The
  // enemy brings one of the computer's forces for its role, which one depending on the seed. names: the roster
  // (muster), or null for the game's own names. sky: the light (a name from gfx.js SKIES); any other value, one by the seed.
  // The battle opens with the player deploying: nothing moves, and he may put his units anywhere in his zone until
  // he presses Start (finishDeploy). Not when both sides are on the script, nor with deploy=0 in the URL.
  // seed: given when the same battle is set up again (the Standard positions button).
  start({ role, tier, force = null, names = null, sky = null, seed = null }) {
    if (this.remote) this.remote.stop();
    if (seed === null) seed = Q.has('seed') ? +Q.get('seed') : 1 + Math.floor(Math.random() * 99999);
    this.startOpts = { role, tier, force, names, sky, seed };
    const theirs = PRESETS[role === 'attack' ? 'defend' : 'attack'];
    const g = this.game = new Game({ seed, blueRole: role, forces: [force && checkForce(force, role) === null ? force : DEFAULT_FORCE[role], theirs[Math.abs(Math.floor(seed)) % theirs.length]], names });
    this.tier = tier; this.scripted = [Q.has('autoplay') ? new ScriptedCommander(g, 0) : null, new ScriptedCommander(g, 1)];
    this.remote = null; this.downLog = []; this.intercepts = [];
    this.deploying = !Q.has('autoplay') && Q.get('deploy') !== '0'; this.dragUnit = null;
    this.gfx.setSky(this.skies.includes(sky) ? sky : this.skies[Math.abs(Math.floor(seed)) % this.skies.length]);
    this.gfx.setGame(g); this.hud.newGame(g); this.minimap.setGame(g);
    this.selected.clear(); this.armed = null; this.vis = null; this.visAt = null; this.acc = 0; this.paused = false; this.ended = false; this.fly = null;
    const mine = g.units.filter(u => u.side === this.side);
    this.cam.x = mine.reduce((s, u) => s + u.x, 0) / mine.length; this.cam.y = mine.reduce((s, u) => s + u.y, 0) / mine.length + (role === 'attack' ? -90 : 40);
    this.cam.zoom = clamp(this.viewH / 420, this.minZoom(), 6);
    this.screen = 'battle'; this.hud.screen('battle'); this.hud.update();
    if (this.sound) this.sound.setVolume(this.muted ? 0 : 1);
    this.hud.deploying(this.deploying);
    if (!this.deploying) this.openBattle();
  }
  // the enemy's commander takes up his post and the clock starts
  openBattle() {
    const g = this.game, tier = this.tier;
    this.remote = tier === 'recruit' ? null : new RemoteCommander(g, 1, { tier });
    if (this.remote) {
      this.remote.onPlan = (h) => { if (h.radio) this.intercepts.push({ at: g.t + 40, text: garble(h.radio) }); };
      this.remote.onDown = (why) => { this.downLog.push({ t: g.t, text: `The enemy commander stopped answering (${why}); the scripted commander took over.` }); this.hud.feed('Enemy HQ has gone quiet: their scripted commander is in charge', 'warn'); };
      this.remote.onUp = () => { this.downLog.push({ t: g.t, text: 'The enemy commander is answering again.' }); };
    }
    this.hud.feed(g.sides[this.side].role === 'attack' ? 'Take the flags: all three, or two by the end.' : 'Hold the flags: keep two of them to the end.', 'good');
  }
  // ---- deployment ------------------------------------------------------------------------------------------------
  finishDeploy() {
    if (!this.deploying) return;
    this.deploying = false; this.dragUnit = null; this.hud.deploying(false); this.ui('order');
    this.openBattle(); this.hud.update();
  }
  // back to where the game put everyone: the same battle set up again
  resetDeploy() { if (this.deploying) this.start({ ...this.startOpts }); }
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
  setSpeed(s) { if (s === 0) this.paused = !this.paused; else { this.speed = s; this.paused = false; } this.hud.update(); }
  toggle(key) { this[key] = !this[key]; if (key === 'mapOn') { try { localStorage.setItem('nc.map', this.mapOn ? '1' : '0'); } catch { /* no storage */ } } if (key === 'muted' && this.sound) this.sound.setVolume(this.muted ? 0 : 1); if (key === 'losTool') this.hud.hint(this.losTool ? 'Sight ruler: select one unit, then point (or drag) to a place' : ''); this.hud.update(); }
  ui(name) { if (this.sound && this.sound.ui) this.sound.ui(name); }
  select(uid, add) {
    if (!add) this.selected.clear();
    if (this.selected.has(uid) && add) this.selected.delete(uid); else this.selected.add(uid);
    this.visAt = null; this.ui('select'); this.hud.update();
  }
  centreOn(u) { this.fly = { x: u.x, y: u.y }; }
  // the selected teams that still have a smoke grenade
  smokers() { return [...this.selected].map(uid => this.game.units[uid]).filter(u => u.alive && (u.smokes > 0 || (u.kind === 'mortar' && u.smk > 0))); }
  arm(kind) {
    if (this.deploying) { this.hud.hint('Orders wait until the battle has begun: place your units, then press Start', 2400); this.ui('deny'); return; }
    if (kind === 'hold') { this.issue('hold'); return; }
    if (kind === 'smoke' && !this.smokers().length) { this.hud.feed('No smoke in the selection (rifle teams carry grenades, the mortar has rounds)', 'warn'); this.ui('deny'); return; }
    if (kind === 'arty' && this.game.sides[this.side].arty.left <= 0) return;
    this.armed = this.armed === kind ? null : kind;
    this.hud.hint(this.armed === 'arty' ? 'Tap the map to call the fire mission: first shell in 25 s, on target if one of your units can see the place, wide if not' : this.armed === 'smoke' ? 'Tap where the smoke should go (a rifle team throws it up to 35 m)' : this.armed === 'defend' || this.armed === 'ambush' ? `Tap the map to ${this.armed} there, or press and drag to choose the way they face` : this.armed ? `Tap the map: ${this.armed}` : '');
    this.hud.update();
  }
  // the selected teams take a formation: arrow (wedge), abreast (line) or single file. They keep their orders.
  setForm(form) {
    const g = this.game, us = [...this.selected].map(uid => g.units[uid]).filter(u => u.alive && u.kind !== 'tank');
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
    if (us.length < 2) return us.map(() => [wx, wy]);
    const lead = us.find(u => u.kind !== 'tank'), form = lead ? lead.form : 'wedge', gap = RULES.form.unitGap[form], slots = formSlots(form, us.length);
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
  // mouse is over, or Move), and the place pressed while a Defend's facing is being dragged out. this.preview:
  // { kind, x, y, face, items: [{ u, ...Game.plan() }] }, drawn by the overlay; null when there is nothing to show.
  updatePreview() {
    const g = this.game; let kind = null, at = null, face = null;
    if (this.screen === 'battle' && !g.over && this.selected.size) {
      if (this.faceDrag) { kind = this.armed; at = this.faceDrag.at; face = this.faceTo(this.faceDrag); }
      else if (this.hud.radialOpen && this.radialAt) { kind = this.radialKind || 'move'; at = this.radialAt; }
      else if (this.cursor && PREVIEWED.has(this.armed)) { kind = this.armed; at = this.s2w(this.cursor.x, this.cursor.y); }
    }
    if (!kind || !PREVIEWED.has(kind) || at[0] < 0 || at[1] < 0 || at[0] > g.map.w || at[1] > g.map.h) { this.preview = null; return; }
    const us = [...this.selected].map(uid => g.units[uid]).filter(u => u.alive);
    if (!us.length) { this.preview = null; return; }
    const key = [kind, Math.round(at[0] / 2), Math.round(at[1] / 2), face ? Math.round(face[0] / 3) + ',' + Math.round(face[1] / 3) : '', Math.floor(g.t * 2), us.map(u => u.uid + u.form + u.state).join(',')].join('|');
    const now = performance.now();
    if (this.preview && (this.preview.key === key || now - this.preview.made < 90)) return;      // a path search for each unit: not on every frame
    const places = this.groupPlaces(us, at[0], at[1], face), type = kind === 'ambush' ? 'defend' : kind;
    this.preview = { key, made: now, kind, x: at[0], y: at[1], face,
      items: us.map((u, i) => ({ u, ...g.plan(this.side, u.id, { type, x: places[i][0], y: places[i][1], fx: face ? face[0] : null, fy: face ? face[1] : null }) })) };
  }
  // A facing dragged out from a place is a direction, not a spot: the point to face is put far off that way, so
  // that several units told to face it stand side by side and look the same way. Null for a drag too short to mean one.
  faceTo(f) {
    const d = dist(f.at[0], f.at[1], f.to[0], f.to[1]);
    return d > 3 ? [f.at[0] + (f.to[0] - f.at[0]) / d * 400, f.at[1] + (f.to[1] - f.at[1]) / d * 400] : null;
  }
  // face: [x, y] for a Defend or an Ambush to face, or null to face where the enemy is expected
  issue(kind, wx, wy, foe, face = null) {
    const g = this.game, us = [...this.selected].map(uid => g.units[uid]).filter(u => u.alive);
    let deny = false;
    if (kind === 'smoke') {      // thrown on top of whatever the team is doing
      for (const u of this.smokers()) { const r = g.throwSmoke(this.side, u.id, wx, wy); if (!r.ok) { deny = true; this.hud.feed(`${u.id}: ${r.why}`, 'warn'); } }
      this.armed = null; this.hud.hint(''); this.ui(deny ? 'deny' : 'order'); this.hud.update(); return;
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

  // ---- input ------------------------------------------------------------------------------------------------------
  s2w(sx, sy) { return [this.cam.x + (sx - this.viewW / 2) / this.cam.zoom, this.cam.y + (sy - this.viewH / 2) / this.cam.zoom]; }
  minZoom() { return Math.min(this.viewW, this.viewH) / 1120; }
  zoomAt(sx, sy, f) {
    const [wx, wy] = this.s2w(sx, sy);
    this.cam.zoom = clamp(this.cam.zoom * f, this.minZoom(), 30);
    this.cam.x = wx - (sx - this.viewW / 2) / this.cam.zoom; this.cam.y = wy - (sy - this.viewH / 2) / this.cam.zoom;
  }
  // the unit of a side under a point: a man within reach when close in, the unit's counter when far out
  pick(wx, wy, side) {
    const g = this.game, z = this.cam.zoom, reach = Math.max(1.4, 18 / z);
    let best = null, bd = reach;
    for (const u of g.units) {
      if (u.side !== side || !u.alive || (side !== this.side && u.visT <= g.t && !this.reveal)) continue;
      let d = dist(wx, wy, u.x, u.y) - (u.kind === 'tank' ? 2.5 : 0);
      if (u.kind !== 'tank' && z >= 3.2) for (const m of u.men) if (m.state === OK) d = Math.min(d, dist(wx, wy, m.x, m.y));
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }
  tap(sx, sy, add) {
    if (this.screen !== 'battle' || this.game.over) return;
    const g = this.game, [wx, wy] = this.s2w(sx, sy);
    if (wx < 0 || wy < 0 || wx > g.map.w || wy > g.map.h) return;
    if (this.armed === 'arty') {
      const r = g.callArtillery(this.side, wx, wy);
      if (r.ok) this.ui('arty'); else { this.ui('deny'); this.hud.feed('Artillery: ' + r.why, 'warn'); }
      this.armed = null; this.hud.hint(''); this.hud.update(); return;
    }
    const own = this.pick(wx, wy, this.side);
    if (own && !this.armed) return this.select(own.uid, add);
    if (!this.selected.size) return;
    if (this.deploying) return this.placeSelected(wx, wy);      // deploying: a tap on the ground puts the selected units there
    const foe = this.pick(wx, wy, 1 - this.side);
    if (this.armed) return this.issue(this.armed, wx, wy, foe);
    const smoke = this.smokers().length ? ['smoke'] : [];
    this.radialAt = foe ? null : [wx, wy]; this.radialKind = null;      // the order menu's place, for the preview
    this.hud.openRadial(sx, sy, foe ? ['fire', 'move', ...smoke] : (this.advanced ? ['move', 'sneak', 'rush', 'defend', 'ambush', 'fire', ...smoke] : ['move', 'defend', 'fire', 'rush', ...smoke]), (k) => this.issue(k, wx, wy, foe));
  }
  context(sx, sy) {      // right-click: the obvious order, at once
    if (this.screen !== 'battle' || !this.selected.size || this.game.over) return;
    if (this.deploying) { const p = this.s2w(sx, sy); return this.placeSelected(p[0], p[1]); }
    const [wx, wy] = this.s2w(sx, sy), foe = this.pick(wx, wy, 1 - this.side);
    this.issue(foe ? 'fire' : 'move', wx, wy, foe);
  }
  bindInput() {
    const el = this.ov, P = new Map();
    let gesture = 'none', pinch = null, lp = null, down = null;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (this.screen !== 'battle') return;
      try { el.setPointerCapture(e.pointerId); } catch { /* a pointer that cannot be captured still works */ }
      if (this.hud.radialOpen) { this.hud.closeRadial(); gesture = 'consumed'; P.set(e.pointerId, { x: e.clientX, y: e.clientY }); return; }
      P.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture === 'pinch') return;
      if (P.size >= 2) {
        clearTimeout(lp);
        const [a, b] = [...P.values()], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.cam.zoom, w: this.s2w(cx, cy) }; gesture = 'pinch'; return;
      }
      down = { x: e.clientX, y: e.clientY, button: e.button, type: e.pointerType, add: e.shiftKey || e.metaKey || e.ctrlKey };
      if (this.deploying && e.button !== 2) { const w = this.s2w(e.clientX, e.clientY); down.unit = this.pick(w[0], w[1], this.side); }      // deploying: a press on a unit may become a drag of it
      gesture = 'pending';
      if (e.pointerType !== 'mouse') { clearTimeout(lp); lp = setTimeout(() => { if (gesture === 'pending') { gesture = 'consumed'; if (navigator.vibrate) navigator.vibrate(15); this.tap(down.x, down.y, true); } }, 520); }
    });
    el.addEventListener('pointermove', (e) => {
      const p = P.get(e.pointerId);
      if (e.pointerType === 'mouse' || this.losTool) this.cursor = { x: e.clientX, y: e.clientY };
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (gesture === 'pinch' && P.size >= 2) {       // the ground under the fingers' midpoint stays under it
        const [a, b] = [...P.values()], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        this.cam.zoom = clamp(pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(10, pinch.d), this.minZoom(), 30);
        this.cam.x = pinch.w[0] - (cx - this.viewW / 2) / this.cam.zoom; this.cam.y = pinch.w[1] - (cy - this.viewH / 2) / this.cam.zoom; this.fly = null; return;
      }
      if (gesture === 'pending' && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) {
        clearTimeout(lp);
        // deploying, a drag that began on a unit carries the unit
        if (this.deploying && down.unit) { gesture = 'deploy'; this.select(down.unit.uid, false); this.dragUnit = { u: down.unit, x: down.unit.x, y: down.unit.y, check: { ok: true, bld: -1, places: [] } }; }
        // with Defend or Ambush armed a drag is not a pan: the press is the place, the drag the way to face
        else if ((this.armed === 'defend' || this.armed === 'ambush') && this.selected.size && down.button !== 2) { gesture = 'face'; this.faceDrag = { at: this.s2w(down.x, down.y), to: this.s2w(e.clientX, e.clientY) }; }
        else gesture = this.losTool && down.type !== 'mouse' && this.selected.size === 1 ? 'ruler' : 'pan';
      }
      if (gesture === 'face' && this.faceDrag) this.faceDrag.to = this.s2w(e.clientX, e.clientY);
      if (gesture === 'deploy' && this.dragUnit) {
        const w = this.s2w(e.clientX, e.clientY), d = this.dragUnit;
        d.x = w[0]; d.y = w[1]; d.check = this.game.deployCheck(this.side, d.u.id, w[0], w[1]);
      }
      if (gesture === 'pan') { this.cam.x -= dx / this.cam.zoom; this.cam.y -= dy / this.cam.zoom; this.fly = null; }
    });
    const up = (e) => {
      const p = P.get(e.pointerId); P.delete(e.pointerId); clearTimeout(lp);
      if (!p) return;
      if (gesture === 'pinch') { if (!P.size) gesture = 'none'; return; }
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
      if (gesture === 'pending' && e.type === 'pointerup') { if (down.type === 'mouse' && down.button === 2) this.context(e.clientX, e.clientY); else this.tap(e.clientX, e.clientY, down.add); }
      gesture = 'none';
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.cursor = null; });
    el.addEventListener('wheel', (e) => { e.preventDefault(); if (this.screen === 'battle') { this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); this.fly = null; } }, { passive: false });
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault());      // iOS Safari: no page zoom
    const unlock = () => { if (this.sound) this.sound.unlock(); };
    document.addEventListener('pointerup', unlock, true); document.addEventListener('click', unlock, true); document.addEventListener('keydown', unlock, true);
    window.addEventListener('keydown', (e) => {
      if (this.screen !== 'battle' || e.metaKey || e.ctrlKey) return;
      this.keys.add(e.code);
      if (e.code === 'Enter' && this.deploying) { e.preventDefault(); this.finishDeploy(); }
      else if (e.code === 'Space') { e.preventDefault(); this.setSpeed(0); }
      else if (e.code === 'Digit1') this.setSpeed(1); else if (e.code === 'Digit2') this.setSpeed(2); else if (e.code === 'Digit3' || e.code === 'Digit4') this.setSpeed(4);
      else if (ORDER_KEYS[e.code] && !e.repeat && (this.selected.size || e.code === 'KeyG')) this.arm(ORDER_KEYS[e.code]);
      else if (FORM_KEYS[e.code] && !e.repeat && this.selected.size) this.setForm(FORM_KEYS[e.code]);
      else if (e.code === 'KeyZ') this.toggle('mapOn');
      else if (e.code === 'KeyT') this.toggle('tactics');
      else if (e.code === 'KeyC') this.toggle('contours'); else if (e.code === 'KeyL') this.toggle('losTool');
      else if (e.code === 'Escape') { if (this.hud.radialOpen) this.hud.closeRadial(); else if (this.armed) { this.armed = null; this.hud.hint(''); } else this.selected.clear(); this.hud.update(); }
      else if (e.code === 'Tab') {
        e.preventDefault();
        const mine = this.game.units.filter(u => u.side === this.side && u.alive), cur = mine.findIndex(u => this.selected.has(u.uid));
        const u = mine[(cur + (e.shiftKey ? mine.length - 1 : 1)) % mine.length]; if (u) { this.select(u.uid, false); this.centreOn(u); }
      } else if (e.code === 'Equal') this.zoomAt(this.viewW / 2, this.viewH / 2, 1.25); else if (e.code === 'Minus') this.zoomAt(this.viewW / 2, this.viewH / 2, 0.8);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => { this.keys.clear(); if (document.hidden && this.screen === 'battle' && !this.paused) { this.paused = true; this.autoPaused = true; } else if (!document.hidden && this.autoPaused) { this.autoPaused = false; this.paused = false; } });
  }

  // ---- frame ------------------------------------------------------------------------------------------------------
  resize() {
    this.viewW = window.innerWidth; this.viewH = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!this.scale || this.scale > this.dpr) this.scale = this.dpr;
    const w = Math.max(1, Math.round(this.viewW * this.scale)), h = Math.max(1, Math.round(this.viewH * this.scale));
    if (this.gfx) this.gfx.resize(w, h); else { this.gl.width = w; this.gl.height = h; }
    this.overlay.resize(this.viewW, this.viewH, this.dpr);
  }
  // render scale down when frames are slow (iPad thermals, wide views), back up when fast
  adapt(dt) {
    if (document.hidden) return;
    this.ftAcc += dt; this.ftN++;
    if (this.ftAcc < 2) return;
    const avg = this.ftAcc / this.ftN; this.ftAcc = 0; this.ftN = 0;
    let next = this.scale;
    if (avg > 1 / 40 && this.scale > 0.75) next = Math.max(0.75, this.scale - 0.25); else if (avg < 1 / 55 && this.scale < this.dpr) next = Math.min(this.dpr, this.scale + 0.125);
    if (next !== this.scale) { this.scale = next; this.resize(); }
  }
  stepSim(dt) {
    const g = this.game;
    if (this.remote) { this.remote.tick(dt); if (this.remote.standIn) this.scripted[1].tick(dt); } else this.scripted[1].tick(dt);
    if (this.scripted[0]) this.scripted[0].tick(dt);
    g.step(dt);
    const battle = this.screen === 'battle';
    for (const e of g.events) {
      this.gfx.event(e);
      if (this.sound && (battle || !NET.has(e.type))) this.sound.event(e, g);      // the lobby's backdrop battle is heard, not spoken for
      if (battle && e.type === 'flag') this.ui(e.side === this.side ? 'flag_won' : 'flag_lost');
      if (battle && e.type === 'end') this.ui(e.winner === this.side ? 'win' : 'lose');
    }
    g.events.length = 0;
  }
  updateVis() {
    if (this.screen !== 'battle' || this.selected.size !== 1) { this.vis = null; this.visAt = null; return; }
    const g = this.game, u = g.units[[...this.selected][0]];
    if (!u || !u.alive) { this.vis = null; return; }
    const a = this.visAt;
    if (a && a.uid === u.uid && dist(a.x, a.y, u.x, u.y) < 4 && this.time - a.at < 2) return;      // again when it has moved, and now and then for what has been knocked down
    this.vis = { ...viewshed(g.T, u.x, u.y, u.kind === 'tank' ? 2.4 : 1.6, u.bld >= 0 ? RULES.building.ignore : 1.5), rev: ++this.visRev };
    this.visAt = { uid: u.uid, x: u.x, y: u.y, at: this.time };
  }
  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    const dtReal = Math.min(0.1, Math.max(0, (now - this.last) / 1000)); this.last = now; this.time += dtReal;
    const g = this.game, battle = this.screen === 'battle', lobby = this.screen === 'lobby';
    // camera
    if (battle) {
      const pan = 420 / this.cam.zoom * dtReal, K = this.keys;
      if (K.has('ArrowLeft')) this.cam.x -= pan; if (K.has('ArrowRight')) this.cam.x += pan; if (K.has('ArrowUp')) this.cam.y -= pan; if (K.has('ArrowDown')) this.cam.y += pan;
      if (K.has('ArrowLeft') || K.has('ArrowRight') || K.has('ArrowUp') || K.has('ArrowDown')) this.fly = null;
      if (this.fly) { const f = 1 - Math.exp(-dtReal * 6); this.cam.x += (this.fly.x - this.cam.x) * f; this.cam.y += (this.fly.y - this.cam.y) * f; if (dist(this.cam.x, this.cam.y, this.fly.x, this.fly.y) < 1) this.fly = null; }
    } else { this.cam.x = 500 + 190 * Math.sin(this.time * 0.045); this.cam.y = 500 + 130 * Math.sin(this.time * 0.031 + 1); this.cam.zoom = clamp(this.viewH / 300, 2, 5); }
    this.cam.zoom = clamp(this.cam.zoom, this.minZoom(), 30);
    this.cam.x = clamp(this.cam.x, -60, g.map.w + 60); this.cam.y = clamp(this.cam.y, -60, g.map.h + 60);
    // sim
    const running = (battle || lobby) && !this.paused && !g.over && !(battle && this.deploying), speed = lobby ? 2 : this.speed;
    if (running) {
      this.acc += dtReal * speed;
      const t0 = performance.now(); let n = 0;
      while (this.acc >= RULES.dt && n < 12) { this.stepSim(RULES.dt); this.acc -= RULES.dt; n++; if (performance.now() - t0 > 28) { this.acc = Math.min(this.acc, RULES.dt); break; } }
      this.k = clamp(this.acc / RULES.dt, 0, 1);
    } else this.k = 1;
    if (lobby && g.over) this.toLobby();
    if (battle && g.over && !this.ended) { this.ended = true; this.selected.clear(); setTimeout(() => { if (this.game === g && this.screen === 'battle') { this.screen = 'debrief'; this.hud.debrief(this); } }, 3500); }
    // intercepted enemy radio
    if (battle) for (let i = this.intercepts.length - 1; i >= 0; i--) if (g.t >= this.intercepts[i].at) { this.hud.intercept(this.intercepts[i].text); this.ui('radio'); this.intercepts.splice(i, 1); }
    // draw
    this.updateVis();
    this.gfx.frame({ cam: { x: this.cam.x, y: this.cam.y, zoom: this.cam.zoom * this.scale }, px: this.scale, k: this.k, side: this.side, selected: this.selected, dt: running ? dtReal * speed : 0,
      time: this.time, reveal: this.reveal || !battle || !!g.over, contours: this.contours, vis: this.vis });
    if (battle) { this.updatePreview(); this.overlay.draw(this); this.minimap.draw(dtReal); if ((this.hudT += dtReal) > 0.25) { this.hudT = 0; this.hud.update(); } }
    if (this.sound) this.sound.frame({ cam: this.cam, game: g, dt: dtReal, paused: !running, speed, viewW: this.viewW, viewH: this.viewH });
    this.adapt(dtReal);
    if (this.gfx.lost && !this.lostShown) { this.lostShown = true; this.hud.fatal('The graphics device was lost. Reload the page to carry on.'); }
    window.__ready = true;      // a frame has been drawn (dev/shot.mjs waits for this)
  }
}

const app = new App();
window.nextCombat = app;      // for the console and the test harness
app.boot();
