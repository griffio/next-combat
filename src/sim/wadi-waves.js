import { dist, makeRng } from '../util.js';
import { DEAD, DOWN, isVehicle, OK, RULES, STAND, STANCE_H, UNITS, VEHICLES, WADI_WIRE, WITHDRAWN } from './data.js';
import { MC, vehicleNavClass } from './nav.js';
import { fleeAlong } from './morale.js';
import { abandonTechnical } from './combat.js';

const EPS = 1e-8;     // tolerate round-off on fixed-step times
const due = (time, target) => time + EPS >= target;

export function createWadiWaves(rules, seed) {
  return {
    rules, rng: makeRng(seed), index: -1, phase: 'ready', current: null,
    nextAt: rules.schedule[0].start, counts: {}, history: [], flareCalls: 0,
  };
}

function announce(g, type, text, at = null) {
  g.say(g.defender, type, text, at?.x, at?.y);
  g.ev({ type, side: g.defender, wave: g.wave.index + 1, ...(at && { x: at.x, y: at.y }) });
}

export function countWadiCasualties(g) {
  const counts = g.sides.map(() => 0);
  for (const man of g.men) if (man.state === DOWN || man.state === DEAD) counts[man.side]++;
  for (const vehicle of g.vehicles) {
    for (const member of Object.values(vehicle.crew ?? {})) {
      if (member.state === DOWN || member.state === DEAD) counts[vehicle.side]++;
    }
  }
  return counts;
}

function summarizeWave(g, clearedAt) {
  const current = g.wave.current;
  const { number, startsAt, firstContactAt, timedOut, arrivals } = current;
  return { number, startsAt, firstContactAt, clearedAt, timedOut,
    losses: g.sides.map((s, side) => s.lost - current.lostAtStart[side]),
    casualties: countWadiCasualties(g).map((count, side) => count - current.casualtiesAtStart[side]),
    flares: g.wave.flareCalls - current.flaresAtStart,
    withdrew: arrivals.filter(({ uid }) => uid !== null && g.units[uid].withdrawnAt !== undefined).length };
}

export function wadiWaveSummaries(g) {
  const { history, current } = g.wave;
  return current && current.number > history.length ? [...history, summarizeWave(g, null)] : history;
}

function startWave(g, wave) {
  const spec = wave.rules.schedule[++wave.index];
  const startsAt = Math.max(wave.nextAt, spec.start);
  const lanes = [...g.map.entryLanes];
  for (let i = lanes.length - 1; i > 0; i--) {
    const j = wave.rng.int(0, i);
    [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
  }
  const { arrivalGap, stagingDepth } = wave.rules;
  const arrivalEvery = spec.arrivalEvery ?? wave.rules.arrivalEvery;
  // Fill each arrival packet with one group per lane. Mix kinds between packets.
  const remaining = { ...spec.force };
  const arrivals = [];
  while (Object.values(remaining).some(n => n > 0)) {
    for (const kind of Object.keys(remaining)) {
      if (remaining[kind] <= 0) continue;
      remaining[kind]--;
      const slot = arrivals.length % lanes.length, packet = Math.floor(arrivals.length / lanes.length);
      const lane = lanes[slot];
      const count = wave.counts[kind] = (wave.counts[kind] ?? 0) + 1;
      const depth = packet * stagingDepth;
      arrivals.push({ kind, id: UNITS[kind].letter + count, lane: lane.id, depth,
        x: lane.spawn[0], y: lane.spawn[1] + depth,
        at: startsAt + packet * arrivalEvery + slot * arrivalGap, uid: null });
    }
  }
  g.setWadiLull();
  wave.current = {
    number: wave.index + 1, startsAt, timeoutAt: startsAt + spec.limit, finalRush: !!spec.finalRush,
    arrivals, nextArrival: 0, firstContactAt: null, timedOut: false,
    contactReported: false, wireReported: false,
    lostAtStart: g.sides.map(s => s.lost), casualtiesAtStart: countWadiCasualties(g), flaresAtStart: wave.flareCalls,
  };
  wave.phase = 'inbound';
  announce(g, 'wave-inbound', `Wave ${wave.current.number} inbound`);
}

function beginLull(g, wave) {
  const next = wave.rules.schedule[wave.index + 1];
  if (!next || g.flags[0].owner !== g.defender || !due(g.t, next.start - wave.rules.lull)) return;
  wave.phase = 'lull';
  wave.nextAt = Math.max(next.start, g.t + wave.rules.lull);
  g.setWadiLull(wave.nextAt);
  g.resupplyFlares();
  announce(g, 'wave-lull', 'Lull before the next wave');
}

function leaveMap(g, u) {
  if (u.passengerUid != null) {
    const squad = g.units[u.passengerUid];
    u.passengerUid = squad.carrierUid = null;
    leaveMap(g, squad);
  }
  Object.assign(u, { alive: false, path: null, moving: false, withdrawnAt: g.t, visT: -1, roughContact: null, fit: 0 });
  if (isVehicle(u.kind)) { u.speed = 0; u.target = null; }
  for (const man of u.men) if (man.state === OK) {
    Object.assign(man, { state: WITHDRAWN, target: null, moving: false, inB: false });
  }
}

function atLaneExit(g, rules, u, depth) {
  if (u.visT > g.t) return false;
  return g.map.entryLanes.some(({ spawn: [x, y] }) => {
    const crest = y - rules.stagingDepth;
    if (u.y < crest || dist(u.x, u.y, x, y) > rules.exitRadius + depth) return false;
    return u.men.every(m => m.state !== OK ||
      (m.visT <= g.t && m.y >= crest && dist(m.x, m.y, u.x, u.y) <= rules.exitRadius));
  });
}

function screenedAt(g, eyes, x, y, height) {
  const floor = g.T.groundAt(x, y);
  return eyes.every(eye => dist(eye.x, eye.y, x, y) > eye.R ||
    g.T.los(eye.x, eye.y, eye.z, x, y, floor, floor + height, eye.ig).frac === 0);
}

function withdraw(g, rules, arrival, u) {
  const lanes = g.map.entryLanes;
  const cls = isVehicle(u.kind) ? vehicleNavClass(u.kind) : MC.INF;
  if (u.carrierUid != null) return;     // exits along with the carrier or after a dismount
  if (u.kind === 'technical' && u.immob) {
    abandonTechnical(g, u);
    u.withdrawnAt = g.t;
    u.visT = -1;
    return;
  }
  if (!u.wadiExit) {
    u.wadiExit = { retryAt: g.t };
    u.path = null;
    u.order = g.startOrder(u);
    if (!isVehicle(u.kind)) g.setFireMode(u.side, u.id, 'hold');
  }
  // Depart only behind a crest and after the last fit man has reached the exit unseen.
  if (atLaneExit(g, rules, u, arrival.depth)) {
    leaveMap(g, u);
    return;
  }
  if (!due(g.t, u.wadiExit.retryAt)) return;
  u.wadiExit.retryAt = g.t + rules.rerouteEvery;
  const height = VEHICLES[u.kind]?.height ?? STANCE_H[STAND];
  const nearby = g.map.waveWaypoints.withdrawal.filter(([x, y]) => u.y <= y + rules.screenedExitRadius &&
    g.nav.passable(cls, x, y));
  const eyes = nearby.length ? g.eyes(g.defender) : [];
  const screened = nearby.filter(point => screenedAt(g, eyes, ...point, height));
  if (screened.some(point => dist(u.x, u.y, ...point) <= rules.screenedExitRadius) &&
    u.visT <= g.t && screenedAt(g, eyes, u.x, u.y, height) &&
    u.men.every(m => m.state !== OK || (m.visT <= g.t && screenedAt(g, eyes, m.x, m.y, height)))) {
    leaveMap(g, u);
    return;
  }
  if (u.path) return;
  const ordered = [...screened, ...lanes.map(lane => lane.spawn)]
    .sort((a, b) => dist(u.x, u.y, ...a) - dist(u.x, u.y, ...b));
  for (const point of ordered) {
    const path = g.nav.find(cls, u.x, u.y, ...point);
    if (!path || path.partial || path.length < 2) continue;
    if (!isVehicle(u.kind)) {
      fleeAlong(g, u, path);
      break;
    }
    if (g.order(u.side, u.id, { type: 'rush', x: point[0], y: point[1] }).ok && u.path) break;
  }
}

function reportContacts(g, current) {
  if (current.contactReported && current.wireReported) return;
  const [west, east] = WADI_WIRE.limits;
  const innerWire = WADI_WIRE.belts[0][0] - WADI_WIRE.width / 2;
  const seenInside = target => target.visT > g.t && target.y < innerWire && target.x >= west && target.x <= east;
  for (const { uid } of current.arrivals) {
    if (uid === null) continue;
    const unit = g.units[uid];
    const reported = unit.lastSeen || g.t - (unit.roughContact?.t ?? -Infinity) < RULES.spot.roughLife;
    if (!current.contactReported && reported) {
      current.contactReported = true;
      announce(g, 'wave-contact', 'Contact front', unit.lastSeen ?? unit.roughContact);
    }
    if (!current.wireReported && unit.alive && unit.carrierUid == null) {
      const breach = isVehicle(unit.kind) ? (seenInside(unit) ? unit : null)
        : unit.men.find(man => man.state === OK && seenInside(man));
      if (breach) {
        current.wireReported = true;
        announce(g, 'wadi-wire', 'Wire breached', breach);
      }
    }
    if (current.contactReported && current.wireReported) return;
  }
}

export function stepWadiWaves(g) {
  const wave = g.wave;
  if (!wave) return;
  if (wave.phase === 'cleared') return beginLull(g, wave);
  if (wave.phase === 'ready' || wave.phase === 'lull') {
    if (!due(g.t, wave.nextAt)) return;
    startWave(g, wave);
  }
  const current = wave.current;
  const { arrivals } = current;
  while (current.nextArrival < arrivals.length && due(g.t, arrivals[current.nextArrival].at)) {
    const entry = arrivals[current.nextArrival++];
    const unit = g.spawn(g.attacker, entry.id, entry.kind, entry.x, entry.y, g.map.spawns.attack.face);
    entry.uid = unit.uid;
    unit.wave = current.number;
    unit.entryLane = entry.lane;
  }
  reportContacts(g, current);
  if (wave.phase === 'inbound' && (current.contactReported || arrivals.some(({ uid }) => {
    if (uid === null) return false;
    const u = g.units[uid];
    return u.lastSeen || u.hitAt >= current.startsAt || u.firedAt >= current.startsAt || u.firedT >= current.startsAt;
  }))) {
    wave.phase = 'engaged';
    current.firstContactAt = g.t;
  }
  const live = arrivals.filter(({ uid }) => uid !== null && g.units[uid].alive);
  if (live.length && !current.timedOut && due(g.t, current.timeoutAt)) {
    current.timedOut = true;
    announce(g, 'wave-withdrawal', `Wave ${current.number} withdrawing`);
  }
  for (const entry of live) {
    const u = g.units[entry.uid];
    if (current.timedOut || u.state === 'broken' || u.wadiExit) withdraw(g, wave.rules, entry, u);
  }
  if (current.nextArrival < arrivals.length || live.some(({ uid }) => g.units[uid].alive)) return;
  wave.history.push(summarizeWave(g, g.t));
  wave.phase = 'cleared';
  announce(g, 'wave-clear', `Wave ${current.number} cleared`);
  beginLull(g, wave);
}
