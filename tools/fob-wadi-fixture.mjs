import { Game } from '../src/sim/game.js';
import { makeRng } from '../src/util.js';

// Geometry and lighting probes supply their own units and use the original seeded stream.
export function emptyWadi(seed) {
  const game = new Game({ scenario: 'fob-wadi', seed });
  game.wave = null;
  game.wadiObjective = null;
  game.units.length = game.men.length = game.vehicles.length = game.roster.length = game.rosterI = 0;
  game.sides[0].force = {};
  game.rng = makeRng(seed);
  return game;
}
