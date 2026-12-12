import { dist } from '../util.js';
import { OK, WADI_DEFENCE as R, WADI_WIRE } from './data.js';
import { lightAt } from './light.js';

const flareRadius = WADI_WIRE.outerRadius + R.flareSetback;
const closestTo = (point, a, b) => dist(a.x, a.y, point.x, point.y) - dist(b.x, b.y, point.x, point.y);

export class WadiDefence {
  constructor(commander) {
    this.commander = commander;
    this.nextAt = 0;
    this.nextFlare = 0;
    this.lastContact = null;
    this.resitedLull = null;
  }

  tick() {
    const { g, side } = this.commander;
    if (!g.started || g.over || g.t < this.nextAt) return;
    this.nextAt = g.t + R.interval;
    const { current, phase } = g.wave;
    if (!current) return;
    if (phase === 'lull') this.resite(current.number);
    else if (phase === 'inbound' || phase === 'engaged') {
      const toc = g.flags[0];
      const contacts = [...g.contacts(side).filter(contact => contact.age === 0), ...g.roughContacts(side)]
        .filter(contact => dist(contact.x, contact.y, toc.x, toc.y) >= flareRadius).sort((a, b) => closestTo(toc, a, b));
      if (contacts.length) this.lastContact = { ...contacts[0], wave: current.number };
      if (!current.timedOut && g.ambientLight < R.flareLight && g.t >= this.nextFlare) {
        for (const contact of contacts) if (this.illuminate(contact)) {
          this.nextFlare = g.t + R.flareInterval;
          break;
        }
      }
    }
    this.recoverToc();
  }

  illuminate({ x, y }) {
    const { g, side } = this.commander;
    const order = { type: 'illumination', x, y };
    const aim = g.plan(side, null, order);
    if (!aim.ok || lightAt(x, y, g.t + aim.readyIn, g, false) >= R.flareLight) return false;
    if (g.men.some(man => man.side === side && man.state === OK &&
      dist(man.x, man.y, x, y) < aim.radius)) return false;
    return g.order(side, null, order).ok;
  }

  resite(wave) {
    const { g, side } = this.commander, contact = this.lastContact;
    if (!contact || contact.wave !== wave || g.lullUntil === null || g.lullUntil === this.resitedLull) return;
    const choices = [];
    for (const unit of this.commander.of('mg')) {
      const currentDistance = dist(unit.x, unit.y, contact.x, contact.y);
      for (const nest of g.map.positions) {
        if (nest.kind !== 'nest' || nest.id === unit.position) continue;
        const gain = currentDistance - dist(nest.x, nest.y, contact.x, contact.y);
        if (gain >= R.resiteGain || unit.position < 0) choices.push({ unit, nest, gain });
      }
    }
    choices.sort((a, b) => b.gain - a.gain);
    for (const { unit, nest } of choices) {
      const order = { type: 'resite', x: nest.x, y: nest.y };
      if (g.plan(side, unit.id, order).ok && g.order(side, unit.id, order).ok) {
        this.resitedLull = g.lullUntil;
        return;
      }
    }
  }

  recoverToc() {
    const commander = this.commander, { g, side } = commander, toc = g.flags[0];
    if (toc.owner === side || toc.n?.[side]) return;
    const rifles = commander.of('rifle').filter(unit => unit.state !== 'pinned');
    if (rifles.some(unit => unit.path && dist(unit.order.x, unit.order.y, toc.x, toc.y) < toc.r)) return;
    rifles.sort((a, b) => closestTo(toc, a, b));
    for (const unit of rifles) {
      for (const [x, y] of g.map.waveWaypoints.objective) {
        const plan = g.plan(side, unit.id, { type: 'rush', x, y });
        if (plan.ok && dist(...plan.end, toc.x, toc.y) < toc.r && commander.give(unit.id, 'rush', x, y)) return;
      }
    }
  }
}
