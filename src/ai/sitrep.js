// What the LLM commander is told. briefing(role): the fixed part (rules, forces, the map), the same all match, so it
// caches. buildSitrep(game, side, memory): the situation right now, built only from what that side has spotted.
import { makeCrossroads } from '../world/crossroads.js';
import { F } from '../world/terrain.js';
import { W, TANK, OOB, UNITS, RULES, OK } from '../sim/data.js';

let MAP = null;
const map = () => MAP || (MAP = makeCrossroads(7));
export const landmarks = () => map().landmarks.map(l => ({ name: l.name, x: l.x, y: l.y }));

// a 25 x 25 character picture of the map, 40 m to a character, north at the top
function asciiMap(m) {
  const T = m.terrain, N = 25, S = m.w / N, rows = [];
  for (let r = 0; r < N; r++) {
    let line = '';
    for (let c = 0; c < N; c++) {
      let b = 0, road = 0, wood = 0, orch = 0, hedge = 0, wall = 0, hi = 0, n = 0;
      for (let y = r * S + 2; y < (r + 1) * S; y += 4) for (let x = c * S + 2; x < (c + 1) * S; x += 4) {
        const i = T.idx(x, y), fl = T.flags[i]; n++;
        if (fl & F.BUILDING) b++; if (fl & F.ROAD) road++; if (fl & F.HEDGE) hedge++; if (fl & F.WALL) wall++;
        if (T.veg[i] > 0.5 && !(fl & F.HEDGE)) wood++; else if (T.veg[i] > 0.2 && !(fl & F.HEDGE)) orch++;
        hi += T.ground[i];
      }
      hi /= n;
      line += b >= 3 ? '#' : road >= 6 ? '=' : wood > n * 0.4 ? 'T' : orch > n * 0.3 ? 't' : wall >= 3 ? 'w' : hedge >= 4 ? 'h' : hi > 13 ? '^' : hi > 8 ? '-' : '.';
    }
    rows.push(String(r * S + S / 2).padStart(4) + ' ' + line);
  }
  return '   y  x: 20 to 980, one character per 40 m\n' + rows.join('\n');
}

function landmarkTable(m) {
  const T = m.terrain;
  const sees = (a, b) => { const g = T.groundAt(b.x, b.y), L = T.los(a.x, a.y, T.groundAt(a.x, a.y) + 1.6, b.x, b.y, g, g + 1.75, 6, 6); return L.frac > 0.3 && L.conceal < 1.5; };
  return m.landmarks.map(l => {
    const flag = m.flags.find(f => f.name === l.name);
    const cover = m.buildings.some(b => Math.hypot(b.x - l.x, b.y - l.y) < 28) ? 'buildings' : T.vegAt(l.x, l.y) > 0.45 ? 'woods' : l.kind === 'field' ? 'hedges' : l.kind === 'hill' ? 'open high ground' : 'open';
    const s = m.landmarks.filter(o => o !== l && sees(l, o)).map(o => o.name);
    return `- ${l.name}${flag ? ` (flag ${flag.id})` : ''}: ${l.x},${l.y}; ${Math.round(T.groundAt(l.x, l.y))} m high; ${cover}; sees ${s.length ? s.join(', ') : 'none of the other landmarks'}`;
  }).join('\n');
}

const briefs = {};
export function briefing(role) {
  if (briefs[role]) return briefs[role];
  const m = map(), A = RULES.arty, Mo = RULES.morale, G = RULES.grenade, enemy = role === 'attack' ? 'defend' : 'attack';
  const oob = (r) => OOB[r].map(([id, kind]) => `${id} ${UNITS[kind].name.toLowerCase()}${kind === 'tank' ? '' : ` (${UNITS[kind].men.length} men)`}`).join(', ');
  const wl = (k) => `${W[k].name} effective ${W[k].eff} m, maximum ${W[k].range} m`;
  return briefs[role] = `You command one side in Next Combat, a slow, realistic tactical wargame between two fictional forces, Blue and Red, played against a human on the other side. Every 10 to 45 seconds of game time you are given a situation report and answer with orders. Between your answers the units act on their own: they take cover, return fire, go to ground when suppressed, and refuse or run when their morale fails. You decide where each unit goes, what it faces, what it fires on, and where the artillery lands.

THE MAP: "Crossroads", 1000 by 1000 metres. Coordinates are "x,y" in metres: x runs west to east (0 to 1000), y runs north to south (0 at the north edge, 1000 at the south edge). The attacker enters along the south edge; the defender holds the middle and has the north behind it.
Legend: # buildings, = road, T woods, t orchard, h hedgerow, w stone wall, ^ high ground, - rising ground, . open.
${asciiMap(m)}

Landmarks (use these exact names in orders):
${landmarkTable(m)}
Other features: a gully runs north from about 430,990 to 392,650 and hides men moving up it from the village; hedgerows (1.3 m) and stone walls (1.1 m) cross the fields south and east of the village and round the Farm; the Church is the tallest and strongest building.

THE BATTLE: three flags, Farm (A), Church (B) and Orchard Hill (C), all held by the defender at the start. The attacker wins by holding all three at any moment, or two of them when the ${RULES.matchTime / 60}-minute clock runs out; otherwise the defender wins. A flag changes hands after infantry of one side stand within ${RULES.flag.r} m of it for ${RULES.flag.capture} s with no enemy infantry there; pinned and broken teams and the tank do not count. A side also loses at once if ${Math.round(RULES.breakShare * 100)}% of its units are broken or destroyed, so do not throw units away.
You ${role}. Your force: ${oob(role)}; ${A[role]} artillery fire missions. The enemy ${enemy}s with: ${oob(enemy)}; ${A[enemy]} fire missions.

HOW IT WORKS
- Fog of war: you know only what your units see. Contacts are enemy units in sight now (age 0) or seen in the last minute (age in seconds, position as last seen; they may have moved). Moving, standing and firing men are seen from far off; still men in buildings, woods or behind hedges are seen only from close or when they fire. An empty-looking building may be held.
- Weapons: ${wl('rifle')}; ${wl('sniper')} (slow, accurate, pins a team); ${wl('rocket')}, ${UNITS.rocket.rockets} rockets a team, also breaches buildings; tank gun effective ${W.cannon.eff} m with high explosive, plus a machine gun to ${W.coax.eff} m.
- A hit puts a man out of the fight. Fire that misses still suppresses: suppressed men aim badly, pinned men lie flat and neither advance nor shoot much. Fire from the flank or rear suppresses half as much again.
- Morale by team: steady, shaken (aims worse), pinned (will not advance on an enemy it can see: such an order is refused), broken (runs for cover, takes no orders until it rallies). Casualties, sustained fire, shellfire, an enemy tank within ${Mo.tankRadius} m of a team with no launcher, and friends breaking nearby wear it down; a few quiet minutes, a building, or friends nearby restore it.
- Grenades: each rifle team carries ${UNITS.rifle.frags} frag grenades and ${UNITS.rifle.smokes} smoke grenades. Frags are thrown without orders at enemies within ${G.range} m, and are what clears a building or a hedge line at close quarters. The "smoke" order makes a team throw one smoke grenade up to ${G.smokeRange} m: the cloud is about ${G.smokeR * 2} m across, lasts about ${G.smokeLife} s, and neither side sees or shoots well through it. Use it to cross open ground or to blind a building.
- Cover is real: hedges, walls, craters, rubble, hill crests and woods block or thin fire and sight. A team told to defend at a building mans its windows: hard to see, hard to hit, until the building is knocked down. Rockets, tank shells and artillery damage buildings; a collapse usually kills or breaks whoever is inside and leaves rubble.
- The tank: front armour stops rockets, side and rear do not, so it must not let launchers get within ${W.rocket.eff} m on its flank; it sees poorly, cannot enter woods or buildings, flattens hedges and walls. It kills infantry in the open and demolishes buildings from a distance.
- Artillery: off-map, any point on the map, no line of sight needed. ${A.shells} shells land ${A.delay} s after the call scattered over about 30 m; ${A.cooldown} s between missions. It hurts your own men too: keep them 100 m clear. It is best aimed at where the enemy is forming up or dug in, including places you only suspect.
- "move" takes a covered route and advances by bounds under fire; "rush" is fast and direct but the unit does not shoot on the way; "sneak" is a crawl, about a third the speed of a move, that is much harder to spot and to hit and holds its fire: for getting close unseen, or for getting a pinned team out.

YOUR ANSWER is one JSON object in the given schema. Give orders only to units whose order should change, by the unit ids in the report. Places are a landmark name, a contact id, or "x,y". A refused order comes back in the next report with the reason; read it before repeating the order. The report also carries your last plans with what followed each, recent events, and the notes you wrote last time. Keep a plan that is working, change one that is not, and write fresh notes. Think like a company commander: fire and movement, mutual support, a reserve, and patience.`;
}

const near = (g, x, y) => { const n = g.nearestLandmark(x, y); return n.d < 12 ? n.name : `${n.name} ${n.d}m`; };

// memory: { notes, plans: [{t, intent, men, flags}] } kept by the remote commander between calls
export function buildSitrep(g, side, memory = {}) {
  const T = g.T, s = g.sides[side], t = g.t, mine = g.units.filter(u => u.side === side);
  const flags = g.flags.map(f => ({
    id: f.id, name: f.name, owner: f.owner === side ? 'ours' : 'theirs', ourMen: f.n ? f.n[side] : 0,
    ...(f.capBy >= 0 ? { beingTaken: f.capBy === side ? 'by us' : 'by them', progress: Math.round(f.prog * 100) } : {}),
  }));
  const units = mine.map(u => {
    if (!u.alive) return { id: u.id, kind: u.kind, lost: true };
    const o = u.order, base = { id: u.id, kind: u.kind, at: [Math.round(u.x), Math.round(u.y)], near: near(g, u.x, u.y) };
    const ord = (o.type === 'defend' && o.ambush ? 'ambush' : o.type) + (u.path ? ' -> ' + near(g, o.x, o.y) : o.type === 'fire' ? ' on ' + near(g, o.fx, o.fy) : '');
    const ref = u.refused && t - u.refused.t < 60 ? { refused: `${u.refused.type}: ${u.refused.why}` } : {};
    if (u.kind === 'tank') return { ...base, hp: Math.round(100 * u.hp / TANK.hp), ...(u.immob ? { immobilised: true } : {}), order: ord, ...(t - u.firedAt < 5 ? { firing: true } : {}), ...ref };
    const where = u.bld >= 0 ? 'building' : T.vegAt(u.x, u.y) > 0.45 ? 'woods' : T.coverAny(u.x, u.y) > 0.35 ? 'cover' : 'open';
    return { ...base, men: u.fit, of: u.men.length, state: u.state, morale: Math.round(u.morale), ...(u.suppAvg > 15 ? { underFire: Math.round(u.suppAvg) } : {}), in: where,
      ...(u.kind === 'rocket' ? { rockets: u.rockets } : {}), ...(u.kind === 'rifle' ? { frags: u.frags, smoke: u.smokes } : {}), order: ord, ...(t - u.firedAt < 5 ? { firing: true } : {}), ...ref };
  });
  const contacts = g.contacts(side).map(c => ({ id: c.id, kind: c.kind, ...(c.kind === 'tank' ? {} : { men: c.men }), at: [Math.round(c.x), Math.round(c.y)], near: near(g, c.x, c.y), age: c.age,
    ...(c.moving ? { moving: true } : {}), ...(c.firing ? { firing: true } : {}), ...(c.inBuilding ? { inBuilding: true } : {}) }));
  const events = g.log.filter(e => e.side < 0 || e.side === side).slice(-10).map(e => `${Math.round(e.t)}s ${e.text}`);
  const men = g.men.filter(m => m.side === side && m.state === OK).length, held = g.held(side);
  const plans = (memory.plans || []).slice(-3).map((p, i, a) => {
    const nx = a[i + 1] || { t, men, flags: held };
    return { at: Math.round(p.t) + 's', intent: p.intent, after: { seconds: Math.round(nx.t - p.t), menLost: p.men - nx.men, flags: nx.flags - p.flags } };
  });
  return {
    side: s.name, role: s.role, clock: { elapsed: Math.round(t), left: Math.round(RULES.matchTime - t) }, flagsHeld: held, menFit: men,
    flags, units,
    artillery: { missionsLeft: s.arty.left, readyIn: Math.max(0, Math.ceil(s.arty.readyAt - t)), incoming: g.missions.filter(m => m.side === side).map(m => ({ on: near(g, m.x, m.y), landsIn: Math.max(0, Math.round(m.land - t)) })) },
    contacts, events, plans, notes: memory.notes || '',
  };
}
