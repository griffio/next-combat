import { OK, RULES, isVehicle } from './data.js';
import { stepWadiWaves } from './wadi-waves.js';
import { stepWadiPower } from './wadi-power.js';

const EPS = 1e-8;

export function createWadiObjective(rules) {
  return { rules, overrunLeft: null, dawnStarted: false };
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
      objectiveEvent(game, 'wadi-recapture', 'Command post recovered.');
    }
    return;
  }
  if (objective.overrunLeft === null) {
    objective.overrunLeft = objective.rules.overrunTime;
    objectiveEvent(game, 'wadi-overrun', 'Command post lost. Retake it before the countdown ends.');
  } else {
    const left = objective.overrunLeft - dt;
    objective.overrunLeft = left <= EPS ? 0 : left;
  }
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
  if (objective.overrunLeft === 0) return { winner: game.attacker, reason: 'the command post was overrun' };
  if (marinesBroken(game)) return { winner: game.attacker, reason: 'the Marine force broke' };
  if (!objective.dawnStarted && game.t + EPS >= objective.rules.dawnAt) {
    objective.dawnStarted = true;
    objectiveEvent(game, 'wadi-dawn', 'First light. Hold the command post.');
  }
  if (game.t + EPS >= game.matchTime && game.flags[0].owner === game.defender) {
    const reason = game.t > game.matchTime + EPS ? 'the Marines recovered the command post after dawn'
      : 'the Marines held the command post at dawn';
    objectiveEvent(game, 'wadi-relief', objective.rules.reliefLine);
    return { winner: game.defender, reason };
  }
  if (game.t + EPS < game.matchTime) stepWadiWaves(game);
  stepWadiPower(game);
}
