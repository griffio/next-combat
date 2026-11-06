// The scripted commander: plays either role through the same order API the player and the LLM use, and only from what
// its side has spotted. It is the Recruit opponent, the stand-in whenever the LLM commander has no fresh plan, and both
// sides of the headless balance runs.
import { dist } from '../util.js';
import { MC } from './nav.js';
import { W } from './data.js';

const RIFLES = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'];

export class ScriptedCommander {
  constructor(g, side) {
    this.g = g; this.side = side; this.role = g.sides[side].role;
    this.acc = 4; this.jobs = new Map();
    this.seq = g.seed % 2 ? ['A', 'B', 'C'] : ['C', 'B', 'A'];      // the attacker's order of objectives
    this.obj = null; this.phase = 'stage'; this.phaseT = 0; this.shellI = 0; this.shellT = -99; this.smoked = new Map();
  }
  u(id) { const u = this.g.unit(this.side, id); return u && u.alive && u.state !== 'broken' ? u : null; }
  lm(name) { return this.g.map.landmarks.find(l => l.name === name); }
  flag(id) { return this.g.flags.find(f => f.id === id); }
  // An order is given once: the same job is not re-issued while it stands. It stands only while the unit's order is
  // still the one given here: a rout, a rally or another commander's order replaces it, and then it is given again.
  give(id, type, x, y, extra = {}) {
    const u = this.u(id); if (!u) return false;
    const key = `${type}:${Math.round(x / 6)}:${Math.round(y / 6)}:${extra.ambush ? 1 : 0}`;
    const job = this.jobs.get(id);
    if (job && job.key === key && job.order === u.order && !(type === 'fire' && u.order.type !== 'fire')) return true;
    const r = this.g.order(this.side, id, { type, x, y, ...extra });
    if (r.ok) this.jobs.set(id, { key, order: u.order }); else this.jobs.delete(id);
    return r.ok;
  }
  tick(dt) {
    if (this.g.over || (this.acc += dt) < 5) return;
    this.acc = 0;
    if (this.role === 'attack') this.attack(); else this.defend();
  }
  // an assault team under fire puts smoke between itself and where it is going, and goes on through it
  smokeAhead(u, tx, ty) {
    const g = this.g, d = dist(u.x, u.y, tx, ty);
    if (u.smokes <= 0 || g.t - (this.smoked.get(u.id) || -99) < 40 || d < 45 || d > 220 || !(u.suppAvg > 10 || g.t - u.hitAt < 6)) return;
    const k = Math.min(1, 30 / d);
    if (g.throwSmoke(this.side, u.id, u.x + (tx - u.x) * k, u.y + (ty - u.y) * k).ok) this.smoked.set(u.id, g.t);
  }
  // the mortar, when it has nothing better to do: the best group of infantry in reach that is clear of our own men
  mortarAt(cs) {
    const g = this.g, u = this.u('M1');
    if (!u || u.mission || u.path || u.he <= 0 || g.t < 30) return false;
    let best = null, bs = 1.5;
    for (const c of cs) {
      if (c.age > 20 || c.kind === 'tank') continue;
      const d = dist(u.x, u.y, c.x, c.y);
      if (d < W.mortar.min + 10 || d > W.mortar.range) continue;
      if (g.units.some(o => o.side === this.side && o.alive && dist(o.x, o.y, c.x, c.y) < 100)) continue;      // its first rounds fall wide
      let n = 0; for (const o of cs) if (o.kind !== 'tank' && o.age <= 20 && dist(c.x, c.y, o.x, o.y) < 30) n += Math.max(1, o.men);
      n *= (c.moving ? 0.4 : 1) * (c.age === 0 ? 1.3 : 1);      // they will have moved on; better a target someone is watching
      if (n > bs) { bs = n; best = c; }
    }
    return best ? g.order(this.side, 'M1', { type: 'fire', x: best.x, y: best.y }).ok : false;
  }
  // shell the largest group of enemy infantry seen lately that is standing still and well clear of our own men
  shellContacts(cs, minMen) {
    const g = this.g, s = g.sides[this.side];
    if (s.arty.left <= 0 || g.t < s.arty.readyAt || g.t < 45) return false;
    let best = null, bs = minMen - 0.01;
    for (const c of cs) {
      if (c.age > 25 || c.kind === 'tank') continue;
      let n = 0; for (const o of cs) if (o.kind !== 'tank' && o.age <= 25 && dist(c.x, c.y, o.x, o.y) < 45) n += Math.max(1, o.men);
      if (c.moving) n *= 0.5;
      if (g.units.some(u => u.side === this.side && u.alive && dist(u.x, u.y, c.x, c.y) < 110)) continue;
      if (n > bs) { bs = n; best = c; }
    }
    return best ? g.callArtillery(this.side, best.x, best.y).ok : false;
  }

  // ---- defence: a team in each flag, launchers in ambush on the ways in, a reserve and the tank for the worst place
  defend() {
    const g = this.g, me = this.side, cs = g.contacts(me), south = { fx: 500, fy: 900 };
    const post = { R1: 'A', R2: 'B', R3: 'C' };
    for (const [id, fid] of Object.entries(post)) {
      const f = this.flag(fid);
      if (f.owner === me && f.capBy < 0) this.give(id, 'defend', f.def[0][0], f.def[0][1], south); else this.give(id, 'move', f.x, f.y);
    }
    const sp = g.map.spawns.defend;
    this.give('S1', 'defend', sp.S1[0], sp.S1[1], south);
    this.give('K1', 'defend', sp.K1[0], sp.K1[1], { ...south, ambush: true });
    this.give('K2', 'defend', sp.K2[0], sp.K2[1], { ...south, ambush: true });
    // the place in most danger: enemy seen near it, or it is lost or being taken
    const danger = g.flags.map(f => ({ f, n: cs.reduce((s, c) => s + (c.age < 30 && dist(c.x, c.y, f.x, f.y) < 150 ? (c.kind === 'tank' ? 3 : Math.max(1, c.men)) : 0), 0) + (f.owner !== me ? 6 : 0) + (f.capBy === 1 - me ? 4 : 0) })).sort((a, b) => b.n - a.n)[0];
    if (danger.n >= 3) {
      const f = danger.f, lost = f.owner !== me || f.capBy === 1 - me;
      if (lost) this.give('R4', 'move', f.x, f.y); else this.give('R4', 'defend', f.def[1][0], f.def[1][1], south);
      const p = g.nav.nearestPassable(MC.TRACK, f.dtank[0], f.dtank[1]);
      if (p) this.give('T1', 'move', p[0], p[1]);
    }
    this.shellContacts(cs, 3);
    this.mortarAt(cs);
  }

  // ---- attack: one objective at a time. A base of fire and the sniper on ground that overlooks it, the tank and the
  // launchers standing off, the rest forming up under cover, a fire mission on the objective, then in.
  attack() {
    const g = this.g, me = this.side, cs = g.contacts(me), t = g.t;
    const flags = this.seq.map(id => this.flag(id)), todo = flags.filter(f => f.owner !== me);
    if (!todo.length) return;
    const f = todo[0];
    if (this.obj !== f.id) { this.obj = f.id; this.phase = 'stage'; this.phaseT = t; this.shellI = 0; }
    const north = { fx: 500, fy: 200 }, at = { fx: f.x, fy: f.y };
    let free = RIFLES.map(id => this.u(id)).filter(Boolean);
    for (const h of flags.filter(x => x.owner === me)) {       // the nearest team keeps each flag already taken
      if (!free.length) break;
      free.sort((a, b) => dist(a.x, a.y, h.x, h.y) - dist(b.x, b.y, h.x, h.y));
      const k = free.shift(); this.give(k.id, 'defend', h.def[0][0], h.def[0][1], north);
    }
    const over = this.lm(f.over[0]), stage = this.lm(f.stage[0]);
    const base = free.length >= 3 ? free.shift() : null, assault = free;
    this.give('S1', 'defend', over.x - 10, over.y + 4, at);
    if (base) {
      if (dist(base.x, base.y, over.x, over.y) < 30 && !base.moving && this.phase !== 'stage') { const d = f.def[this.shellI % f.def.length]; this.give(base.id, 'fire', d[0], d[1]); }
      else this.give(base.id, 'defend', over.x, over.y, at);
    }
    const near = assault.reduce((m, u) => Math.min(m, dist(u.x, u.y, f.x, f.y)), 1e9);
    // armour and launchers
    const tk = g.unit(me, 'T1');
    if (tk && tk.alive) {
      const p = g.nav.nearestPassable(MC.TRACK, f.tank[0], f.tank[1]) || f.tank;
      if (dist(tk.x, tk.y, p[0], p[1]) > 18 && !tk.immob) this.give('T1', 'move', p[0], p[1]);
      else if (near > 75) {
        if (t - this.shellT > 46) { this.shellT = t; this.shellI++; }
        const standing = f.def.filter(d => g.buildingNear(d[0], d[1], 0)), d = (standing.length ? standing : f.def)[this.shellI % (standing.length || f.def.length)];
        this.give('T1', 'fire', d[0], d[1]);
      } else this.give('T1', 'hold', tk.x, tk.y);
      this.give('K1', 'defend', p[0] - 28, p[1] + 12, at); this.give('K2', 'defend', p[0] + 28, p[1] + 12, at);
    } else { this.give('K1', 'defend', stage.x - 20, stage.y + 10, at); this.give('K2', 'defend', stage.x + 20, stage.y + 10, at); }
    // the mortar: up to dead ground in reach of the objective; smoke as the assault goes in, HE for infantry it is
    // shown in the open (rounds dropped blind on the objective's buildings fell among our own assault as often as not)
    const mo = this.u('M1');
    if (mo && !mo.mission) {
      if (dist(mo.x, mo.y, f.mortar[0], f.mortar[1]) > 25) this.give('M1', 'move', f.mortar[0], f.mortar[1]);
      else if (!mo.path) {
        if (this.phase === 'assault' && mo.smk > 0 && this.mSmoke !== f.id) {
          const k = 30 / Math.max(30, dist(f.x, f.y, stage.x, stage.y));      // just our side of the flag, to blind what holds it
          if (g.throwSmoke(me, 'M1', f.x + (stage.x - f.x) * k, f.y + (stage.y - f.y) * k).ok) this.mSmoke = f.id;
        } else this.mortarAt(cs);
      }
    }
    // the assault
    if (this.phase === 'stage') {
      assault.forEach((u, i) => this.give(u.id, 'move', stage.x + (i - (assault.length - 1) / 2) * 16, stage.y + 6));
      const ready = assault.length && assault.every(u => dist(u.x, u.y, stage.x, stage.y) < 50 && !u.path);
      if (ready || t - this.phaseT > 260) { this.phase = 'prep'; this.phaseT = t; this.called = g.callArtillery(me, f.x, f.y).ok; }
    } else if (this.phase === 'prep') {
      // in once the shells have stopped falling on it
      if (t - this.phaseT > 2 && !g.missions.some(m => m.side === me && dist(m.x, m.y, f.x, f.y) < 100)) { this.phase = 'assault'; this.phaseT = t; }
    } else {
      assault.forEach((u, i) => { const d = i === 0 ? [f.x, f.y] : f.def[(i - 1) % f.def.length]; this.give(u.id, 'move', d[0], d[1]); this.smokeAhead(u, d[0], d[1]); });
      if (t - this.phaseT > 300 || !assault.length) { this.phase = 'stage'; this.phaseT = t; for (const u of assault) this.jobs.delete(u.id); }
    }
    if (this.phase !== 'prep' && g.sides[me].arty.left > todo.length) this.shellContacts(cs, 4);
  }
}
