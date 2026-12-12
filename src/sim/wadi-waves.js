import { dist } from '../util.js';
import { DEAD, DOWN, isVehicle, OK, STAND, STANCE_H, UNITS, VEHICLES, WADI_WIRE, WITHDRAWN } from './data.js';
import { MC, vehicleNavClass } from './nav.js';
import { fleeAlong } from './morale.js';
import { abandonTechnical } from './combat.js';

const EPS = 1e-8;     // tolerate round-off on fixed-step times
const due = (time, target) => time + EPS >= target;

export function createWadiWaves(rules, seed, varied = false) {
  const final = varied ? rules.finaleVariants[(seed >>> 0) % rules.finaleVariants.length]
    : rules.schedule.find(wave => wave.finalRush);
  return {
    rules, finale: { lanes: [...final.lanes], stagger: final.stagger }, index: -1, phase: 'ready', current: null,
    nextAt: rules.schedule[0].start, counts: {}, history: [], flareCalls: 0, withdrawing: [],
  };
}

function sectorName(g, id) {
  return g.map.entryLanes?.find(lane => lane.id === id)?.name ?? id;
}

function sectorAt(g, x, y) {
  const toc = g.flags[0];
  const dx = x - toc.x, dy = y - toc.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : (dy > 0 ? 'south' : 'north');
}

function announce(g, type, text, at = null, sector = null) {
  g.say(g.defender, type, text, at?.x, at?.y, sector ? { sector } : null);
  g.ev({ type, side: g.defender, wave: g.wave.index + 1, ...(at && { x: at.x, y: at.y }), ...(sector && { sector }) });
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
    sectors: [...new Set(arrivals.map(a => a.lane))],
    losses: g.sides.map((s, side) => s.lost - current.lostAtStart[side]),
    casualties: countWadiCasualties(g).map((count, side) => count - current.casualtiesAtStart[side]),
    flares: g.wave.flareCalls - current.flaresAtStart,
    withdrew: arrivals.filter(({ uid }) => uid !== null && g.units[uid].withdrawnAt !== undefined).length };
}

export function wadiWaveSummaries(g) {
  const { history, current } = g.wave;
  return current && current.number > history.length ? [...history, summarizeWave(g, null)] : history;
}

export function wadiLullReport(g) {
  if (!g.wave || g.over || g.lullUntil === null || due(g.t, g.lullUntil)) return null;
  const contact = g.wave.current?.lastReport;
  const walls = new Map();
  for (const bay of g.buildings) {
    if (bay.kind !== 'bastion' || bay.hp >= bay.hp0) continue;
    const sector = sectorAt(g, bay.x, bay.y);
    if (!walls.has(sector)) walls.set(sector, { sector, damaged: 0, breached: 0 });
    walls.get(sector)[bay.state === 2 ? 'breached' : 'damaged']++;
  }
  const fit = g.units.filter(unit => unit.side === g.defender && unit.alive && !unit.fleeing &&
    unit.state !== 'broken' && unit.state !== 'pinned' && unit.men.some(man => man.state === OK));
  return {
    seconds: Math.ceil(g.lullUntil - g.t - EPS),
    contact: contact ? { ...contact, name: sectorName(g, contact.sector) } : null,
    walls: [...walls.values()],
    fit: fit.map(unit => unit.id),
  };
}

function startWave(g, wave) {
  const spec = wave.rules.schedule[++wave.index];
  const startsAt = Math.max(wave.nextAt, spec.start);
  const { arrivalGap, stagingDepth } = wave.rules;
  const { lanes: sectorIds, stagger = arrivalGap } = spec.finalRush ? wave.finale : spec;
  const lanes = sectorIds.map(id => g.map.entryLanes.find(lane => lane.id === id));
  const arrivalEvery = spec.arrivalEvery ?? wave.rules.arrivalEvery;
  // Mix kinds between packets. Stagger the second front so its contact interrupts the first.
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
      const [ox, oy] = lane.outward ?? [0, 1];
      arrivals.push({ kind, id: UNITS[kind].letter + count, lane: lane.id, depth,
        x: lane.spawn[0] + ox * depth, y: lane.spawn[1] + oy * depth,
        facing: lane.facing ?? g.map.spawns.attack.face,
        at: startsAt + packet * arrivalEvery + slot * stagger, uid: null });
    }
  }
  g.setWadiLull();
  wave.current = {
    number: wave.index + 1, startsAt, timeoutAt: startsAt + spec.limit, finalRush: !!spec.finalRush,
    arrivals: arrivals.sort((a, b) => a.at - b.at), nextArrival: 0, firstContactAt: null, timedOut: false,
    cueGiven: false, contacts: new Set(), breaches: new Set(), lastReport: null,
    lostAtStart: g.sides.map(s => s.lost), casualtiesAtStart: countWadiCasualties(g), flaresAtStart: wave.flareCalls,
  };
  wave.phase = 'inbound';
  announce(g, 'wave-inbound', `Wave ${wave.current.number} begins.`);
}

function beginLull(g, wave) {
  const next = wave.rules.schedule[wave.index + 1];
  if (!next || g.flags[0].owner !== g.defender) return;
  wave.phase = 'lull';
  wave.nextAt = Math.max(next.start, g.t + wave.rules.lull);
  g.setWadiLull(wave.nextAt);
  g.resupplyFlares();
  announce(g, 'wave-lull', 'A lull. Check your positions.');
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
  return g.map.entryLanes.some(lane => {
    const [ox, oy] = lane.outward ?? [0, 1];
    const dx = u.x - lane.spawn[0], dy = u.y - lane.spawn[1];
    const along = dx * ox + dy * oy, radius = rules.exitRadius + depth;
    if (along < -rules.stagingDepth || Math.hypot(dx, dy) > radius) return false;
    return u.men.every(m => {
      if (m.state !== OK) return true;
      const mx = m.x - lane.spawn[0], my = m.y - lane.spawn[1];
      return m.visT <= g.t && mx * ox + my * oy >= -rules.stagingDepth &&
        Math.hypot(mx, my) <= radius && dist(m.x, m.y, u.x, u.y) <= rules.exitRadius;
    });
  });
}

function screenedAt(g, eyes, x, y, height) {
  const floor = g.T.groundAt(x, y);
  return eyes.every(eye => dist(eye.x, eye.y, x, y) > eye.R ||
    g.T.los(eye.x, eye.y, eye.z, x, y, floor, floor + height, eye.ig).frac === 0);
}

function withdraw(g, rules, arrival, u) {
  const lanes = g.map.entryLanes;
  const lane = lanes.find(entry => entry.id === u.entryLane) ?? lanes[0];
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
  const [ox, oy] = lane.outward ?? [0, 1];
  const along = (u.x - lane.spawn[0]) * ox + (u.y - lane.spawn[1]) * oy;
  const nearby = (lane.withdrawal ?? g.map.waveWaypoints.withdrawal).filter(([x, y]) => {
    const pointAlong = (x - lane.spawn[0]) * ox + (y - lane.spawn[1]) * oy;
    return pointAlong >= along - rules.screenedExitRadius && g.nav.passable(cls, x, y);
  });
  const eyes = nearby.length ? g.eyes(g.defender) : [];
  const screened = nearby.filter(point => screenedAt(g, eyes, ...point, height));
  if (screened.some(point => dist(u.x, u.y, ...point) <= rules.screenedExitRadius) &&
    u.visT <= g.t && screenedAt(g, eyes, u.x, u.y, height) &&
    u.men.every(m => m.state !== OK || (m.visT <= g.t && screenedAt(g, eyes, m.x, m.y, height)))) {
    leaveMap(g, u);
    return;
  }
  if (u.path) return;
  const ordered = [...screened, ...[lane, ...lanes.filter(other => other !== lane)].map(other => other.spawn)]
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
  const toc = g.flags[0];
  const innerWire = WADI_WIRE.innerRadius ?? 90;
  const seenInside = target => target.visT > g.t &&
    Math.hypot(target.x - toc.x, target.y - toc.y) < innerWire;
  for (const { uid } of current.arrivals) {
    if (uid === null) continue;
    const unit = g.units[uid];
    if (!unit.alive || unit.carrierUid != null) continue;
    const confirmed = unit.lastSeen && unit.lastSeen.t >= (unit.roughContact?.t ?? -Infinity);
    const report = confirmed ? unit.lastSeen : unit.roughContact;
    const last = current.lastReport;
    if (report && (!last || report.t > last.t || (report.t === last.t && confirmed && !last.confirmed))) {
      current.lastReport = { x: report.x, y: report.y, t: report.t, sector: sectorAt(g, report.x, report.y), confirmed: !!confirmed };
    }
    if (unit.lastSeen && unit.visT > g.t) {
      const at = unit.lastSeen;
      const sector = sectorAt(g, at.x, at.y);
      const kind = unit.kind === 'technical' ? 'Technical' : 'Contact';
      const key = `${sector}:${kind}`;
      if (!current.contacts.has(key)) {
        current.contacts.add(key);
        announce(g, 'wave-contact', `${kind} near ${sectorName(g, sector)}.`, at, sector);
      }
    }
    const breach = isVehicle(unit.kind) ? (seenInside(unit) ? unit : null)
      : unit.men.find(man => man.state === OK && seenInside(man));
    if (breach) {
      const sector = sectorAt(g, breach.x, breach.y);
      if (current.breaches.has(sector)) continue;
      current.breaches.add(sector);
      announce(g, 'wadi-wire', `Inside the ${sector} wire.`, breach, sector);
    }
  }
}

export function stepWadiWaves(g) {
  const wave = g.wave;
  if (!wave) return;
  // A straggler keeps withdrawing when the lull or the next wave begins.
  wave.withdrawing = wave.withdrawing.filter(({ entry, summary }) => {
    const unit = g.units[entry.uid];
    if (unit.alive) withdraw(g, wave.rules, entry, unit);
    if (unit.alive) return true;
    if (unit.withdrawnAt !== undefined) summary.withdrew++;
    return false;
  });
  if (wave.phase === 'cleared') return beginLull(g, wave);
  if (wave.phase === 'ready' || wave.phase === 'lull') {
    if (!due(g.t, wave.nextAt)) return;
    startWave(g, wave);
  }
  const current = wave.current;
  const { arrivals } = current;
  while (current.nextArrival < arrivals.length && due(g.t, arrivals[current.nextArrival].at)) {
    const entry = arrivals[current.nextArrival++];
    const unit = g.spawn(g.attacker, entry.id, entry.kind, entry.x, entry.y,
      entry.facing ?? g.map.spawns.attack.face);
    entry.uid = unit.uid;
    unit.wave = current.number;
    unit.entryLane = entry.lane;
    unit.entrySector = entry.lane;
  }
  reportContacts(g, current);
  if (!current.cueGiven && due(g.t, current.startsAt + wave.rules.cueDelay)) {
    current.cueGiven = true;
    if (!current.contacts.size) {
      const { lanes } = wave.rules.schedule[wave.index];
      const where = lanes.length === 1 ? ` beyond the ${lanes[0]} wire` : ' beyond the wire';
      announce(g, 'wave-cue', `Movement${where}.`);
    }
  }
  if (wave.phase === 'inbound' && (current.contacts.size || arrivals.some(({ uid }) => {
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
  if (current.nextArrival < arrivals.length) return;
  const stragglers = live.filter(({ uid }) => g.units[uid].alive);
  if (stragglers.length && (!current.timedOut || !due(g.t, current.timeoutAt + wave.rules.retreatWindow))) return;
  const summary = summarizeWave(g, g.t);
  wave.history.push(summary);
  for (const entry of stragglers) wave.withdrawing.push({ entry, summary });
  wave.phase = 'cleared';
  announce(g, 'wave-clear', `Wave ${current.number} ${stragglers.length ? 'falling back' : 'cleared'}.`);
  beginLull(g, wave);
}
