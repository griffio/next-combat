// The LLM commander as the game sees it (after Pixel Ops' RemoteCommander). On its own clock of game time it posts a
// sitrep to /commander and carries out the orders that come back. Everything is asynchronous: the match never waits,
// and whenever there is no fresh plan (a slow model, a failed call, no server) the scripted commander plays instead
// and the page is told so.
import { buildSitrep } from './sitrep.js';
import { validateOrders, applyOrders } from './orders.js';
import { OK } from '../sim/data.js';

// things worth asking again for, straight away
const NUDGE = new Set(['flag', 'tankdead', 'wiped', 'collapse']);

export class RemoteCommander {
  constructor(game, side, { tier = 'regular', url = '/commander', interval = 20, timeout = 45, grace = 60, ask = null } = {}) {
    this.g = game; this.side = side; this.tier = tier; this.url = url; this.interval = interval; this.timeout = timeout; this.grace = grace;
    this.ask = ask;                       // tests pass their own transport: async (body) => ({ plan, model, ms, usage })
    this.acc = interval - 2;              // the first call goes out two seconds in
    this.pending = false; this.planAt = 0; this.fails = 0; this.down = false; this.logI = 0; this.contacts = 0; this.tickI = 0; this.stopped = false; this.ctl = null;
    this.memory = { notes: '', plans: [] };
    this.history = [];                    // every plan with what became of its orders, for the debrief
    this.stats = { calls: 0, ok: 0, failed: 0, lastMs: 0, lastError: '', model: '', inTokens: 0, outTokens: 0, cacheRead: 0 };
    this.onPlan = null; this.onDown = null; this.onUp = null;
  }
  // True while the scripted commander should stand in: the model is down, or its next word is overdue by `grace`
  // seconds of game time past the review it asked for (a slow answer at 4x speed is a long silence on the field).
  get standIn() { return this.down || this.g.t - this.planAt > this.interval + this.grace; }
  // the battle is over or abandoned: drop the request in flight and say nothing more
  stop() { this.stopped = true; this.onPlan = this.onDown = this.onUp = null; if (this.ctl) this.ctl.abort(); }
  nudge() { if (!this.pending && this.g.t - this.planAt > 8) this.acc = Math.max(this.acc, this.interval - 1.5); }
  tick(dt) {
    const g = this.g;
    if (g.over || this.stopped) return;
    for (; this.logI < g.log.length; this.logI++) { const e = g.log[this.logI]; if ((e.side < 0 || e.side === this.side) && (NUDGE.has(e.type) || (e.type === 'state' && / broken$/.test(e.text)))) this.nudge(); }
    if (this.tickI++ % 10 === 0) { const n = g.contacts(this.side).length; if (n && !this.contacts) this.nudge(); this.contacts = n; }      // first contact
    if (this.pending || (this.acc += dt) < this.interval) return;
    this.acc = 0; this.request();
  }
  async request() {
    const g = this.g, sitrep = buildSitrep(g, this.side, this.memory), sentAt = g.t, t0 = Date.now();
    this.pending = true; this.stats.calls++;
    try {
      let body;
      if (this.ask) body = await this.ask({ tier: this.tier, sitrep });
      else {
        const ctl = this.ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), this.timeout * 1000);
        let res;
        try { res = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tier: this.tier, sitrep }), signal: ctl.signal }); } finally { clearTimeout(timer); }
        body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body && body.error ? String(body.error) : 'http ' + res.status);
      }
      if (g.over || this.stopped) return;
      // validated again here against the game as it is now, not as it was when the sitrep left
      const ctx = { units: g.units.filter(u => u.side === this.side && u.alive).map(u => u.id), landmarks: g.map.landmarks, contacts: sitrep.contacts.map(c => ({ id: c.id, x: c.at[0], y: c.at[1] })), w: g.map.w, h: g.map.h };
      const plan = validateOrders(body.plan || body, ctx);
      if (!plan) throw new Error('no usable orders');
      const results = applyOrders(g, this.side, plan);
      this.planAt = g.t; this.interval = plan.nextReviewIn; this.acc = 0; this.fails = 0;
      this.stats.ok++; this.stats.lastMs = body.ms || Date.now() - t0; if (body.model) this.stats.model = body.model;
      if (body.usage) { this.stats.inTokens += body.usage.input_tokens || 0; this.stats.outTokens += body.usage.output_tokens || 0; this.stats.cacheRead += body.usage.cache_read_input_tokens || 0; }
      this.memory.notes = plan.notes;
      this.memory.plans.push({ t: g.t, intent: plan.intent, men: g.men.filter(m => m.side === this.side && m.state === OK).length, flags: g.held(this.side) });
      if (this.memory.plans.length > 4) this.memory.plans.shift();
      const entry = { t: g.t, sentAt, ms: this.stats.lastMs, model: this.stats.model, intent: plan.intent, radio: plan.radio, notes: plan.notes, results, dropped: plan.dropped };
      this.history.push(entry);
      if (this.down) { this.down = false; if (this.onUp) this.onUp(); }
      if (this.onPlan) this.onPlan(entry);
    } catch (e) {
      if (this.stopped) return;
      this.stats.failed++; this.stats.lastError = e && e.name === 'AbortError' ? `no answer in ${this.timeout} s` : String(e && e.message || e).slice(0, 120);
      // one failure can be a blip; two in a row and the side is on the scripted commander, which the player should know
      if (++this.fails >= 2 && !this.down) { this.down = true; if (this.onDown) this.onDown(this.stats.lastError); }
    } finally { this.pending = false; }
  }
}
