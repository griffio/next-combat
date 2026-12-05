import { dist } from '../util.js';
import { OK, W, WADI_SCRIPT as R } from './data.js';

const stage = (points, wait = 0, action = null) => ({ points, wait, action });
const near = (unit, point) => dist(unit.x, unit.y, ...point) <= R.waypointRadius;

export class WadiScript {
  constructor(commander) {
    this.commander = commander;
    this.wave = null;
    this.routes = new Map();
    this.nextAt = 0;
  }

  tick() {
    const { g } = this.commander, wave = g.wave;
    const current = wave?.current;
    if (!g.started || g.over || !current || current.timedOut || g.t < this.nextAt ||
      (wave.phase !== 'inbound' && wave.phase !== 'engaged')) return;
    this.nextAt = g.t + R.interval;
    if (this.wave !== current) {
      this.wave = current;
      this.routes.clear();
      this.commander.jobs.clear();
    }
    const fighters = current.arrivals.filter(entry => entry.kind === 'fighter');
    const coverGroup = fighters.at(-1);
    for (const entry of current.arrivals) {
      const unit = entry.uid === null ? null : g.units[entry.uid];
      if (!unit?.alive || unit.wadiExit || unit.fleeing || unit.state === 'broken' ||
        unit.state === 'pinned' || unit.immob || unit.carrierUid != null) continue;
      if (!this.routes.has(unit.uid)) {
        const stages = this.makeRoute(unit, current, entry === fighters[0], entry === coverGroup);
        this.routes.set(unit.uid, { stages, index: 0, arrivalAt: null, retryAt: 0, progressAt: g.t, x: unit.x, y: unit.y });
      }
      this.stepRoute(unit, this.routes.get(unit.uid));
    }
  }

  makeRoute(unit, wave, lead, cover) {
    const { map } = this.commander.g, points = map.waveWaypoints;
    const lane = map.entryLanes.find(entry => entry.id === unit.entryLane);
    const exit = [lane, ...map.entryLanes.filter(other => other !== lane)].map(entry => entry.waypoints.at(-1));
    const route = [stage(exit)];
    const byLane = group => [group[lane.id], ...Object.values(group).filter(point => point !== group[lane.id])];
    if (unit.kind === 'technical') {
      route.push(stage(byLane(points.gravel), R.vehicleWait));
      if (wave.number < R.vehiclePushWave) return route;
    } else {
      if (cover && !wave.finalRush) route.push(stage(byLane(points.cover), R.coverWait));
      const crossing = lead ? [points.crossDitch.centre, ...byLane(points.crossDitch).filter(point => point !== points.crossDitch.centre)] : byLane(points.crossDitch);
      route.push(stage(crossing, wave.finalRush ? 0 : R.crossDitchWait,
        unit.kind === 'rpg' && !wave.finalRush ? 'emplacement' : null));
    }
    route.push(stage(points.approach), stage(points.insideGate), stage(points.objective));
    return route;
  }

  stepRoute(unit, job) {
    const commander = this.commander, { g } = commander;
    const target = job.stages[job.index];
    if (!target) return;
    if (job.arrivalAt === null && !unit.path && target.points.some(point => near(unit, point))) job.arrivalAt = g.t;
    if (job.arrivalAt !== null) {
      const wait = target.action === 'emplacement' && this.fireAtProp(unit) ? R.emplacementWait : target.wait;
      if (g.t < job.arrivalAt + wait) return;
      job.index++;
      job.arrivalAt = null;
      job.retryAt = g.t;
      job.destination = null;
      return;
    }
    if (dist(unit.x, unit.y, job.x, job.y) >= R.progressDistance) {
      job.x = unit.x;
      job.y = unit.y;
      job.progressAt = g.t;
    }
    if (g.t < job.retryAt || (unit.path && g.t < job.progressAt + R.stalledAfter)) return;
    job.retryAt = g.t + R.retryAfter;
    const points = target.points;
    const first = (points.indexOf(job.destination) + 1) % points.length;
    for (let i = 0; i < points.length; i++) {
      const point = points[(first + i) % points.length];
      const [x, y] = point;
      const order = { type: 'rush', x, y };
      const plan = g.plan(unit.side, unit.id, order);
      if (!plan.ok || !plan.path.length || dist(...plan.end, x, y) > R.waypointRadius) continue;
      commander.jobs.delete(unit.id);  // The previous route ended short or stopped making progress.
      if (commander.give(unit.id, order.type, x, y)) {
        job.destination = point;
        job.progressAt = g.t;
        return;
      }
    }
  }

  fireAtProp(unit) {
    const { g } = this.commander;
    const launcher = unit.men.find(man => man.state === OK && man.w === 'rocket');
    if (!launcher || !unit.rockets) return false;
    const prop = g.buildings.filter(b => b.kind === 'bastion' && b.state < 2)
      .map(b => ({ b, d: dist(launcher.x, launcher.y, b.x, b.y) }))
      .filter(({ d }) => d >= W.rpg.min && d <= W.rpg.eff)
      .sort((a, b) => a.d - b.d)[0]?.b;
    return !!prop && this.commander.give(unit.id, 'fire', prop.x, prop.y);
  }
}
