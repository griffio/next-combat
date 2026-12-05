// The scripted commander: plays either role through the same order API the player and the LLM use, and only from what
// its side has spotted. It is the Recruit opponent, the stand-in whenever the LLM commander has no fresh plan, and both
// sides of the headless balance runs.
import { dist } from '../util.js';
import { MC } from './nav.js';
import { W, RULES, isVehicle } from './data.js';
import { placeMine } from './mines.js';
import { transportStopped } from './transport.js';
import { WadiScript } from './wadi-script.js';
import { WadiDefence } from './wadi-defence.js';

const INF = (u) => u.kind === 'rifle' || u.kind === 'commando';

export class ScriptedCommander {
  constructor(g, side) {
    this.g = g; this.side = side; this.role = g.sides[side].role;
    this.wadi = g.wave ? (side === g.attacker ? new WadiScript(this) : new WadiDefence(this)) : null;
    this.acc = 4; this.jobs = new Map(); this.scouts = new Map();
    this.seq = g.flags.map(f => f.id);
    if (g.seed % 2 === 0) this.seq.reverse();      // the attacker's order of objectives
    this.obj = null; this.phase = 'stage'; this.phaseT = 0; this.shellI = 0; this.shellT = -99; this.smoked = new Map(); this.baseId = null;
    if (g.control) this.crossingReady = new Map();
    else if (!g.marineForce && this.role === 'defend' && !g.started && g.tickN === 0) {
      if (g.church) {
        for (const id of ['R2', 'R3']) this.discipline(this.u(id), 'hold');
      } else this.prepareDefence();
    }
  }
  u(id) { const u = this.g.unit(this.side, id); return u && u.alive && u.carrierUid == null && u.state !== 'broken' ? u : null; }
  // the side's units of a kind that can take orders, in the order they were raised (R1, R2, ...). The force is whatever
  // was picked in the lobby, so nothing here may count on a particular unit being there.
  of(kind) { return this.g.units.filter(u => u.side === this.side && u.alive && u.carrierUid == null && u.state !== 'broken' && (kind === 'inf' ? INF(u) : u.kind === kind)); }
  lm(name) { return this.g.map.landmarks.find(l => l.name === name); }
  flag(id) { return this.g.flags.find(f => f.id === id); }
  // An order is given once: the same job is not re-issued while it stands. It stands only while the unit's order is
  // still the one given here: a rout, a rally or another commander's order replaces it, and then it is given again.
  give(id, type, x, y, extra = {}) {
    const u = this.u(id); if (!u) return false;
    const key = `${type}:${Math.round(x / 6)}:${Math.round(y / 6)}:${extra.ambush ? 1 : 0}:${extra.fx == null ? '' : Math.round(extra.fx / 6)}:${extra.fy == null ? '' : Math.round(extra.fy / 6)}`;
    const job = this.jobs.get(id);
    if (job && job.key === key && job.order === u.order && (!extra.ambush || u.fireMode === 'ambush') && !(type === 'fire' && u.order.type !== 'fire')) return true;
    const r = this.g.order(this.side, id, { type, x, y, ...extra });
    if (r.ok) this.jobs.set(id, { key, order: u.order }); else this.jobs.delete(id);
    return r.ok;
  }
  // Only deploy untouched starting units, before the clock runs. Custom placements and fire discipline stand.
  prepareDefence() {
    const g = this.g, original = u => {
      const group = INF(u) ? 'inf' : u.kind, siblings = g.units.filter(o => o.side === this.side && (INF(u) ? INF(o) : o.kind === u.kind));
      const expected = g.map.spawns.defend[group][siblings.indexOf(u)];
      return u.fireMode === 'ambush' && expected && dist(u.home.x, u.home.y, ...expected) < 0.1;
    };
    // Keep the three objective garrisons and first launcher; a second launcher guards the western flank.
    const launchers = this.of('rocket'), west = g.map.positions.find(p => p.name === 'West foxholes');
    if (west && launchers[1] && original(launchers[1])) g.deploy(this.side, launchers[1].id, west.x, west.y);
    for (const u of this.of('inf').slice(g.flags.length)) if (original(u)) {
      const works = g.map.positions.filter(p => p.kind === 'trench').sort((a, b) => dist(u.x, u.y, a.x, a.y) - dist(u.x, u.y, b.x, b.y));
      for (const p of works) if (g.deploy(this.side, u.id, p.x, p.y).ok) break;
    }
    if (!g.mines.length) for (const [kind, x, y] of g.map.minePlan) placeMine(g, this.side, kind, x, y);
  }
  discipline(u, mode) { if (u.fireMode !== mode) this.g.setFireMode(this.side, u.id, mode); }

  // Walk the long approach silently, crawl the final 25 m, then observe and shoot from the chosen cover.
  scoutTo(u, x, y, face) {
    const g = this.g, key = `${this.obj}:${Math.round(x)}:${Math.round(y)}`;
    let job = this.scouts.get(u.id);
    if (!job || job.key !== key || (job.phase === 'observe' && dist(u.x, u.y, x, y) > 35)) {
      const d = dist(u.x, u.y, x, y), k = Math.min(RULES.scoutCrawl, d) / Math.max(1, d);
      const stage = g.nav.nearestPassable(MC.INF, x + (u.x - x) * k, y + (u.y - y) * k);
      job = { key, phase: d > RULES.scoutCrawl + 10 ? 'advance' : 'infiltrate', stage: stage || [x, y] };
      this.scouts.set(u.id, job);
    }
    if (u.suppAvg > 20 || g.t - u.hitAt < 5) {
      this.give(u.id, 'defend', u.x, u.y, face); this.discipline(u, 'free'); return;
    }
    if (job.phase === 'advance' && dist(u.x, u.y, ...job.stage) <= 12 && !u.path) job.phase = 'infiltrate';
    if (job.phase === 'infiltrate' && dist(u.x, u.y, x, y) <= 8 && !u.path) job.phase = 'observe';
    if (job.phase === 'advance') { this.discipline(u, 'hold'); this.give(u.id, 'move', ...job.stage); }
    else if (job.phase === 'infiltrate') { this.discipline(u, 'hold'); this.give(u.id, 'sneak', x, y); }
    else { this.give(u.id, 'defend', x, y, face); this.discipline(u, 'free'); }
  }

  tick(dt) {
    if (this.wadi) return this.wadi.tick();
    if (this.g.over || this.g.marineForce || (this.acc += dt) < 5) return;
    this.acc = 0;
    if (!this.g.units.length) return;
    if (this.g.control) return this.contestCrossings();
    this.checkFire();
    if (this.role === 'attack') this.attack();
    else if (this.g.scenario === 'farm-specialists') return;
    else if (this.g.church) this.defendChurch();
    else this.defend();
    this.supportWheels();
  }
  contestCrossings() {
    const { g, side } = this;
    const vehicleStage = g.map.transportStage?.[side];
    if (vehicleStage) this.stageTransport(vehicleStage);
    const facing = g.map.spawns[this.role].face;
    const back = [-16 * Math.cos(facing) - 13 * Math.sin(facing), -16 * Math.sin(facing) + 13 * Math.cos(facing)];
    for (const u of this.of('inf')) {
      const reserve = u.id === 'R4' || u.kind === 'commando';
      const flank = g.map.flank?.[side] ?? (u.home.x < 500 ? 0 : 2);
      const index = u.kind === 'commando' ? flank : u.id === 'R4' ? 1 : Number(u.id.slice(1)) - 1;
      const flag = g.flags[index], [sx, sy] = flag.staging[side];
      const x = sx + (reserve ? back[0] : 0);
      const y = sy + (reserve ? back[1] : 0);
      const face = { fx: flag.x, fy: flag.y };
      const atStage = dist(u.x, u.y, x, y) < 12 && !u.path;
      if (!this.crossingReady.has(u.id)) {
        if (!atStage) {
          this.discipline(u, 'hold');
          this.give(u.id, 'move', x, y);
          continue;
        }
        this.crossingReady.set(u.id, g.t + (reserve ? 15 : 7));
      }
      const lead = vehicleStage && u.id === 'R4' ? this.u('R2') : null;
      const ready = Math.max(this.crossingReady.get(u.id), lead ? this.crossingReady.get(lead.id) ?? Infinity : 0);
      if (g.t < ready) {
        this.give(u.id, 'defend', x, y, { ...face, ambush: true });
        continue;
      }
      if (u.suppAvg > 38 && !u.pinned && !atStage && dist(u.x, u.y, x, y) > 25) {
        this.smokeAhead(u, x, y);
        this.give(u.id, 'move', x, y);
      } else if (flag.owner === side && flag.capBy < 0) {
        const [fx, fy] = flag.staging[1 - side];
        this.give(u.id, 'defend', flag.x + (reserve ? 14 : 0), flag.y, { fx, fy, ambush: true });
      } else {
        this.discipline(u, 'free');
        this.smokeAhead(u, flag.x, flag.y);
        this.give(u.id, 'move', flag.x + (reserve ? 10 : 0), flag.y);
      }
    }
  }
  stageTransport(stage) {
    const { g, side } = this;
    const carrier = this.of('apc')[0];
    if (!carrier) return;
    if (carrier.passengerUid == null && g.t < 2 && this.u('R4')) {
      g.order(side, carrier.id, { type: 'load', squad: 'R4' });
    }
    if (carrier.passengerUid == null) return;
    if (carrier.immob || (transportStopped(carrier) && dist(carrier.x, carrier.y, ...stage) < 10)) {
      if (transportStopped(carrier)) g.order(side, carrier.id, { type: 'unload' });
    } else if (!this.give(carrier.id, 'move', ...stage) && transportStopped(carrier)) {
      g.order(side, carrier.id, { type: 'unload' });
    }
  }
  supportWheels() {
    const g = this.g, me = this.side, wheels = g.vehicles.filter(u => u.side === me && u.alive && u.kind !== 'tank');
    if (!wheels.length) return;
    const flag = this.flag(this.obj), stage = flag?.tank;
    const contacts = g.contacts(me).filter(c => c.age === 0 && c.kind !== 'tank');
    for (const u of wheels) {
      if (u.kind === 'apc') {
        if (this.role !== 'attack' || !stage) continue;
        if (u.passengerUid == null && g.t < 20 && transportStopped(u) && !u.immob) {
          for (const squad of this.of('rifle')) if (g.order(me, u.id, { type: 'load', squad: squad.id }).ok) break;
        }
        if (u.passengerUid == null) continue;
        const p = g.nav.nearestPassable(MC.WHEEL, ...stage);
        if (!p || u.immob || (!u.path && dist(u.x, u.y, ...p) < 12)) {
          if (transportStopped(u)) g.order(me, u.id, { type: 'unload' });
        } else this.give(u.id, 'move', ...p);
      } else if (u.he > 0 && !u.volley) {
        const target = contacts.find(c => dist(u.x, u.y, c.x, c.y) <= W.mk19.range
          && !g.units.some(o => o.side === me && o.alive && dist(o.x, o.y, c.x, c.y) < 25)
          && g.plan(me, u.id, { type: 'fire', x: c.x, y: c.y }).ok);
        if (target) this.give(u.id, 'fire', target.x, target.y);
        else if (stage && !u.immob) {
          const p = g.nav.nearestPassable(MC.WHEEL, stage[0] + 20, stage[1] + 12);
          if (p) this.give(u.id, 'move', ...p);
        }
      }
    }
  }
  defendChurch() {
    const { church, churchHoldUntil } = this.g;
    if (churchHoldUntil === null) {
      const garrison = this.u('R1');
      if (!garrison || church.capBy !== 1 - this.side) return;
      this.discipline(garrison, 'free');
      this.give(garrison.id, 'move', church.x, church.y);
      return;
    }
    for (const [id, offset, post] of [['R1', 0], ['R2', -8], ['R3', 8], ['S1', -14, 'A'], ['S2', 14, 'C']]) {
      const u = this.u(id);
      if (!u || (post && !this.jobs.has(id) && this.flag(post).owner !== this.side)) continue;
      const x = church.x + offset;
      this.discipline(u, 'free');
      this.smokeAhead(u, x, church.y);
      const order = dist(u.x, u.y, x, church.y) > 65 ? 'rush' : 'move';
      this.give(id, order, x, church.y);
    }
  }
  // the formation a team should be in for what it is doing (it keeps its order)
  form(u, f) { if (u && u.form !== f) this.g.setFormation(this.side, u.id, f); }
  // a mortar stops shelling a place our own men have since walked into
  checkFire() {
    const g = this.g;
    for (const u of this.of('mortar')) {
      const ms = u.mission;
      if (ms && ms.kind === 'he' && g.units.some(o => o.side === this.side && o !== u && o.alive && dist(o.x, o.y, ms.x, ms.y) < 45 + ms.sigma)) { g.order(this.side, u.id, { type: 'hold' }); this.jobs.delete(u.id); }
    }
  }
  // an assault team under fire puts smoke between itself and where it is going, and goes on through it
  smokeAhead(u, tx, ty) {
    const g = this.g, d = dist(u.x, u.y, tx, ty);
    if (u.smokes <= 0 || g.t - (this.smoked.get(u.id) || -99) < 40 || d < 45 || d > 220 || !(u.suppAvg > 10 || g.t - u.hitAt < 6)) return;
    const k = Math.min(1, 30 / d);
    if (g.throwSmoke(this.side, u.id, u.x + (tx - u.x) * k, u.y + (ty - u.y) * k).ok) this.smoked.set(u.id, g.t);
  }
  // a mortar with nothing better to do: the best group of infantry in reach that is clear of our own men, and that
  // another of our mortars is not already on
  mortarAt(u, cs) {
    const g = this.g;
    if (!u || u.mission || u.path || u.he <= 0 || g.t < 30) return false;
    const taken = g.units.filter(o => o.side === this.side && o !== u && o.alive && o.mission).map(o => o.mission);
    let best = null, bs = 1.5;
    for (const c of cs) {
      if (c.age > 20 || isVehicle(c.kind)) continue;
      const d = dist(u.x, u.y, c.x, c.y);
      if (d < W.mortar.min + 10 || d > W.mortar.range || taken.some(m => dist(m.x, m.y, c.x, c.y) < 40)) continue;
      if (g.units.some(o => o.side === this.side && o.alive && dist(o.x, o.y, c.x, c.y) < 100)) continue;      // its first rounds fall wide
      let n = 0; for (const o of cs) if (!isVehicle(o.kind) && o.age <= 20 && dist(c.x, c.y, o.x, o.y) < 30) n += Math.max(1, o.men);
      n *= (c.moving ? 0.4 : 1) * (c.age === 0 ? 1.3 : 1);      // they will have moved on; better a target someone is watching
      if (n > bs) { bs = n; best = c; }
    }
    return best ? g.order(this.side, u.id, { type: 'fire', x: best.x, y: best.y }).ok : false;
  }
  // shell the largest group of enemy infantry seen lately that is standing still and well clear of our own men
  shellContacts(cs, minMen) {
    const g = this.g, s = g.sides[this.side];
    if (s.arty.left <= 0 || g.t < s.arty.readyAt || g.t < 45) return false;
    let best = null, bs = minMen - 0.01;
    for (const c of cs) {
      if (c.age > 25 || isVehicle(c.kind)) continue;
      let n = 0; for (const o of cs) if (!isVehicle(o.kind) && o.age <= 25 && dist(c.x, c.y, o.x, o.y) < 45) n += Math.max(1, o.men);
      if (c.moving) n *= 0.5;
      if (g.units.some(u => u.side === this.side && u.alive && dist(u.x, u.y, c.x, c.y) < 110)) continue;
      if (n > bs) { bs = n; best = c; }
    }
    return best ? g.callArtillery(this.side, best.x, best.y).ok : false;
  }

  // ---- defence: a team in each flag, snipers and launchers (in ambush) where they started, on the ways in, and the
  // rest of the infantry and the tank for the place in most danger
  defend() {
    const g = this.g, me = this.side, cs = g.contacts(me), south = { fx: 500, fy: 900 };
    // each flag is held by the team that started on it; when that team is gone, by the nearest one to spare
    const spare = this.of('inf'), raised = g.units.filter(u => u.side === me && INF(u)), posts = g.flags.map((f, i) => [f, spare.includes(raised[i]) ? raised[i] : null]);
    for (const [, u] of posts) if (u) spare.splice(spare.indexOf(u), 1);
    for (const p of posts) if (!p[1] && spare.length) { spare.sort((a, b) => dist(a.x, a.y, p[0].x, p[0].y) - dist(b.x, b.y, p[0].x, p[0].y)); p[1] = spare.shift(); }
    for (const [f, u] of posts) if (u) { if (f.owner === me && f.capBy < 0) { this.discipline(u, 'ambush'); this.give(u.id, 'defend', f.def[0][0], f.def[0][1], south); } else { this.discipline(u, 'free'); this.give(u.id, 'move', f.x, f.y); } }
    for (const u of this.of('sniper')) this.give(u.id, 'defend', u.home.x, u.home.y, { ...south, ambush: true });
    for (const u of this.of('rocket')) this.give(u.id, 'defend', u.home.x, u.home.y, { ...south, ambush: true });
    for (const u of this.of('mg')) this.give(u.id, 'defend', u.home.x, u.home.y, { ambush: true });
    // the place in most danger: enemy seen near it, or it is lost or being taken
    const danger = g.flags.map(f => ({ f, n: cs.reduce((s, c) => s + (c.age < 30 && dist(c.x, c.y, f.x, f.y) < 150 ? (isVehicle(c.kind) ? 3 : Math.max(1, c.men)) : 0), 0) + (f.owner !== me ? 6 : 0) + (f.capBy === 1 - me ? 4 : 0) })).sort((a, b) => b.n - a.n)[0];
    if (danger.n >= 3) {
      const f = danger.f, lost = f.owner !== me || f.capBy === 1 - me;
      spare.forEach((u, i) => { const d = f.def[1 + i % (f.def.length - 1)]; if (lost) { this.discipline(u, 'free'); this.give(u.id, 'move', f.x, f.y); } else this.give(u.id, 'defend', d[0], d[1], south); });
      const p = g.nav.nearestPassable(MC.TRACK, f.dtank[0], f.dtank[1]);
      if (p) for (const tk of this.of('tank')) this.give(tk.id, 'move', p[0], p[1]);
    } else for (const u of spare) this.give(u.id, 'defend', u.home.x, u.home.y, { ...south, ambush: true });
    this.shellContacts(cs, 3);
    for (const u of this.of('mortar')) this.mortarAt(u, cs);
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
    const free = this.of('inf');
    for (const h of flags.filter(x => x.owner === me)) {       // the nearest team keeps each flag already taken
      if (!free.length) break;
      free.sort((a, b) => dist(a.x, a.y, h.x, h.y) - dist(b.x, b.y, h.x, h.y));
      const k = free.shift(); this.give(k.id, 'defend', h.def[0][0], h.def[0][1], { ...north, ambush: true });
    }
    free.sort((a, b) => a.uid - b.uid);      // a steady order, so each team keeps its job from one look to the next
    const over = this.lm(f.over[0]), stage = this.lm(f.stage[0]);
    // the base of fire is a rifle squad for choice (seven rifles), and the same one while it lasts
    let base = null;
    if (free.length >= 3) { const i = Math.max(0, free.findIndex(u => u.id === this.baseId)), j = free[i].id === this.baseId ? i : Math.max(0, free.findIndex(u => u.kind === 'rifle')); base = free.splice(j, 1)[0]; this.baseId = base.id; }
    const assault = free;
    for (const u of assault) this.discipline(u, 'free');
    if (base) this.discipline(base, 'free');
    for (const u of this.of('rocket')) this.discipline(u, 'free');
    this.of('sniper').forEach((u, i) => this.scoutTo(u, over.x - 10 - i * 16, over.y + 4 + (i % 2) * 8, at));
    // formations: the base of fire abreast on its overlook, so every rifle bears; the assault in file up its covered
    // route to the forming-up place, then in a wedge to go in
    if (base) this.form(base, dist(base.x, base.y, over.x, over.y) < 45 ? 'line' : 'file');
    for (const u of assault) this.form(u, this.phase === 'stage' && dist(u.x, u.y, stage.x, stage.y) > 60 ? 'file' : 'wedge');
    if (base) {
      if (dist(base.x, base.y, over.x, over.y) < 30 && !base.moving && this.phase !== 'stage') { const d = f.def[this.shellI % f.def.length]; this.give(base.id, 'fire', d[0], d[1]); }
      else this.give(base.id, 'defend', over.x, over.y, at);
    }
    const near = assault.reduce((m, u) => Math.min(m, dist(u.x, u.y, f.x, f.y)), 1e9);
    // armour and launchers
    const tk = g.units.find(u => u.side === me && u.kind === 'tank' && u.alive), rockets = this.of('rocket');
    const flank = (i) => (i % 2 ? 1 : -1) * (1 + (i >> 1));      // launchers either side of the tank: -1, 1, -2, 2
    if (tk) {
      const p = g.nav.nearestPassable(MC.TRACK, f.tank[0], f.tank[1]) || f.tank;
      if (dist(tk.x, tk.y, p[0], p[1]) > 18 && !tk.immob) this.give(tk.id, 'move', p[0], p[1]);
      else if (near > 75) {
        if (t - this.shellT > 46) { this.shellT = t; this.shellI++; }
        const standing = f.def.filter(d => g.buildingNear(d[0], d[1], 0)), d = (standing.length ? standing : f.def)[this.shellI % (standing.length || f.def.length)];
        this.give(tk.id, 'fire', d[0], d[1]);
      } else this.give(tk.id, 'hold', tk.x, tk.y);
      rockets.forEach((u, i) => this.give(u.id, 'defend', p[0] + 28 * flank(i), p[1] + 12, at));
    } else rockets.forEach((u, i) => this.give(u.id, 'defend', stage.x + 20 * flank(i), stage.y + 10, at));
    // the mortar: up to dead ground in reach of the objective; smoke as the assault goes in, HE for infantry it is
    // shown in the open (rounds dropped blind on the objective's buildings fell among our own assault as often as not)
    this.of('mortar').forEach((mo, i) => {
      if (mo.mission) return;
      const mx = f.mortar[0] + i * 18, my = f.mortar[1];
      if (dist(mo.x, mo.y, mx, my) > 25) this.give(mo.id, 'move', mx, my);
      else if (!mo.path) {
        if (this.phase === 'assault' && mo.smk > 0 && this.mSmoke !== f.id) {
          const k = 30 / Math.max(30, dist(f.x, f.y, stage.x, stage.y));      // just our side of the flag, to blind what holds it
          if (g.throwSmoke(me, mo.id, f.x + (stage.x - f.x) * k, f.y + (stage.y - f.y) * k).ok) this.mSmoke = f.id;
        } else this.mortarAt(mo, cs);
      }
    });
    // the assault
    if (this.phase === 'stage') {
      const n = assault.length, cols = Math.min(n, 6);      // a line of up to six, the rest in a second line behind
      assault.forEach((u, i) => this.give(u.id, 'move', stage.x + (i % cols - (cols - 1) / 2) * 16, stage.y + 6 + Math.floor(i / cols) * 16));
      const ready = n && assault.every(u => dist(u.x, u.y, stage.x, stage.y) < (n > 5 ? 64 : 50) && !u.path);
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
