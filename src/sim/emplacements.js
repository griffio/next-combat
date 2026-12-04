import { OK } from './data.js';

export const isEmplacement = (game, unit) => !!game.marineForce && unit.kind === 'mg' && unit.side === game.defender;

// An ordinary Move or Defend to a different point uses the same setup order as the wave controller.
export function isResiteOrder(game, unit, order) {
  if (order.type === 'resite') return true;
  if (!isEmplacement(game, unit) || !['move', 'defend', 'sneak', 'rush'].includes(order.type)) return false;
  const x = Number.isFinite(order.x) ? order.x : unit.x, y = Number.isFinite(order.y) ? order.y : unit.y;
  const nest = game.positionNear(x, y);
  return Math.hypot(x - unit.x, y - unit.y) > 6 || (nest?.kind === 'nest' && nest.id !== unit.position);
}

function nestRoom(game, unit, nest, includeHidden = false) {
  const occupied = game.units.some(other => other !== unit && other.alive && !other.path && !other.fleeing &&
    other.position === nest.id && (includeHidden || other.side === unit.side || other.visT > game.t));
  if (occupied) return { ok: false, why: `${nest.name} is occupied` };
  return game.positionPlan(unit, nest.x, nest.y, includeHidden);
}

export function planResite(game, unit, order) {
  if (!isEmplacement(game, unit)) return { ok: false, why: 're-siting is for Marine MG teams' };
  if (order.type === 'sneak' || order.type === 'rush') return { ok: false, why: 'use Move or Defend to re-site an MG team' };
  if (!game.started || game.over || game.lullUntil === null || game.t >= game.lullUntil) return { ok: false, why: 'MG teams can re-site during a lull' };
  if (unit.state === 'broken' || unit.state === 'pinned' || unit.fleeing || !unit.men.some(man => man.state === OK)) return { ok: false, why: 'the MG team must be fit and steady to re-site' };
  const nest = game.positionNear(order.x, order.y);
  if (nest?.kind !== 'nest') return { ok: false, why: 'choose a free MG nest' };
  if (nest.id === unit.position) return { ok: false, why: 'the team already holds that nest' };
  if (unit.resite && unit.resite.position !== nest.id) return { ok: false, why: 'stop the current re-siting order first' };
  const readyAt = unit.resite?.readyAt ?? game.t + game.marineForce.resiteTime;
  if (readyAt > game.lullUntil + 1e-8) return { ok: false, why: 'not enough time left in the lull' };
  const room = nestRoom(game, unit, nest);
  if (!room.ok) return room;
  return { ...room, name: nest.name, readyAt, eta: Math.max(0, readyAt - game.t), path: [], end: [nest.x, nest.y], bld: -1 };
}

export function orderResite(game, unit, order) {
  const plan = planResite(game, unit, order);
  if (plan.ok && !unit.resite) {
    unit.resite = { position: plan.position, readyAt: plan.readyAt, start: game.t };
    unit.path = null;
    unit.low = false;
    unit.order = { type: 'hold', x: unit.x, y: unit.y, fx: null, fy: null, ambush: unit.fireMode === 'ambush', t: game.t };
    for (const man of unit.men) man.target = null;
    game.say(unit.side, 'resite', `${unit.id} re-siting to ${plan.name}`, unit.x, unit.y);
  }
  return plan;
}

export function stepResite(game, unit) {
  const { position, start, readyAt } = unit.resite;
  const interrupted = game.lullUntil === null || game.t > game.lullUntil + 1e-8 ||
    !unit.alive || unit.hitAt >= start || unit.state === 'pinned' || unit.state === 'broken';
  if (!interrupted && game.t + 1e-8 < readyAt) return;
  unit.resite = null;
  if (!unit.alive) return;
  const nest = game.map.positions[position];
  if (interrupted || !nestRoom(game, unit, nest, true).ok) {
    game.say(unit.side, 'resite', `${unit.id} re-siting interrupted`, unit.x, unit.y);
    return;
  }
  game.placeUnit(unit, nest.x, nest.y, nest.facing);
  game.say(unit.side, 'resite', `${unit.id} ready at ${nest.name}`, nest.x, nest.y);
}
