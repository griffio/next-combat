// Headless matches, scripted commander against scripted commander, straight from the sim modules in Node.
//   node tools/sim-test.mjs [--seeds 30] [--probe] [--role attack|defend|both] [--seed N] [--forces]
// Checks every match ends, nothing is NaN or off the map, the same seed gives the same result twice, the attacker's
// win rate with the standard forces sits in a band, and odd forces (one unit, twelve, no tank, two mortars) play
// through. --probe prints a per-minute table of morale states and losses for one match; --forces prints the win
// rate of every pairing of the forces the computer picks from.
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES, OK, PRESETS, BUDGET, DEFAULT_FORCE, checkForce, forceCost } from '../src/sim/data.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const SEEDS = +arg('seeds', 30), PROBE = !!arg('probe', false), ONE = arg('seed', null), FORCES = !!arg('forces', false);

function check(g, where) {
  for (const m of g.men) if (!Number.isFinite(m.x) || !Number.isFinite(m.y) || !Number.isFinite(m.supp) || m.x < 0 || m.y < 0 || m.x > g.map.w || m.y > g.map.h) throw new Error(`bad man ${m.unit.id} at ${m.x},${m.y} (${where})`);
  for (const u of g.units) if (!Number.isFinite(u.x) || !Number.isFinite(u.y) || !Number.isFinite(u.morale) || u.x < 0 || u.y < 0 || u.x > g.map.w || u.y > g.map.h) throw new Error(`bad unit ${u.id} at ${u.x},${u.y} (${where})`);
}
// forces: [Blue's, Red's], the standard ones when not given
export function play(seed, blueRole, probe = false, forces = null) {
  const g = new Game({ seed, blueRole, forces }), cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
  const rows = [];
  let next = 60, steps = 0;
  while (!g.over && steps < 40000) {
    cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g.step(); g.events.length = 0; steps++;
    if ((steps & 255) === 0) check(g, 't=' + g.t.toFixed(0));
    if (probe && g.t >= next) {
      next += 60;
      const row = { min: Math.round(g.t / 60) }, tank = (s) => { const tk = g.units.find(u => u.side === s && u.kind === 'tank'); return !tk ? '-' : tk.alive ? Math.round(tk.hp) : 'X'; };
      for (const s of [0, 1]) {
        const us = g.units.filter(u => u.side === s && u.kind !== 'tank'), c = (st) => us.filter(u => u.alive && u.state === st).length;
        row[s ? 'red' : 'blue'] = `${c('steady')}/${c('shaken')}/${c('pinned')}/${c('broken')} gone ${us.filter(u => !u.alive).length} men ${g.men.filter(m => m.side === s && m.state === OK).length} tank ${tank(s)} flags ${g.held(s)}`;
      }
      rows.push(row);
    }
  }
  check(g, 'end');
  if (!g.over) throw new Error('match did not end, seed ' + seed);
  return { g, rows };
}

const fmt = (f) => Object.entries(f).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ');
if (FORCES) {
  // every attacking force the computer may pick against every defending one, the attacker's wins out of SEEDS
  const t0 = Date.now();
  PRESETS.attack.forEach((fa, i) => console.log(`attack ${i}: ${fmt(fa)} (${forceCost(fa)} of ${BUDGET.attack})`));
  PRESETS.defend.forEach((fd, i) => console.log(`defend ${i}: ${fmt(fd)} (${forceCost(fd)} of ${BUDGET.defend})`));
  let all = 0, won = 0;
  PRESETS.attack.forEach((fa, i) => {
    const row = PRESETS.defend.map((fd) => { let w = 0; for (let seed = 1; seed <= SEEDS; seed++) { const g = play(seed, seed % 2 ? 'attack' : 'defend', false, seed % 2 ? [fa, fd] : [fd, fa]).g; if (g.over.winner === g.attacker) w++; } all += SEEDS; won += w; return `${Math.round(100 * w / SEEDS)}%`.padStart(5); });
    console.log(`attack ${i} wins against defend ${PRESETS.defend.map((_, j) => j).join(', ')}:`, row.join(' '));
  });
  console.log(`attacker won ${won} of ${all} (${Math.round(100 * won / all)}%); ${((Date.now() - t0) / 1000).toFixed(1)} s`);
} else if (ONE !== null || PROBE) {
  const seed = ONE !== null ? +ONE : 1, role = arg('role', 'attack');
  const t0 = Date.now(), { g, rows } = play(seed, role === 'both' ? 'attack' : role, true);
  console.log(`seed ${seed}, Blue ${role}: ${g.sides[g.over.winner].name} wins at ${(g.over.t / 60).toFixed(1)} min (${g.over.reason}); ${Date.now() - t0} ms`);
  console.log('per minute, steady/shaken/pinned/broken teams:');
  for (const r of rows) console.log(String(r.min).padStart(3), '| Blue', r.blue.padEnd(52), '| Red', r.red);
  const kinds = {}; for (const e of g.log) kinds[e.type] = (kinds[e.type] || 0) + 1;
  const causes = {}; for (const e of g.log) if (e.type === 'casualty') { const c = (e.side ? 'red ' : 'blue ') + (/shell burst/.test(e.text) ? 'blast' : /collapse|building/.test(e.text) ? 'building' : 'bullets'); causes[c] = (causes[c] || 0) + 1; }
  console.log('casualties by cause:', JSON.stringify(causes));
  console.log('log entries by type:', JSON.stringify(kinds));
  console.log('buildings collapsed:', g.buildings.filter(b => b.state === 2).length, 'damaged:', g.buildings.filter(b => b.state === 1).length, '| arty left', g.sides.map(s => s.arty.left).join('/'), '| rockets left', g.units.filter(u => u.kind === 'rocket').map(u => u.rockets).join(','));
  console.log('last log lines:'); for (const e of g.log.slice(-12)) console.log('  ', String(e.t).padStart(6), e.side < 0 ? 'all ' : e.side ? 'red ' : 'blue', e.text);
} else {
  const t0 = Date.now();
  let attWins = 0, n = 0, lenSum = 0, lossSum = [0, 0];
  const reasons = {};
  for (let seed = 1; seed <= SEEDS; seed++) for (const role of ['attack', 'defend']) {
    const { g } = play(seed, role);
    n++; lenSum += g.over.t; if (g.over.winner === g.attacker) attWins++;
    reasons[g.over.reason] = (reasons[g.over.reason] || 0) + 1;
    lossSum[0] += g.men.filter(m => m.side === g.attacker && m.state !== OK).length; lossSum[1] += g.men.filter(m => m.side === g.defender && m.state !== OK).length;
  }
  // determinism: the same seed twice
  const a = play(3, 'attack').g, b = play(3, 'attack').g;
  const same = a.hash() === b.hash() && a.over.t === b.over.t;
  const rate = attWins / n;
  const menOf = (role) => { const g = new Game({ seed: 1, blueRole: role }); return g.men.filter(m => m.side === 0).length; };
  console.log(`${n} matches in ${((Date.now() - t0) / 1000).toFixed(1)} s; attacker won ${attWins} (${(rate * 100).toFixed(0)}%); mean length ${(lenSum / n / 60).toFixed(1)} min; mean men lost: attacker ${(lossSum[0] / n).toFixed(1)} of ${menOf('attack')}, defender ${(lossSum[1] / n).toFixed(1)} of ${menOf('defend')}`);
  console.log('endings:', JSON.stringify(reasons));
  console.log('determinism:', same ? 'ok' : 'FAILED');
  // forces: the ones on offer are legal, and odd ones play through to an end (play() throws if not)
  const legal = ['attack', 'defend'].every(r => PRESETS[r].every(f => checkForce(f, r) === null) && checkForce(DEFAULT_FORCE[r], r) === null);
  const odd = [
    [{ rifle: 1 }, { commando: 1 }],                                                           // one unit a side
    [{ rifle: 8, commando: 4 }, { rifle: 8, commando: 4 }],                                    // twelve, all infantry
    [{ commando: 4, sniper: 3, rocket: 4, tank: 1 }, { rifle: 3, sniper: 3, rocket: 4, mortar: 2 }],   // every specialist place taken; no tank against a tank
    [{ rifle: 5, mortar: 2 }, { commando: 2, mortar: 2, tank: 1 }],                            // two mortars each
  ];
  let oddOk = true;
  odd.forEach((f, i) => { for (const role of ['attack', 'defend']) try { play(40 + i, role, false, f); } catch (e) { oddOk = false; console.log(`odd force ${i} as ${role}: ${e.message}`); } });
  console.log('forces:', legal ? 'the standard and computer forces are within budget' : 'A STANDARD FORCE IS NOT LEGAL', '|', oddOk ? `${odd.length * 2} odd-force matches played through` : 'AN ODD FORCE FAILED');
  const ok = same && rate >= 0.35 && rate <= 0.65 && legal && oddOk;
  console.log(ok ? 'PASS' : `FAIL${same ? '' : ' (not deterministic)'}${rate < 0.35 || rate > 0.65 ? ' (attacker win rate outside 35-65%)' : ''}${legal && oddOk ? '' : ' (forces)'}`);
  process.exit(ok ? 0 : 1);
}
