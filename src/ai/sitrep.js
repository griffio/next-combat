// What the LLM commander is told. briefing(role): the fixed part (rules, forces, the map), the same all match, so it
// caches. buildSitrep(game, side, memory): the situation right now, built only from what that side has spotted.
import { makeCrossroads } from '../world/crossroads.js';
import { F } from '../world/terrain.js';
import { W, TANK, VEHICLES, isVehicle, UNITS, KINDS, BUDGET, MAX_UNITS, RULES, OK } from '../sim/data.js';
import { MC } from '../sim/nav.js';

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
  const m = map(), A = RULES.arty, Mo = RULES.morale, G = RULES.grenade, Mt = RULES.mortar, enemy = role === 'attack' ? 'defend' : 'attack';
  const aim = (k) => Math.round(Mt.aim[k][0] + Mt.aim[k][1] * 300);
  // Forces are picked before the battle, so the briefing says what each kind of unit is and the report says which
  // ones this side has. What the enemy brought is for the commander to find out.
  const kinds = KINDS.filter(k => k !== 'engineer' && k !== 'flamethrower' && (k === 'tank' || !isVehicle(k)))
    .map(k => { const u = UNITS[k]; return `- ${u.name} (${u.letter}1, ${u.letter}2, ...; ${u.cost} points${u.role === 'defend' ? '; defenders only' : ''}): ${u.desc}`; }).join('\n');
  const wl = (k) => `${W[k].name} effective ${W[k].eff} m, maximum ${W[k].range} m`;
  // the share of a weapon's hits on a face of the tank (0 front, 1 side, 2 rear) that get through, in tens of per cent:
  // a round defeats its figure give or take a fifth (damageVehicle)
  const pen = (w, face) => Math.round(10 * Math.min(1, Math.max(0, (1.2 - TANK.armor[face] / W[w].pen) / 0.4))) * 10;
  const villages = m.landmarks.filter(l => l.kind === 'village').map(l => l.name).join(', ').replace(/, ([^,]*)$/, ' or $1');
  return briefs[role] = `You command a fictional force in Next Combat against a human player. Review the situation report every 10 to 45 game seconds and issue orders for movement, facing, fire and artillery. Between orders, units take cover, return fire, and respond to suppression and morale on their own.

THE MAP: "Crossroads", 1000 by 1000 metres. Coordinates are "x,y" in metres: x runs west to east (0 to 1000), y runs north to south (0 at the north edge, 1000 at the south edge). The attacker enters along the south edge; the defender holds the middle and has the north behind it.
Legend: # buildings, = road, T woods, t orchard, h hedgerow, w stone wall, ^ high ground, - rising ground, . open.
${asciiMap(m)}

Landmarks (use these exact names in orders):
${landmarkTable(m)}
Other features: a gully runs north from about 430,990 to 392,650 and hides men moving up it from the village; hedgerows (1.3 m) and stone walls (1.1 m) cross the fields south and east of the village and round the Farm; the Church is the tallest and strongest building. Farm Ditch, Garden Walk and East Draw are low flanking approaches, ending short of the objectives. The southern farm gate, village road and orchard track can be covered from separated buildings. Use crossfire to defend these crossings, or flank through the low ground to attack. Prepared positions: Farm trench (320,510), Village trench (592,580), Orchard trench (808,430) each hold seven infantry; West foxholes (194,514), Garden foxholes (454,616), East foxholes (844,398) each hold two. Defend at their coordinates to occupy; tanks and mortars cannot enter. Either side may use empty positions.

THE BATTLE: three flags, Farm (A), Church (B) and Orchard Hill (C), all held by the defender at the start. The attacker wins by holding all three at any moment, or two of them when the ${RULES.matchTime / 60}-minute clock runs out; otherwise the defender wins. A flag changes hands after infantry of one side stand within ${RULES.flag.r} m of it for ${RULES.flag.capture} s with no enemy infantry there; pinned and broken teams and the tank do not count. A flag you hold stays yours with nobody standing on it: it is lost only when enemy infantry get within ${RULES.flag.r} m of it and none of yours are there to dispute it. So hold a flag from the buildings and cover round it, and put men on the flag itself only when the enemy is about to reach it. In the report each flag has ourMen, your men within ${RULES.flag.r} m of it, and ourMenNear, your men within ${NEAR} m: ourMen 0 on a flag you hold is normal and needs no order. A side also loses at once if ${Math.round(RULES.breakShare * 100)}% of its units are broken or destroyed, so do not throw units away.
You ${role}, with ${A[role]} artillery fire missions; the enemy ${enemy}s, with ${A[enemy]}.

THE FORCES: each side picked its own before the battle. The attacker had ${BUDGET.attack} points and up to ${MAX_UNITS.attack} units. The defender had ${BUDGET.defend} points and up to ${MAX_UNITS.defend} units. Yours are the units in the report, and an id's letter tells you its kind. You are not told what the enemy picked. Count what your units see.
${kinds}
Enemy E: engineers breach cover. F: short-range suppression.

HOW IT WORKS
- Fog of war: you know only what your units see. Contacts are enemy units in sight now (age 0) or seen in the last minute (age in seconds, position as last seen; they may have moved). Moving, standing and firing men are seen from far off; still men in buildings, woods or behind hedges are seen only from close or when they fire. An empty-looking building may be held. A contact that has stayed put carries "still": the seconds it had been within a few metres of that spot when last seen.
- Weapons: ${wl('rifle')}, ${wl('lmg')}, ${wl('hmg')} (stationary, heavy suppression), ${wl('sniper')} (slow, accurate, pins a team), ${wl('rocket')} (${UNITS.rocket.rockets} rockets, also breaches buildings, and a team down to one man fires half as often). The tank gun is effective to ${W.cannon.eff} m and its machine gun to ${W.coax.eff} m.
- Defender mines are placed before battle. They are hidden and trigger on enemy infantry or vehicles by type.
- A hit puts a man out of the fight. Fire that misses still suppresses: suppressed men aim badly, pinned men lie flat and neither advance nor shoot much. Fire from the flank or rear suppresses half as much again.
- Morale by team: steady, shaken (aims worse), pinned (will not advance on an enemy it can see: such an order is refused), broken (runs for cover, takes no orders until it rallies). Casualties, sustained fire, shellfire, an enemy tank within ${Mo.tankRadius} m of a team with no launcher, and friends breaking nearby wear it down; a few quiet minutes, a building, or friends nearby restore it.
- A mortar team (M1, M2): ${UNITS.mortar.he} HE and ${UNITS.mortar.smk} smoke rounds, range ${W.mortar.min} to ${W.mortar.range} m, no line of sight needed from the mortar itself. It must stand still to fire (${Mt.setup} s to set up after moving) and cannot fire from inside a building. "fire" at a place is a mission of ${Mt.rounds} HE rounds; "smoke" is ${Mt.smokeRounds} smoke rounds, each cloud about ${Mt.smokeR * 2} m across for ${Mt.smokeLife} s. Its accuracy depends on observation. At 300 m the first round lands within about ${aim('direct')} m if the crew sees the target, ${aim('observed')} m if another of your units does, ${aim('blind')} m if nobody does. Each round that one of your units sees land is corrected, roughly halving the error; after one to three such rounds it fires for effect within a few metres and remembers the spot for later missions until the mortar moves. Rounds nobody sees are never corrected. So keep eyes on the target, or accept an area effect. Rounds take about ${Math.round(Mt.flight[0] + 300 / Mt.flight[1])} s to arrive and hurt your own men too: keep them 60 m clear.
- Commandos move ${Math.round((UNITS.commando.speed - 1) * 100)}% faster than other infantry, take ${Math.round((1 - UNITS.commando.suppTaken) * 100)}% less suppression and shake it off sooner, and lose morale more slowly: they are the ones to send across fire-swept ground or into a held building, and four men is all they are.
- Grenades: a rifle squad carries ${UNITS.rifle.frags} frag grenades and ${UNITS.rifle.smokes} smoke grenades, commandos ${UNITS.commando.frags} and ${UNITS.commando.smokes}. Frags are thrown without orders at enemies within ${G.range} m, and are what clears a building or a hedge line at close quarters. The "smoke" order makes a team throw one smoke grenade up to ${G.smokeRange} m: the cloud is about ${G.smokeR * 2} m across, lasts about ${G.smokeLife} s, and neither side sees or shoots well through it. Use it to cross open ground or to blind a building.
- Cover is real: hedges, walls, craters, rubble, hill crests and woods block or thin fire and sight. A team told to defend at a building mans its windows: hard to see, hard to hit, until the building is knocked down. A unit the report shows "in": "building" is already in the best cover there is: leave it there unless it is being shelled. An order to defend or ambush at a flag you hold, or at ${villages}, is taken to mean the buildings there: a unit already in a building there (within ${NEAR} m of the place, or with that place as its "near" in the report) stays in it and only turns to face, any other leaves where it is and mans a building there with windows free. To put men at an exact spot in the open, give "x,y". Rockets, tank shells and artillery damage buildings; a collapse usually kills or breaks whoever is inside and leaves rubble. A garrison that a tank is shelling from beyond the reach of anything you have loses that fight: move it to a building or a wall out of the tank's sight (sneak, if it is pinned) rather than leave it to wait.
- The tank: gun effective ${W.cannon.eff} m (maximum ${W.cannon.range} m). It kills infantry in the open and demolishes buildings from a distance; it sees poorly, cannot enter woods or buildings, flattens hedges and walls. Whatever its order, it fires by itself at any enemy it can see, the enemy tank first. So a tank standing where it sees nothing does nothing, and nothing comes into its sight by waiting: you must move it. Hold it back only until there is something for it to shoot: infantry in the open, or his tank. It is the strongest unit you have, and one left idle is wasted.
- When an enemy tank is shelling your buildings, engage it with your own tank at once: nothing else you have reaches it, and while it lives it knocks your garrisons down one by one. The report says how. If the tank contact shows "ourTankSeesIt": true, yours has a line to it and is fighting it already: leave it where it is, or order "fire" on the contact. If it shows false, yours cannot see it from where it stands: order it to "defend" at one of the landmarks in the contact's "lineFrom" (places with a line of sight to him that a tank can stand on, the nearest to your tank first, each with its range to him), with "face" the contact, choosing one more than ${W.rocket.range} m from his launchers. A halted tank turns its hull to the facing you give, or to an enemy tank it can see, so that its thick front is toward him: always give the facing. On its way there (on any order but "rush") it halts of itself to fight an enemy tank that comes into its sights, and drives on when he is destroyed or out of its sight. Do not order "fire" at a place your tank cannot see: its shells stop at the first house in the way, and the order is refused.
- What hurts a tank: a rocket gets through its side or rear every time and its front about ${pen('rocket', 0)}% of the time, and about ${Math.ceil(TANK.hp / W.rocket.vsVeh)} such hits destroy it; the other tank's gun gets through the front about ${pen('cannon', 0)}% of the time and the side and rear always. But a launcher reaches only ${W.rocket.range} m and hits reliably only inside ${W.rocket.eff} m: a tank more than ${W.rocket.range} m from every enemy launcher is safe from them, yours and his alike. An artillery shell destroys a tank only by landing within 3 m of it, and a mortar bomb cannot get through its armour: at most a near miss breaks a track. Grenades, rifles and machine guns do nothing to it. The mortar and the artillery are for infantry: do not spend them on a tank.
- Launchers: keep a rocket team in ambush in a building or behind a wall that the enemy tank must pass within ${W.rocket.eff} m, out of sight of where he stands now. ${role === 'defend' ? 'Yours start the battle in ambush, in such places: leave them so. ' : ''}In ambush a team holds all its fire until a visible enemy enters its forward 120-degree sector and trigger range (rifles 100 m, commandos 80 m, snipers 180 m, launchers 90 m). A casualty, heavy suppression or a visible threat within 15 m can spring it. Move, defend and hold preserve fireMode; holdfire / weaponsfree change infantry fire discipline without changing movement. Sneak sets hold fire, including on arrival; use weaponsfree or fire to release it. Do not march a launcher across open ground in the enemy's view: it arrives dead. One he can see from farther off is shelled long before it can fire, and waiting there for him to come closer only loses it.
- Artillery: off-map, any point on the map, ${A.shells} shells a mission, ${A.cooldown} s between missions, the first shell ${A.delay} s after the call. Its accuracy depends on observation, as the mortar's does. If one of your units can see the target, single ranging shells fall about ${A.adjust} s apart, each one seen is corrected, and the rest then fall together within about ${A.ranged + A.disp} m; the spot is registered, and a later mission on it arrives in ${A.regDelay} s and on target whether seen or not. If nobody can see the target the whole mission falls at once and may be ${A.aim.blind} m or more off: speculative fire needs a big target. It hurts your own men too: keep them 100 m clear, more for unobserved fire. You have only ${A[role]} missions for the whole battle, and the mortar ${UNITS.mortar.he} HE rounds: they are for infantry in the open, forming up or crossing open ground, or holding a building or a hedge line that matters. Not for a tank, and not for the first few men seen far off at the start. Name a target in "artillery" only in the review where you want a new mission, and leave it "" in every other (the report shows the missions on their way and when the battery is ready): a target named at every review spends them all in the first two minutes, and there is nothing left when his infantry come. Do not hoard them either: a mission unused at the end was wasted. Infantry that has not moved for 40 seconds is the target: a contact of infantry with "still" 40 or more, in reach and clear of your own men, is to be shelled in that review, with the mortar if you have one and with the artillery if it shows three or more men, is firing on your men, or has another contact within 40 m of it. A contact's "men" is only the men seen at that moment: a squad is seven, and two men seen at a hedge usually mean the rest are there.
- Formations: an infantry unit moves and halts in a wedge (an arrowhead, the usual one: good all round), a line (abreast and facing the enemy: every weapon bears to the front, about ${6 * RULES.form.gap.line} m wide for seven men, the one for a firing line along a hedge or a wall) or a file (single file: every man keeps to the covered route, a hedge line or the gully, with little fire to the front). In the open each man takes the best cover within ${RULES.form.reach} m of his place in it; in a building the men take the windows whatever the formation. Set it with an order's "formation"; a unit keeps it until told otherwise, and the report shows any that is not a wedge.
- Names: the report gives each unit's leader (its senior man still fit), and events name men and units in full: "Pvt Smith (Rifle Sq 1) wounded by fire from the north" is a man of R1, "Commando 2 (Lt Brandt) is pinned" is C2. Orders still go to unit ids. On the radio you may speak to your leaders by name.
- "move" takes a covered route and advances by bounds under fire; "rush" is fast and direct but the unit does not shoot on the way; "sneak" is a crawl, about a third the speed of a move, that is much harder to spot and to hit and holds its fire: for getting close unseen, or for getting a pinned team out.

YOUR ANSWER is one JSON object in the given schema. Give orders only to units whose order should change, by the unit ids in the report. Places are a landmark name, a contact id, or "x,y". A refused order comes back in the next report with the reason; read it before repeating the order. The report also carries your last plans with what followed each, recent events, and the notes you wrote last time. Keep a plan that is working, change one that is not, and write fresh notes. Think like a company commander: fire and movement, mutual support, a reserve, and patience.`;
}

const STILL = 20;      // a contact's still is reported from this many seconds on
const LINE = [120, W.cannon.eff];      // lineFrom: the places listed are at least and at most this far from the enemy tank
const NEAR = 60;      // a flag's ourMenNear: our fit men within this of it, in its buildings as a rule (ourMen: within the flag's own radius)
const near = (g, x, y) => { const n = g.nearestLandmark(x, y); return n.d < 12 ? n.name : `${n.name} ${n.d}m`; };

// memory: { notes, plans: [{t, intent, men, flags}] } kept by the remote commander between calls
export function buildSitrep(g, side, memory = {}) {
  const T = g.T, s = g.sides[side], t = g.t, mine = g.units.filter(u => u.side === side);
  const flags = g.flags.map(f => ({
    id: f.id, name: f.name, owner: f.owner < 0 ? 'neutral' : f.owner === side ? 'ours' : 'theirs', ourMen: f.n ? f.n[side] : 0,
    ourMenNear: g.men.reduce((n, m) => n + (m.side === side && m.state === OK && m.unit.carrierUid == null && Math.hypot(m.x - f.x, m.y - f.y) <= NEAR ? 1 : 0), 0),
    ...(f.capBy >= 0 ? { beingTaken: f.capBy === side ? 'by us' : 'by them', progress: Math.round(f.prog * 100) } : {}),
  }));
  const units = mine.map(u => {
    if (!u.alive) return { id: u.id, kind: u.kind, lost: true };
    const o = u.order, base = { id: u.id, kind: u.kind, at: [Math.round(u.x), Math.round(u.y)], near: near(g, u.x, u.y) };
    const ord = (o.type === 'defend' && o.ambush ? 'ambush' : o.type) + (u.path ? ' -> ' + near(g, o.x, o.y) : o.type === 'fire' ? ' on ' + near(g, o.fx, o.fy) : '');
    const vehicle = VEHICLES[u.kind];
    const fire = !vehicle && u.kind !== 'mortar' ? { fireMode: u.fireMode, ...(u.fireMode === 'ambush' ? { ambushRange: u.ambushRange, ambushSprung: u.sprung } : {}) } : {};
    const ref = u.refused && t - u.refused.t < 60 ? { refused: `${u.refused.type}: ${u.refused.why}` } : {};
    if (u.carrierUid != null) return { ...base, leader: g.leaderName(u), men: u.fit, aboard: g.units[u.carrierUid].id, ...ref };
    if (vehicle) return { ...base, leader: u.cmdr, hp: Math.round(100 * u.hp / vehicle.hp), ...(u.immob ? { immobilised: true } : {}),
      ...(u.kind === 'apc' ? { passenger: g.units[u.passengerUid]?.id ?? null } : {}),
      ...(u.kind === 'humvee' ? { he: u.he, smoke: u.smk, ...(u.volley ? { volley: { kind: u.volley.kind, left: u.volley.left, target: near(g, u.volley.x, u.volley.y) } } : {}) } : {}),
      order: ord, ...(t - u.firedAt < 5 ? { firing: true } : {}), ...ref };
    const where = u.bld >= 0 ? 'building' : T.vegAt(u.x, u.y) > 0.45 ? 'woods' : T.coverAny(u.x, u.y) > 0.35 ? 'cover' : 'open';
    return { ...base, leader: g.leaderName(u), men: u.fit, of: u.men.length, ...(u.form !== 'wedge' ? { formation: u.form } : {}), state: u.state, morale: Math.round(u.morale), ...(u.suppAvg > 15 ? { underFire: Math.round(u.suppAvg) } : {}), in: where,
      ...(u.kind === 'rocket' ? { rockets: u.rockets } : {}), ...(UNITS[u.kind].frags ? { frags: u.frags, smoke: u.smokes } : {}),
      ...(u.kind === 'mortar' ? { he: u.he, smoke: u.smk, ...(t < u.readyAt ? { settingUp: Math.ceil(u.readyAt - t) } : {}),
        ...(u.mission ? { mission: { rounds: u.mission.kind, on: near(g, u.mission.x, u.mission.y), state: u.mission.state === 'ffe' ? 'firing for effect' : u.mission.state, expectedError: Math.round(u.mission.sigma), left: u.mission.left } } : {}) } : {}), order: ord, ...(t - u.firedAt < 5 ? { firing: true } : {}), ...ref, ...fire };
  });
  // Our tank against his: whether ours has a line to where his stands, and if not, the landmarks that have one and
  // that a tank can stand on (the nearest to ours first, each with its range to him). A commander cannot work lines
  // of sight out for itself, and told only to "engage" it kept its tank behind the village or fired it into its own houses.
  const myTank = mine.find(u => u.kind === 'tank' && u.alive);
  const tankLine = (x0, y0, x1, y1) => { const b = T.groundAt(x1, y1); return T.los(x0, y0, T.groundAt(x0, y0) + 2.1, x1, y1, b, b + TANK.height, 3, 3).frac > 0.3; };
  const versus = (c) => {
    if (c.kind !== 'tank' || !myTank || c.age > 45) return {};
    if (tankLine(myTank.x, myTank.y, c.x, c.y)) return { ourTankSeesIt: true };
    if (myTank.immob) return { ourTankSeesIt: false };
    const from = [];
    for (const l of g.map.landmarks) {
      const p = g.nav.nearestPassable(MC.TRACK, l.x, l.y, {}, 12), d = p ? Math.hypot(p[0] - c.x, p[1] - c.y) : 0;
      if (p && d >= LINE[0] && d <= LINE[1] && tankLine(p[0], p[1], c.x, c.y)) from.push({ l, d, far: Math.hypot(p[0] - myTank.x, p[1] - myTank.y) });
    }
    return { ourTankSeesIt: false, lineFrom: from.sort((a, b) => a.far - b.far).slice(0, 4).map(f => `${f.l.name} ${Math.round(f.d)}m`) };
  };
  const contacts = g.contacts(side).map(c => ({ id: c.id, kind: c.kind, ...(isVehicle(c.kind) ? {} : { men: c.men }), at: [Math.round(c.x), Math.round(c.y)], near: near(g, c.x, c.y), age: c.age,
    ...(c.moving ? { moving: true } : {}), ...(c.firing ? { firing: true } : {}), ...(c.inBuilding ? { inBuilding: true } : {}), ...(!c.moving && c.still >= STILL ? { still: c.still } : {}), ...versus(c) }));
  // the last ten things that happened to this side; the mortar's word on each round (type round) is left out, the
  // mission block above saying how it is doing
  const events = g.log.filter(e => (e.side < 0 || e.side === side) && e.type !== 'round').slice(-10).map(e => `${Math.round(e.t)}s ${e.text}`);
  const men = g.men.filter(m => m.side === side && m.state === OK).length, held = g.held(side);
  const plans = (memory.plans || []).slice(-3).map((p, i, a) => {
    const nx = a[i + 1] || { t, men, flags: held };
    return { at: Math.round(p.t) + 's', intent: p.intent, after: { seconds: Math.round(nx.t - p.t), menLost: p.men - nx.men, flags: nx.flags - p.flags } };
  });
  const wheels = [...units, ...contacts].some(u => u.kind === 'apc' || u.kind === 'humvee');
  return {
    side: s.name, role: s.role, clock: { elapsed: Math.round(t), left: Math.round(RULES.matchTime - t) }, flagsHeld: held, menFit: men,
    flags, units,
    ...(wheels ? { vehicleRules: `APC: issue "load" with the nearby friendly rifle squad id in "at". Use "unload" to dismount. Both require a stop. Dismount troops to contest flags. Humvee: "fire" starts up to ${RULES.mk19.heBurst} HE shots and "smoke" launches one smoke round. The vehicle stops to fire at a clear aim point ${W.mk19.min}–${W.mk19.range} m away. Wheeled vehicles use gaps in walls and hedges.` } : {}),
    artillery: { missionsLeft: s.arty.left, readyIn: Math.max(0, Math.ceil(s.arty.readyAt - t)), incoming: g.missions.filter(m => m.side === side).map(m => ({ on: near(g, m.x, m.y), landsIn: Math.max(0, Math.round(m.land - t)), state: m.state === 'ffe' ? 'firing for effect' : m.state === 'blind' ? 'unobserved' : m.state, expectedError: Math.round(m.sigma) })),
      ...(s.arty.reg.length ? { registered: s.arty.reg.map(r => near(g, r.x, r.y)) } : {}) },
    contacts, events, plans, notes: memory.notes || '',
  };
}
