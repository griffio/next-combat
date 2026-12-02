import { explode } from '../sim/combat.js';
import { RULES, W } from '../sim/data.js';
import { Game } from '../sim/game.js';
import { ScriptedCommander } from '../sim/scripted.js';

export const FIREFIGHT = {
  id: 'mill-bridge-v1',
  scenario: 'mill-crossing',
  seed: 52,
  sky: 'overcast',
  warmup: 3,
  start: 194,
  end: 209,
  camera: { name: 'mill bridge firefight', x: 496, y: 531, dx: 34, dy: -19, span: 165 },
};

const tickAt = seconds => Math.round(seconds / RULES.dt);
const firstCapturedTick = tickAt(FIREFIGHT.start);
const preparedTick = tickAt(FIREFIGHT.start - FIREFIGHT.warmup);
// The scheduled impacts run through the ordinary terrain and effects code for this replay.
const impacts = [[195.75, 454, 549], [200.65, 563, 537], [205.30, 452, 475]]
  .map(([seconds, x, y]) => ({ tick: tickAt(seconds), x, y }));

export class FirefightReplay {
  constructor() {
    this.game = new Game({ scenario: FIREFIGHT.scenario, seed: FIREFIGHT.seed });
    this.commanders = [0, 1].map(side => new ScriptedCommander(this.game, side));
    this.game.startBattle();
    this.nextImpact = 0;
    this.activity = { shots: 0, smoke: 0, impacts: 0 };
  }

  prepare(budgetMs) {
    this.stepTo(preparedTick, null, performance.now() + budgetMs);
    return this.game.tickN === preparedTick;
  }

  advance(seconds, onEvent) {
    const elapsed = Math.max(0, seconds) / RULES.dt;
    const whole = Math.floor(elapsed + 1e-8);
    const tick = Math.min(tickAt(FIREFIGHT.end), preparedTick + whole);
    this.stepTo(tick, onEvent);
    return tick === tickAt(FIREFIGHT.end) ? 1 : Math.max(0, elapsed - whole);
  }

  stepTo(tick, onEvent, deadline = Infinity) {
    const g = this.game;
    while (!g.over && g.tickN < tick && performance.now() < deadline) {
      for (const commander of this.commanders) commander.tick(RULES.dt);
      g.step(RULES.dt);
      const impact = impacts[this.nextImpact];
      if (impact?.tick === g.tickN) {
        explode(g, impact.x, impact.y, W.mortar, null);
        this.nextImpact++;
      }
      for (const event of g.events) {
        if (g.tickN >= firstCapturedTick && Math.abs(event.x - 511) <= 115 && Math.abs(event.y - 522) <= 110) {
          if (event.type === 'shot') this.activity.shots++;
          if (event.type === 'smoke') this.activity.smoke++;
          if (event.type === 'explosion') this.activity.impacts++;
        }
        if (onEvent) onEvent(event);
      }
      g.events.length = 0;
    }
  }
}
