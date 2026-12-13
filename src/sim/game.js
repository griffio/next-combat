// The simulation. No browser or GPU imports: it runs headless in Node (tools/sim-test.mjs) and in the page alike.
// One Game is one match, stepped at a fixed 20 Hz from a seeded RNG.
// Orders come in through order() and callArtillery() from the player, the scripted commander or the LLM commander.
import { makeRng, clamp, dist, lerp, smoothstep } from '../util.js';
import { TacticalRoutes } from './routing.js';
import { manObserver } from './sight.js';
import { ambushWaiting, FIRE_MODES, supportsFireControl } from './fire-control.js';
import { firingPositionTargets, firingPositionQuality } from './firing-position.js';
import { F } from '../world/terrain.js';
import { Nav, MC, vehicleNavClass } from './nav.js';
import { UNITS, VEHICLES, isVehicle, contactLabel, DEFAULT_FORCE, checkMarineForce, forceUnits, FORMS, formSlots, RULES, STANCE_H, STANCE_EYE, STANCE_SPOT, STAND, CROUCH, PRONE, OK, DEAD, WITHDRAWN, WADI_WIRE } from './data.js';
import { stepCombat, stepShells, stepArtillery, callArtillery, throwSmoke, stepSmoke } from './combat.js';
import { stepMorale } from './morale.js';
import { stepVehicle, vehicleOrder, vehicleFireError, grenadeVolleyOrder, grenadeVolleyPlan } from './vehicles.js';
import { loadCheck, loadApproachCheck, loadRifle, unloadPlan, unloadRifle, syncPassengers } from './transport.js';
import { cleanNames, builtinNames } from './names.js';
import { mortarMission, stepMortar, stepRounds } from './mortar.js';
import { stepMines } from './mines.js';
import { battleLOS } from './vehicle-cover.js';
import { SPECIAL, specialPlan, orderSpecial, stepSpecial, stepFlameFires, detectMines } from './specialists.js';
import { makeScenarioMap, SCENARIOS } from './scenarios.js';
import { ambientLightAt, lightAt } from './light.js';
import { launchFlare, planFlare, resupplyFlares, stepFlares } from './flares.js';
import { isEmplacement, isResiteOrder, planResite, orderResite, stepResite } from './emplacements.js';
import { createWadiWaves } from './wadi-waves.js';
import { createWadiObjective, stepWadiBattle } from './wadi-objective.js';
import { createWadiPower } from './wadi-power.js';

const GOLD = 2.39996;
const num = (v) => typeof v === 'number' && Number.isFinite(v);      // null, '' and undefined are not coordinates (+null is 0)
const validAmbushRange = range => num(range) && range >= RULES.ambushRangeLimits.min && range <= RULES.ambushRangeLimits.max;
const ambushRangeError = `ambush range must be ${RULES.ambushRangeLimits.min}–${RULES.ambushRangeLimits.max} m`;
const STOOD = 12;      // a unit seen within this many metres of where it was first seen standing has not moved (contacts' still)
const SPOT_EVERY = Math.round(RULES.spot.interval / RULES.dt), MORALE_EVERY = 5;      // in ticks: an accumulated float drifts a tick late
const movementDestinationError = (flags, vehicle) => flags & F.WATER ? 'deep water: use a crossing'
  : flags & F.ROCK ? 'solid rock: choose clear ground'
  : vehicle && (flags & F.WIRE) ? 'wire blocks vehicles: use the gate'
  : vehicle && (flags & F.FOOT_ONLY) ? (flags & F.ROAD ? 'infantry crossing: use a road bridge' : 'infantry only: choose another destination') : null;
const FOOT_BLOCKED = F.WATER | F.ROCK;
export const ORDER_TYPES = ['move', 'sneak', 'rush', 'defend', 'fire', 'hold', 'load', 'unload', 'flare', 'illumination', 'resite', ...Object.keys(SPECIAL)];

// a path with its last metres cut off (never all of it: the unit still turns the way it was sent)
function shorten(path, cut) {
  const P = path.map(p => [p[0], p[1]]);
  let total = 0; for (let i = 1; i < P.length; i++) total += dist(P[i - 1][0], P[i - 1][1], P[i][0], P[i][1]);
  cut = Math.min(cut, total - 1);
  while (cut > 0 && P.length >= 2) {
    const a = P[P.length - 2], b = P[P.length - 1], L = dist(a[0], a[1], b[0], b[1]);
    if (L > cut || P.length === 2) { const k = Math.max(0, L - cut) / (L || 1); P[P.length - 1] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; break; }
    P.pop(); cut -= L;
  }
  return P;
}

export class Game {
  // forces: [Blue's, Red's], each a count of every unit kind ({ rifle: 4, commando: 2, ... }); the standard force
  // for the role when not given (data.js). names: a roster for the men, [{ first, last }] or "First Surname"
  // strings, handed out in the order they take the field; the built-in names for whoever it does not reach.
  constructor({ seed = 1, blueRole = 'attack', forces = null, names = null, scenario = null, marineForce = null, wadiVariants = false } = {}) {
    this.seed = seed; this.rng = makeRng(seed);
    const setup = SCENARIOS.get(scenario);
    this.map = makeScenarioMap(scenario);     // the match seed only drives the dice
    this.scenario = setup ? scenario : null;
    this.control = setup?.objective === 'control';
    this.matchTime = setup?.matchTime ?? RULES.matchTime;
    this.lighting = setup?.lighting ?? null;
    this.fixedLights = (this.map.fixedLights ?? []).map(light => ({ ...light, tint: [...light.tint] }));
    this.wave = setup?.waves ? createWadiWaves(setup.waves, seed, wadiVariants) : null;
    this.wadiObjective = setup?.wadiObjective ? createWadiObjective(setup.wadiObjective) : null;
    this.wadiPower = setup?.wadiPower ? createWadiPower(setup.wadiPower) : null;
    this.marineForce = setup?.marineForce ?? null;
    this.lullUntil = null;
    this.lightFlashes = [];
    this.flares = [];
    this.illumination = this.lighting?.flares ? { left: this.lighting.flares.illumination.stock, readyAt: 0 } : null;
    if (setup) {
      blueRole = setup.blueRole ?? 'attack';
      forces = this.marineForce && checkMarineForce(marineForce) === null ? [marineForce, setup.forces[1]] : setup.forces;
      if (setup.attack && setup.defend) {
        this.map.spawns = {
          attack: { ...setup.attack, face: this.map.spawns.attack.face },
          defend: { ...setup.defend, face: this.map.spawns.defend.face },
        };
      }
      this.map.minePlan = setup.minePlan ?? [];
    }
    if (setup?.objective === 'farm') {
      this.map.flags = this.map.flags.filter(f => f.id === 'A');
      this.map.landmarks.push({ name: 'South Gate', x: 250, y: 470, kind: 'road' });
    }
    this.T = this.map.terrain; this.nav = new Nav(this.T);
    this.t = 0; this.tickN = 0; this.started = false; this.over = null;
    const redRole = blueRole === 'attack' ? 'defend' : 'attack';
    const A = RULES.arty;
    this.sides = [blueRole, redRole].map((role, id) => {
      const force = { ...(forces?.[id] || DEFAULT_FORCE[role]) };
      for (const k of Object.keys(force)) if (UNITS[k]?.role && UNITS[k].role !== role) delete force[k];
      return { id, name: setup?.sideNames?.[id] ?? (id ? 'Red' : 'Blue'), role, force, arty: { left: setup ? 0 : A[role], readyAt: 0, reg: [] }, lost: 0, kills: 0 };
    });
    this.attacker = blueRole === 'attack' ? 0 : 1; this.defender = 1 - this.attacker;
    this.flags = this.map.flags.map(f => ({ ...f, r: RULES.flag.r, owner: this.control ? -1 : this.defender, prog: 0, capBy: -1 }));
    this.church = scenario === 'church' ? this.flags.find(f => f.id === 'B') : null;
    this.churchHoldUntil = null;
    this.buildings = this.map.buildings;
    this.units = []; this.men = []; this.vehicles = [];
    this.shells = []; this.missions = []; this.fires = []; this.mines = [];
    this.rounds = [];                 // mortar rounds in the air: {t (when it lands), x, y, kind, side, by}
    this.smokes = this.T.smokes;      // smoke clouds: the terrain's line of sight reads the same list
    this.events = [];    // transient, for sound and effects: the page drains it every frame
    this.log = [];       // the match's history: {t, side (who knows it, -1 both), type, text, x, y}
    this.routes = new TacticalRoutes(this);
    const need = this.sides.reduce((n, s) => n + forceUnits(s.force).reduce((k, [, kind]) => k + Math.max(1, UNITS[kind].men.length), 0), 0);      // a tank has its commander
    const given = cleanNames(names || [], need);
    this.roster = given.concat(builtinNames(seed, need - given.length, new Set(given.map(n => n.last.toLowerCase())))); this.rosterI = 0;
    for (const s of this.sides) {
      const places = this.map.spawns[s.role], used = {};
      for (const [id, kind] of forceUnits(s.force)) {
        const group = kind === 'rifle' || kind === 'commando' ? 'inf' : kind, list = places[group], i = used[group] = (used[group] || 0) + 1, lap = Math.floor((i - 1) / list.length), p = list[(i - 1) % list.length];
        const u = this.spawn(s.id, id, kind, p[0] + lap * 9, p[1] + lap * 7, places.face);      // more of a kind than it has places: beside the first ones
        u.order = this.startOrder(u);
      }
    }
    // everyone starts in place: in their windows or behind their cover, not walking to it in plain view
    for (const u of this.units) if (!isVehicle(u.kind)) { this.settle(u); for (const m of u.men) { m.x = m.px = m.sx; m.y = m.py = m.sy; m.inB = u.bld >= 0 && this.T.bldAt(m.x, m.y) === u.bld; } }
  }

  // Defenders begin in ambush. Deployment keeps any fire discipline already chosen by the player.
  startOrder(u) {
    const ambush = u.fireMode === 'ambush'; u.sprung = false; u.ambushReport = null;
    return { type: ambush ? 'defend' : 'hold', x: u.x, y: u.y, fx: null, fy: null, ambush, t: 0 };
  }

  spawn(side, id, kind, x, y, facing) {
    const spec = UNITS[kind], foot = (k) => k === 'rifle' || k === 'commando';
    const reinforcement = !!spec.scenario;
    if (reinforcement && (spec.scenario !== this.scenario || spec.role !== this.sides[side]?.role)) {
      throw new Error(`${kind} is reserved for the ${spec.scenario} ${spec.role} side`);
    }
    const first = foot(kind) && !this.units.some(o => o.side === side && foot(o.kind));      // the side's first squad: its leader is the captain
    // label: what messages call the unit (Rifle Sq 1); cmdr: a tank's commander
    const u = {
      uid: this.units.length, id, side, kind, name: spec.name, label: kind === 'tank' ? spec.label : `${spec.label} ${id.slice(1)}`, cmdr: null, x, y, px: x, py: y, home: { x, y }, facing, alive: true, men: [], fit: spec.men.length,
      morale: 100, state: 'steady', mstate: 'steady', pinned: false, suppAvg: 0, threat: null, hitAt: -99, firedAt: -99,
      order: { type: 'hold', x, y, fx: null, fy: null, ambush: false, t: 0 }, path: null, pathI: 0, moving: false, haltUntil: 0, nextHalt: 0, settled: false,
      form: 'wedge',      // its formation: wedge | line | file (data.js); x, y are the middle of it
      kills: 0,           // enemy men (and tanks) it has put out of the fight
      pathD: null, pathRef: null,      // the distance along its path to each point of it
      fireMode: supportsFireControl({ kind }) && (this.control || this.sides[side].role === 'defend') ? 'ambush' : 'free', ambushRange: RULES.ambushRanges[kind] || RULES.ambushRange, position: -1, bld: -1, visT: -1, lastSeen: null, refused: null, fleeing: false, fleeAt: -99, sprung: false, rockets: spec.rockets || 0, frags: spec.frags || 0, smokes: spec.smokes || 0, grenT: 0, low: false,
      charges: spec.charges || 0, fuel: spec.fuel || 0, flameReadyAt: 0, special: null,
      he: spec.he || 0, smk: spec.smk || 0, mission: null, readyAt: 0, reg: [],      // the mortar: rounds, its fire mission, when it is set up, the spots it has ranged
    };
    if (this.illumination && side === this.defender && kind === 'rifle') u.flares = this.lighting.flares.flare.stock;
    if (this.marineForce && side === this.defender && kind === 'rifle') u.frags = this.marineForce.rifleFrags;
    if (isVehicle(kind)) {
      u.cmdr = reinforcement ? u.label : `${spec.ranks[0]} ${this.roster[this.rosterI++].last}`;
      Object.assign(u, { dir: facing, pdir: facing, tdir: facing, ptdir: facing, speed: 0, hp: VEHICLES[kind].hp, immob: false, cdMain: kind === 'tank' ? 2 : 0, cdCoax: 1,
        target: null, aimT: 0, shockT: -99, duelT: -99, firedT: -99, wreck: false, recoil: 0 });
      if (VEHICLES[kind].crew) u.crew = Object.fromEntries(VEHICLES[kind].crew.map(role => [role, { state: OK, supp: 0 }]));
      this.vehicles.push(u);
    }
    this.units.push(u);
    spec.men.forEach((w, i) => {
      const a = i * GOLD, r = i ? 2.5 : 0;
      const m = { id: this.men.length, unit: u, side, w, leader: i === 0, x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, px: 0, py: 0, sx: 0, sy: 0, dir: facing,
        stance: CROUCH, supp: 0, state: OK, cd: this.rng.range(0.5, 2.5), aimT: 0, pickT: this.rng() * 0.6, target: null, tFrac: 0, tConceal: 0,
        visT: -1, firedT: -99, upT: -99, moving: false, inB: false, anim: this.rng() * 6, bodySeen: false, si: i, w0: w };      // si: his place in the formation; w0: the weapon he came with (w changes hands when its man falls)
      m.px = m.sx = m.x; m.py = m.sy = m.y;
      const nm = reinforcement ? { first: '', last: `${id}-${i + 1}` } : this.roster[this.rosterI++];
      m.rank = i === 0 && first ? 'Capt' : spec.ranks[i] || (reinforcement ? spec.ranks[0] : 'Pvt');
      m.first = nm.first; m.last = nm.last; m.name = `${m.rank} ${m.last}`;
      u.men.push(m); this.men.push(m);
    });
    return u;
  }

  routeOpts(side, type, kind = 'rifle') { return this.routes.options(side, type, kind); }

  get tanks() { return this.vehicles.filter(u => u.kind === 'tank'); }
  unit(side, id) { return this.units.find(u => u.side === side && u.id === id) || null; }
  // who speaks for a unit: its senior man still on his feet (they are in order of rank), or a tank's commander
  leaderName(u) { return u.cmdr || (u.men.find(m => m.state === OK) || u.men[0]).name; }
  say(side, type, text, x, y, extra = null) { this.log.push({ t: +this.t.toFixed(1), side, type, text, x: x === undefined ? null : Math.round(x), y: y === undefined ? null : Math.round(y), ...(extra || {}) }); }
  ev(e) {
    this.events.push(e);
    if (this.lighting && (e.type === 'shot' || e.type === 'launch')) {
      this.lightFlashes.push({ x: e.x, y: e.y, start: this.t, until: this.t + this.lighting.flash.duration });
    }
  }
  get ambientLight() { return ambientLightAt(this.t, this.lighting); }
  resupplyFlares() { resupplyFlares(this); }
  // The wave director opens the lull until a simulation time and clears it if contact resumes early.
  setWadiLull(until = null) {
    this.lullUntil = this.marineForce && this.started && !this.over && num(until) && until > this.t ? until : null;
    if (this.lullUntil === null) for (const u of this.units) if (u.resite) stepResite(this, u);
  }
  // the direction a side expects its enemy from, when it knows nothing better
  defaultThreat(side) { return this.map.threats?.[side] ?? { x: 500, y: this.sides[side].role === 'attack' ? 300 : 900 }; }
  nearestLandmark(x, y) { let best = null, bd = 1e9; for (const l of this.map.landmarks) { const d = dist(x, y, l.x, l.y); if (d < bd) { bd = d; best = l; } } return { name: best.name, d: Math.round(bd) }; }
  // a standing (not collapsed) building whose footprint is within pad metres of the point
  buildingNear(x, y, pad = 0) {
    const id = this.T.bldAt(x, y); if (id >= 0 && this.buildings[id].state < 2) return this.buildings[id];
    if (pad > 0) for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, i = this.T.bldAt(x + Math.cos(a) * pad, y + Math.sin(a) * pad); if (i >= 0 && this.buildings[i].state < 2) return this.buildings[i]; }
    return null;
  }
  // Why a tank cannot usefully shell a place from where it stands, or null if it can: a direct-fire round stops at
  // the first thing in its way (a house, a wall, a crest), so without a line to the place, or to the wall in front
  // of it, the tank only knocks down what stands between. The refusal is remembered on the unit, for the commander.
  noLineOfFire(side, id, x, y) {
    const u = this.unit(side, id);
    if (!u || !u.alive || u.kind !== 'tank' || !num(x) || !num(y)) return null;
    const T = this.T, d = dist(u.x, u.y, x, y), b = T.groundAt(x, y), L = T.los(u.x, u.y, T.groundAt(u.x, u.y) + 2.1, x, y, b + 0.1, b + 2.5, 3.2, 1);
    if (L.frac > 0 || (L.blockD >= 0 && L.blockD >= d - 14)) return null;
    const why = 'no line of fire from where it stands: its shells would hit what is in the way. Move it to a place that sees the target';
    u.refused = { why, t: this.t, type: 'fire' };
    return why;
  }
  // whether a standing building has windows free for a team, as settle() counts them: a window each while they
  // last, the rest of a big squad behind them
  roomIn(b, u) {
    if (!b || b.state >= 2) return false;
    let taken = 0; for (const m of this.men) if (m.state === OK && m.unit !== u && m.unit.bld === b.id) taken++;
    const free = b.slots.length - Math.min(taken, b.slots.length), n = u.men.filter(m => m.state === OK).length;
    return n > 0 && (b.capacity ? n <= Math.min(free, b.capacity - taken) : free * 2 >= n && free >= Math.min(4, n));
  }
  // Where a team told to defend a named place (a flag it holds, a part of the village) should stand, the name
  // itself being a spot in the open: in the building it already mans, if that is within r metres of the place or
  // the place is the landmark nearest the team (the one the commander's report gives as where the team is: told to
  // ambush "at Church", a launcher in a house 70 m from the flag is being told to stay); otherwise in a building
  // there with windows free for it, the ones at `first` ([[x, y], ...]: a flag's defensive positions) before the
  // nearest. Returns { x, y, bld, stays } or null (nothing there to man: the place itself). Not for the tank, nor
  // for the mortar, which cannot fire from indoors.
  garrisonNear(side, id, x, y, first = null, r = 60) {
    const u = this.unit(side, id);
    if (!u || !u.alive || u.carrierUid != null || isVehicle(u.kind) || u.kind === 'mortar') return null;
    const own = u.bld >= 0 ? this.buildings[u.bld] : null;
    const at = this.map.landmarks.find(l => l.x === x && l.y === y);
    if (own && own.state < 2 && (dist(own.x, own.y, x, y) <= r || (at && at.name === this.nearestLandmark(u.x, u.y).name))) return { x: u.x, y: u.y, bld: own.id, stays: true };
    const near = this.buildings.filter(b => dist(b.x, b.y, x, y) <= r).sort((a, b) => dist(a.x, a.y, x, y) - dist(b.x, b.y, x, y));
    const pref = (first || []).map(p => this.buildingNear(p[0], p[1], 0)).filter(b => b && near.includes(b));
    const b = [...pref, ...near].find(c => this.roomIn(c, u));
    return b ? { x: b.x, y: b.y, bld: b.id, stays: false } : null;
  }

  setFireMode(side, id, mode, range = null) {
    const u = this.unit(side, id);
    if (!u || !u.alive) return { ok: false, why: 'no such unit' };
    if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
    if (!supportsFireControl(u)) return { ok: false, why: 'fire discipline is for infantry teams' };
    if (!FIRE_MODES.includes(mode)) return { ok: false, why: 'unknown fire discipline' };
    if (range !== null && !validAmbushRange(range)) return { ok: false, why: ambushRangeError };
    u.fireMode = mode; u.sprung = false; u.ambushReport = null; u.order.ambush = mode === 'ambush';
    if (range !== null) u.ambushRange = range;
    for (const m of u.men) { m.target = null; m.pickT = 0; }
    return { ok: true };
  }

  faceCheck(side, id) {
    const u = this.unit(side, id);
    if (!u?.alive) return { ok: false, why: 'no such unit' };
    if (this.over) return { ok: false, why: 'the battle has ended' };
    if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
    if (u.state === 'broken' || u.fleeing) return { ok: false, why: 'broken: takes no orders until it rallies' };
    if (u.immob) return { ok: false, why: 'immobilised: cannot turn' };
    if (u.path || u.speed > 0.02 || u.resite) return { ok: false, why: 'stop the unit before turning' };
    return { ok: true };
  }

  // Change direction and/or the waiting ambush's trigger range, keeping the order and fire discipline.
  faceUnit(side, id, angle, range = null) {
    const check = this.faceCheck(side, id);
    if (!check.ok) return check;
    if (!num(angle) && (angle !== null || range === null)) return { ok: false, why: 'choose a direction to face' };
    const u = this.unit(side, id);
    if (range !== null) {
      if (!ambushWaiting(u)) return { ok: false, why: 'the unit is not waiting in ambush' };
      if (!validAmbushRange(range)) return { ok: false, why: ambushRangeError };
      u.ambushRange = range;
    }
    u.refused = null;
    const deploying = !this.started && !this.tickN;
    const fit = u.men.filter(m => m.state === OK);
    if (!deploying && ambushWaiting(u)) for (const m of fit) { m.target = null; m.pickT = 0; }
    if (angle === null) return check;
    const facing = Math.atan2(Math.sin(angle), Math.cos(angle));
    u.heldFacing = u.facing = facing;
    if (isVehicle(u.kind)) {
      if (deploying) {
        u.dir = u.pdir = u.tdir = u.ptdir = facing;
        syncPassengers(this, u);
      }
      return check;
    }
    const b = this.buildings[u.bld];
    if (b && b.state < 2) {
      const dx = Math.cos(facing), dy = Math.sin(facing);
      this.takeWindows(u, b, fit, s => s[2] * dx + s[3] * dy);
    }
    for (const m of fit) {
      if (b) m.crossingPath = null;
      if (deploying) {
        m.x = m.px = m.sx; m.y = m.py = m.sy; m.dir = facing;
        m.inB = u.bld >= 0 && this.T.bldAt(m.x, m.y) === u.bld;
      }
    }
    return check;
  }

  // ---- orders ------------------------------------------------------------------------------------------------
  // o: { type: move | rush | defend | fire | hold, x, y, fx, fy (a point to face), ambush }. Returns { ok } or
  // { ok: false, why }. A refusal is remembered on the unit (u.refused) so the commander hears about it.
  // sneak: the team crawls there, flat all the way: slow, hard to see and to hit, and it holds its fire as it goes.
  // It stays low when it gets there, until its next order. A pinned team can still crawl, only not toward the enemy.
  order(side, id, o) {
    const u = this.unit(side, id);
    if (o?.type === 'flare' || o?.type === 'illumination') {
      const result = launchFlare(this, side, u, o);
      if (u && o.type === 'flare') u.refused = result.ok ? null : { why: result.why, t: this.t, type: o.type };
      return result;
    }
    if (!u || !u.alive) return { ok: false, why: 'no such unit' };
    if (!o || !ORDER_TYPES.includes(o.type)) return { ok: false, why: 'unknown order' };
    const refuse = (why) => { u.refused = { why, t: this.t, type: o.type }; return { ok: false, why }; };
    if (u.carrierUid != null) return refuse('unload the squad first');
    if (o.type === 'load' && u.kind === 'rifle' && o.carrier != null) {
      const carrier = this.unit(side, o.carrier);
      const ready = loadCheck(this, carrier, u);
      if (ready.ok) return loadRifle(this, carrier, u);
      const approach = loadApproachCheck(this, carrier, u);
      if (!approach.ok) return refuse(approach.why);
      const movement = this.order(side, id, { type: 'move', x: carrier.x, y: carrier.y });
      if (!movement.ok) return refuse(movement.why);
      u.order.boardCarrierUid = carrier.uid;
      u.refused = null;
      return { ok: true, approaching: true, squad: u, carrier };
    }
    if (isResiteOrder(this, u, o)) {
      const result = orderResite(this, u, o);
      if (!result.ok) return refuse(result.why);
      u.refused = null;
      return result;
    }
    if (u.state === 'broken') return refuse('broken: takes no orders until it rallies');
    if (o.type === 'load' || o.type === 'unload') {
      const result = o.type === 'load' ? loadRifle(this, u, this.unit(side, o.squad)) : unloadRifle(this, u);
      if (!result.ok) return refuse(result.why);
      u.refused = null;
      return result;
    }
    if (u.kind === 'humvee' && o.type === 'fire') {
      const result = grenadeVolleyOrder(this, u, 'he', o.x, o.y);
      return result.ok ? result : refuse(result.why);
    }
    if (Object.hasOwn(SPECIAL, o.type)) {
      const result = orderSpecial(this, u, o.type, o.x, o.y);
      return result.ok ? result : refuse(result.why);
    }
    const x = clamp(num(o.x) ? o.x : u.x, 4, this.map.w - 4), y = clamp(num(o.y) ? o.y : u.y, 4, this.map.h - 4), face = num(o.fx) && num(o.fy);
    const ord = { type: o.type, x, y, fx: face ? o.fx : null, fy: face ? o.fy : null, ambush: !!o.ambush && o.type === 'defend', t: this.t };
    if (u.kind === 'mortar' && ord.type === 'fire') { const r = mortarMission(this, u, 'he', x, y); return r.ok ? r : refuse(r.why); }      // a fire mission
    if (ord.type === 'fire') { ord.fx = x; ord.fy = y; ord.x = u.x; ord.y = u.y; ord.until = this.t + 45; }
    if (ord.type !== 'fire' && ord.type !== 'hold') {
      const blocked = movementDestinationError(this.T.flagsAt(x, y), isVehicle(u.kind));
      if (blocked) return refuse(blocked);
    }
    const prepared = ['move', 'sneak', 'rush', 'defend'].includes(ord.type) ? this.positionPlan(u, x, y) : null;
    if (prepared && !prepared.ok) return refuse(prepared.why);
    if (isVehicle(u.kind)) return vehicleOrder(this, u, ord, refuse);
    const form = FORMS.includes(o.form) ? o.form : u.form;
    // Told to go where it already is, or where its foremost man already stands, the team stays.
    const head = this.orderHead(u, form);
    const goes = (ord.type === 'move' || ord.type === 'sneak' || ord.type === 'rush' || ord.type === 'defend') && dist(u.x, u.y, x, y) > 6 && dist(head[0], head[1], x, y) > 6;
    let path = null;
    if (goes) {
      const th = u.threat;
      if (u.state === 'pinned' && th && dist(x, y, th.x, th.y) < dist(u.x, u.y, th.x, th.y) - 5) return refuse('pinned: will not advance on an enemy it can see');
      path = this.nav.find(MC.INF, u.x, u.y, x, y, this.routeOpts(side, ord.type, u.kind));
      if (!path || path.length < 2) return refuse('no way there');
      const end = path[path.length - 1]; ord.x = end[0]; ord.y = end[1];
      // The unit's position is the middle of its formation, so it stops short by as much as its foremost man is
      // ahead of the middle: he, not the middle of a file, ends at the place ordered. Not at a building: there the
      // team goes right up to it and inside.
      const lead = u.fit ? formSlots(form, u.fit)[0][0] * RULES.form.gap[form] : 0;
      if (lead > 0.5 && !this.buildingNear(end[0], end[1], 6) && !this.positionNear(end[0], end[1])) path = shorten(path, lead);
    }
    // Commit formation and movement together only after every refusal check has passed.
    if (form !== u.form) { u.form = form; if (u.bld < 0) u.settled = false; }
    for (const m of u.men) m.crossingPath = null;
    if (goes) {
      u.path = path; u.pathI = 1; u.settled = false; u.bld = -1; u.position = -1; u.haltUntil = 0; u.nextHalt = this.t + 4;
      for (const m of u.men) m.inB = false;
      if (path.length > 1) u.facing = Math.atan2(path[1][1] - u.y, path[1][0] - u.x);
      this.fallIn(u, u.men.filter(m => m.state === OK), true);
    } else {
      u.path = null;
      if (ord.type !== 'fire') { u.settled = false; ord.x = u.x; ord.y = u.y; if (ord.type !== 'defend') ord.type = 'hold'; }
    }
    if (goes || ord.type === 'defend') u.heldFacing = null;
    const mode = ord.type === 'fire' ? 'free' : o.type === 'sneak' ? 'hold' : o.ambush ? 'ambush' : u.fireMode;
    u.order = ord; u.refused = null; u.special = null;
    if (u.resite) u.resite = null;
    if (supportsFireControl(u) && (mode !== u.fireMode || o.ambush || ord.type === 'fire' || o.type === 'sneak')) this.setFireMode(side, id, mode);
    ord.ambush = u.fireMode === 'ambush';
    u.fleeing = false; u.low = o.type === 'sneak'; u.mission = null;
    if (!u.path && !u.settled && ord.type !== 'fire') this.settle(u);
    return { ok: true };
  }

  positionNear(x, y) {
    return this.map.positions.find(p => dist(x, y, p.x, p.y) <= 4 || p.slots.some(s => dist(x, y, ...s) <= 2.5)) || null;
  }
  positionPlan(u, x, y, includeHidden = false) {
    const p = this.positionNear(x, y);
    if (!p) return null;
    if (isVehicle(u.kind) || u.kind === 'mortar') return { ok: false, why: `${p.name}: infantry only` };
    if (this.marineForce && this.units.some(o => o !== u && o.alive && o.resite?.position === p.id &&
      (includeHidden || o.side === u.side || o.visT > this.t))) return { ok: false, why: `${p.name} is reserved` };
    const taken = this.units.filter(o => o !== u && o.alive && !o.path && !o.fleeing && o.position === p.id && (includeHidden || o.side === u.side || o.visT > this.t))
      .flatMap(o => o.men.filter(m => m.state === OK).map(m => [m.sx, m.sy]));
    const slots = p.slots.filter(s => !(this.T.flagsAt(...s) & F.ROCK) && !taken.some(t => dist(...s, ...t) < 0.8));
    const n = u.men.filter(m => m.state === OK).length;
    if (slots.length < n) return { ok: false, why: `${p.name}: ${slots.length} places free; team needs ${n}` };
    return { ok: true, position: p.id, places: slots.slice(0, n).map(s => [...s]), facing: p.facing };
  }

  // ---- deployment: a side's units may be put anywhere in its zone before the battle starts ------------------
  zone(side) { return this.map.zones[this.sides[side].role]; }
  startBattle() { this.started = true; }
  // Whether a unit could start at a place, and how it would stand there, without moving it: { ok: false, why }, or
  // { ok: true, bld (the building it would man, else -1), places (where its men would stand, in the open), facing }.
  deployCheck(side, id, x, y) {
    const u = this.unit(side, id);
    if (!u || !u.alive) return { ok: false, why: 'no such unit' };
    if (this.started || this.tickN > 0) return { ok: false, why: 'the battle has begun' };
    if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
    if (!num(x) || !num(y)) return { ok: false, why: 'no place given' };
    const z = this.zone(side), vehicle = isVehicle(u.kind), n = u.men.length;
    if (x < z[0] || x > z[2] || y < z[1] || y > z[3]) return { ok: false, why: 'outside the deployment zone' };
    if (this.T.flagsAt(x, y) & F.ROCK) return { ok: false, why: 'solid rock: choose clear ground' };
    if (!this.nav.passable(vehicle ? vehicleNavClass(u.kind) : MC.INF, x, y)) return { ok: false, why: vehicle ? `a ${UNITS[u.kind].short.toLowerCase()} cannot stand there` : 'no standing there' };
    const prepared = this.positionPlan(u, x, y);
    if (prepared && !prepared.ok) return prepared;
    if (isEmplacement(this, u) && this.positionNear(x, y)?.kind !== 'nest') return { ok: false, why: 'deploy the MG team in a nest' };
    const b = vehicle ? null : this.buildingNear(x, y, 6);
    for (const o of this.units) {      // not on top of another unit, unless they share a building
      if (o === u || o.side !== side || !o.alive || o.carrierUid != null || (b && o.bld === b.id) || (prepared && o.position === prepared.position)) continue;
      if (dist(o.x, o.y, x, y) < (vehicle || isVehicle(o.kind) ? 9 : 5)) return { ok: false, why: `too close to ${o.id}` };
    }
    const th = this.defaultThreat(side), out = { ok: true, bld: -1, places: [], facing: u.heldFacing ?? Math.atan2(th.y - y, th.x - x) };
    if (prepared) return { ...out, ...prepared, facing: u.heldFacing ?? prepared.facing };
    if (vehicle) return out;
    if (b) {
      if (b.capacity && !this.roomIn(b, u)) return { ok: false, why: `${b.name}: not enough places free` };
      let taken = 0; for (const m of this.men) if (m.unit !== u && m.unit.bld === b.id) taken++;
      const free = b.slots.length - taken;
      if (free * 2 >= n && free >= Math.min(4, n)) { out.bld = b.id; return out; }
    }
    const placement = { x, y, facing: out.facing, form: u.form };
    out.places = formSlots(u.form, n).map((_, i) => this.slot(placement, i, n));
    return out;
  }
  // Put a unit there to start the battle from: its men at their windows or in cover, facing where the enemy is
  // expected, as the game itself places them. Returns { ok } or { ok: false, why }.
  deploy(side, id, x, y) {
    const c = this.deployCheck(side, id, x, y);
    if (!c.ok) return c;
    const u = this.unit(side, id);
    u.home = { x, y };
    this.placeUnit(u, x, y, c.facing, u.heldFacing);
    return { ok: true };
  }

  placeUnit(u, x, y, facing, heldFacing = null) {
    u.x = u.px = x; u.y = u.py = y; u.path = null; u.facing = facing;
    u.heldFacing = heldFacing;
    u.order = this.startOrder(u);
    if (isVehicle(u.kind)) {
      u.dir = u.pdir = u.tdir = u.ptdir = facing;
      syncPassengers(this, u);
      return;
    }
    u.bld = -1; for (const m of u.men) { m.inB = false; m.crossingPath = null; }
    this.settle(u);
    for (const m of u.men) if (m.state === OK) { m.x = m.px = m.sx; m.y = m.py = m.sy; m.dir = u.facing; m.inB = u.bld >= 0 && this.T.bldAt(m.x, m.y) === u.bld; }
  }

  // What an order would do, without giving it. { ok: false, why } where order() would refuse it; otherwise { ok: true,
  // path (the way there: empty when the unit would stay where it is), end (where the unit would be), places (where
  // each man would stand, in the open), bld (the building it would man, else -1), facing, eta (seconds, roughly) }.
  // Nothing in the game changes: the page draws this before the player commits. o is an order as for order().
  plan(side, id, o) {
    const u = this.unit(side, id);
    if (o?.type === 'flare' || o?.type === 'illumination') return planFlare(this, side, u, o);
    if (!u || !u.alive) return { ok: false, why: 'no such unit' };
    if (!o || !ORDER_TYPES.includes(o.type)) return { ok: false, why: 'unknown order' };
    if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
    if (isResiteOrder(this, u, o)) return planResite(this, u, o);
    if (o.type === 'load') {
      if (u.kind === 'rifle' && o.carrier != null) {
        const carrier = this.unit(side, o.carrier);
        const ready = loadCheck(this, carrier, u);
        if (ready.ok) return ready;
        const approach = loadApproachCheck(this, carrier, u);
        if (!approach.ok) return approach;
        const route = this.plan(side, id, { type: 'move', x: carrier.x, y: carrier.y });
        return route.ok ? { ...route, approaching: true, carrier } : route;
      }
      return loadCheck(this, u, this.unit(side, o.squad));
    }
    if (o.type === 'unload') return unloadPlan(this, u);
    if (o.type === 'fire' && u.kind === 'humvee') return grenadeVolleyPlan(this, u, 'he', o.x, o.y);
    const fireError = o.type === 'fire' && vehicleFireError(u);
    if (fireError) return { ok: false, why: fireError };
    if (Object.hasOwn(SPECIAL, o.type)) return specialPlan(this, u, o.type, o.x, o.y);
    if (u.state === 'broken') return { ok: false, why: 'broken: takes no orders until it rallies' };
    const x = clamp(num(o.x) ? o.x : u.x, 4, this.map.w - 4), y = clamp(num(o.y) ? o.y : u.y, 4, this.map.h - 4), vehicle = VEHICLES[u.kind], n = u.fit;
    const out = { ok: true, path: [], end: [u.x, u.y], places: [], bld: -1, facing: u.facing, eta: 0 };
    if (o.type === 'fire' || o.type === 'hold') return out;
    const blocked = movementDestinationError(this.T.flagsAt(x, y), vehicle);
    if (blocked) return { ok: false, why: blocked };
    const prepared = this.positionPlan(u, x, y);
    if (prepared && !prepared.ok) return prepared;
    const form = FORMS.includes(o.form) ? o.form : u.form;
    out.form = form;
    const head = this.orderHead(u, form);
    if (dist(u.x, u.y, x, y) > (vehicle ? 8 : 6) && (vehicle || dist(head[0], head[1], x, y) > 6)) {
      if (vehicle && u.immob) return { ok: false, why: 'immobilised: cannot move' };
      const th = u.threat;
      if (!vehicle && u.state === 'pinned' && th && dist(x, y, th.x, th.y) < dist(u.x, u.y, th.x, th.y) - 5) return { ok: false, why: 'pinned: will not advance on an enemy it can see' };
      const cls = vehicle ? vehicleNavClass(u.kind) : MC.INF;
      let path = this.nav.find(cls, u.x, u.y, x, y, this.routeOpts(side, o.type, u.kind));
      if (!path || path.length < 2) return { ok: false, why: !vehicle ? 'no way there' : u.kind === 'tank' ? 'no way there for a tank' : 'no way there for a wheeled vehicle' };
      const end = path[path.length - 1], lead = vehicle || !n ? 0 : formSlots(form, n)[0][0] * RULES.form.gap[form];
      if (lead > 0.5 && !this.buildingNear(end[0], end[1], 6) && !this.positionNear(end[0], end[1])) path = shorten(path, lead);
      path[0] = [u.x, u.y];
      const speed = vehicle ? vehicle.cross : RULES.speed[o.type === 'defend' ? 'move' : o.type] * (UNITS[u.kind].speed || 1);
      for (let i = 1; i < path.length; i++) {
        const mx = (path[i - 1][0] + path[i][0]) / 2, my = (path[i - 1][1] + path[i][1]) / 2;
        out.eta += dist(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]) * Math.min(3, this.nav.cost(cls, this.nav.idx(mx, my)) || 3) / speed;
      }
      out.path = path; out.end = path[path.length - 1];
    }
    if (out.path.length) out.route = this.routes.describe(side, o.type, u.kind, out.path);
    if (prepared) return { ...out, ...prepared, facing: num(o.fx) && num(o.fy) ? Math.atan2(o.fy - out.end[1], o.fx - out.end[0]) : prepared.facing };
    if (vehicle) return out;
    // where it would settle: the windows of a building at hand, or its formation in the open, facing as settle() will
    const b = this.buildingNear(out.end[0], out.end[1], 6);
    if (b && (!b.capacity || this.roomIn(b, u))) {
      let taken = 0; for (const m of this.men) if (m.state === OK && m.unit !== u && m.unit.bld === b.id) taken++;
      const free = b.slots.length - taken;
      if (free * 2 >= n && free >= Math.min(4, n)) { out.bld = b.id; return out; }
    }
    const th = num(o.fx) && num(o.fy) ? { x: o.fx, y: o.fy } : (u.threat || this.defaultThreat(side));
    out.facing = Math.atan2(th.y - out.end[1], th.x - out.end[0]);
    const placement = { x: out.end[0], y: out.end[1], facing: out.facing, form };
    out.places = formSlots(form, n).map((_, i) => {
      const place = this.slot(placement, i, n);
      return (this.T.flagsAt(...place) & F.WATER) ? [...out.end] : place;
    });
    return out;
  }
  // The candidate formation's foremost place, without letting slot()/pathDist() touch a live route or its cache.
  orderHead(u, form = u.form) {
    if (isVehicle(u.kind) || u.bld >= 0 || !u.fit) return [u.x, u.y];
    const candidate = { ...u, form, path: u.path ? u.path.map(p => [...p]) : null, pathRef: null };
    return this.slot(candidate, 0, u.fit, !!candidate.path);
  }

  // wedge | line | file. The unit keeps its order: men on the move take their new places as they go, men halted in
  // the open take them where they are. Returns { ok } or { ok: false, why }.
  setFormation(side, id, form) {
    const u = this.unit(side, id);
    if (!u || !u.alive) return { ok: false, why: 'no such unit' };
    if (!FORMS.includes(form)) return { ok: false, why: 'unknown formation' };
    if (isVehicle(u.kind)) return { ok: false, why: u.kind === 'tank' ? 'a tank has no formation' : 'vehicles have no formation' };
    if (u.carrierUid != null) return { ok: false, why: 'unload the squad first' };
    if (u.state === 'broken') return { ok: false, why: 'broken: takes no orders until it rallies' };
    if (u.form !== form) { u.form = form; if (u.bld < 0) u.settled = false; }
    return { ok: true };
  }
  // Place k of n in the unit's formation, about the unit's position. Halted: as the unit faces. On the move
  // (along): laid along its path, each place as far ahead of or behind the unit by the path as it is in the
  // formation, and out to the side of the path there. So a file follows the path round a corner, and the wings
  // of a wedge swing round it as they come to it.
  slot(u, k, n, along = false) {
    const s = formSlots(u.form, n)[k], gap = RULES.form.gap[u.form];
    if (!along || !u.path || u.path.length < 2) {
      const ca = Math.cos(u.facing), sa = Math.sin(u.facing);
      const place = [u.x + (s[0] * ca - s[1] * sa) * gap, u.y + (s[0] * sa + s[1] * ca) * gap];
      return (this.T.flagsAt(...place) & F.ROCK) ? [u.x, u.y] : place;
    }
    const P = u.path, D = this.pathDist(u), i = Math.min(Math.max(u.pathI, 1), P.length - 1), a = D[i - 1] + dist(P[i - 1][0], P[i - 1][1], u.x, u.y) + s[0] * gap;
    let j = 0; if (a >= D[P.length - 1]) j = P.length - 2; else while (j < P.length - 2 && D[j + 1] < a) j++;
    const L = (D[j + 1] - D[j]) || 1, dx = (P[j + 1][0] - P[j][0]) / L, dy = (P[j + 1][1] - P[j][1]) / L, t = a - D[j];      // before the path's start and past its end: straight on
    const x = P[j][0] + dx * t, y = P[j][1] + dy * t;
    const slot = [x - dy * s[1] * gap, y + dx * s[1] * gap];
    // Bring formation wings onto the path where an obstacle constricts it.
    if (!(this.T.flagsAt(...slot) & FOOT_BLOCKED)) return slot;
    return (this.T.flagsAt(x, y) & F.ROCK) ? [u.x, u.y] : [x, y];
  }
  pathDist(u) {
    if (u.pathRef === u.path) return u.pathD;
    const P = u.path, D = [0];
    if (u.pathI <= 1) P[0] = [u.x, u.y];      // the path starts where the unit is, not at the middle of a nav cell
    for (let i = 1; i < P.length; i++) D.push(D[i - 1] + dist(P[i - 1][0], P[i - 1][1], P[i][0], P[i][1]));
    u.pathRef = P; return u.pathD = D;
  }
  // each place in turn, the foremost first, goes to the man nearest it who has none yet: nobody crosses the team
  // to reach his place
  fallIn(u, fit, along) {
    const free = new Set(fit);
    for (let k = 0; k < fit.length; k++) {
      const p = this.slot(u, k, fit.length, along);
      let best = null, bd = Infinity; for (const m of free) { const d = dist(m.x, m.y, p[0], p[1]); if (d < bd) { bd = d; best = m; } }
      best.si = k; free.delete(best);
    }
  }
  callArtillery(side, x, y) { return callArtillery(this, side, x, y); }
  // a unit throws one smoke grenade toward a point; it keeps its order. Returns { ok } or { ok: false, why }
  throwSmoke(side, id, x, y) {
    const u = this.unit(side, id);
    if (u?.kind !== 'humvee') return throwSmoke(this, side, id, x, y);
    const result = grenadeVolleyOrder(this, u, 'smoke', x, y);
    if (!result.ok) u.refused = { why: result.why, t: this.t, type: 'smoke' };
    return result;
  }

  // ---- taking cover ------------------------------------------------------------------------------------------
  takeWindows(u, b, fit, score) {
    const T = this.T, key = (x, y) => Math.round(x) + ',' + Math.round(y), taken = new Set();
    for (const m of this.men) if (m.state === OK && m.unit !== u && m.unit.bld === b.id) taken.add(key(m.sx, m.sy));
    const windows = u.heldFacing != null && b.sideSlots ? [...b.slots, ...b.sideSlots] : b.slots;
    const slots = windows.filter(s => !(T.flagsAt(s[0], s[1]) & F.ROCK) && !taken.has(key(s[0], s[1])))
      .map(s => ({ s, v: score(s) })).sort((a, c) => c.v - a.v);
    if (slots.length * 2 < fit.length || slots.length < Math.min(4, fit.length)) return false;
    u.bld = b.id;
    fit.forEach((m, i) => {
      const s = slots[i % slots.length].s, back = i < slots.length ? 0 : 1.3, x = s[0] - s[2] * back, y = s[1] - s[3] * back;
      [m.sx, m.sy] = (T.flagsAt(x, y) & F.ROCK) ? [s[0], s[1]] : [x, y];
    });
    return true;
  }

  // The team stops here: in or beside a standing building its men take the windows that face the threat; anywhere
  // else each man picks the best cover within a few metres (Tarawa's findCover: golden-angle samples, scored by
  // what stands between the spot and the threat, the hollow it sits in, and the vegetation).
  settle(u) {
    const T = this.T, o = u.order;
    const aiming = u.heldFacing != null;
    const th = aiming ? { x: u.x + 400 * Math.cos(u.heldFacing), y: u.y + 400 * Math.sin(u.heldFacing) }
      : (o.fx !== null && o.type !== 'fire') ? { x: o.fx, y: o.fy } : (u.threat || this.defaultThreat(u.side));
    const fit = u.men.filter(m => m.state === OK);
    u.settled = true; u.position = -1; u.facing = u.heldFacing ?? Math.atan2(th.y - u.y, th.x - u.x);
    const prepared = this.positionPlan(u, u.x, u.y, true);
    if (prepared && prepared.ok) {
      u.position = prepared.position; u.bld = -1;
      // Face may be changed deliberately; the earth bank stays in its built direction.
      if (!aiming && o.fx === null) u.facing = prepared.facing;
      fit.forEach((m, i) => { [m.sx, m.sy] = prepared.places[i]; });
      return;
    }
    const firingTargets = firingPositionTargets(T, u, th);
    const b = this.buildingNear(u.x, u.y, o.type === 'defend' || o.type === 'hold' ? 6 : 0);
    if (b && (!b.capacity || this.roomIn(b, u))) {
      const dx = th.x - b.x, dy = th.y - b.y, dl = Math.hypot(dx, dy) || 1;
      // a window each while they last; the rest of a big squad stand a pace behind a window, inside, as its reserve
      if (this.takeWindows(u, b, fit, s => (s[2] * dx + s[3] * dy) / dl
        + (aiming ? 0 : this.rng() * 0.3 + (fit.length ? RULES.firingPosition.window * firingPositionQuality(T, fit[0], s[0], s[1], firingTargets, true) : 0)))) return;
    }
    u.bld = -1;
    // In the open the team keeps its formation, facing the threat: each man takes the place nearest him, and the
    // best cover within reach of it.
    this.fallIn(u, fit, false);
    fit.sort((a, b) => a.si - b.si);
    const used = [], reach = RULES.form.reach;
    fit.forEach((m, i) => {
      const [ax, ay] = this.slot(u, i, fit.length);
      let best = null, bs = -1e9;
      for (let k = 0; k <= 13; k++) {
        const r = k ? 1 + (reach - 1) * Math.sqrt((k - 0.5) / 13) : 0, a = k * GOLD + i * 1.3;
        const cx = clamp(ax + Math.cos(a) * r, 2, this.map.w - 2), cy = clamp(ay + Math.sin(a) * r, 2, this.map.h - 2);
        const fl = T.flagsAt(cx, cy);
        if (fl & (F.BUILDING | F.WRECK | F.PREPARED | FOOT_BLOCKED)) continue;
        const frontCover = Math.min(T.coverToward(cx, cy, th.x, th.y), 1.8), localCover = Math.min(T.coverAny(cx, cy), 1.2), vegetation = T.vegAt(cx, cy);
        let s = frontCover * 1.2 + localCover * 0.5 + vegetation * 0.7 - r * 0.04;
        // A clearer lane breaks ties between covered places, without rewarding a bare patch in the open.
        if (frontCover >= .3 || localCover >= .25 || vegetation >= .25) s += RULES.firingPosition.cover * firingPositionQuality(T, m, cx, cy, firingTargets);
        if (fl & (F.HEDGE | F.WALL)) s -= 1.5;      // behind it, not in it
        for (const p of used) if (dist(cx, cy, p[0], p[1]) < 2.4) s -= 2;
        if (s > bs) { bs = s; best = [cx, cy]; }
      }
      if (!best) best = [u.x, u.y];
      used.push(best); m.sx = best[0]; m.sy = best[1];
    });
  }

  // ---- movement ----------------------------------------------------------------------------------------------
  stepUnit(u, dt) {
    const fit = u.men.filter(m => m.state === OK);
    u.fit = fit.length;
    if (!fit.length) { if (u.alive) { u.alive = false; u.path = null; this.say(-1, 'wiped', `${this.sides[u.side].name} ${u.label} wiped out`, u.x, u.y); this.ev({ type: 'wiped', side: u.side, id: u.id, x: u.x, y: u.y }); } return; }
    let sp = 0; for (const m of fit) sp += m.supp; u.suppAvg = sp / fit.length;
    const o = u.order;
    if (o.type === 'fire' && this.t > o.until) { o.type = 'hold'; o.fx = o.fy = null; }
    if (u.path) {
      const contact = u.suppAvg > 18 || this.t - u.hitAt < 4 || fit.some(m => m.target);
      const sneak = o.type === 'sneak' && !u.fleeing, cautious = o.type !== 'rush' && !sneak && !u.fleeing;
      let go = u.state !== 'pinned' || u.fleeing || sneak;
      if (sneak && u.state === 'pinned' && u.threat) {      // pinned, it crawls on only if that takes it no nearer the enemy
        const p = u.path[u.pathI], th = u.threat;
        if (dist(p[0], p[1], th.x, th.y) < dist(u.x, u.y, th.x, th.y) - 0.5) go = false;
      }
      if (go && cautious && contact) {       // advance by bounds: a few seconds forward, a few seconds down and firing
        if (u.suppAvg > 40) u.haltUntil = Math.max(u.haltUntil, this.t + 2);
        else if (this.t >= u.nextHalt && this.t >= u.haltUntil) { u.haltUntil = this.t + 5; u.nextHalt = this.t + 11; }
        if (this.t < u.haltUntil) go = false;
      }
      if (!go) { if (!u.settled) this.settle(u); u.moving = false; }
      else {
        u.settled = false; u.moving = true;
        let lag = 0; for (const m of fit) lag = Math.max(lag, dist(m.x, m.y, m.sx, m.sy));
        const cost = Math.min(3, this.nav.cost(MC.INF, this.nav.idx(u.x, u.y)) || 3);
        let step = RULES.speed[u.fleeing ? 'flee' : sneak ? 'sneak' : o.type === 'rush' ? 'rush' : 'move'] * (UNITS[u.kind].speed || 1) / cost * (lag > 9 ? 0.3 : 1) * dt;
        while (step > 0 && u.path) {
          const p = u.path[u.pathI], d = dist(u.x, u.y, p[0], p[1]);
          if (d > 0.01) u.facing = Math.atan2(p[1] - u.y, p[0] - u.x);
          if (d <= step) { u.x = p[0]; u.y = p[1]; step -= d; if (++u.pathI >= u.path.length) { u.path = null; this.arrive(u); } }
          else { u.x += (p[0] - u.x) / d * step; u.y += (p[1] - u.y) / d * step; step = 0; }
        }
        // the men keep their places, closing up on the places of those who have fallen
        if (u.path) fit.slice().sort((a, b) => a.si - b.si).forEach((m, k) => { const p = this.slot(u, k, fit.length, true); m.sx = clamp(p[0], 1, this.map.w - 1); m.sy = clamp(p[1], 1, this.map.h - 1); });
      }
    } else { u.moving = false; if (!u.settled && o.type !== 'fire') this.settle(u); }
    // the men walk to their places
    const low = u.low && !u.fleeing;      // crawling, and lying low where it stopped
    const run = RULES.speed[u.fleeing ? 'flee' : low ? 'sneak' : (o.type === 'rush' && u.path) ? 'rush' : 'move'] * (UNITS[u.kind].speed || 1) * 1.25;
    const hasWire = this.map.scenery?.wadi;
    let cx = 0, cy = 0;
    for (const m of fit) {
      const crossing = m.crossingPath;
      if (crossing?.length && dist(m.x, m.y, ...crossing[0]) < 0.25) crossing.shift();
      const waypoint = crossing?.[0], tx = waypoint?.[0] ?? m.sx, ty = waypoint?.[1] ?? m.sy;
      const d = dist(m.x, m.y, tx, ty), held = m.supp >= RULES.supp.pinned && !u.fleeing && !low;      // a man with his head down can still crawl
      // A man out of his place walks to it and stops when he is within a pace of it. A man in his place in a team
      // on the move keeps step with the team: his place moves a little every tick and he goes with it. (Left to
      // stop a pace short and start again he did so ten times a second, and was up and down as often.)
      m.moving = (d > 0.4 || ((u.moving || waypoint) && d > 1e-4)) && !held;
      if (m.moving) {
        const wireSpeed = hasWire && (this.T.flagsAt(m.x, m.y) & F.WIRE) ? WADI_WIRE.footSpeed : 1;
        const s = Math.min(d, run * wireSpeed * (m.supp >= RULES.supp.suppressed && !u.fleeing ? 0.75 : 1) * dt);
        if (d > 0.02) m.dir = Math.atan2(ty - m.y, tx - m.x);      // closer than that the bearing is noise
        const x = m.x + (tx - m.x) / d * s, y = m.y + (ty - m.y) / d * s;
        if (!(this.T.flagsAt(x, y) & FOOT_BLOCKED)) {
          m.x = x; m.y = y; m.anim += s * 1.4;
        } else {
          // A man can meet an obstacle on a bend even when the team's centre has a clear route.
          const blocked = this.T.flagsAt(m.sx, m.sy) & FOOT_BLOCKED;
          m.crossingPath = this.nav.find(MC.INF, m.x, m.y, blocked ? u.x : m.sx, blocked ? u.y : m.sy);
          m.moving = false;
        }
      } else if (!m.target && this.t - m.firedT > 2 && (u.bld < 0 || u.heldFacing != null)) {      // halted with nothing to shoot at, he turns with his team
        const turn = Math.atan2(Math.sin(u.facing - m.dir), Math.cos(u.facing - m.dir));
        m.dir += clamp(turn, -3 * dt, 3 * dt);
      }
      m.inB = u.bld >= 0 && this.T.bldAt(m.x, m.y) === u.bld;
      // stance: up to move, down when the bullets come close, kneeling otherwise; firing lifts him as far as he must (combat.js)
      if (m.moving) m.stance = low ? PRONE : STAND;
      else if (this.t - m.upT > 1.2) m.stance = (low || u.state === 'pinned' || m.supp >= RULES.supp.suppressed) ? PRONE : CROUCH;
      cx += m.x; cy += m.y;
    }
    if (!u.path) {
      const x = cx / fit.length, y = cy / fit.length;
      if (!(this.T.flagsAt(x, y) & F.ROCK)) { u.x = x; u.y = y; }
    }
    // a mortar that moves must be set up again where it stops, and has lost what it had ranged
    if (u.kind === 'mortar' && u.moving) { u.readyAt = this.t + RULES.mortar.setup; if (u.reg.length) u.reg = []; }
  }
  arrive(u) {
    u.moving = false; u.settled = false;
    const o = u.order;
    if (o.boardCarrierUid != null) {
      const carrier = this.units[o.boardCarrierUid];
      o.boardCarrierUid = null;
      const boarded = loadRifle(this, carrier, u);
      if (!boarded.ok) u.refused = { why: boarded.why, t: this.t, type: 'load' };
      else return;
    }
    if (u.fleeing) { u.fleeing = false; o.type = 'hold'; }
    else if (o.type === 'move' || o.type === 'rush' || o.type === 'sneak') { o.type = 'hold'; o.done = true; }
    this.settle(u);
  }

  // ---- spotting ----------------------------------------------------------------------------------------------
  // Each enemy man (and tank) rolls once per interval against his best observer, never once per observer: with
  // many eyes on him a roll each made everything visible at once (Tarawa's spotting fix). He stays seen for
  // RULES.spot.hold seconds after a successful roll.
  eyes(side) {
    const out = [];
    for (const u of this.units) {
      if (u.side !== side || !u.alive || u.carrierUid != null) continue;
      const vehicle = VEHICLES[u.kind];
      if (vehicle) out.push({ x: u.x, y: u.y, z: this.T.groundAt(u.x, u.y) + vehicle.height, q: UNITS[u.kind].eyeQ, R: vehicle.sight, ig: 1.2, tank: u });
      else for (const m of u.men) if (m.state === OK && !(u.state === 'broken'))
        out.push({ x: m.x, y: m.y, z: this.T.groundAt(m.x, m.y) + manObserver(this.T, m).eyeH, q: UNITS[u.kind].eyeQ * (m.supp >= RULES.supp.pinned ? 0.4 : 1), R: RULES.spot.R, ig: m.inB ? RULES.building.ignore : 1.2, scoped: m.w === 'sniper' });
    }
    return out;
  }
  spotChance(eyes, x, y, base, top, mult, ig, still, target, sight, firing = false) {
    let best = 0;
    const night = this.lighting?.spotting;
    // A shooter's own brief flash supplies a separate cue. Sustained light can identify the body.
    const clarity = night ? smoothstep(night.darkest, night.fullLight, lightAt(x, y, this.t, this, !firing)) : 1;
    const cue = night && firing ? (1 - clarity) * night.cueChance : 0;
    if (sight) sight.cueChance = 0;
    for (const e of eyes) {
      const d = dist(e.x, e.y, x, y); if (d > e.R) continue;
      let pb = clamp(1.15 - d / e.R, 0.04, 1) * e.q * mult * (still && d > 60 ? clamp(1.3 - d / 250, 0.1, 1) : 1);   // a still, silent target is hard to pick out at range
      if (clarity < 1) {
        const effective = e.scoped ? lerp(clarity, 1, night.scopeRelief) : clarity;
        const range = lerp(night.darkRange, e.R, effective);
        pb *= lerp(night.darkChance, 1, effective) * (1 - smoothstep(range * night.rangeFade, range, d));
      }
      const flash = cue && d < night.cueRange ? cue * (1 - smoothstep(night.cueFade, night.cueRange, d)) : 0;
      if (pb <= best && d >= 25 && !flash) continue;
      const L = battleLOS(this, e.x, e.y, e.z, x, y, base, top, e.ig, ig, e.tank, target);
      if (L.frac <= 0) continue;
      if (flash && sight) sight.cueChance = Math.max(sight.cueChance, flash * Math.exp(-night.cueConceal * L.conceal));
      let p = pb * Math.pow(L.frac, 0.6) * Math.exp(-1.6 * L.conceal);
      if (d < 25 && L.smoke < 1) p = Math.max(p, 0.8);      // this close he is seen, unless smoke lies between
      if (p > best) {
        best = p;
        if (sight) sight.distance = d;
      }
    }
    return best;
  }
  observeTarget(eyes, sight, unit, target, height, mult, ignore, still, firing) {
    const S = RULES.spot, t = this.t, { x, y } = target, vehicle = target === unit;
    const base = this.T.groundAt(x, y), near = vehicle ? S.confirmTank : S.confirmInfantry;
    const roll = this.rng();
    const identified = roll < this.spotChance(eyes, x, y, base, base + height, mult, ignore, still, vehicle ? unit : null, sight, firing);
    if (!identified && (roll >= sight.cueChance || target.visT > t)) return;
    if (identified && (sight.distance <= near || target.visT > t || t - (target.glimpseAt ?? -Infinity) <= S.confirmWithin)) {
      target.visT = t + S.hold;
      target.glimpseAt = null;
      return;
    }
    // Only a body glimpse can contribute to confirmation. A firing cue reports a patch of ground.
    if (identified) target.glimpseAt = t;
    if (unit.roughContact?.t === t) return;
    const grid = S.roughGrid;
    unit.roughContact = {
      x: Math.min(this.map.w, (Math.floor(x / grid) + .5) * grid),
      y: Math.min(this.map.h, (Math.floor(y / grid) + .5) * grid),
      t,
    };
  }
  stepSpotting() {
    const S = RULES.spot, B = RULES.building, t = this.t, sight = { distance: Infinity };
    for (let side = 0; side < 2; side++) {
      const eyes = this.eyes(1 - side);      // the other side looks at this side's units
      for (const u of this.units) {
        if (u.side !== side || !u.alive || u.carrierUid != null) continue;
        const vehicle = VEHICLES[u.kind];
        let seen = false, vt = -1;
        if (vehicle) {
          const firing = t - u.firedT < S.fired;
          const mult = (u.kind === 'tank' ? 1.6 : 1.3) * (Math.abs(u.speed) > 0.3 ? 1.6 : 1) * (firing ? 3 : 1);
          this.observeTarget(eyes, sight, u, u, vehicle.height, mult, 1.2, false, firing);
          seen = u.visT > t;
        } else {
          for (const m of u.men) {
            if (m.state !== OK) continue;
            const firing = t - m.firedT < S.fired;
            let mult = STANCE_SPOT[m.stance] * (m.moving ? (u.low ? RULES.sneakSpot : 1.6) : 1) * (firing ? 3 : 1);
            if (m.inB) mult *= firing ? B.spotFiring : B.spot;
            if ((u.fireMode === 'hold' || u.fireMode === 'ambush') && !firing && !m.moving) mult *= 0.5;
            this.observeTarget(eyes, sight, u, m, STANCE_H[m.stance], mult, m.inB ? B.ignore : 1.2, !firing && (!m.moving || u.low), firing);
            if (m.visT > vt) vt = m.visT;
          }
          u.visT = vt; seen = vt > t;      // the team is in sight for as long as any of its men is
        }
        if (seen) {
          u.roughContact = null;
          if (!u.lastSeen || t - u.lastSeen.t > 20) {      // first seen, or seen again after a while out of sight
            const at = this.nearestLandmark(u.x, u.y).name;
            this.ev({ type: 'spotted', side: 1 - side, uid: u.uid, x: u.x, y: u.y, kind: u.kind, at });
            this.say(1 - side, 'spotted', `Enemy ${contactLabel(u.kind)} spotted at ${at}`, u.x, u.y);
          }
          if (!u.stood || dist(u.stood.x, u.stood.y, u.x, u.y) > STOOD) u.stood = { x: u.x, y: u.y, t };      // where, and since when, the enemy has seen it standing where it stands
          u.lastSeen = { x: u.x, y: u.y, t, men: vehicle ? 0 : u.men.filter(m => m.state === OK && m.visT > t).length };
        }
      }
      // the fallen are seen where they fell once anyone looks closely
      for (const m of this.men) if (m.side === side && m.state !== OK && m.state !== WITHDRAWN && !m.bodySeen) for (const e of eyes) if (dist(e.x, e.y, m.x, m.y) < 45) { m.bodySeen = true; break; }
    }
  }
  roughContacts(side) {
    const out = [];
    for (const u of this.units) {
      const c = u.roughContact;
      if (u.side !== side && c && u.visT <= this.t && this.t - c.t < RULES.spot.roughLife) out.push({ ...c, uid: u.uid });
    }
    return out;
  }
  // what a side knows of the enemy: units in sight now (age 0) and those seen within the last minute. still: the
  // seconds the unit had stood within a few metres of that place when it was last seen
  contacts(side) {
    const out = [], t = this.t;
    for (const u of this.units) {
      if (u.side === side || !u.lastSeen || (!u.alive && u.withdrawnAt === undefined)) continue;
      const vis = u.visT > t, age = vis ? 0 : Math.max(1, Math.round(t - u.lastSeen.t));
      if (age > RULES.spot.lastSeen) continue;
      out.push({ id: 'c' + u.uid, uid: u.uid, kind: u.kind, x: vis ? u.x : u.lastSeen.x, y: vis ? u.y : u.lastSeen.y, age, men: u.lastSeen.men, moving: vis && u.moving, firing: vis && t - u.firedAt < 3, inBuilding: vis && u.bld >= 0, still: u.stood ? Math.round(u.lastSeen.t - u.stood.t) : 0 });
    }
    return out;
  }

  // ---- flags and the end -------------------------------------------------------------------------------------
  stepFlags(dt) {
    const R = RULES.flag;
    for (const f of this.flags) {
      const n = [0, 0];
      for (const m of this.men) if (m.state === OK && m.unit.carrierUid == null && m.unit.state !== 'broken' && m.unit.state !== 'pinned' && dist(m.x, m.y, f.x, f.y) <= f.r) n[m.side]++;
      f.n = n;
      const taker = n[0] && !n[1] ? 0 : n[1] && !n[0] ? 1 : -1;
      if (taker >= 0 && taker !== f.owner) {
        if (f.capBy !== taker) { f.capBy = taker; f.prog = 0; }
        f.prog += dt / R.capture;
        if (f.prog >= 1) {
          f.owner = taker; f.prog = 0; f.capBy = -1;
          this.say(-1, 'flag', `${this.sides[taker].name} took ${f.name}`, f.x, f.y); this.ev({ type: 'flag', side: taker, id: f.id, x: f.x, y: f.y });
        }
      } else if (f.prog > 0) { f.prog = Math.max(0, f.prog - dt / R.decay); if (!f.prog) f.capBy = -1; }
    }
  }
  held(side) { return this.flags.filter(f => f.owner === side).length; }
  get deadline() { return this.churchHoldUntil ?? this.matchTime; }
  strength(side) { let n = 0; for (const u of this.units) if (u.side === side && u.alive && u.state !== 'broken') n++; return n; }
  checkEnd(dt = 0) {
    if (this.over) return;
    const A = this.attacker, D = this.defender;
    const end = (winner, reason) => {
      this.over = { winner, reason, t: this.t, flags: [this.held(0), this.held(1)] };
      this.say(-1, 'end', winner === null ? `Draw: ${reason}` : `${this.sides[winner].name} ${this.wadiObjective ? 'win' : 'wins'}: ${reason}`);
      this.ev({ type: 'end', winner });
    };
    if (this.control) {
      const blue = this.strength(0), red = this.strength(1);
      if (blue !== red && (!blue || !red)) return end(blue ? 0 : 1, 'the opposing force broke');
      if ((!blue && !red) || this.t + 1e-8 >= this.matchTime) {
        const lead = this.held(0) - this.held(1);
        return lead ? end(lead > 0 ? 0 : 1, 'more crossings held') : end(null, 'crossing control was tied');
      }
      return;
    }
    if (this.church) {
      if (this.churchHoldUntil === null && this.church.owner === A) {
        this.churchHoldUntil = this.t + SCENARIOS.get('church').holdTime;
        this.say(-1, 'churchhold', 'Church captured. Hold it when the three-minute countdown ends.', this.church.x, this.church.y);
        this.ev({ type: 'churchhold' });
      }
      if (!this.units.some(u => u.side === A && u.alive)) return end(D, 'no Blue teams left');
      if (this.t + 1e-8 >= this.deadline) {
        if (this.churchHoldUntil === null) return end(D, 'the Church was never captured');
        return this.church.owner === A ? end(A, 'Church held at the deadline') : end(D, 'Red retook the Church');
      }
      return;
    }
    const objective = SCENARIOS.get(this.scenario)?.objective;
    if (objective === 'hold') {
      if (!this.wadiObjective || !this.started) return;
      const result = stepWadiBattle(this, dt);
      if (result) return end(result.winner, result.reason);
      return;
    }
    if (objective === 'farm') {
      if (this.held(A)) return end(A, 'Farm captured');
      if (!this.units.some(u => u.side === A && u.alive)) return end(D, 'no teams left to take the Farm');
      if (this.t >= this.matchTime) return end(D, 'the Farm held until time ran out');
      return;
    }
    if (this.held(A) === this.flags.length) return end(A, 'all three flags taken');
    for (const s of [A, D]) { const all = this.units.reduce((n, u) => n + (u.side === s ? 1 : 0), 0); if (all - this.strength(s) >= Math.ceil(all * RULES.breakShare)) return end(1 - s, `${this.sides[s].name} force broken`); }
    if (this.t >= this.matchTime) return end(this.held(A) >= 2 ? A : D, this.held(A) >= 2 ? 'two flags held at the end' : 'the defence held');
  }

  // ---- one step ----------------------------------------------------------------------------------------------
  step(dt = RULES.dt) {
    if (this.over) return;
    this.startBattle();
    if (this.map.scenery?.wadi && this.T.navRect) this.nav.build(this.T.navRect);
    this.t += dt; this.tickN++;
    for (const m of this.men) { m.px = m.x; m.py = m.y; }
    for (const u of this.units) { u.px = u.x; u.py = u.y; }
    for (const v of this.vehicles) { v.pdir = v.dir; v.ptdir = v.tdir; }
    // neither side always acts first: the order of the units flips every tick
    const us = this.units, n = us.length, fwd = (this.tickN & 1) === 0;
    for (let i = 0; i < n; i++) {
      const u = us[fwd ? i : n - 1 - i];
      if (!u.alive || u.carrierUid != null) continue;
      if (isVehicle(u.kind)) stepVehicle(this, u, dt);
      else { this.stepUnit(u, dt); if (u.mission && u.alive) stepMortar(this, u); }
    }
    for (const v of this.vehicles) syncPassengers(this, v);
    if (this.mines.length) stepMines(this);
    if (this.tickN % SPOT_EVERY === 0) this.stepSpotting();
    stepCombat(this, dt, fwd);
    stepShells(this, dt);
    stepArtillery(this, dt);
    stepRounds(this);
    stepSmoke(this, dt);
    if (this.flares.length) stepFlares(this);
    if (this.tickN % MORALE_EVERY === 0) { stepFlameFires(this); stepMorale(this, MORALE_EVERY * dt); detectMines(this); }
    for (const u of this.units) {
      if (u.special) stepSpecial(this, u);
      if (u.resite) stepResite(this, u);
    }
    this.stepFlags(dt);
    for (let i = this.fires.length - 1; i >= 0; i--) if (this.fires[i].until <= this.t) this.fires.splice(i, 1);
    // The UI can drain events at any frame rate. Flash lifetime belongs to the fixed simulation clock.
    while (this.lightFlashes.length && this.lightFlashes[0].until <= this.t) this.lightFlashes.shift();
    this.checkEnd(dt);
  }

  // a short fingerprint of the whole state, for the determinism test
  hash() {
    let h = 2166136261 >>> 0;
    const mix = (v) => { h ^= Math.round(v * 100) | 0; h = Math.imul(h, 16777619) >>> 0; };
    for (const m of this.men) { mix(m.x); mix(m.y); mix(m.state); mix(m.supp); }
    for (const u of this.units) {
      mix(u.x); mix(u.y); mix(u.morale);
      if (isVehicle(u.kind)) mix(u.hp);
      if (u.crew) for (const member of Object.values(u.crew)) { mix(member.state); mix(member.supp); }
      if (u.carrierUid != null) mix(u.carrierUid + 1);
      if (u.kind === 'humvee') { mix(u.he); mix(u.smk); }
      if (u.flares !== undefined) mix(u.flares);
      if (u.resite) { mix(u.resite.position); mix(u.resite.readyAt); }
      if (u.order.boardCarrierUid != null) mix(u.order.boardCarrierUid + 1);
      if (u.withdrawnAt !== undefined) mix(u.withdrawnAt);
    }
    for (const f of this.flags) mix(f.owner);
    for (const m of this.mines) { mix(m.x); mix(m.y); mix(m.kind === 'ap' ? 1 : 2); mix(m.spent ? 1 : 0); }
    if (this.illumination) {
      mix(this.illumination.left); mix(this.illumination.readyAt);
      for (const f of this.flares) { mix(f.x); mix(f.y); mix(f.start); mix(f.until); mix(f.phase); }
    }
    if (this.lullUntil !== null) mix(this.lullUntil);
    if (this.wave) {
      const { index, current, nextAt, history, flareCalls, withdrawing } = this.wave;
      mix(index); mix(nextAt); mix(history.length); mix(flareCalls);
      if (current) {
        mix(current.nextArrival); mix(current.firstContactAt ?? -1); mix(Number(current.timedOut));
        mix(Number(current.cueGiven)); mix(current.contacts.size); mix(current.breaches.size);
        for (const a of current.arrivals) { mix(a.at); mix(a.x); mix(a.y); }
      }
      for (const { entry } of withdrawing) mix(entry.uid);
    }
    if (this.wadiObjective) {
      const { overrunLeft, dawnStarted } = this.wadiObjective;
      mix(overrunLeft ?? -1); mix(Number(dawnStarted));
    }
    return h;
  }
}
