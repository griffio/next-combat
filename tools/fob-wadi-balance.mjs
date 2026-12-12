import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { RULES, WADI_DEFENCE, WADI_FOB_LIGHTS, WADI_LIGHT, WADI_MARINES, WADI_OBJECTIVE, WADI_SCRIPT, WADI_TERRAIN, WADI_WAVES, WADI_WIRE } from '../src/sim/data.js';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { wadiWaveSummaries } from '../src/sim/wadi-waves.js';

export const DEPLOYMENTS = {
  standard: () => {},
  'gate-nest': game => {
    const nest = game.map.positions.find(position => position.name === 'Gate nest');
    const result = game.deploy(game.defender, 'G1', nest.x, nest.y);
    if (!result.ok) throw new Error(`gate-nest deployment refused: ${result.why}`);
  },
};

export function runBalanceMatch(seed, deployment = 'standard', dt = RULES.dt) {
  const game = new Game({ scenario: 'fob-wadi', seed, marineForce: WADI_MARINES.force });
  const deploy = DEPLOYMENTS[deployment];
  if (!deploy) throw new Error(`unknown deployment ${deployment}`);
  deploy(game);
  const commanders = game.sides.map((_, side) => new ScriptedCommander(game, side));
  let attackerToc = 0, defenderToc = 0;
  while (!game.over && game.t < WADI_WAVES.firstLight + 180) {
    for (const commander of commanders) commander.tick(dt);
    game.step(dt);
    if (game.flags[0].owner === game.attacker) attackerToc += dt;
    else if (game.flags[0].owner === game.defender) defenderToc += dt;
  }
  const waves = wadiWaveSummaries(game);
  const losses = game.sides.map((side, index) => side.lost);
  return {
    seed, deployment,
    winner: game.over?.winner === null ? 'draw' : game.over?.winner === game.attacker ? 'attacker' : 'marines',
    reason: game.over?.reason ?? 'unfinished',
    time: +((game.over?.t ?? game.t)).toFixed(2),
    waves: waves.length,
    waveReached: game.wave?.current?.number ?? waves.length,
    losses,
    toc: { attackerSeconds: +attackerToc.toFixed(1), defenderSeconds: +defenderToc.toFixed(1) },
    flares: game.wave?.flareCalls ?? 0,
    waveFlares: waves.reduce((sum, wave) => sum + wave.flares, 0),
    withdrew: waves.reduce((sum, wave) => sum + wave.withdrew, 0),
    hash: game.hash(),
  };
}

export function runBalance({ deployment = 'standard', seeds = [], dt = RULES.dt } = {}) {
  const matches = seeds.map(seed => runBalanceMatch(seed, deployment, dt));
  const mean = key => matches.reduce((sum, match) => sum + match[key], 0) / Math.max(1, matches.length);
  const marineWins = matches.filter(match => match.winner === 'marines').length;
  return {
    configuration: {
      scenario: 'fob-wadi', deployment, seeds, fixedStep: dt,
      marineForce: WADI_MARINES,
      terrain: WADI_TERRAIN,
      wire: WADI_WIRE,
      objective: WADI_OBJECTIVE,
      fixedLightSources: WADI_FOB_LIGHTS,
      waves: WADI_WAVES,
      script: WADI_SCRIPT,
      defence: WADI_DEFENCE,
      lighting: WADI_LIGHT,
    },
    summary: {
      matches: matches.length,
      marineWins,
      attackerWins: matches.filter(match => match.winner === 'attacker').length,
      draws: matches.filter(match => match.winner === 'draw').length,
      marineWinRate: +(marineWins / Math.max(1, matches.length)).toFixed(3),
      meanTime: +mean('time').toFixed(1),
      meanWaveReached: +mean('waveReached').toFixed(2),
      meanAttackerTocSeconds: +(matches.reduce((sum, match) => sum + match.toc.attackerSeconds, 0) / Math.max(1, matches.length)).toFixed(1),
      meanFlares: +mean('flares').toFixed(1),
      meanLosses: [0, 1].map(side => +(matches.reduce((sum, match) => sum + match.losses[side], 0) / Math.max(1, matches.length)).toFixed(1)),
    },
    matches,
  };
}

function parseSeeds(text) {
  if (!text) return Array.from({ length: 30 }, (_, i) => 41 + i);
  if (/^\d+\s*-\s*\d+$/.test(text)) {
    const [from, to] = text.split('-').map(Number);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }
  return text.split(',').map(value => Number(value.trim())).filter(Number.isFinite);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const value = name => args.find(arg => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
  const deployment = value('deployment') ?? 'standard';
  const seeds = parseSeeds(value('seeds'));
  const out = value('out');
  const result = runBalance({ deployment, seeds });
  const json = JSON.stringify(result, null, 2) + '\n';
  if (out) writeFileSync(out, json);
  console.log(JSON.stringify(result.summary));
}