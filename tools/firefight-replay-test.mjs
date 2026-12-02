import assert from 'node:assert/strict';
import { RULES } from '../src/sim/data.js';
import { FIREFIGHT, FirefightReplay } from '../src/ui/firefight-replay.js';

function capture(cadence) {
  const replay = new FirefightReplay(), g = replay.game;
  assert.equal(g.scenario, FIREFIGHT.scenario);
  assert.equal(g.seed, FIREFIGHT.seed);
  assert.equal(replay.prepare(Infinity), true);
  assert.equal(g.tickN, Math.round((FIREFIGHT.start - FIREFIGHT.warmup) / RULES.dt));
  const revision = g.T.revision, positions = g.men.map(m => [m.x, m.y]);
  const duration = FIREFIGHT.end - FIREFIGHT.start + FIREFIGHT.warmup;
  const events = [];
  const record = event => {
    if (['shot', 'smoke', 'explosion'].includes(event.type)) events.push([g.tickN, event.type, event.x, event.y]);
  };
  for (let elapsed = 0; elapsed < duration; elapsed += cadence) {
    const k = replay.advance(elapsed, record);
    assert.ok(k >= 0 && k <= 1, 'capture interpolates between simulation ticks');
  }
  replay.advance(duration, record);
  assert.equal(g.tickN, Math.round(FIREFIGHT.end / RULES.dt));
  assert.ok(g.T.revision > revision);
  assert.equal(replay.activity.impacts, 3);
  assert.ok(replay.activity.shots >= 30 && replay.activity.smoke > 0, 'the clip contains local gunfire and smoke');
  assert.ok(g.men.some((m, i) => Math.hypot(m.x - positions[i][0], m.y - positions[i][1]) > 5
    && Math.abs(m.x - 511) < 115 && Math.abs(m.y - 522) < 110), 'infantry moves in the filmed area');
  return { events, activity: replay.activity, terrainRevision: g.T.revision, positions: g.men.map(m => [m.x, m.y, m.hp]) };
}

assert.deepEqual(capture(1 / 60), capture(1 / 24), 'the same elapsed segment plays identically at different render rates');
console.log('Firefight replay: identical simulation and local events at 60 and 24 FPS, including movement, smoke and terrain impacts.');
