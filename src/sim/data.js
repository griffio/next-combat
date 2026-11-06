// Every tuning number of the game, in one place. Distances in metres, times in seconds.

export const STAND = 0, CROUCH = 1, PRONE = 2;
export const STANCE_H = [1.75, 1.0, 0.42];        // body height by stance
export const STANCE_EYE = [1.6, 0.95, 0.36];      // eye height
export const STANCE_EXPOSE = [1, 0.68, 0.34];     // share of the body a bullet can find
export const STANCE_SPOT = [1, 0.7, 0.45];        // how easily he is seen
export const STANCE_AIM = [0.85, 1, 1.15];        // steadier the lower he is
export const OK = 0, DOWN = 1, DEAD = 2;          // a man's state: fit, down (out of the fight), dead

// Weapons. eff: effective range; range: maximum; rate: seconds between bursts at mid range; burst: rounds;
// acc: chance scale per round; sup: suppression per round; lethal: share of hits that kill outright (the rest put
// the man down); aim: seconds to lay on a new target; proj: shell speed (m/s) for weapons whose round is seen in
// flight; he: blast power and radius; pen: armour (mm) it defeats; vsVeh: damage to a vehicle it penetrates;
// vsStruct: building hit points per hit.
export const W = {
  rifle:  { name: 'assault rifle', eff: 200, range: 400, rate: 2.4, burst: 3, acc: 0.42, sup: 6, lethal: 0.5, aim: 0.6 },
  sniper: { name: 'sniper rifle', eff: 500, range: 800, rate: 5, burst: 1, acc: 0.9, sup: 14, lethal: 0.75, aim: 2.2, fear: 5 },
  rocket: { name: 'rocket launcher', eff: 120, range: 220, min: 12, rate: 8, burst: 1, acc: 0.75, sup: 0, aim: 1.5, proj: 95, he: { power: 1.6, r: 5 }, pen: 120, vsVeh: 130, vsStruct: 1 },
  cannon: { name: 'tank gun', eff: 600, range: 1000, min: 20, rate: 6, burst: 1, acc: 0.85, sup: 0, aim: 1.2, proj: 420, he: { power: 2.4, r: 8 }, pen: 110, vsVeh: 120, vsStruct: 1.5 },
  coax:   { name: 'coaxial MG', eff: 400, range: 700, rate: 1.7, burst: 8, acc: 0.3, sup: 11, lethal: 0.5, aim: 0.4 },
  shell:  { name: 'artillery', he: { power: 2.4, r: 14 }, pen: 40, vsVeh: 90, vsStruct: 2 },
  // hand grenades, carried by the rifle teams (RULES.grenade): thrown, so proj is the speed of the throw
  frag:   { name: 'frag grenade', proj: 15, he: { power: 1.0, r: 4.5 }, pen: 0, vsVeh: 0, vsStruct: 0 },
  smoke:  { name: 'smoke grenade', proj: 15 },
  // the mortar team's tube (RULES.mortar): indirect fire between min and range metres
  mortar: { name: 'mortar', min: 60, range: 650, he: { power: 1.7, r: 8 }, pen: 20, vsVeh: 40, vsStruct: 0.6 },
};

// Teams: the men's weapons, first man is the leader. eyeQ: how well the team spots.
export const UNITS = {
  rifle:  { name: 'Rifle team', men: ['rifle', 'rifle', 'rifle', 'rifle'], eyeQ: 1, frags: 6, smokes: 2 },
  sniper: { name: 'Sniper team', men: ['sniper', 'rifle'], eyeQ: 1.5 },
  rocket: { name: 'Rocket team', men: ['rocket', 'rifle'], eyeQ: 1, rockets: 6 },
  mortar: { name: 'Mortar team', men: ['rifle', 'rifle'], eyeQ: 1, he: 18, smk: 6 },      // he, smk: rounds carried
  tank:   { name: 'Tank', men: [], eyeQ: 0.55 },
};
// armor: front, side, rear (mm). A rocket (pen 120 +/- 20%) rarely beats the front and always the side and rear.
export const TANK = { len: 7, wid: 3.4, height: 2.5, road: 7, cross: 4.5, accel: 1.4, turn: 0.6, turret: 0.8, hp: 300, armor: [110, 45, 25], sight: 600 };

// Order of battle by role. The defender has the buildings and the first shot; the attacker has two more rifle teams
// and more artillery (RULES.arty).
const CORE = [['R1', 'rifle'], ['R2', 'rifle'], ['R3', 'rifle'], ['R4', 'rifle'], ['S1', 'sniper'], ['K1', 'rocket'], ['K2', 'rocket'], ['M1', 'mortar'], ['T1', 'tank']];
export const OOB = { defend: CORE, attack: [...CORE.slice(0, 4), ['R5', 'rifle'], ['R6', 'rifle'], ...CORE.slice(4)] };

export const RULES = {
  dt: 0.05,                 // fixed sim step: 20 Hz
  matchTime: 1200,          // 20 minutes
  hitScale: 0.22,           // global scale on small-arms hit chance: sets how long a firefight lasts
  speed: { move: 1.7, rush: 3.9, flee: 4.2, sneak: 0.6 },      // sneak: the crawl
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
  spot: { R: 800, interval: 0.5, hold: 3.5, lastSeen: 60, fired: 1.5 },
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
  ambushRange: 60,          // an ambushing team holds its fire until an enemy is this close, or it is fired on
  coverRoute: 5,            // how strongly a cautious attacker's route keeps out of sight of the flags (0: shortest way)
  breakShare: 0.66,         // a side gives up when this share of its units is broken or gone (two thirds: the mortar team sits in the rear and outlives the rest)
  building: { cover: [0.35, 0.55], spot: 0.12, spotFiring: 0.6, ignore: 3.2 },   // exposure intact / damaged; how hard a garrison is to see
};
