// POST /names: the men's names for a battle (handleNames, at the end of this file).
// POST /commander: the LLM commander. The page posts { tier, sitrep } (src/ai/sitrep.js); this builds the prompt
// (the briefing is the system block, constant through a match, so it caches), asks Claude through Cloudflare AI Gateway,
// and returns orders cleaned by the same validator the page runs (src/ai/orders.js). Runs unchanged in the Node dev
// server (serve.mjs) and in the Cloudflare Worker (worker/index.js): `env` carries the gateway id, its token and the
// account id (or the Worker's AI binding). The Anthropic key itself is stored in the gateway and never comes here.
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { ORDERS_SCHEMA, validateOrders } from '../src/ai/orders.js';
import { briefing, landmarks } from '../src/ai/sitrep.js';
import { cleanNames } from '../src/sim/names.js';

// The enemy commander's tiers. effort is set explicitly: its default differs by model (medium on Opus 5.5 and
// Haiku 5.5, high on Sonnet 5.5). fallbacks: on a safety-classifier decline the API re-runs the request on the
// model Anthropic recommends (server-side fallback beta); Haiku 5.5 has no server-side fallback.
export const TIERS = {
  regular: { label: 'Regular', model: 'claude-haiku-5-5', effort: 'medium', fallbacks: false },
  veteran: { label: 'Veteran', model: 'claude-sonnet-5-5', effort: 'medium', fallbacks: true },
  elite: { label: 'Elite', model: 'claude-opus-5-5', effort: 'medium', fallbacks: true },
};
const MAX_BODY = 32 * 1024;
// Claude's structured outputs take no numeric or length limits: the helper moves them into the descriptions and
// validateOrders enforces them
const FORMAT = (({ type, schema }) => ({ type, schema }))(jsonSchemaOutputFormat(ORDERS_SCHEMA));
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function gatewayUrl(env) {
  if (env.AI && env.AI.gateway) return env.AI.gateway(env.GATEWAY).getUrl('anthropic');      // Worker: the AI binding knows the account
  return `https://gateway.ai.cloudflare.com/v1/${env.CLOUDFLARE_API_ACCOUNT}/${env.GATEWAY}/anthropic`;
}

// meta: what the gateway's log shows for the request
async function gateway(env, meta, timeout) {
  if (!env.CF_AIG_TOKEN || !env.GATEWAY || !(env.CLOUDFLARE_API_ACCOUNT || env.AI)) throw new Error('the commander needs GATEWAY, CF_AIG_TOKEN and the Cloudflare account');
  return new Anthropic({
    apiKey: 'stored-in-gateway', baseURL: await gatewayUrl(env), maxRetries: 0, timeout,
    defaultHeaders: { 'cf-aig-authorization': `Bearer ${env.CF_AIG_TOKEN}`, 'cf-aig-metadata': JSON.stringify({ game: 'next-combat', ...meta }) },
    // the gateway adds the key it stores when a request carries none: the SDK's placeholder is taken off on the way out
    fetch: (url, init) => { const headers = new Headers(init.headers); headers.delete('authorization'); headers.delete('x-api-key'); return fetch(url, { ...init, headers }); },
  });
}
const parse = (msg) => {
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  try { return JSON.parse(text); } catch { const m = /\{[\s\S]*\}/.exec(text); if (m) try { return JSON.parse(m[0]); } catch { /* not JSON */ } }
  return null;
};
// most specific first: a refused credential, a rate limit, any other API status, then the network
function whyNot(e, timeout) {
  if (e instanceof Anthropic.AuthenticationError) return e.error && e.error.type === 'error' ? 'Anthropic refused the key stored in the AI Gateway' : 'the AI Gateway refused the token: check CF_AIG_TOKEN';
  if (e instanceof Anthropic.RateLimitError) return 'rate limited';
  if (e instanceof Anthropic.APIConnectionTimeoutError) return `no answer in ${timeout} s`;
  if (e instanceof Anthropic.APIError) return `API error ${e.status || ''}: ${String(e.message).slice(0, 160)}`;
  return String(e && e.message || e).slice(0, 200);
}

async function ask(env, tier, sitrep) {
  const client = await gateway(env, { tier: tier.label, role: String(sitrep.role), t: String(sitrep.clock && sitrep.clock.elapsed) }, 40000);      // the game gives up at 45 s and asks again later
  const params = {
    model: tier.model, max_tokens: 16000,
    system: [{ type: 'text', text: briefing(sitrep.role), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: JSON.stringify(sitrep) }],
    thinking: { type: 'adaptive' },
    output_config: { effort: tier.effort, format: FORMAT },
  };
  const msg = tier.fallbacks
    ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : await client.messages.create(params);
  if (msg.stop_reason === 'refusal') throw new Error('declined' + (msg.stop_details && msg.stop_details.category ? ': ' + msg.stop_details.category : ''));
  if (msg.stop_reason === 'max_tokens') throw new Error('ran out of tokens');
  return { raw: parse(msg), usage: msg.usage, model: msg.model };
}

export async function handleCommander(request, env) {
  const ready = !!(env.CF_AIG_TOKEN && env.GATEWAY && (env.CLOUDFLARE_API_ACCOUNT || env.AI));      // the lobby asks before offering the model tiers
  if (request.method === 'GET') return json({ ok: ready, tiers: Object.fromEntries(Object.entries(TIERS).map(([k, v]) => [k, { label: v.label, model: v.model }])) });
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  let body;
  try { const text = await request.text(); if (text.length > MAX_BODY) return json({ error: 'sitrep too large' }, 413); body = JSON.parse(text); } catch { return json({ error: 'bad request' }, 400); }
  const tier = TIERS[body && body.tier], sitrep = body && body.sitrep;
  if (!tier) return json({ error: 'unknown tier' }, 400);
  if (!sitrep || !Array.isArray(sitrep.units) || !sitrep.units.length || !['attack', 'defend'].includes(sitrep.role)) return json({ error: 'bad sitrep' }, 400);
  const ctx = { units: sitrep.units.filter(u => u && !u.lost).map(u => String(u.id)), landmarks: landmarks(), w: 1000, h: 1000,
    contacts: (Array.isArray(sitrep.contacts) ? sitrep.contacts : []).filter(c => c && Array.isArray(c.at)).map(c => ({ id: String(c.id), x: +c.at[0], y: +c.at[1] })) };
  const t0 = Date.now();
  try {
    const { raw, usage, model } = await ask(env, tier, sitrep);
    const plan = validateOrders(raw, ctx);
    if (!plan) return json({ error: 'no usable orders', ms: Date.now() - t0 }, 502);
    return json({ plan, model, ms: Date.now() - t0, usage });
  } catch (e) {
    return json({ error: whyNot(e, 40), ms: Date.now() - t0 }, 502);
  }
}

// ---- POST /names: { count } -> { names: [{ first, last }], model, ms, usage } ----------------------------------
// The men's names for one battle, from the smallest model. So that no two battles get the same men, every name is
// asked for by an origin and a first letter drawn here at random: the model's own idea of a random name is much the
// same every time. The answer is cleaned by the validator the page and the game also run (src/sim/names.js), and
// the game has names of its own for any it does not get.
const NAMES_MODEL = 'claude-haiku-5-5', MAX_NAMES = 180, NAMES_PART = 50;      // NAMES_PART: the most names asked for in one request
const ORIGINS = [['English', 20], ['American', 20], ['Scottish', 5], ['Irish', 5], ['Welsh', 3], ['French', 7], ['German', 7], ['Italian', 6], ['Spanish', 6], ['Dutch', 4], ['Polish', 4],
  ['Swedish', 2], ['Norwegian', 2], ['Danish', 2], ['Czech', 2], ['Portuguese', 2], ['Greek', 1], ['Hungarian', 1], ['Finnish', 1]];
const LETTERS = 'AAABBBBCCCCDDDEEFFFGGGHHHHIJJKKKLLLMMMMMNNOOPPPRRRSSSSSTTTVVWWWZ';
const NAMES_FORMAT = (({ type, schema }) => ({ type, schema }))(jsonSchemaOutputFormat({
  type: 'object', additionalProperties: false, required: ['names'],
  properties: { names: { type: 'array', items: { type: 'string' }, description: 'one name for each line of the list, in the order of the list, as "First Surname"' } },
}));
const NAMES_SYSTEM = `You name the soldiers of a fictional tactical wargame fought between two invented forces, Blue and Red. You are given a numbered list; each line gives an origin and a letter. For each line give one man: a first name and a surname that are ordinary for a man of that origin, the surname beginning with the letter when that origin has ordinary surnames that do, and with any other letter when it has not. "American" means the mix of surnames found in the United States.

Every surname must be different from every other. Use believable, everyday names: no famous people, no fictional characters, no jokes or puns. No ranks, titles, initials, nicknames or middle names. Spell names as they are normally spelt, accents included. Answer with the names only, one for each line and in the order of the list, each as "First Surname".`;

export async function handleNames(request, env) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  let body;
  try { const text = await request.text(); if (text.length > 1024) return json({ error: 'too large' }, 413); body = JSON.parse(text); } catch { return json({ error: 'bad request' }, 400); }
  const count = body && body.count;
  if (!Number.isInteger(count) || count < 1 || count > MAX_NAMES) return json({ error: `count must be a whole number from 1 to ${MAX_NAMES}` }, 400);
  const total = ORIGINS.reduce((s, o) => s + o[1], 0);
  const origin = () => { let r = Math.random() * total; for (const [name, w] of ORIGINS) if ((r -= w) < 0) return name; return ORIGINS[0][0]; };
  const t0 = Date.now();
  try {
    const client = await gateway(env, { kind: 'names', count: String(count) }, 25000);
    // a roster is asked for in parts, all at once: three short answers come back in a third of the time of a long one
    const part = async (n) => {
      const list = Array.from({ length: n }, (_, i) => `${i + 1}. ${origin()}, ${LETTERS[Math.floor(Math.random() * LETTERS.length)]}`).join('\n');
      const msg = await client.messages.create({
        model: NAMES_MODEL, max_tokens: 4000,
        system: NAMES_SYSTEM,
        messages: [{ role: 'user', content: `Names for ${n} men:\n${list}` }],
        thinking: { type: 'disabled' },      // a list to fill in: thinking only made it four times slower
        output_config: { effort: 'low', format: NAMES_FORMAT },
      });
      if (msg.stop_reason === 'refusal') throw new Error('declined');
      if (msg.stop_reason === 'max_tokens') throw new Error('ran out of tokens');
      const raw = parse(msg);
      return { names: raw && Array.isArray(raw.names) ? raw.names : [], usage: msg.usage, model: msg.model };
    };
    const parts = Math.ceil(count / NAMES_PART), sizes = Array.from({ length: parts }, (_, i) => Math.floor(count / parts) + (i < count % parts ? 1 : 0));
    const done = await Promise.allSettled(sizes.map(part)), good = done.filter(d => d.status === 'fulfilled').map(d => d.value);
    if (!good.length) throw done[0].reason;
    const names = cleanNames(good.flatMap(g => g.names), count);      // a surname two parts both chose is kept once: the game fills the gap
    if (!names.length) return json({ error: 'no usable names', ms: Date.now() - t0 }, 502);
    const usage = { input_tokens: good.reduce((n, g) => n + (g.usage.input_tokens || 0), 0), output_tokens: good.reduce((n, g) => n + (g.usage.output_tokens || 0), 0) };
    return json({ names, model: good[0].model, ms: Date.now() - t0, usage });
  } catch (e) {
    return json({ error: whyNot(e, 25), ms: Date.now() - t0 }, 502);
  }
}
