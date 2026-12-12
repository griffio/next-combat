import { dist } from '../util.js';
import { OK, W, WADI_SCRIPT as R } from './data.js';
import { lightAt } from './light.js';
import { battleLOS } from './vehicle-cover.js';

const stage = (points, wait = 0, action = null, kind = 'move', ownPoints = null) => ({ points, wait, action, kind, ownPoints });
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
        const stages = this.makeRoute(unit, current, entry === coverGroup);
        this.routes.set(unit.uid, {
          stages, index: 0, arrivalAt: null, retryAt: 0, progressAt: g.t, x: unit.x, y: unit.y,
          darkWaitLeft: R.darkWaitTotal, waitStage: -1, darkUntil: 0,
        });
      }
      this.stepRoute(unit, this.routes.get(unit.uid));
    }
  }

  makeRoute(unit, wave, cover) {
    const { map } = this.commander.g;
    const lanes = map.entryLanes;
    const lane = lanes.find(entry => entry.id === unit.entryLane) ?? lanes[0];
    const orderedLanes = [lane, ...lanes.filter(other => other !== lane)];
    const all = key => orderedLanes.flatMap(entry => entry[key]);
    const exits = orderedLanes.map(entry => entry.waypoints.at(-1));
    const route = [stage(exits, 0, null, 'route', [lane.waypoints.at(-1)])];
    if (unit.kind === 'technical') {
      route.push(stage([lane.vehicleStage], R.vehicleWait, 'vehicleFire', 'vehicle', [lane.vehicleStage]));
      if (wave.number < R.vehiclePushWave) return route;
    } else {
      if (cover && !wave.finalRush) route.push(stage(all('cover'), R.coverWait, null, 'cover', lane.cover));
      route.push(stage(all('crossing'), wave.finalRush ? 0 : R.crossDitchWait,
        unit.kind === 'rpg' && !wave.finalRush ? 'emplacement' : null, 'crossing', lane.crossing));
    }
    route.push(stage(all('approach'), unit.kind === 'technical' ? R.vehicleApproachWait : 0,
        unit.kind === 'technical' ? 'vehicleFire' : null, 'approach', lane.approach),
      stage(orderedLanes.map(entry => entry.breach), unit.kind === 'technical' ? R.vehicleBreachWait : 0,
        unit.kind === 'technical' ? 'vehicleFireFob' : null, 'breach', [lane.breach]),
      stage(orderedLanes.map(entry => entry.inside), unit.kind === 'technical' ? R.vehicleBreachWait : 0,
        unit.kind === 'technical' ? 'vehicleFireFob' : null, 'inside', [lane.inside]),
      stage(lane.objective, 0, null, 'objective', lane.objective));
    return route;
  }

  // Public light and authored points only: no defender positions are consulted.
  legExposure(unit, point) {
    const { g } = this.commander;
    let exposure = 0;
    for (const t of [0.35, 0.7, 1]) {
      const x = unit.x + (point[0] - unit.x) * t, y = unit.y + (point[1] - unit.y) * t;
      exposure = Math.max(exposure, lightAt(x, y, g.t, g, false));
    }
    return exposure;
  }

  minExposure(unit, target) {
    return Math.min(...target.points.map(point => this.legExposure(unit, point)));
  }

  pathExposure(path) {
    const { g } = this.commander;
    let exposure = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(length / 12));
      for (let j = 0; j <= steps; j++) {
        const t = j / steps;
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        exposure = Math.max(exposure, lightAt(x, y, g.t, g, false));
      }
    }
    return exposure;
  }

  orderedPoints(unit, target) {
    return target.points
      .map((point, index) => ({
        point, index,
        score: this.legExposure(unit, point) - (target.kind === 'cover' ? R.coverBonus : 0)
        + (target.ownPoints && !target.ownPoints.includes(point) ? R.laneChangePenalty : 0),
      }))
      .sort((a, b) => a.score - b.score || a.index - b.index)
      .map(entry => entry.point);
  }

  shouldHold(unit, target, job) {
    const { g } = this.commander, wave = this.wave;
    if (!wave || wave.finalRush || job.darkWaitLeft <= 0) return false;
    if (g.ambientLight > R.darkAmbient) return false;
    if (!['route', 'cover', 'crossing', 'approach'].includes(target.kind)) return false;
    return this.minExposure(unit, target) > R.exposedLight;
  }

  stepRoute(unit, job) {
    const commander = this.commander, { g } = commander;
    const target = job.stages[job.index];
    if (!target) return;
    if (job.arrivalAt === null && !unit.path && target.points.some(point => near(unit, point))) job.arrivalAt = g.t;
    if (job.arrivalAt === null && this.shouldHold(unit, target, job) &&
        (job.destination === null || !unit.path)) {
      if (job.waitStage !== job.index) {
        job.waitStage = job.index;
        const wait = Math.min(R.darkWait, job.darkWaitLeft);
        job.darkUntil = g.t + wait;
        job.darkWaitLeft -= wait;
      }
      if (g.t < job.darkUntil) {
        if (this.minExposure(unit, target) <= R.exposedLight) job.darkUntil = 0;
        else {
          commander.give(unit.id, 'hold', unit.x, unit.y);
          return;
        }
      }
    }
    if (job.arrivalAt !== null) {
      if (target.action === 'vehicleFire') this.fireAtFob(unit);
      else if (target.action === 'vehicleFireFob') {
        const lane = g.map.entryLanes.find(entry => entry.id === unit.entryLane) ?? g.map.entryLanes[0];
        this.fireAtFob(unit, lane.objective);
      }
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
    let best = null;
    for (const point of this.orderedPoints(unit, target)) {
      const [x, y] = point;
      const order = { type: 'rush', x, y };
      const plan = g.plan(unit.side, unit.id, order);
      if (!plan.ok || !plan.path.length || dist(...plan.end, x, y) > R.waypointRadius) continue;
      const exposure = this.pathExposure(plan.path);
      const score = exposure + (target.ownPoints && !target.ownPoints.includes(point) ? R.laneChangePenalty : 0);
      if (!best || score < best.score) best = { point, order, score };
      if (exposure <= R.exposedLight) break;
    }
    if (best) {
      commander.jobs.delete(unit.id);  // The previous route ended short or stopped making progress.
      if (commander.give(unit.id, best.order.type, best.point[0], best.point[1])) {
        job.destination = best.point;
        job.progressAt = g.t;
      }
    }
  }

  fireAtFob(unit, targets = null) {
    const { g } = this.commander;
    const lane = g.map.entryLanes.find(entry => entry.id === unit.entryLane) ?? g.map.entryLanes[0];
    const points = targets ?? [lane.breach];
    const eye = g.T.groundAt(unit.x, unit.y) + 2;
    for (const [x, y] of points) {
      if (dist(unit.x, unit.y, x, y) > W.hmg.eff - 10) continue;
      const base = g.T.groundAt(x, y);
      const los = battleLOS(g, unit.x, unit.y, eye, x, y, base, base + 1.6, 3, 1.2, unit);
      if (los.frac <= 0.1) continue;
      return this.commander.give(unit.id, 'fire', x, y);
    }
    return false;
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
