// Cloudflare Worker, for a public deploy only (`npx wrangler deploy`; not needed to play locally): the game as static
// assets plus POST /commander and POST /names, the same handlers the Node dev server uses. CF_AIG_TOKEN is a Worker secret
// (`npx wrangler secret put CF_AIG_TOKEN`); GATEWAY is a var in wrangler.jsonc.
import { handleCommander, handleNames } from '../server/commander.js';

// A public /commander or /names spends model tokens for anyone who finds it. This keeps one address to a battle's worth of
// calls a minute. It is per isolate and so only a first line: the AI Gateway's own rate limit is the backstop.
const hits = new Map();
function limited(ip, max = 10) {
  const now = Date.now(), h = (hits.get(ip) || []).filter(t => now - t < 60000);
  h.push(now); hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  return h.length > max;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== '/commander' && url.pathname !== '/names') return env.ASSETS ? env.ASSETS.fetch(req) : new Response('not found', { status: 404 });
    if (req.method === 'POST') {
      const origin = req.headers.get('origin');
      let same = !origin; try { if (origin) same = new URL(origin).host === url.host; } catch { /* "null" and other non-URLs are not ours */ }
      if (!same) return new Response(JSON.stringify({ error: 'cross-origin' }), { status: 403, headers: { 'content-type': 'application/json' } });
      if (limited(req.headers.get('cf-connecting-ip') || 'unknown')) return new Response(JSON.stringify({ error: 'rate limited' }), { status: 429, headers: { 'content-type': 'application/json' } });
    }
    return url.pathname === '/names' ? handleNames(req, env) : handleCommander(req, env);
  },
};
