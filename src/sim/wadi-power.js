import { OK } from './data.js';
import { dist } from '../util.js';

const EPS = 1e-8;

export function createWadiPower(rules) {
  return { rules, warningAt: null, outageAt: null, restoredAt: null, repair: null };
}

export function wadiPowerPhase(power, time) {
  if (!power || power.warningAt === null || time < power.warningAt) return 'on';
  if (power.restoredAt !== null && time >= power.restoredAt) return 'restored';
  return time + EPS < power.warningAt + power.rules.flickerTime ? 'warning' : 'off';
}

export function wadiLampFactor(power, light, time) {
  if (!power || power.rules.lamp !== light.id) return 1;
  const phase = wadiPowerPhase(power, time);
  if (phase === 'off') return 0;
  if (phase === 'warning') return Math.floor((time - power.warningAt) * 6) % 2 ? 0.9 : 0.24;
  return 1;
}

export function canRestoreWadiPower(unit, side) {
  return !!unit && unit.side === side && unit.kind === 'rifle' && unit.alive && unit.carrierUid == null &&
    !unit.fleeing && unit.state !== 'broken' && unit.state !== 'pinned' && unit.men.some(man => man.state === OK);
}

function report(game, type, text, at) {
  game.say(game.defender, type, text, at.x, at.y);
  game.ev({ type, side: game.defender, x: at.x, y: at.y });
}

export function stepWadiPower(game) {
  const power = game.wadiPower, current = game.wave?.current;
  if (!power || power.restoredAt !== null) return;
  const { rules } = power, site = game.map.powerSite;
  if (power.warningAt === null) {
    if (current?.number !== rules.wave || game.t + EPS < current.startsAt + rules.warningDelay) return;
    power.warningAt = game.t;
    const lamp = game.map.fixedLights.find(light => light.id === rules.lamp);
    report(game, 'wadi-power-warning', 'East gate lamps are flickering.', lamp);
  }
  if (wadiPowerPhase(power, game.t) !== 'off') return;
  if (power.outageAt === null) {
    power.outageAt = game.t;
    report(game, 'wadi-power-out', 'East gate lights out. Send a rifle squad to the service yard or cover the sector with flares.', site);
  }
  const atSite = unit => canRestoreWadiPower(unit, game.defender) && !unit.path && !unit.moving &&
    dist(unit.x, unit.y, site.x, site.y) <= rules.repairRadius;
  if (power.repair && !atSite(game.units[power.repair.uid])) power.repair = null;
  if (!power.repair) {
    const squad = game.units.find(atSite);
    if (!squad) return;
    power.repair = { uid: squad.uid, readyAt: game.t + rules.repairTime };
  }
  if (game.t + EPS < power.repair.readyAt) return;
  power.restoredAt = game.t;
  power.repair = null;
  report(game, 'wadi-power-restored', 'East gate lights restored.', site);
}
