// One live call to each commander tier with a real mid-battle sitrep, through server/commander.js imported directly
// (no HTTP server in the way). Prints latency, token usage and what became of the orders. Costs a few cents.
//   node tools/commander-test.mjs [regular veteran elite] [--role attack|defend] [--at 240]
//   node tools/commander-test.mjs names [--count 70]     one live call for a roster of names (a fraction of a cent)
import { loadEnv } from '../serve.mjs';
import { Game } from '../src/sim/game.js';
import { ScriptedCommander } from '../src/sim/scripted.js';
import { RULES } from '../src/sim/data.js';
import { buildSitrep } from '../src/ai/sitrep.js';
import { applyOrders } from '../src/ai/orders.js';

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const role = opt('role', 'defend'), at = +opt('at', 240);
const tiers = args.filter(a => ['regular', 'veteran', 'elite'].includes(a));
const env = { ...loadEnv(), GATEWAY: process.env.GATEWAY || 'pixel-ops' };
const { handleCommander, handleNames } = await import('../server/commander.js');

if (args.includes('names')) {
  const count = +opt('count', 70), post = (n) => handleNames(new Request('http://local/names', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ count: n }) }), env);
  for (let call = 1; call <= 2; call++) {      // twice: the two rosters should not be the same men
    const res = await post(count), body = await res.json();
    if (!res.ok) { console.log(`names call ${call}: HTTP ${res.status} ${body.error} (${body.ms} ms)`); process.exitCode = 1; break; }
    const u = body.usage || {}, g = new Game({ seed: 3, blueRole: 'attack', names: body.names });
    console.log(`names call ${call}: ${body.model} ${body.ms} ms; asked for ${count}, got ${body.names.length}; tokens in ${u.input_tokens} out ${u.output_tokens}`);
    console.log('  ' + body.names.map(n => `${n.first} ${n.last}`).join(', '));
    console.log('  ' + g.units.filter(q => q.side === 0).slice(0, 3).map(q => `${q.label}: ${q.kind === 'tank' ? q.cmdr : q.men.map(m => m.name).join(', ')}`).join('\n  '));
  }
  process.exit();
}

for (const tier of tiers.length ? tiers : ['regular', 'veteran', 'elite']) {
  // Red is the model; Blue plays the other role on the script
  const g = new Game({ seed: 5, blueRole: role === 'defend' ? 'attack' : 'defend' }), cmd = [new ScriptedCommander(g, 0), new ScriptedCommander(g, 1)];
  while (g.t < at && !g.over) { cmd[0].tick(RULES.dt); cmd[1].tick(RULES.dt); g.step(); g.events.length = 0; }
  const sitrep = buildSitrep(g, 1, { notes: '', plans: [] });
  for (let call = 1; call <= 2; call++) {      // the second call should read the briefing from the cache
    const t0 = Date.now();
    const res = await handleCommander(new Request('http://local/commander', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tier, sitrep }) }), env);
    const body = await res.json();
    if (!res.ok) { console.log(`${tier} call ${call}: HTTP ${res.status} ${body.error} (${Date.now() - t0} ms)`); process.exitCode = 1; break; }
    const u = body.usage || {};
    console.log(`${tier} call ${call}: ${body.model} ${body.ms} ms; tokens in ${u.input_tokens} (cache read ${u.cache_read_input_tokens || 0}, written ${u.cache_creation_input_tokens || 0}) out ${u.output_tokens}`);
    if (call === 1) {
      const p = body.plan;
      console.log('  intent:', p.intent); console.log('  radio: ', p.radio); console.log('  notes: ', p.notes, '| next in', p.nextReviewIn, 's');
      for (const r of applyOrders(g, 1, p)) console.log(`  ${r.unit.padEnd(4)} ${r.order.padEnd(12)} ${String(r.at).padEnd(16)} ${(r.form || '').padEnd(6)} ${r.ok ? 'ok' : 'REFUSED: ' + r.why}`);
      if (p.dropped.length) console.log('  dropped:', JSON.stringify(p.dropped));
    }
  }
}
