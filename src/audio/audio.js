// WebAudio engine: positional SFX relative to the camera, engine loops for live vehicles, an ambience bed (wind
// and birds, and a distant battle that swells with the firing), interface sounds, friendly radio calls, and
// synthesised stand-ins.
// Weapons and explosions get several takes, an outdoor reverb send that grows with distance, speed-of-sound
// delay, a sub-bass thump, falling debris and, when close, a brief "shell-shock" muffle (see PROFILE).
// The page uses one facade, Sound: create() -> unlock() inside a gesture -> event() per sim event, frame() per frame.
// The clips and their takes are named by assets/sfx/manifest.json (written by tools/gen_sfx.mjs), each mastered to a
// fixed level for its category (guns -14 dBFS peak-RMS, explosions -8, impacts -22, UI -20, loops -24 mean).
import { VEHICLES, W, WADI_OBJECTIVE } from '../sim/data.js';
import { wreckFireIntensityAt } from '../sim/light.js';

// gain: level in the mix; rev: reverb send; thump: sub-bass layer; debris: falling debris after the blast;
// shock: muffle + camera shake when close; poly: voices of it at once; cat: the level a stand-in is synthesised at.
// The master compressor makes up about 8 dB on quiet material, so these were set from a measured offline render
// (dev/audio.html?render), not by adding up gains.
const PROFILE = {
  rifle_burst: { cat: 'gun', gain: 0.8, rev: 0.2, poly: 6 },
  sniper_shot: { cat: 'gun', gain: 1.1, rev: 0.34, thump: 0.1, poly: 3 },
  mg_burst: { cat: 'gun', gain: 0.9, rev: 0.24, thump: 0.08, poly: 4 },
  hmg_burst: { cat: 'gun', gain: 1.05, rev: 0.24, thump: 0.16, poly: 4 },
  rocket_launch: { cat: 'gun', gain: 1, rev: 0.26, thump: 0.15, poly: 3 },
  tank_cannon: { cat: 'gun', gain: 1.7, rev: 0.4, thump: 0.6, shock: 0.3, poly: 3 },
  mortar_fire: { cat: 'gun', gain: 1.1, rev: 0.3, thump: 0.3, poly: 3 },
  mk19_fire: { cat: 'gun', gain: 0.75, rev: 0.2, thump: 0.12, poly: 5 },
  flame_burst: { cat: 'gun', gain: 0.75, rev: 0.14, poly: 2 },
  explosion_small: { cat: 'explosion', gain: 0.8, rev: 0.36, thump: 0.5, debris: 0.25, shock: 0.4 },
  explosion_medium: { cat: 'explosion', gain: 1, rev: 0.44, thump: 0.75, debris: 0.45, shock: 0.65 },
  explosion_large: { cat: 'explosion', gain: 1.25, rev: 0.52, thump: 1, debris: 0.75, shock: 1 },
  shell_incoming: { cat: 'impact', gain: 1.3, rev: 0.12 },
  collapse: { cat: 'impact', gain: 2.2, rev: 0.3, thump: 0.5, shock: 0.3, poly: 3 },
  bullet_crack: { cat: 'impact', gain: 1.6, poly: 5 },
  ricochet: { cat: 'impact', gain: 1.4, rev: 0.1 },
  metal_clang: { cat: 'impact', gain: 2.4, rev: 0.25, thump: 0.2 },
  crunch: { cat: 'impact', gain: 1.6, poly: 3 },
  debris: { cat: 'impact', gain: 1.5 },
  engine_tank: { cat: 'loop', gain: 1.1 }, engine_apc: { cat: 'loop', gain: 0.9 }, engine_humvee: { cat: 'loop', gain: 0.85 },
  ambience: { cat: 'loop', gain: 1 }, battle: { cat: 'loop', gain: 2.2 }, fire: { cat: 'loop', gain: 0.7 },
  ui_select: { cat: 'ui', gain: 0.45 }, ui_order: { cat: 'ui', gain: 0.45 }, ui_deny: { cat: 'ui', gain: 0.6 }, ui_radio: { cat: 'ui', gain: 0.6 },
  ui_flag_won: { cat: 'ui', gain: 1.2 }, ui_flag_lost: { cat: 'ui', gain: 1.2 }, ui_win: { cat: 'ui', gain: 1.4 }, ui_lose: { cat: 'ui', gain: 1.4 },
  voice: { cat: 'voice', gain: 1 },      // every spoken line (v_*): over the interface bus, not positioned
};
// ui(name) -> clip; 'arty' is the radio squelch and the order beep together
const UI = { select: 'ui_select', order: 'ui_order', deny: 'ui_deny', radio: 'ui_radio', flag_won: 'ui_flag_won', flag_lost: 'ui_flag_lost', win: 'ui_win', lose: 'ui_lose' };
// Spoken lines for the player's radio net, shared by the clip generator and browser speech fallback.
export const VOICE = {
  v_tank_spotted: 'Enemy tank spotted!',
  v_under_fire: 'We are taking fire!',
  v_wounded: 'We have a wounded man!',
  v_man_down: 'Man down!',
  v_mission_obs: 'Fire mission. We have eyes on the target. Ranging, over.',
  v_mission_blind: 'Fire mission. Nobody has eyes on the target. Firing blind, over.',
  v_mission_reg: 'Fire mission, registered target. Fire for effect, over.',
  v_mission_smoke: 'Smoke mission. Three rounds, over.',
  v_shot: 'Shot, over.',
  v_short: 'Splash. Short. Correcting.',
  v_long: 'Splash. Long. Correcting.',
  v_left: 'Splash. Left. Correcting.',
  v_right: 'Splash. Right. Correcting.',
  v_on_target: 'Splash. On target.',
  v_hit: 'Splash. Hit! Enemy men down.',
  v_unobserved: 'Splash, unobserved. Nobody saw it land.',
  v_ffe: 'Ranged in. Fire for effect, over.',
  v_complete: 'Rounds complete, out.',
  v_empty_he: 'We are out of high explosive, over.',
  v_empty_smoke: 'We are out of smoke rounds, over.',
  v_abandon: 'Mortar team broken. Mission abandoned.',
  v_wadi_relief: WADI_OBJECTIVE.reliefLine,
};
const LEVEL = { gun: 0.6, explosion: 0.9, impact: 0.25, ui: 0.25, loop: 0.16, voice: 0.3 };   // peak of a synthesised stand-in, by category
const SPEED_OF_SOUND = 343;
const REF = 70;            // metres at which a sound has lost half its level
const MAX_VOICES = 40;     // one-shots at once, all sounds together
const AMB = 0.22;          // level of the ambience bus
const PLAYER = 0;          // the side whose flags, radio and tank the player hears as his own
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rnd = (a, b) => a + Math.random() * (b - a);
const cutoff = (D) => (D > 90 ? Math.max(700, 16000 * 90 / D) : 20000);   // air takes the highs off a distant sound
const quiet = (p) => { if (p && p.catch) p.catch(() => { }); };

export class Sound {
  // Loads the manifest and starts fetching the clips; they are decoded at unlock(). Never throws: with no WebAudio
  // (Node, an old browser) every method does nothing, and a clip that is missing is synthesised.
  static async create(base = 'assets/sfx/') {
    const s = new Sound(base);
    try { await s.load(); } catch { }
    return s;
  }
  constructor(base = 'assets/sfx/') {
    this.base = base.endsWith('/') ? base : base + '/';
    this.AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext || null) : null;
    this.ctx = null; this.volume = 0.8; this._muted = false; this.player = PLAYER;
    this.snd = {}; this.files = []; this.stand = {}; this.lastTake = {};
    this.playing = {}; this.voices = 0; this.loops = {};
    this.listener = { x: 500, y: 500, zoom: 4, viewW: 1600, h: 60, far: 0.3 };
    this.speed = 1; this.paused = false; this.heat = 0; this.loopT = 0; this.frameT = 0; this.unlockAt = -1e9;
    this.last = {};               // rate limits: name -> context time it last sounded
    this.netUntil = 0;            // context time until which the radio net is busy (voice())
    this.onShock = null;          // (intensity 0..1) => camera shake, set by the page
    this.ready = new Promise((res) => { this._ready = res; });   // resolves when every clip is decoded (after unlock)
    if (!this.AC) this._ready();
  }
  async load() {
    if (!this.AC || typeof fetch !== 'function') return;
    let m = null;
    try { const r = await fetch(this.base + 'manifest.json'); if (r.ok) m = await r.json(); } catch { }
    const sounds = (m && m.sounds) || {};
    for (const id in sounds) {
      const takes = (sounds[id].takes || []).map(t => (typeof t === 'string' ? t : t && t.file)).filter(Boolean);
      this.snd[id] = { bufs: [], left: takes.length };
      for (const f of takes) { const url = this.base + f; this.files.push({ id, url, state: 'pending', ab: fetch(url).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null) }); }
    }
  }
  // Call inside pointerup / keydown: iOS only starts or resumes audio in a real user gesture.
  unlock() {
    if (!this.AC) return;
    try {
      if (!this.ctx) { this.build(); this.decodeAll().then(this._ready, this._ready); }
      const c = this.ctx;
      this.unlockAt = performance.now();
      if (c.state !== 'running' && !document.hidden) {
        quiet(c.resume());
        const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, c.sampleRate); s.connect(c.destination); s.start(0);   // old iOS wants a source started in the gesture
      }
    } catch { if (!this.ctx) { this.AC = null; this._ready(); } }
  }
  build() {
    const c = this.ctx = new this.AC();
    // world (sfx + ambience + reverb) -> muffle -> duck -> glue compressor -> limiter -> master volume; the interface joins after the duck
    this.master = c.createGain(); this.master.gain.value = this._muted ? 0 : this.volume; this.master.connect(c.destination);
    // brick-wall-ish limiter after the glue compressor: stacked explosions must never clip
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.12;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    comp.connect(lim).connect(this.master);
    this.duck = c.createGain();   // pause turns the world down, not the interface
    // "shell-shock" muffle: a low-pass that a close blast sweeps down and lets recover
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.5;
    this.world = c.createGain();
    this.world.connect(this.muffle).connect(this.duck).connect(comp);
    // outdoor reverb: early reflections off walls, hedges and woods + a diffuse tail
    this.revIn = c.createGain();
    const conv = c.createConvolver(); conv.buffer = this.impulse(2.4);
    const revOut = c.createGain(); revOut.gain.value = 0.9;
    this.revIn.connect(conv).connect(revOut).connect(this.world);
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = 0.85; this.sfxBus.connect(this.world);
    this.ambBus = c.createGain(); this.ambBus.gain.value = AMB; this.ambBus.connect(this.world);
    this.uiBus = c.createGain(); this.uiBus.gain.value = 0.9; this.uiBus.connect(comp);
    document.addEventListener('visibilitychange', () => { try { quiet(document.hidden ? c.suspend() : c.resume()); } catch { } });
  }
  impulse(dur) {
    const c = this.ctx, sr = c.sampleRate, n = Math.floor(sr * dur);
    const b = c.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        // diffuse tail: noise, decaying ~1.9 s RT60, losing highs as it goes
        const k = 0.5 - 0.42 * Math.min(1, t / dur);
        lp += ((Math.random() * 2 - 1) - lp) * k;
        d[i] = lp * Math.exp(-t * 3.6) * Math.min(1, t / 0.03) * 0.5;
      }
      // early reflections (slap-back off nearby cover)
      for (let r = 0; r < 14; r++) {
        const t = 0.012 + Math.random() * 0.16, i = Math.floor(t * sr);
        const a = (0.5 + Math.random() * 0.5) * Math.exp(-t * 9) * (Math.random() < 0.5 ? -1 : 1);
        for (let j = 0; j < 40 && i + j < n; j++) d[i + j] += a * Math.exp(-j / 6);
      }
    }
    return b;
  }
  decodeAll() {
    const c = this.ctx;
    return Promise.all(this.files.map(async (f) => {
      const ab = await f.ab; f.ab = null;
      const b = ab ? await new Promise((res) => { try { quiet(c.decodeAudioData(ab, res, () => res(null))); } catch { res(null); } }) : null;
      f.state = b ? 'ok' : 'failed';
      if (b) this.snd[f.id].bufs.push(b);
      this.snd[f.id].left--;
    }));
  }
  // how loading stands, for a debug page
  status() {
    const f = this.files;
    return { total: f.length, decoded: f.filter(x => x.state === 'ok').length, pending: f.filter(x => x.state === 'pending').length, failed: f.filter(x => x.state === 'failed').map(x => x.url), context: this.ctx ? this.ctx.state : 'none' };
  }
  get live() { return !!this.ctx && this.ctx.state === 'running'; }
  setVolume(v) { this.volume = clamp(+v || 0, 0, 1); this.applyVolume(); }
  get muted() { return this._muted; }
  set muted(m) { this._muted = !!m; this.applyVolume(); }
  applyVolume() {
    if (this.master) this.master.gain.setTargetAtTime(this._muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    if (this._muted && typeof speechSynthesis !== 'undefined') { try { speechSynthesis.cancel(); } catch { } }      // a stand-in line being spoken stops too
  }

  // ------------------------------------------------ procedural stand-ins (a clip that is missing, or not decoded yet)
  synth(id) {
    const c = this.ctx, sr = c.sampleRate, TAU = 6.2832;
    const mk = (dur, fn) => { const n = Math.floor(sr * dur), b = c.createBuffer(1, n, sr), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = fn(i / sr, i); return b; };
    const noise = () => Math.random() * 2 - 1;
    let lp = 0, e = 0;
    const shot = (dur, decay, tone) => mk(dur, (t) => { lp += (noise() - lp) * tone; return lp * Math.exp(-t * decay); });
    const burst = (n, gap, decay, tone) => mk(n * gap + 0.4, (t) => { const k = t % gap; lp += (noise() - lp) * tone; return t < n * gap ? lp * Math.exp(-k * decay) : lp * Math.exp(-(t - n * gap) * 12) * 0.25; });
    const boom = (dur, decay) => mk(dur, (t) => { lp += (noise() - lp) * 0.05; return lp * Math.exp(-t * decay); });
    // grit: random pops through a low-pass, the whole dying away
    const grit = (dur, rate, tone, decay) => mk(dur, (t) => { if (Math.random() < rate / sr) e = 0.3 + Math.random(); e *= 1 - 40 / sr; lp += (noise() * e - lp) * tone; return lp * Math.exp(-t * decay); });
    const tones = (fs, len) => mk(fs.length * len + 0.3, (t) => { const i = Math.min(fs.length - 1, Math.floor(t / len)), u = t - i * len; return (Math.sin(TAU * fs[i] * t) + 0.3 * Math.sin(TAU * 2 * fs[i] * t)) * Math.exp(-u * (i === fs.length - 1 ? 5 : 2)) * Math.min(1, u * 200); });
    let b;
    switch (id) {
      case 'rifle_burst': b = burst(3, 0.09, 38, 0.55); break;
      case 'sniper_shot': b = shot(1.6, 4.5, 0.4); break;
      case 'mg_burst': b = burst(8, 0.095, 30, 0.42); break;
      case 'hmg_burst': b = burst(11, 0.095, 27, 0.38); break;
      case 'rocket_launch': b = mk(1.4, (t) => { lp += (noise() - lp) * 0.3; return lp * (Math.exp(-t * 28) * 2.2 + Math.exp(-t * 2.4) * Math.min(1, t * 12) * 0.7); }); break;
      case 'tank_cannon': b = boom(1.8, 3.4); break;
      case 'mortar_fire': b = mk(0.7, (t) => { lp += (noise() - lp) * 0.12; return (Math.sin(TAU * (95 - 40 * t) * t) * 1.4 + lp * 1.2) * Math.exp(-t * 9); }); break;      // a hollow thump
      case 'flame_burst': b = mk(1.1, (t) => {
        lp += (noise() - lp) * 0.2;
        return lp * Math.min(t * 16, 1) * Math.min((1.1 - t) * 5, 1) * (0.85 + 0.15 * Math.sin(TAU * 17 * t));
      }); break;
      case 'explosion_small': b = boom(1.4, 4.2); break;
      case 'explosion_medium': b = boom(2.2, 2.6); break;
      case 'explosion_large': b = boom(3.2, 1.6); break;
      // a rush of torn air that swells and stops, not a whistle
      case 'shell_incoming': b = mk(1.5, (t) => { const k = t / 1.5; lp += (noise() - lp) * (0.06 + 0.26 * k); return lp * (0.25 + 2.6 * k * k) * (0.8 + 0.2 * Math.sin(TAU * 31 * t)) * Math.min(1, (1.5 - t) * 30); }); break;
      case 'collapse': b = mk(2.8, (t) => { lp += (noise() - lp) * 0.07; return (lp * 2.2 + (Math.random() < 0.004 ? noise() * 2 : 0)) * Math.min(1, t * 12) * Math.exp(-t * 1.3); }); break;
      case 'debris': b = grit(1.6, 90, 0.35, 2); break;
      case 'crunch': b = grit(0.9, 140, 0.6, 3); break;
      case 'bullet_crack': b = shot(0.12, 60, 0.9); break;
      case 'mk19_fire': b = shot(0.28, 85, 0.62); break;
      case 'ricochet': b = mk(0.6, (t) => Math.sin(TAU * (3200 * t - 2200 * t * t)) * Math.exp(-t * 7)); break;
      case 'metal_clang': b = mk(1.2, (t) => (Math.sin(TAU * 310 * t) + 0.7 * Math.sin(TAU * 523 * t) + 0.5 * Math.sin(TAU * 847 * t) + 0.35 * Math.sin(TAU * 1370 * t)) * Math.exp(-t * 5) + noise() * Math.exp(-t * 60)); break;
      case 'engine_tank': b = mk(2, (t) => Math.sin(TAU * 48 * t) * (0.7 + 0.3 * Math.sin(TAU * 7 * t)) + 0.5 * Math.sin(TAU * 96 * t) + noise() * 0.12); break;
      case 'ambience': b = mk(6, (t) => { lp += (noise() - lp) * 0.02; return lp * (1 + 0.3 * Math.sin(TAU * t / 3)); }); break;
      case 'battle': b = mk(8, (t) => { lp += (noise() - lp) * 0.02; if (Math.random() < 1.5 / sr) e = 1; e *= 1 - 6 / sr; return lp * (0.4 + 3 * e) * (0.6 + 0.4 * Math.sin(TAU * t / 8)); }); break;
      case 'fire': b = mk(3, (t) => { if (Math.random() < 25 / sr) e = 0.5 + Math.random(); e *= 1 - 90 / sr; lp += (noise() - lp) * 0.5; return lp * (0.12 + e); }); break;
      case 'ui_select': b = mk(0.05, (t) => Math.sin(TAU * 620 * t) * Math.exp(-t * 90) * 0.5); break;
      case 'ui_order': b = mk(0.05, (t) => { lp += (noise() - lp) * 0.45; return lp * Math.exp(-t * 240) * 1.4; }); break;      // a click
      case 'ui_deny': b = mk(0.22, (t) => Math.sign(Math.sin(TAU * 150 * t)) * Math.exp(-t * 6)); break;
      case 'ui_radio': b = mk(0.25, (t) => noise() * (t < 0.02 || t > 0.23 ? 1 : 0.45)); break;
      case 'ui_flag_won': b = tones([523, 784], 0.16); break;
      case 'ui_flag_lost': b = tones([392, 262], 0.2); break;
      case 'ui_win': b = tones([523, 659, 784, 1047], 0.18); break;
      case 'ui_lose': b = tones([392, 330, 262, 196], 0.26); break;
      default: b = shot(0.3, 20, 0.6);
    }
    // at the level its category is mastered to, so the mix holds
    const d = b.getChannelData(0), want = LEVEL[(PROFILE[id] || {}).cat] || LEVEL.impact;
    let peak = 0; for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
    for (let i = 0; i < d.length; i++) d[i] *= want / (peak || 1);
    return b;
  }

  // ------------------------------------------------ playback
  // Gain, pan and distance of a point on the map as the camera hears it. The ear hangs above the camera centre,
  // higher the further the view is zoomed out, so a far zoom is quieter, duller and more echo than bang.
  spatial(x, y) {
    if (x === undefined) return { g: 1, pan: 0, d: 0, D: 0 };
    const L = this.listener, dx = x - L.x, d = Math.hypot(dx, y - L.y), D = Math.hypot(d, L.h);
    return { g: 1 / (1 + Math.pow(D / REF, 1.2)), pan: clamp((L.viewSign || 1) * dx * L.zoom / (L.viewW * 0.5), -1, 1) * 0.8, d, D };
  }
  // a decoded take of the sound, never the one that played last; a synthesised stand-in while it has none
  take(id) {
    const s = this.snd[id], v = s && s.bufs.length ? s.bufs : (this.stand[id] ||= [this.synth(id)]);
    if (v.length < 2) return v[0];
    let i = (Math.random() * v.length) | 0;
    if (i === this.lastTake[id]) i = (i + 1) % v.length;   // never the same take twice running
    this.lastTake[id] = i;
    return v[i];
  }
  // One positioned sound. o: vol, rate, delay (extra seconds), fit (it must end this many seconds after it would start)
  play(id, x, y, o = {}) {
    if (!this.live || this._muted) return null;
    const P = PROFILE[id] || {}, { g, pan, d, D } = this.spatial(x, y);
    const vol = (o.vol ?? 1) * (P.gain ?? 1), rate = o.rate || 1, gain = vol * g;
    // reverb carries further than the dry sound: distant fire is heard mostly as its echo
    const wet = P.rev ? vol * P.rev * Math.sqrt(g) * (0.6 + 0.8 * Math.min(1.5, D / 150)) : 0;
    if (gain < 0.012 && wet < 0.012) return null;
    const c = this.ctx, now = c.currentTime;
    // sound travels at 343 m/s of game time: far guns flash before they are heard
    let at = now + (o.delay || 0) + Math.min(3.5, d / SPEED_OF_SOUND) / this.speed;
    // caps: voices of this sound at once, voices in all (the quiet ones are dropped first), no two starts on top of each other
    const list = (this.playing[id] = (this.playing[id] || []).filter(v => v.end > now));
    let n = 0;
    for (const v of list) { if (v.at <= at && v.end > at) n++; if (Math.abs(v.at - at) < 0.03) at = v.at + rnd(0.03, 0.06); }
    if (n >= (P.poly || 4) || (this.voices >= MAX_VOICES && gain < 0.3)) return null;
    const b = this.take(id);
    let offset = 0;
    if (o.fit) { const len = b.duration / rate; if (len > o.fit) offset = (len - o.fit) * rate; else at += o.fit - len; }
    const src = c.createBufferSource();
    src.buffer = b; src.playbackRate.value = rate;
    // bend: the pitch falls by this share across the clip (something passing, or arriving); the length is unchanged
    if (o.bend) { src.playbackRate.setValueAtTime(rate * (1 + o.bend / 2), at); src.playbackRate.linearRampToValueAtTime(rate * (1 - o.bend / 2), at + (b.duration - offset) / rate); }
    const gn = c.createGain(); gn.gain.value = gain;
    if (offset) { gn.gain.setValueAtTime(0.0001, at); gn.gain.exponentialRampToValueAtTime(gain, at + 0.06); }
    let node = src.connect(gn);
    // distant sounds get duller (air absorption)
    if (D > 90) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff(D); node = node.connect(f); }
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; node = node.connect(p); }
    node.connect(o.bus || this.sfxBus);
    if (wet > 0.004) { const sg = c.createGain(); sg.gain.value = wet; node.connect(sg).connect(this.revIn); }
    this.voices++; src.onended = () => { this.voices--; };
    src.start(at, offset);
    list.push({ at, end: at + Math.min(1, b.duration / rate) });   // its loud part: a long tail does not hold a voice
    this.layers(P, vol, g, pan, at, rate);
    return src;
  }
  // sub-bass thump, debris rain and close-blast shell-shock for heavy weapons and explosions
  layers(P, vol, g, pan, at, rate) {
    const c = this.ctx;
    if (P.thump && g * vol * P.thump > 0.03) {
      const o = c.createOscillator(), og = c.createGain();
      const len = 0.45 + P.thump * 0.8;
      o.type = 'sine';
      o.frequency.setValueAtTime(62 / Math.max(0.7, rate), at); o.frequency.exponentialRampToValueAtTime(29, at + len * 0.8);
      const lvl = Math.min(1.1, vol * P.thump * Math.pow(g, 0.7) * 1.1);
      og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(lvl, at + 0.012); og.gain.exponentialRampToValueAtTime(0.0001, at + len);
      o.connect(og).connect(this.sfxBus); o.start(at); o.stop(at + len + 0.05);
    }
    if (P.debris && g > 0.15) {
      const s = c.createBufferSource(), sg = c.createGain();
      s.buffer = this.take('debris'); s.playbackRate.value = rnd(0.85, 1.15);
      sg.gain.value = vol * P.debris * g * PROFILE.debris.gain;
      let n = s.connect(sg);
      if (c.createStereoPanner) { const pp = c.createStereoPanner(); pp.pan.value = pan; n = n.connect(pp); }
      n.connect(this.sfxBus); s.start(at + rnd(0.35, 0.85));
    }
    const k = P.shock ? P.shock * vol * g : 0;
    if (k > 0.3) {
      const now = c.currentTime, f = this.muffle.frequency, depth = Math.min(1, (k - 0.3) / 0.7);
      f.cancelScheduledValues(now); f.setValueAtTime(f.value, now);
      f.setValueAtTime(f.value, at); f.exponentialRampToValueAtTime(Math.max(380, 2600 * (1 - depth)), at + 0.03);
      f.exponentialRampToValueAtTime(20000, at + 0.6 + depth * 1.6);
      const dk = this.ambBus.gain; dk.cancelScheduledValues(now); dk.setValueAtTime(dk.value, at); dk.linearRampToValueAtTime(AMB * (1 - depth * 0.7), at + 0.05); dk.linearRampToValueAtTime(AMB, at + 1.5 + depth);
      if (this.onShock) setTimeout(() => this.onShock && this.onShock(Math.min(1, k)), Math.max(0, (at - now) * 1000));
    }
  }
  // an interface clip: not positioned, not ducked by pause
  blip(id, vol = 1, rate = 1, delay = 0) {
    const c = this.ctx;
    // the click of the very gesture that unlocked the context is scheduled although it is not running yet
    if (!c || this._muted || (c.state !== 'running' && performance.now() - this.unlockAt > 600)) return;
    const src = c.createBufferSource(); src.buffer = this.take(id); src.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = vol * ((PROFILE[id] || {}).gain ?? 1);
    src.connect(g).connect(this.uiBus); src.start(c.currentTime + delay);
  }
  // 'select' | 'order' | 'deny' | 'arty' | 'flag_won' | 'flag_lost' | 'win' | 'lose' | 'radio'
  ui(name) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime, sting = name === 'win' || name === 'lose' || name === 'flag_won' || name === 'flag_lost';
    if (now - (this.last['ui_' + name] ?? -99) < (sting ? 1.5 : 0.04)) return;   // the page and an event may both ask for it
    this.last['ui_' + name] = now;
    if (name === 'arty') { this.blip('ui_radio'); this.blip('ui_order', 1, 1, 0.22); } else if (UI[name]) this.blip(UI[name]);
  }
  // a squelch on the net: one of the player's teams in trouble (not more than one every 2.5 s)
  radio(rate) {
    const now = this.ctx.currentTime;
    if (now < this.netUntil || now - (this.last.radio ?? -99) < 2.5) return;
    this.last.radio = now; this.blip('ui_radio', 1, rate);
  }
  // the off-map battery answering a call: a few dull thumps from far off, a couple of seconds after it
  battery() {
    if (!this.live || this._muted) return;
    const c = this.ctx;
    for (let k = 0; k < 4; k++) {
      const src = c.createBufferSource(); src.buffer = this.take('tank_cannon'); src.playbackRate.value = rnd(0.55, 0.7);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320;
      const g = c.createGain(), sg = c.createGain(); g.gain.value = 0.5; sg.gain.value = 0.5;
      src.connect(f).connect(g).connect(this.sfxBus); g.connect(sg).connect(this.revIn);
      src.start(c.currentTime + (2.2 + k * rnd(0.5, 0.9)) / this.speed);
    }
  }
  // firing anywhere feeds the distant-battle bed, the far-off firing more than what is heard directly
  warm(k, x, y) { this.heat = Math.min(1.4, this.heat + k * (0.4 + 0.6 * Math.min(1, this.spatial(x, y).D / 400))); }
  // Rounds passing or striking near the ear, when the camera is down among them: the supersonic crack comes ahead
  // of the muzzle report, and now and then a round whines off something hard.
  cracks(e, id) {
    const L = this.listener;
    if (L.h > 45 || e.tx === undefined) return;
    const dx = e.tx - e.x, dy = e.ty - e.y, len = Math.hypot(dx, dy);
    if (len < 15) return;
    // the point of the round's path (and a little beyond its target) nearest the ear
    const t = clamp(((L.x - e.x) * dx + (L.y - e.y) * dy) / (len * len), 0.1, 1 + 12 / len);
    const px = e.x + dx * t, py = e.y + dy * t, miss = Math.hypot(px - L.x, py - L.y);
    const now = this.ctx.currentTime;
    if (miss > 35 || now - (this.last.crack ?? -99) < 0.12) return;
    this.last.crack = now;
    const n = id === 'hmg_burst' || id === 'mg_burst' ? 3 : id === 'sniper_shot' ? 1 : 1 + (Math.random() < 0.5 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const strike = t >= 0.98 && !e.hit && Math.random() < 0.3;
      this.play(strike ? 'ricochet' : 'bullet_crack', px + rnd(-3, 3), py + rnd(-3, 3), { vol: (0.6 + 0.6 * (1 - miss / 35)) * (id === 'sniper_shot' ? 1.3 : 1), rate: rnd(0.88, 1.15), delay: len * t / 850 / this.speed + k * rnd(0.07, 0.11) });
    }
  }

  // ------------------------------------------------ the sim's events
  // World events are positioned at e.x, e.y. Friendly radio calls use the interface bus.
  event(e, game) {
    if (!e || !this.ctx) return;
    const now = this.ctx.currentTime;
    switch (e.type) {
      case 'shot': {
        const id = e.w === 'heavy machine gun' ? 'hmg_burst' : e.w === 'sniper rifle' ? 'sniper_shot' : e.w === 'coaxial MG' || e.w === 'machine gun' ? 'mg_burst' : 'rifle_burst', n = e.n || 1;
        // the two sides' weapons sit a little apart in pitch, and no two bursts are quite alike
        const ak = game?.scenario === 'fob-wadi' && e.side === game.attacker && e.w === W.rifle.name;
        const rate = (ak ? 0.83 : e.side === this.player ? 1.03 : 0.95) * rnd(0.96, 1.04);
        this.play(id, e.x, e.y, { rate });
        // more rounds than the clip holds (3 for the rifle, 8 for the machine gun): the clip again on its heels
        const per = id === 'mg_burst' ? 8 : id === 'rifle_burst' ? 3 : 1e9;
        for (let k = 1; k < Math.min(3, Math.round(n / per)); k++) this.play(id, e.x, e.y, { rate, delay: k * (id === 'mg_burst' ? 0.75 : 0.3) });
        this.warm(0.004 * n, e.x, e.y); this.cracks(e, id);
        break;
      }
      case 'launch':
        this.play(e.w === 'tank gun' ? 'tank_cannon' : e.w === 'mortar' ? 'mortar_fire' : e.w === 'MK19 grenade launcher' ? 'mk19_fire' : 'rocket_launch',
          e.x, e.y, { rate: e.w === W.rpg.name ? rnd(1.12, 1.19) : rnd(0.95, 1.05) });
        this.warm(0.06, e.x, e.y);
        break;
      case 'explosion':
        // by blast radius: 5 m rocket, 8 m tank shell, 14 m artillery
        this.play(e.r <= 6 ? 'explosion_small' : e.r <= 10 ? 'explosion_medium' : 'explosion_large', e.x, e.y, {
          vol: clamp(0.7 + 0.15 * (e.power || 1.6), 0.8, 1.2), rate: e.w === W.rpg.name ? rnd(0.82, 0.89) : rnd(0.93, 1.07),
        });
        this.warm(0.05 + 0.006 * (e.r || 5), e.x, e.y);
        break;
      case 'incoming':
        // the whistle ends as the shell bursts, 1.4 s of game time from now
        this.play('shell_incoming', e.x, e.y, { fit: 1.4 / this.speed, rate: rnd(0.95, 1.05), bend: 0.3 });
        break;
      case 'flame': this.play('flame_burst', e.x, e.y, { rate: rnd(0.96, 1.04) }); break;
      case 'flare-up': {
        const hand = e.kind === 'flare';
        this.play('mk19_fire', e.x, e.y, { vol: hand ? 0.64 : 0.52, rate: hand ? 1.35 : 1.18 });
        this.play('flame_burst', e.x, e.y, { vol: hand ? 0.34 : 0.48, rate: hand ? 1.25 : 1.05, delay: 0.045 });
        break;
      }
      case 'breach': this.play('explosion_small', e.x, e.y, { vol: 0.52, rate: 1.25 }); break;
      case 'collapse':
        this.play('collapse', e.x, e.y, { vol: clamp(0.7 + (e.w || 10) * (e.h || 10) / 400, 0.8, 1.3), rate: rnd(0.9, 1.05) });
        this.play('debris', e.x, e.y, { vol: 0.8, rate: rnd(0.7, 0.9), delay: rnd(0.8, 1.4) });
        this.warm(0.2, e.x, e.y);
        break;
      case 'bdamage': this.play('debris', e.x, e.y, { vol: 1.1, rate: rnd(0.75, 0.95) }); break;
      case 'penetration': this.play('metal_clang', e.x, e.y, { vol: 1.1, rate: rnd(0.78, 0.86) }); break;
      case 'ricochet':    // a round that did not go through the tank
        this.play('metal_clang', e.x, e.y, { vol: 0.8, rate: rnd(1.12, 1.25) });
        this.play('ricochet', e.x, e.y, { vol: 1.1, rate: rnd(0.8, 0.95), delay: 0.03 });
        break;
      case 'tankdead':
        this.play('explosion_large', e.x, e.y, { vol: 1.15, rate: rnd(0.82, 0.9) });
        this.play('metal_clang', e.x, e.y, { vol: 1.1, rate: 0.7, delay: 0.04 });
        this.play('explosion_medium', e.x, e.y, { vol: 0.8, rate: rnd(1, 1.15), delay: rnd(0.5, 0.9) });   // the ammunition goes; the wreck then burns (frame)
        this.warm(0.5, e.x, e.y);
        break;
      case 'crush':       // a tank through a hedge, a wall or a tree: several a tick
        if (now - (this.last.crush ?? -99) < 0.3) break;
        this.last.crush = now; this.play('crunch', e.x, e.y, { rate: rnd(0.85, 1.15) });
        break;
      case 'flag': this.ui(e.side === this.player ? 'flag_won' : 'flag_lost'); break;
      case 'artycall': if (e.side === this.player) this.battery(); break;
      case 'state': if (e.side === this.player && (e.state === 'pinned' || e.state === 'broken')) this.radio(e.state === 'broken' ? 0.85 : 1); break;
      case 'wiped': if (e.side === this.player) this.radio(0.75); break;
      case 'underfire': if (e.side === this.player) this.battleVoice('v_under_fire', 26); break;
      case 'casualty': if (e.side === this.player) this.battleVoice(e.dead ? 'v_man_down' : 'v_wounded', 22); break;
      case 'spotted': if (e.side === this.player && e.kind === 'tank') this.voice('v_tank_spotted', 45); break;      // (not again within 45 s: a tank in and out of sight)
      case 'mortar': if (e.side === this.player) this.voice('v_' + e.what); break;
      case 'wadi-relief': if (game?.defender === this.player) this.voice('v_wadi_relief'); break;
      case 'end':
        if (e.winner !== null && !(game?.wadiObjective && e.winner === game.defender)) this.ui(e.winner === this.player ? 'win' : 'lose');
        break;
    }
  }

  // ------------------------------------------------ the radio net
  // The key goes down (a squelch), the line plays, and the key comes up. Radio lines wait their
  // turn on the net, and one that would wait more than a few seconds is dropped, stale; gap: seconds within which the
  // same line is not said again. While a line has no clip the browser's own speech says its words: a stand-in, as the
  // synthesised clips are. Not positioned, not paused.
  battleVoice(id, gap) {
    const now = this.ctx.currentTime;
    if (now - (this.last.battleVoice ?? -Infinity) >= 9 && this.voice(id, gap, 0.35)) this.last.battleVoice = now;
  }

  voice(id, gap = 0, maxWait = 4) {
    const c = this.ctx, text = VOICE[id];
    if (!c || this._muted || !text || c.state !== 'running') return;
    const now = c.currentTime, s = this.snd[id], b = s && s.bufs.length ? this.take(id) : null;
    const at = Math.max(now + 0.08, this.netUntil);
    if (at - now > maxWait || (gap && now - (this.last[id] ?? -99) < gap)) return;
    this.last[id] = now;
    const len = b ? b.duration : 0.25 + text.length * 0.065;
    this.blip('ui_radio', 0.7, 1.25, at - now);                                 // key down
    if (b) { const src = c.createBufferSource(), g = c.createGain(); src.buffer = b; g.gain.value = PROFILE.voice.gain; src.connect(g).connect(this.uiBus); src.start(at + 0.2); }
    else if (typeof speechSynthesis !== 'undefined') {
      setTimeout(() => { if (this._muted) return; const u = new SpeechSynthesisUtterance(text); u.volume = this.volume; u.rate = 1.05; u.pitch = 0.85; try { speechSynthesis.speak(u); } catch { } }, Math.max(0, (at + 0.2 - c.currentTime) * 1000));
    }
    this.blip('ui_radio', 0.5, 1.4, at - now + 0.2 + len + 0.08);              // key up
    this.netUntil = at + 0.2 + len + 0.6;
    return true;
  }

  // ------------------------------------------------ loops
  // a looping voice, made on first use; its level, pitch, pan and low-pass ease toward what is asked for
  loop(key, id, vol, o = {}) {
    const c = this.ctx;
    let L = this.loops[key];
    if (!L) {
      const s = this.snd[id];
      if (vol < 0.002 || (s && s.left > 0)) return null;   // not while its clip is still being decoded
      const b = this.take(id), src = c.createBufferSource(); src.buffer = b; src.loop = true;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.cut || 20000;
      const g = c.createGain(); g.gain.value = 0;
      const p = c.createStereoPanner ? c.createStereoPanner() : null;
      let n = src.connect(f).connect(g); if (p) n = n.connect(p);
      n.connect(o.bus || this.sfxBus);
      src.start(0, Math.random() * b.duration);
      L = this.loops[key] = { src, g, p, f };
    }
    const t = c.currentTime;
    L.g.gain.setTargetAtTime(vol * (PROFILE[id].gain ?? 1), t, 0.25);
    L.src.playbackRate.setTargetAtTime(o.rate || 1, t, 0.3);
    L.f.frequency.setTargetAtTime(o.cut || 20000, t, 0.3);
    if (L.p) L.p.pan.setTargetAtTime(o.pan || 0, t, 0.2);
    return L;
  }
  drop(key) {
    const L = this.loops[key], t = this.ctx.currentTime;
    if (!L) return;
    delete this.loops[key];
    L.g.gain.setTargetAtTime(0, t, 0.15);
    try { L.src.stop(t + 1); } catch { }
  }
  // Each frame. cam: {x, y, zoom} = the listener (zoom in device px per metre: 0.7 far .. 32 close); game: the sim,
  // or null on a menu; paused ducks the world; speed: game seconds per second (sound travels in game time).
  frame({ cam, game, viewSign = 1, paused = false, speed = 1, viewW, viewH } = {}) {
    if (cam) {
      const L = this.listener, vw = viewW || (typeof innerWidth === 'number' ? innerWidth * (globalThis.devicePixelRatio || 1) : 1600), vh = viewH || vw * 0.6;
      L.viewSign = viewSign; L.x = cam.x; L.y = cam.y; L.zoom = cam.zoom || 1; L.viewW = vw;
      L.h = clamp(0.22 * Math.min(vw, vh) / L.zoom, 10, 180); L.far = (L.h - 10) / 170;
    }
    this.speed = clamp(+speed || 1, 0.25, 8);
    if (!this.ctx) return;
    const now = this.ctx.currentTime, el = clamp(now - this.frameT, 0, 0.25);
    this.frameT = now;
    if (paused !== this.paused) { this.paused = paused; this.duck.gain.setTargetAtTime(paused ? 0.15 : 1, now, 0.12); }
    if (!paused) this.heat *= Math.exp(-el / 10);
    if ((this.loopT += el) < 0.1 || !this.live) return;
    this.loopT = 0;
    // the bed: wind and birds, quieter under fire; the distant battle swells with the firing of the last seconds
    const far = this.listener.far, heat = Math.min(1, this.heat), over = !!(game && game.over);
    this.loop('amb', 'ambience', (1 - 0.55 * heat) * (0.85 + 0.3 * far), { bus: this.ambBus });
    this.loop('battle', 'battle', over || !game ? 0 : heat * (0.7 + 0.5 * far), { bus: this.ambBus });
    // The engine pitch follows speed. Enemy engines are heard only after the vehicle is spotted.
    const want = {};
    for (const u of (game && game.units) || []) {
      const spec = VEHICLES[u.kind];
      if (!spec || !u.alive) continue;
      if (u.side !== this.player && typeof u.visT === 'number' && typeof game.t === 'number' && !(u.visT > game.t)) continue;
      const sp = this.spatial(u.x, u.y), k = clamp(Math.abs(u.speed || 0) / spec.road, 0, 1);
      const clip = 'engine_' + u.kind, technical = u.kind === 'technical';
      const source = technical ? 'engine_humvee' : clip;
      const recorded = u.kind === 'tank' || this.snd[source]?.bufs.length;
      const id = recorded ? source : 'engine_tank';
      const key = 'eng' + (u.uid ?? u.side + '-' + u.id) + ':' + clip + ':' + id;
      // If a dedicated recording is unavailable, isolate the diesel rumble in the existing ElevenLabs loop.
      const pitch = technical ? (recorded ? 1.19 : 1.42) : recorded ? 1 : u.kind === 'humvee' ? 1.26 : 0.91;
      const filter = recorded ? 900 + 15000 * k : 370 + (u.kind === 'apc' ? 1200 : 710) * k;
      want[key] = 1;
      this.loop(key, id, sp.g * (0.35 + 0.65 * k) * (u.kind === 'tank' ? 1 : 0.78),
        { rate: pitch * (0.78 + 0.5 * k), pan: sp.pan, cut: Math.min(cutoff(sp.D), filter) });
    }
    for (const key in this.loops) if (key.startsWith('eng') && !want[key]) this.drop(key);
    // Play the loudest nearby fire (synthesised).
    let fire = null;
    for (const f of (game && game.fires) || []) {
      if (game.t < f.start || game.t >= f.until) continue;
      const sp = this.spatial(f.x, f.y);
      sp.g *= f.kind === 'flame' ? clamp((f.until - game.t) / 4, 0, 1) : wreckFireIntensityAt(f, game.t);
      if (!fire || sp.g > fire.g) fire = sp;
    }
    this.loop('fire', 'fire', fire ? fire.g : 0, { pan: fire ? fire.pan : 0, cut: fire ? cutoff(fire.D) : 20000 });
  }
}
