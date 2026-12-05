// Pick one thrower for a group selection using the same aim the sim will validate on release.
export function handFlareAim(game, side, selected, x, y) {
  let best = null, nearest = Infinity, refusal = null;
  for (const uid of selected) {
    const unit = game.units[uid];
    if (unit?.side !== side || unit.flares === undefined) continue;
    const aim = game.plan(side, unit.id, { type: 'flare', x: x === undefined ? unit.x : x, y: y === undefined ? unit.y : y });
    if (!aim.ok) { refusal ??= aim; continue; }
    const distance = aim.distance + aim.shortfall;
    if (!best || distance < nearest || (distance === nearest && unit.uid < best.unit.uid)) {
      nearest = distance;
      best = { unit, aim };
    }
  }
  return best ?? { unit: null, aim: refusal ?? { ok: false, why: 'Select a rifle squad with hand flares' } };
}
