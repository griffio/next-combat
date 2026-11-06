// POST /commander: the LLM commander. The page posts { tier, sitrep } (src/ai/sitrep.js); this builds the prompt
// (the briefing is the system block, constant through a match, so it caches), asks Claude through Cloudflare AI Gateway,
// and returns orders cleaned by the same validator the page runs (src/ai/orders.js). Runs unchanged in the Node dev
// server (serve.mjs) and in the Cloudflare Worker (worker/index.js): `env` carries the gateway id, its token and the
// account id (or the Worker's AI binding). The Anthropic key itself is stored in the gateway and never comes here.
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { ORDERS_SCHEMA, validateOrders } from '../src/ai/orders.js';
import { briefing, landmarks } from '../src/ai/sitrep.js';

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

async function ask(env, tier, sitrep) {
  if (!env.CF_AIG_TOKEN || !env.GATEWAY || !(env.CLOUDFLARE_API_ACCOUNT || env.AI)) throw new Error('the commander needs GATEWAY, CF_AIG_TOKEN and the Cloudflare account');
  const client = new Anthropic({
    apiKey: 'stored-in-gateway', baseURL: await gatewayUrl(env), maxRetries: 0, timeout: 40000,      // the game gives up at 45 s and asks again later
    defaultHeaders: { 'cf-aig-authorization': `Bearer ${env.CF_AIG_TOKEN}`, 'cf-aig-metadata': JSON.stringify({ game: 'next-combat', tier: tier.label, role: String(sitrep.role), t: String(sitrep.clock && sitrep.clock.elapsed) }) },
    // the gateway adds the key it stores when a request carries none: the SDK's placeholder is taken off on the way out
    fetch: (url, init) => { const headers = new Headers(init.headers); headers.delete('authorization'); headers.delete('x-api-key'); return fetch(url, { ...init, headers }); },
  });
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
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let raw = null; try { raw = JSON.parse(text); } catch { const m = /\{[\s\S]*\}/.exec(text); if (m) try { raw = JSON.parse(m[0]); } catch { /* not JSON */ } }
  return { raw, usage: msg.usage, model: msg.model };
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
    // most specific first: a refused credential, a rate limit, any other API status, then the network
    let why;
    if (e instanceof Anthropic.AuthenticationError) why = e.error && e.error.type === 'error' ? 'Anthropic refused the key stored in the AI Gateway' : 'the AI Gateway refused the token: check CF_AIG_TOKEN';
    else if (e instanceof Anthropic.RateLimitError) why = 'rate limited';
    else if (e instanceof Anthropic.APIConnectionTimeoutError) why = 'no answer in 40 s';
    else if (e instanceof Anthropic.APIError) why = `API error ${e.status || ''}: ${String(e.message).slice(0, 160)}`;
    else why = String(e && e.message || e).slice(0, 200);
    return json({ error: why, ms: Date.now() - t0 }, 502);
  }
}
