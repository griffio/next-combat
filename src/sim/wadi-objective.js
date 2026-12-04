import { OK, RULES, isVehicle } from './data.js';
import { stepWadiWaves } from './wadi-waves.js';

const EPS = 1e-8;

export function createWadiObjective(rules) {
  return { rules, overrunLeft: null, contested: false, dawnUntil: null };
}

function objectiveEvent(game, type, text) {
  const { x, y } = game.flags[0];
  game.say(-1, type, text, x, y);
  game.ev({ type, x, y });
}

function stepOverrun(game, dt) {
  const objective = game.wadiObjective, toc = game.flags[0];
  if (toc.owner !== game.attacker) {
    if (objective.overrunLeft !== null) {
      objective.overrunLeft = null;
      objective.contested = false;
      objectiveEvent(game, 'wadi-recapture', 'TOC recovered. Overrun countdown reset.');
    }
    return;
  }
  // Ownership holds through an empty ring. Fit Marines in the ring halt the clock while a recapture is pending.
  const contested = (toc.n?.[game.defender] ?? 0) > 0;
  if (objective.overrunLeft === null) {
    objective.overrunLeft = objective.rules.overrunTime;
    objectiveEvent(game, 'wadi-overrun', 'TOC lost. Overrun countdown started.');
  } else if (!contested) {
    const left = objective.overrunLeft - dt;
    objective.overrunLeft = left <= EPS ? 0 : left;
  }
  if (contested !== objective.contested) {
    objectiveEvent(game, contested ? 'wadi-contest' : 'wadi-overrun-resume',
      contested ? 'TOC challenged. Overrun countdown paused.' : 'TOC still lost. Overrun countdown resumed.');
  }
  objective.contested = contested;
}

function marinesBroken(game) {
  const teams = game.units.filter(unit => unit.side === game.defender);
  // Combat can take out a team's last fit man after movement updated the unit's alive flag this tick.
  const lost = teams.filter(unit => !unit.alive || unit.state === 'broken' ||
    (!isVehicle(unit.kind) && !unit.men.some(man => man.state === OK))).length;
  return teams.length > 0 && lost >= Math.ceil(teams.length * RULES.breakShare);
}

export function stepWadiBattle(game, dt) {
  const objective = game.wadiObjective;
  stepOverrun(game, dt);
  if (objective.overrunLeft === 0) return { winner: game.attacker, reason: 'the TOC was overrun' };
  if (marinesBroken(game)) return { winner: game.attacker, reason: 'the Marine force broke' };
  stepWadiWaves(game);
  const wave = game.wave;
  if (game.flags[0].owner !== game.defender) {
    objective.dawnUntil = null;
    return;
  }
  if (!wave || wave.history.length !== wave.rules.schedule.length || game.t + EPS < objective.rules.dawnAt) return;
  if (objective.dawnUntil === null) {
    objective.dawnUntil = Math.max(game.t, objective.rules.dawnAt) + objective.rules.dawnDuration;
    objectiveEvent(game, 'wadi-dawn', 'Final wave cleared. First light approaching.');
  }
  if (game.t + EPS >= objective.dawnUntil) {
    return { winner: game.defender, reason: 'the Marines held until first light' };
  }
}
