// Every tuning number of the game, in one place. Distances in metres, times in seconds.

export const STAND = 0, CROUCH = 1, PRONE = 2;
export const STANCE_H = [1.75, 1.0, 0.42];        // body height by stance
export const STANCE_EYE = [1.6, 0.95, 0.36];      // eye height
export const STANCE_EXPOSE = [1, 0.68, 0.34];     // share of the body a bullet can find
export const STANCE_SPOT = [1, 0.7, 0.45];        // how easily he is seen
export const STANCE_AIM = [0.85, 1, 1.15];        // steadier the lower he is
export const OK = 0, DOWN = 1, DEAD = 2, WITHDRAWN = 3;

// Weapons. eff: effective range; range: maximum; rate: seconds between bursts at mid range; burst: rounds;
// acc: chance scale per round; sup: suppression per round; lethal: share of hits that kill outright (the rest put
// the man down); aim: seconds to lay on a new target; proj: shell speed (m/s) for weapons whose round is seen in
// flight; he: blast power and radius; pen: armour (mm) it defeats; vsVeh: damage to a vehicle it penetrates;
// vsStruct: building hit points per hit.
const ROCKET = { name: 'rocket launcher', eff: 120, range: 220, min: 12, rate: 8, burst: 1, acc: 0.75, sup: 0, aim: 1.5, proj: 95, he: { power: 1.6, r: 5 }, pen: 120, vsVeh: 130, vsStruct: 1 };
export const W = {
  rifle:  { name: 'assault rifle', eff: 200, range: 400, rate: 2.4, burst: 3, acc: 0.42, sup: 6, lethal: 0.5, aim: 0.6, softTarget: { chance: 0.20, crew: 0.10, hull: 0 } },
  lmg:    { name: 'machine gun', eff: 220, range: 450, rate: 2.0, burst: 6, acc: 0.34, sup: 9, lethal: 0.5, aim: 0.5 },      // the commandos' weapon: long bursts that keep heads down
  hmg:    { name: 'heavy machine gun', eff: 340, range: 620, rate: 1.8, burst: 11, acc: 0.25, sup: 11, lethal: 0.5, aim: 0.7, softTarget: { chance: 0.24, crew: 0.22, hull: 14 } },
  sniper: { name: 'sniper rifle', eff: 500, range: 800, rate: 5, burst: 1, acc: 0.9, sup: 14, lethal: 0.75, aim: 2.2, fear: 5, softTarget: { chance: 0.40, crew: 0.75, hull: 0 } },
  rocket: ROCKET,
  rpg:    { ...ROCKET, name: 'RPG launcher', pen: 0, vsVeh: 0, softDamage: 45 },
  cannon: { name: 'tank gun', eff: 600, range: 1000, min: 20, rate: 6, burst: 1, acc: 0.85, sup: 0, aim: 1.2, proj: 420, he: { power: 2.4, r: 8 }, pen: 110, vsVeh: 120, vsStruct: 1.5 },
  coax:   { name: 'coaxial MG', eff: 400, range: 700, rate: 1.7, burst: 8, acc: 0.3, sup: 11, lethal: 0.5, aim: 0.4 },
  shell:  { name: 'artillery', he: { power: 2.4, r: 14 }, pen: 40, vsVeh: 90, vsStruct: 2 },
  // hand grenades, carried by the rifle teams (RULES.grenade): thrown, so proj is the speed of the throw
  frag:   { name: 'frag grenade', proj: 15, he: { power: 1.0, r: 4.5 }, pen: 0, vsVeh: 0, vsStruct: 0 },
  smoke:  { name: 'smoke grenade', proj: 15 },
  mk19:   { name: 'MK19 grenade launcher', min: 30, range: 360, aim: 0.7, rate: 0.4, proj: 95, he: { power: 1.05, r: 5 }, pen: 12, vsVeh: 22, vsStruct: 0.35 },
  mk19Smoke: { name: 'MK19 grenade launcher', proj: 95, smoke: { r: 10, life: 45 } },
  // the mortar team's tube (RULES.mortar): indirect fire between min and range metres
  mortar: { name: 'mortar', min: 60, range: 650, he: { power: 1.7, r: 8 }, pen: 20, vsVeh: 40, vsStruct: 0.6 },
};

// The units a force is built from. men: each man's weapon, the first is the leader; eyeQ: how well it spots;
// cost: points in the force builder; max: how many a force may have; letter: its ids are this and a number (R1, C2).
// label: what messages call it, with its number (Rifle Sq 1); ranks: each man's rank, the first the unit's leader
// (the leader of a side's first squad is its captain; a tank has only its commander).
// The rest are what sets a kind apart: frags / smokes: grenades the team carries; rockets; he / smk: mortar rounds;
// speed: how much faster than the others it moves; suppTaken: the share of suppression it takes (and it sheds it
// faster by the same token); moraleLoss: the share of every morale loss it takes.
const FORCE_UNITS = {
  rifle:    { name: 'Rifle squad', short: 'Rifle', letter: 'R', label: 'Rifle Sq', ranks: ['Sgt', 'Cpl', 'Pvt', 'Pvt', 'Pvt', 'Pvt', 'Pvt'], men: ['rifle', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle'], eyeQ: 1, frags: 8, smokes: 3, cost: 100, max: 8,
    desc: 'Seven men with assault rifles, frag and smoke grenades. Holds buildings, takes flags.' },
  commando: { name: 'Commandos', short: 'Commando', letter: 'C', label: 'Commando', ranks: ['Lt', 'Sgt', 'Cpl', 'Cpl'], men: ['lmg', 'lmg', 'lmg', 'lmg'], eyeQ: 1.2, frags: 8, smokes: 2, cost: 150, max: 4, speed: 1.3, suppTaken: 0.6, moraleLoss: 0.6,
    desc: 'Four special-operations men with machine guns and grenades. A third faster, steadier, hard to pin down.' },
  sniper:   { name: 'Snipers', short: 'Sniper', letter: 'S', label: 'Sniper', ranks: ['Sgt', 'Cpl'], men: ['sniper', 'sniper'], eyeQ: 1.5, cost: 70, max: 3,
    desc: 'Two marksmen: accurate to 500 m, slow to fire, the best eyes on the field. A hit pins a team.' },
  rocket:   { name: 'Rocket team', short: 'Rocket', letter: 'K', label: 'Rocket', ranks: ['Cpl', 'Pvt'], men: ['rocket', 'rifle'], eyeQ: 1, rockets: 6, cost: 70, max: 4,
    desc: 'A launcher and its loader, six rockets: kills the tank from the side or rear, breaches buildings. Alone, the man left fires half as fast.' },
  mortar:   { name: 'Mortar team', short: 'Mortar', letter: 'M', label: 'Mortar', ranks: ['Cpl', 'Pvt'], men: ['rifle', 'rifle'], eyeQ: 1, he: 18, smk: 6, cost: 110, max: 2,
    desc: 'Indirect fire to 650 m, 18 HE and 6 smoke rounds. Accurate once someone can watch its rounds land.' },
  tank:     { name: 'Tank', short: 'Tank', letter: 'T', label: 'Tank', ranks: ['Lt'], men: [], eyeQ: 0.55, cost: 250, max: 1,
    desc: 'Cannon and machine gun. Thickest in front, thin at the side and rear; it sees poorly close in. One to a side.' },
  mg:       { name: 'Machine-gun team', short: 'MG team', letter: 'G', label: 'MG Team', ranks: ['Cpl', 'Pvt'], men: ['hmg', 'rifle'], eyeQ: 1, cost: 100, max: 2, role: 'defend', speed: 0.85,
    desc: 'Gunner and assistant. Long bursts pin attackers from a building or foxholes. The gun fires only when stationary and slows if one crew member is lost.' },
  engineer: { name: 'Combat engineers', short: 'Engineers', letter: 'E', label: 'Engineers', ranks: ['Cpl', 'Pvt', 'Pvt'], men: ['rifle', 'rifle', 'rifle'], eyeQ: 1, cost: 120, max: 2, charges: 2,
    desc: 'Three riflemen with two breach charges. Detect mines while halted or sneaking, then clear them up close.' },
  flamethrower: { name: 'Flamethrower team', short: 'Flamethrower', letter: 'F', label: 'Flamethrower', ranks: ['Cpl', 'Pvt'], men: ['rifle', 'rifle'], eyeQ: 0.85, cost: 110, max: 2, fuel: 3,
    desc: 'Two men with three short-range bursts. Pins defenders in buildings, trenches and nearby ground.' },
  apc: { name: 'Armoured personnel carrier', short: 'APC', letter: 'P', label: 'APC', ranks: ['Sgt'], men: [], eyeQ: 0.5, cost: 95, max: 2,
    desc: 'Armoured transport for one rifle squad. Select Load beside the squad and Unload when stopped.' },
  humvee: { name: 'MK19 Humvee', short: 'Humvee', letter: 'H', label: 'Humvee', ranks: ['Cpl'], men: [], eyeQ: 0.6, he: 18, smk: 4, cost: 135, max: 2,
    desc: 'Fast, lightly armoured fire support with 18 HE and 4 smoke rounds. HE fires in short bursts on command.' },
};
export const KINDS = Object.keys(FORCE_UNITS);

const WADI_ATTACKER = { scenario: 'fob-wadi', role: 'attack' };
export const UNITS = {
  ...FORCE_UNITS,
  fighter: { ...WADI_ATTACKER, name: 'Fighter group', short: 'Fighters', letter: 'I', label: 'Fighters', ranks: ['Fighter'],
    men: ['rifle', 'rifle', 'rifle', 'rifle', 'rifle'], eyeQ: 1, accuracy: 0.85, frags: 2 },
  rpg: { ...WADI_ATTACKER, name: 'RPG team', short: 'RPG team', letter: 'K', label: 'RPG team', ranks: ['Gunner', 'Assistant'],
    men: ['rocket', 'rifle'], eyeQ: FORCE_UNITS.rocket.eyeQ, launcher: 'rpg', rockets: 3 },
  technical: { ...WADI_ATTACKER, name: 'Technical', short: 'Technical', letter: 'V', label: 'Technical', men: [], eyeQ: FORCE_UNITS.humvee.eyeQ },
};
// What each side has to spend, by role, and the most units a force may have. The defender has the buildings and the
// first shot; the attacker has more points and more artillery (RULES.arty).
export const BUDGET = { attack: 1500, defend: 1050 }, MAX_UNITS = { attack: 14, defend: 12 };
// A force is a count of each kind. The standard one for each role, and the ones the computer picks from. Every one
// of the computer's has the tank: in scripted matches a force without one lost to a force with one nearly every time,
// whatever else it had (the tank knocks down the houses a defence stands in and kills an attack in the open, and
// the scripted commander does not hunt it with rockets).
export const DEFAULT_FORCE = {
  attack: { rifle: 6, commando: 2, sniper: 1, rocket: 2, mortar: 1, tank: 1 },
  defend: { rifle: 2, commando: 1, sniper: 1, rocket: 2, mortar: 1, tank: 1, mg: 1 },
};
export const VEHICLE_FORCE = {
  attack: { rifle: 5, commando: 1, sniper: 1, rocket: 2, mortar: 1, tank: 1, apc: 1, humvee: 1 },
  defend: { rifle: 3, rocket: 2, tank: 1, mg: 1, apc: 1, humvee: 1 },
};
export const PRESETS = {
  attack: [DEFAULT_FORCE.attack, { rifle: 8, sniper: 1, rocket: 2, mortar: 2, tank: 1 }, { rifle: 5, commando: 3, sniper: 1, rocket: 1, mortar: 1, tank: 1 }],
  defend: [DEFAULT_FORCE.defend, { rifle: 4, sniper: 2, rocket: 2, tank: 1, mg: 1 }, { rifle: 1, commando: 2, sniper: 1, rocket: 1, mortar: 1, tank: 1, mg: 1 }, { rifle: 3, sniper: 2, rocket: 2, mortar: 1, tank: 1, mg: 1 }],
};
export const forceCost = (f) => KINDS.reduce((s, k) => s + (f[k] || 0) * UNITS[k].cost, 0);
export const forceSize = (f) => KINDS.reduce((s, k) => s + (f[k] || 0), 0);
// null if the force may take the field in that role, else why not
export function checkForce(f, role) {
  for (const k of Object.keys(f)) if (f[k] && UNITS[k]?.scenario) return `${UNITS[k].name} is available to scripted reinforcements only`;
  for (const k of KINDS) {
    const n = f[k] || 0, spec = UNITS[k];
    if (!Number.isInteger(n) || n < 0) return 'a count must be a whole number';
    if (n && spec.role && spec.role !== role) return `${spec.name.toLowerCase()}s are available to defenders only`;
    if (n > spec.max) return `no more than ${spec.max} of ${spec.name.toLowerCase()}`;
  }
  if (forceCost(f) > BUDGET[role]) return `${forceCost(f) - BUDGET[role]} points over`;
  if (forceSize(f) > MAX_UNITS[role]) return `no more than ${MAX_UNITS[role]} units`;
  if (!((f.rifle || 0) + (f.commando || 0))) return 'a force needs a rifle squad or commandos: only they take and hold flags well';
  return null;
}
// the units of a force with their ids, in the order they take the field: [[id, kind], ...]
export const forceUnits = (f) => KINDS.flatMap(k => Array.from({ length: f[k] || 0 }, (_, i) => [UNITS[k].letter + (i + 1), k]));
// Formations: how the men of a team stand to one another, moving and halted, and (on the page) how several units
// sent to one place stand to one another. A shape gives man i his place as [ahead, to the right] in spacings from
// the first place. formSlots() gives the places of n men about the middle of the formation, which is where the
// unit is: a team turning, stopping or told again to stand where it stands does not creep. On the move the places
// are laid along the route (game.js), so a file follows its route round a corner. The spacing between men is
// RULES.form.gap. Each man takes the nearest place free, so the first place is not always the leader's.
//   wedge: an arrowhead, one man at the point, the others back and out, right and left in turn. The default.
//   line:  abreast: every weapon bears to the front, and it is the widest.
//   file:  single file: every man on the route, and little fire to the front.
export const FORMS = ['wedge', 'line', 'file'];
const RANK = (i) => Math.ceil(i / 2), WING = (i) => (i % 2 ? 1 : -1);
const SHAPE = { wedge: (i) => [-RANK(i), WING(i) * RANK(i)], line: (i) => [0, WING(i) * RANK(i)], file: (i) => [-i, 0] };
const SLOTS = {};
export function formSlots(form, n) {
  const key = form + n;
  if (SLOTS[key]) return SLOTS[key];
  const raw = Array.from({ length: n }, (_, i) => (SHAPE[form] || SHAPE.wedge)(i));
  const ma = raw.reduce((s, p) => s + p[0], 0) / (n || 1), mb = raw.reduce((s, p) => s + p[1], 0) / (n || 1);
  return SLOTS[key] = raw.map(([a, b]) => [a - ma, b - mb]);
}

// armor: front, side, rear (mm). A round defeats its pen give or take a fifth, so a rocket (96 to 144 mm) beats the
// front about seven times in ten and the side and rear always; the tank gun (88 to 132) beats the front half the time.
// len/wid are the ground footprint for mines and wrecks. The live silhouette also defines the screen it casts.
export const TANK = { len: 7, wid: 3.4, height: 2.5, hullLength: 9.1, hullWidth: 4.42, coverHeight: 1.9, road: 7, cross: 4.5, accel: 1.4, turn: 0.6, turret: 0.8, hp: 300, armor: [110, 45, 25], sight: 600 };
const HUMVEE = { len: 4.9, wid: 2.38, hullLength: 4.9, hullWidth: 2.38, height: 2.2, coverHeight: 1.65, road: 14, cross: 7.5, accel: 3.5, turn: 1.4, turret: 2.2, hp: 75, armor: [13, 9, 6], sight: 500 };
export const VEHICLES = {
  tank: TANK,
  apc: { len: 6.8, wid: 3, hullLength: 6.8, hullWidth: 3, height: 2.2, coverHeight: 1.9, road: 11, cross: 6, accel: 2.6, turn: 1.0, hp: 165, armor: [35, 25, 17], sight: 470, seats: 7 },
  humvee: HUMVEE,
  technical: { ...HUMVEE, hp: 45, armor: [0, 0, 0], crew: ['driver', 'gunner'], weapon: 'hmg',
    seats: UNITS.fighter.men.length, passengerKind: 'fighter', crewPressure: 0.45, bailoutRisk: 0.15 },
};
export const isVehicle = kind => Object.hasOwn(VEHICLES, kind);
export const contactLabel = kind => !isVehicle(kind) ? 'infantry' : kind === 'tank' ? 'tank' : UNITS[kind].short;
export const WRECK_FIRE = { duration: 45, fade: 15 };

export const RULES = {
  dt: 0.05,                 // fixed sim step: 20 Hz
  matchTime: 1200,          // 20 minutes
  hitScale: 0.22,           // global scale on small-arms hit chance: sets how long a firefight lasts
  speed: { move: 1.7, rush: 3.9, flee: 4.2, sneak: 0.6 },      // sneak: the crawl
  scoutCrawl: 25, // scripted snipers walk the long approach, then crawl this final distance
  firingPosition: { cover: .8, window: .45 }, // Defend/Ambush: prefer clearer lanes between otherwise covered places
  incomingFire: { life: 8, decay: 4, visible: 6, warning: 12 }, // coarse direction feedback, measured in game seconds
  sneakRoute: 1.8,          // a crawl keeps this much harder to the covered route than a move does (times coverRoute)
  sneakSpot: 1.15,          // a crawling man is this much easier to see than a still one (a walking man: 1.6)
  // a man's suppression, 0..100: bullets and blasts add to it, time takes it off
  supp: { suppressed: 32, pinned: 62, decay: 7, decayCover: 3, near: 4, nearShare: 0.45, flank: 1.5, inBuilding: 0.4 },
  // a team's morale, 0..100, with four states and hysteresis: it drops below the first number of a pair to enter the
  // worse state and must climb back to the second to leave it
  morale: {
    shaken: [60, 70], pinned: [35, 45], broken: [15, 30],
    killed: 15, down: 10, leader: 5, nearLoss: 3, nearRadius: 40,   // a casualty in the team; extra for the leader; one in a friendly team nearby
    suppDrain: 1.2,           // per second at full suppression, scaled by the team's mean suppression
    blast: 4,                 // per shell bursting close
    tankDrain: 1.0, tankRadius: 80,   // enemy armour close with no launcher in the team
    nearBreak: 6, breakRadius: 60,    // a friendly team breaking nearby
    recover: 1.2, recoverBroken: 2.0, calmAfter: 5, capBase: 40,     // back up when calm; never above capBase + (100 - capBase) * strength
    inBuilding: 2, friends: 1.5, friendRadius: 60,
    threatRadius: 300, fleeRun: 60,
  },
  spot: { R: 800, interval: 0.5, hold: 3.5, lastSeen: 60, fired: 1.5,
    confirmInfantry: 180, confirmTank: 300, confirmWithin: 3, roughGrid: 40, roughLife: 6 },
  flag: { r: 25, capture: 10, decay: 20 },
  // Off-map artillery: a mission is `shells` rounds on one place, the first landing `delay` seconds after the call
  // (`regDelay` on a registered spot). It ranges in as the mortar does, by observers alone, the guns being off the
  // map. If one of ours can see the target when it is called, single ranging shells fall `adjust` seconds apart,
  // each one seen is corrected (the error down to `correct` of itself), and once the expected error is under `ranged`
  // (or after `ranging` such shells) the rest fall together, `gap` seconds apart; the spot is then registered for
  // the rest of the battle. If nobody can see the target the whole mission falls at once, uncorrected.
  // aim: the first shell's aiming error (sigma, m); disp: each shell's own scatter (sigma, m); reg: within reg[0] m
  // of a registered spot the error is reg[1] + reg[2] of the shift. warn: the whistle before each shell; men within
  // duck metres of it go flat.
  arty: { delay: 25, regDelay: 15, shells: 6, gap: 1.3, adjust: 12, ranging: 3, disp: 11, aim: { observed: 22, blind: 55 }, correct: 0.45, ranged: 12, reg: [60, 6, 0.1],
    cooldown: 45, attack: 5, defend: 3, warn: 1.4, duck: 40 },
  // Grenades (the numbers a team carries are in UNITS.rifle). A frag is thrown without an order at an enemy between
  // min and range metres who is worth one: in a building, flat on the ground, bunched up, or very close. Smoke is
  // thrown on the smoke order, up to smokeRange; the cloud grows to smokeR metres over smokeGrow seconds, lasts
  // smokeLife, thins over its last smokeFade, drifts on the wind, and hides smokeK of concealment per metre of sight
  // line through it (ten metres of smoke is as good as a wall).
  grenade: { range: 32, min: 7, cooldown: 7, teamGap: 2.5, safe: 7, smokeRange: 35, smokeLife: 50, smokeR: 9, smokeGrow: 5, smokeFade: 10, smokeK: 0.2, wind: [0.22, 0.07] },
  transport: { loadRange: 16 },
  mk19: { heBurst: 3, scatter: [1.1, 0.009] },
  // The mortar. It fires only when told to (a fire or a smoke order), from where it stands, never from inside a
  // building, and needs `setup` seconds after it stops moving. How accurate it is depends on who can see the target:
  //  - a mission's first round is off by an aiming error (sigma, m) of base + share of the range, by who sees the
  //    target at the start: the crew itself (direct), any other of ours (observed), or nobody (blind, off the map);
  //  - every round that one of ours sees land is corrected: the error comes down to about `correct` of itself, and
  //    the crew waits `adjust` seconds after each such round for the correction (rounds nobody sees correct nothing
  //    and are simply fired at the steady rate);
  //  - once the expected error is under `ranged` it is ranged in: it fires for effect at the steady rate and
  //    registers the spot, so a later mission within reg[0] metres of it starts with error reg[1] + reg[2] of the
  //    shift, seen or not. Moving the mortar loses its registrations.
  // On top of the aiming error every round scatters by disp[0] + disp[1] of the range (sigma, m).
  mortar: { setup: 8, flight: [7, 70], gap: 3.2, adjust: 3, rounds: 6, smokeRounds: 3, disp: [2.5, 0.012],
    aim: { direct: [6, 0.03], observed: [10, 0.055], blind: [22, 0.11] }, correct: 0.45, ranged: 7, reg: [50, 3, 0.1],
    warn: 1.2, duck: 22, smokeR: 13, smokeLife: 75 },      // flight: seconds = [0] + range / [1]; duck: men this near the whistle go flat
  ambushRanges: { rifle: 100, commando: 80, sniper: 180, rocket: 90, mg: 220 },
  ambushRangeLimits: { min: 30, max: 250 },
  ambushArc: Math.PI / 3, // half-angle: 120 degrees in front of the unit
  ambushClose: 15, // immediate visible threats may spring an ambush from any direction
  ambushRange: 60,          // fallback trigger for kinds without a dedicated ambush range
  routeConceal: { move: 0.25, sneak: 1.8 }, // open-ground movement cost, in addition to known fire risk
  coverRoute: 5,            // how strongly a cautious attacker's route keeps out of sight of the flags (0: shortest way)
  // formations (FORMS above). gap: metres between men; reach: how far from his place in the formation a halted man
  // will go for better cover;
  // unitGap: metres between units when several are sent to one place in formation (the page)
  form: { gap: { wedge: 2.6, line: 3, file: 3 }, reach: 4, unitGap: { wedge: 16, line: 20, file: 22 } },
  breakShare: 0.66,         // a side gives up when this share of its units is broken or gone (two thirds: the mortar team sits in the rear and outlives the rest)
  building: { cover: [0.35, 0.55], spot: 0.12, spotFiring: 0.6, ignore: 3.2 },   // exposure intact / damaged; how hard a garrison is to see
};

export const WADI_TERRAIN = {
  size: 1000, centre: { x: 500, y: 500 },
  floorHeight: 6.2, benchHeight: 7.7,
  canal: { halfWidth: 4.1, bank: 5, surface: 4.6, depth: 1.2 },
};

export const WADI_CANE = {
  density: 0.96, walkSpeed: 0.8, wheelSpeed: 0.8, crushRadius: 1.7, blastShare: 0.45,
};

export const WADI_FOB = {
  wallHP: 4, wallHeight: 1.8, wallWidth: 5, wallBay: 14, crenelHeight: 0.65, wallWalkHeight: 1.2,
  towerHP: 3, towerPlatform: 3.4, towerCapacity: 2, tocCapacity: 7, nestBank: 0.55,
};

// Fixed work/perimeter pools. Strength is the absolute local light level, kept below the
// 0.70 full-light spotting threshold and the 0.74 flare output. Positions live on the
// battlefield; the simulation copies them into game.fixedLights for queries and rendering.
export const WADI_FOB_LIGHTS = [
  { id: 'toc-work', kind: 'work', x: 500, y: 500, radius: 48, strength: 0.62, tint: [1, 0.81, 0.57] },
  { id: 'northwest-tower', kind: 'work', x: 435, y: 435, radius: 32, strength: 0.64, tint: [1, 0.80, 0.55] },
  { id: 'southeast-tower', kind: 'work', x: 565, y: 565, radius: 32, strength: 0.64, tint: [1, 0.80, 0.55] },
  { id: 'yard-work', kind: 'work', x: 518, y: 470, radius: 39, strength: 0.61, tint: [1, 0.79, 0.53] },
  { id: 'north-gate', kind: 'perimeter', x: 500, y: 433, radius: 24, strength: 0.59, tint: [1, 0.86, 0.62] },
  { id: 'east-gate', kind: 'perimeter', x: 565, y: 500, radius: 35, strength: 0.63, tint: [1, 0.86, 0.62] },
  { id: 'south-gate', kind: 'perimeter', x: 500, y: 566, radius: 27, strength: 0.59, tint: [1, 0.86, 0.62] },
  { id: 'west-gate', kind: 'perimeter', x: 435, y: 500, radius: 27, strength: 0.59, tint: [1, 0.86, 0.62] },
];

export const WADI_MARINES = {
  force: { rifle: 3, sniper: 1, mg: 2 },
  max: { rifle: 4, sniper: 2, mg: 3 },
  budget: 640,
  rifleFrags: 4,
  resiteTime: 15,
};

export function checkMarineForce(force) {
  if (!force || typeof force !== 'object' || Array.isArray(force)) return 'choose a Marine force';
  for (const [kind, count] of Object.entries(force)) {
    if (!Number.isInteger(count) || count < 0) return 'a count must be a whole number';
    if (count && !Object.hasOwn(WADI_MARINES.max, kind)) return `${UNITS[kind]?.name ?? kind} is unavailable in Hold the Wadi`;
    if (count > WADI_MARINES.max[kind]) return `no more than ${WADI_MARINES.max[kind]} ${UNITS[kind].short.toLowerCase()} teams`;
  }
  if (!force.rifle) return 'the Marine force needs a rifle squad';
  const excess = forceCost(force) - WADI_MARINES.budget;
  return excess > 0 ? `${excess} points over` : null;
}

export const WADI_WIRE = {
  footSpeed: 0.35, width: 4, halfOpening: 10, limits: [440, 560],
  // The two original belts are retained for the R0 comparison tool.
  belts: [[590, 500], [605, 500]],
  innerRadius: 90, outerRadius: 105,
  sectors: [
    { id: 'south', axis: 'y', at: 590, from: 440, to: 560, gate: 500 },
    { id: 'south', axis: 'y', at: 605, from: 440, to: 560, gate: 500 },
    { id: 'north', axis: 'y', at: 410, from: 440, to: 560, gate: 500 },
    { id: 'north', axis: 'y', at: 395, from: 440, to: 560, gate: 500 },
    { id: 'east', axis: 'x', at: 590, from: 440, to: 560, gate: 500 },
    { id: 'east', axis: 'x', at: 605, from: 440, to: 560, gate: 500 },
    { id: 'west', axis: 'x', at: 410, from: 440, to: 560, gate: 500 },
    { id: 'west', axis: 'x', at: 395, from: 440, to: 560, gate: 500 },
  ],
};

const WADI_FIRST_LIGHT = 660;
const WADI_DAWN = WADI_FIRST_LIGHT - 40;
export const WADI_OBJECTIVE = {
  overrunTime: 45, dawnAt: WADI_DAWN,
  reliefLine: 'Relief here. Command post secure.',
};

export const WADI_POWER = {
  lamp: 'east-gate', wave: 2, warningDelay: 32, flickerTime: 3, repairTime: 10, repairRadius: 9,
};

export const WADI_WAVES = {
  firstLight: WADI_FIRST_LIGHT,
  lull: 27, arrivalEvery: 8, arrivalGap: 2, stagingDepth: 4, cueDelay: 12,
  exitRadius: 14, screenedExitRadius: 8, rerouteEvery: 4, retreatWindow: 34,
  finaleVariants: [
    { lanes: ['north', 'west'], stagger: 20 },
    { lanes: ['west', 'north'], stagger: 38 },
    { lanes: ['north', 'west'], stagger: 32 },
  ],
  schedule: [
    { start: 0, limit: 117, lanes: ['south'], force: { fighter: 5, rpg: 1 } },
    { start: 155, limit: 151, lanes: ['east'], force: { fighter: 7, technical: 1, rpg: 2 } },
    { start: 360, limit: 273, lanes: ['west', 'north'], stagger: 28, arrivalEvery: 5, force: { fighter: 20, technical: 4, rpg: 4 }, finalRush: true },
  ],
};

export const WADI_SCRIPT = {
  interval: 1, waypointRadius: 12, progressDistance: 3, stalledAfter: 12, retryAfter: 4,
  crossDitchWait: 2, coverWait: 7, vehicleWait: 12, vehicleApproachWait: 4, vehicleBreachWait: 5, emplacementWait: 7, vehiclePushWave: 3,
  // Darkness discipline begins once ambient light is low. A leg is exposed above
  // exposedLight; each unit may spend at most darkWaitTotal seconds waiting per match.
  darkAmbient: 0.32, exposedLight: 0.30, darkWait: 5, darkWaitTotal: 12, coverBonus: 0.04,
  laneChangePenalty: 0.08,
};

export const WADI_DEFENCE = {
  interval: 1, flareInterval: 12, flareLight: 0.48, flareSetback: 10, resiteGain: 24,
};

export const WADI_LIGHT = {
  // Seconds on the battle clock, including lulls and the first-light transition.
  ambient: [[0, 0.04], [WADI_DAWN, 0.04], [WADI_FIRST_LIGHT, 0.55]],
  // The display keeps some exposure even at the darkest playable light level.
  nightSky: {
    light: 0.04, tint: [0.78, 0.88, 1.05], ambient: 0.34, desaturation: 0.49,
    shadow: 0.35, shade: 0.04, mist: 0,
  },
  localLight: {
    cell: 4, flare: [1, 0.85, 0.58], fire: [1, 0.57, 0.26], flash: [1, 0.92, 0.76],
    fixed: { glowRadius: 1.5, glowPixels: 3, alpha: 0.82 },
    glowRadius: 2.5, glowPixels: 4,
  },
  // Fixed sources stay on until dawn, then fade as daylight returns.
  fixedLights: { dawnAt: WADI_DAWN, firstLight: WADI_FIRST_LIGHT, fade: WADI_FIRST_LIGHT - WADI_DAWN },
  wreck: { radius: 24, strength: 0.64 },
  flame: { radius: 15, strength: 0.52 },
  flash: { radius: 12, strength: 0.72, duration: 0.2 },
  spotting: {
    darkest: 0.04, fullLight: 0.70, darkRange: 40, darkChance: 0.08, rangeFade: 0.80,
    scopeRelief: 0.22, cueChance: 0.78, cueFade: 215, cueRange: 270, cueConceal: 0.8,
  },
  flares: {
    flare: { stock: 3, range: 100, scatter: 8, delay: 1.2, radius: 40, life: 25 },
    illumination: { stock: 3, cap: 4, refill: 2, range: 400, minRange: 60, cooldown: 12, delay: 4, radius: 76, life: 35 },
    strength: 0.74, brightShare: 0.70, coreShare: 0.55, shrink: 0.28, flicker: 0.035, flickerHz: 1.6,
  },
};
