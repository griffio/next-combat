// Repeatable pre-rework measurements for Hold the Wadi. Run: node tools/fob-wadi-baseline.mjs [seed]
// This is a reporting tool, not part of the test chain; it does not alter game state or gameplay files.
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES, WADI_TERRAIN, WADI_WAVES, WADI_WIRE } from '../src/sim/data.js';
import { SCENARIOS } from '../src/sim/scenarios.js';
import { lightAt } from '../src/sim/light.js';
import { emptyWadi } from './fob-wadi-fixture.mjs';

const seed = Number(process.argv[2] ?? SCENARIOS.get('fob-wadi').seed);
const dt = RULES.dt;
const game = new Game({ scenario: 'fob-wadi', seed });
const setup = SCENARIOS.get('fob-wadi');
const toc = game.flags[0];

const geometry = {
  seed,
  map: { w: game.map.w, h: game.map.h, terrainSize: WADI_TERRAIN.size },
  camera: setup.camera,
  toc: { x: toc.x, y: toc.y, owner: toc.owner },
  zones: game.map.zones,
  entryLanes: game.map.entryLanes.map(({ id, name, spawn, waypoints }) => ({ id, name, spawn, waypoints })),
  wire: WADI_WIRE,
  waveSchedule: WADI_WAVES.schedule,
};

// The same isolated approach measurement used by fob-wadi-script-test.mjs: defender fire is held,
// and the first fighter to reach the outer wire is timed in the wave's own scheduled light level.
const approaches = [];
for (const [index, spec] of WADI_WAVES.schedule.entries()) {
  const isolated = new Game({ scenario: 'fob-wadi', seed });
  const commander = new ScriptedCommander(isolated, isolated.attacker);
  isolated.wave.index = index - 1;
  isolated.wave.nextAt = isolated.t = spec.start;
  for (const unit of isolated.units) isolated.setFireMode(unit.side, unit.id, 'hold');
  const wire = WADI_WIRE.belts.at(-1)[0];
  let front = Infinity, reachedAt = null;
  while (!isolated.over && !isolated.wave.current?.timedOut && isolated.t < spec.start + spec.limit + dt) {
    commander.tick(dt);
    isolated.step();
    for (const unit of isolated.units) if (unit.wave && unit.kind === 'fighter' && unit.alive) front = Math.min(front, unit.y);
    if (front <= wire) { reachedAt = isolated.t; break; }
  }
  approaches.push({
    wave: index + 1, scheduledStart: spec.start, firstFighterAtOuterWire: reachedAt,
    secondsFromStart: reachedAt === null ? null : +(reachedAt - spec.start).toFixed(2),
    frontY: Number.isFinite(front) ? +front.toFixed(2) : null,
  });
}

const laneAssignments = [];
let laneWave = -1;
const played = new Game({ scenario: 'fob-wadi', seed });
const commanders = played.sides.map((_, side) => new ScriptedCommander(played, side));
while (!played.over && played.t < WADI_WAVES.firstLight + 180) {
  for (const commander of commanders) commander.tick(dt);
  played.step();
  const current = played.wave.current;
  if (current && current.number !== laneWave) {
    laneWave = current.number;
    laneAssignments.push({
      wave: current.number,
      arrivals: current.arrivals.map(({ id, kind, lane, at, x, y }) => ({ id, kind, lane, at, x, y })),
    });
  }
}

const waves = played.wave.history.map(wave => ({
  wave: wave.number,
  startsAt: +wave.startsAt.toFixed(2),
  firstContactAt: wave.firstContactAt === null ? null : +wave.firstContactAt.toFixed(2),
  secondsToContact: wave.firstContactAt === null ? null : +(wave.firstContactAt - wave.startsAt).toFixed(2),
  clearedAt: wave.clearedAt === null ? null : +wave.clearedAt.toFixed(2),
  secondsToClear: wave.clearedAt === null ? null : +(wave.clearedAt - wave.startsAt).toFixed(2),
  timedOut: wave.timedOut,
  losses: wave.losses,
  casualties: wave.casualties,
  flares: wave.flares,
  withdrew: wave.withdrew,
}));

const lightPoints = {
  TOC: [toc.x, toc.y],
  gate: [500, 280],
  caneWest: [446, 408],
  crossDitch: [459, 380],
  northPass: [500, 780],
  westRidge: [285, 535],
  eastRidge: [715, 535],
};
const ambient = [0, 220, 440, 660, 880, 1140, 1200].map(t => {
  const probe = emptyWadi(seed);
  return { t, value: lightAt(500, 500, t, probe) };
});
const baseLight = Object.fromEntries(Object.entries(lightPoints).map(([name, [x, y]]) => {
  const probe = emptyWadi(seed);
  return [name, { x, y, dusk: lightAt(x, y, 0, probe), night: lightAt(x, y, 1140, probe) }];
}));
const flareGame = emptyWadi(seed);
flareGame.startBattle();
flareGame.t = 1132;
const flareOrder = flareGame.order(flareGame.defender, null, { type: 'illumination', x: 446, y: 408 });
flareGame.t = 1140;
const illuminated = Object.fromEntries(Object.entries(lightPoints).map(([name, [x, y]]) => [
  name, lightAt(x, y, flareGame.t, flareGame),
]));

console.log(JSON.stringify({
  geometry,
  ambient,
  baseLight,
  illumination: {
    order: { ok: flareOrder.ok, aim: flareOrder.aim },
    flare: flareGame.flares[0] ?? null,
    samples: illuminated,
  },
  isolatedApproaches: approaches,
  laneAssignments,
  autoplay: {
    result: played.over,
    hash: played.hash(),
    ambientAtEnd: played.ambientLight,
    waves,
  },
}, null, 2));
