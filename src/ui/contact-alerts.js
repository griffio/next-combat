import { contactLabel, isVehicle } from '../sim/data.js';

// Choose one report per stop. A friendly unit in trouble takes priority over a sighting in the same tick.
export function contactStopReport(game, side) {
  let sighting;
  for (const event of game.events) {
    if (event.side !== side) continue;
    const { type, x, y } = event;
    if (type === 'spotted') {
      sighting ??= { x, y, text: `Enemy ${contactLabel(event.kind)} spotted near ${event.at}` };
    } else if (type === 'underfire' || type === 'ricochet' || type === 'penetration' || type === 'tankdead') {
      const unit = event.uid != null ? game.units[event.uid] : game.unit(side, event.id ?? 'T1');
      if (!unit) continue;
      const { name } = game.nearestLandmark(x, y);
      const action = type === 'tankdead' ? 'destroyed' : type !== 'underfire' ? 'hit' : unit.state === 'pinned' ? 'pinned' : 'under fire';
      return { x, y, uid: unit.uid, text: `${unit.label} ${action} near ${name}` };
    }
  }
  return sighting ?? null;
}

// Real-time batching keeps 4× play readable. Store report snapshots, never live enemy positions.
export class ContactAlerts {
  constructor(side) { this.side = side; this.pending = []; this.pulses = []; this.flushAt = Infinity; this.lastTone = -Infinity; }
  push(event, now) {
    if (!['spotted', 'ambush'].includes(event.type) || event.side !== this.side) return;
    const ambush = event.type === 'ambush';
    const report = { type: event.type, uid: event.uid, kind: event.kind, at: event.at, x: event.x, y: event.y, time: now,
      ...(ambush ? { id: event.id, forced: event.forced, text: event.text } : {}),
      colour: ambush ? event.forced ? '#e8705a' : '#6fb1e6' : '#e6b455' };
    const previous = this.pending.findIndex(p => p.type === event.type && p.uid === event.uid);
    if (previous < 0) this.pending.push(report);
    else if (ambush) this.pending[previous] = report;
    if (ambush) this.pulses = this.pulses.filter(p => p.type !== 'ambush' || p.uid !== report.uid);
    this.pulses.push(report); this.pulses = this.pulses.slice(-24);
    this.flushAt = Math.min(this.flushAt, now + (ambush ? .15 : .6));
  }
  active(now) { this.pulses = this.pulses.filter(p => now - p.time < 5); return this.pulses; }
  flush(now) {
    if (now < this.flushAt) return { alerts: [], tone: false };
    const groups = new Map();
    for (const p of this.pending) {
      const key = p.type === 'ambush' ? `ambush:${p.uid}` : `${contactLabel(p.kind)}:${p.at}`;
      const g = groups.get(key) || { ...p, count: 0 }; g.count++; groups.set(key, g);
    }
    this.pending = []; this.flushAt = Infinity;
    // Urgent reports go into the feed last so a busy batch cannot immediately evict them.
    const priority = p => p.type === 'ambush' && p.forced ? 3 : isVehicle(p.kind) ? 2 : p.type === 'ambush' ? 1 : 0;
    const alerts = [...groups.values()].sort((a, b) => priority(a) - priority(b)).map(p => ({
      x: p.x, y: p.y,
      ...(p.type === 'ambush' ? { uid: p.uid, cls: p.forced ? 'ambush-disrupted' : 'ambush' } : { cls: 'contact' }),
      text: p.type === 'ambush' ? p.text : `Enemy ${!isVehicle(p.kind) && p.count > 1 ? p.count + ' infantry teams' : contactLabel(p.kind)} spotted near ${p.at}`,
    }));
    const tone = alerts.length > 0 && now - this.lastTone >= 4;
    if (tone) this.lastTone = now;
    return { alerts, tone };
  }
}
