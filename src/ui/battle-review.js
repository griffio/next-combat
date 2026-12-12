import { isVehicle } from '../sim/data.js';

const PRIORITY = {
  'wadi-overrun': 10, 'wadi-recapture': 10, churchhold: 9, 'wadi-wire': 9, flag: 8,
  'wadi-dawn': 8, 'wave-clear': 7, tankdead: 6, wiped: 6, ambush: 5, breach: 5, flame: 3, mine: 4, state: 3, collapse: 2,
};
const FIRST_CONTACT_MILESTONES = new Set(['flag', 'churchhold', 'wadi-overrun', 'wadi-recapture', 'wadi-wire']);

function copyMoment(game, event) {
  return {
    ...event, t: game.t,
    flags: game.flags.map(({ id, name, x, y, owner }) => ({ id, name, x, y, owner })),
    sides: game.sides.map(({ id }) => ({
      units: game.units.filter(u => u.side === id && u.alive && u.carrierUid == null).map(({ x, y }) => ({ x, y })),
      contacts: game.contacts(id),
    })),
  };
}

export class BattleReview {
  constructor(side) {
    this.side = side;
    this.logIndex = 0;
    this.firstContact = null;
    this.events = [];
    this.finish = null;
    this.intercepts = [];
  }

  record(game) {
    if (this.logIndex === game.log.length) return;
    const recent = game.log.slice(this.logIndex);
    this.logIndex = game.log.length;
    if (!this.firstContact) {
      const event = recent.find(e => (e.type === 'spotted' || e.type === 'wave-contact') && e.side === this.side);
      if (event) this.firstContact = copyMoment(game, event);
    }
    const best = recent.reduce((a, e) => {
      if (e.side >= 0 && e.side !== this.side) return a;
      if (e.type === 'state' && !e.text.endsWith(' broken')) return a;
      return (PRIORITY[e.type] || 0) > (PRIORITY[a?.type] || 0) ? e : a;
    }, null);
    if (best) this.events.push(copyMoment(game, best));
    const end = recent.find(e => e.type === 'end');
    if (end) this.finish = copyMoment(game, end);
  }

  turningPoints() {
    const ranked = [...this.events].sort((a, b) => PRIORITY[b.type] - PRIORITY[a.type] || b.t - a.t);
    const first = this.firstContact;
    const milestoneAtFirstContact = first && ranked.some(m => m.t === first.t && FIRST_CONTACT_MILESTONES.has(m.type));
    const moments = first && !milestoneAtFirstContact ? [first] : [];
    for (const moment of ranked) {
      if (moments.length === 3) break;
      if (moments.some(m => m.t === moment.t || (m.type === moment.type && Math.abs(m.t - moment.t) < 15 && Math.hypot(m.x - moment.x, m.y - moment.y) < 45))) continue;
      moments.push(moment);
    }
    if (moments.length < 3 && this.finish && !moments.some(m => m.t === this.finish.t)) moments.push(this.finish);
    return moments.sort((a, b) => a.t - b.t);
  }

  interceptAt(time) {
    return this.intercepts.filter(i => i.heardAt <= time).reduce((latest, i) => !latest || latest.heardAt <= i.heardAt ? i : latest, null);
  }
}

// The sim has yet to advance at this point. Keep unit/men links and the RNG state for an exact restart.
export function saveDeployment(game) {
  return { ...structuredClone({ units: game.units, mines: game.mines, ...(game.wave && { wadiFinale: game.wave.finale }) }),
    rng: game.rng.clone() };
}

export function restoreDeployment(game, deployment) {
  const { units, mines } = structuredClone({ units: deployment.units, mines: deployment.mines });
  game.units = units;
  game.vehicles = units.filter(u => isVehicle(u.kind));
  game.men = units.flatMap(u => u.men);
  game.mines = mines;
  game.rng = deployment.rng.clone();
  if (game.wave && deployment.wadiFinale) game.wave.finale = structuredClone(deployment.wadiFinale);
}

