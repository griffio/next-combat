// What an LLM commander may answer, and the validation that turns any answer into orders the game can carry out.
// Shared by the page, the Node dev server and the Cloudflare Worker, so it stays free of browser and server specifics.
import { FORMS } from '../sim/data.js';

export const ORDER_KINDS = ['move', 'sneak', 'rush', 'defend', 'ambush', 'fire', 'hold', 'holdfire', 'weaponsfree', 'smoke', 'load', 'unload'];

export const ORDERS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    intent: { type: 'string', description: 'your plan for the next few minutes in one or two sentences. Private: the enemy never sees it during the battle' },
    orders: {
      type: 'array', description: 'new orders, only for units whose order should change; a unit you leave out carries on with what it is doing',
      items: {
        type: 'object', additionalProperties: false, required: ['unit', 'order', 'at', 'face', 'formation'],
        properties: {
          unit: { type: 'string', description: 'a unit id from the sitrep, e.g. R2, C1, S1, K1, M1, T1' },
          order: { type: 'string', enum: ORDER_KINDS, description: 'move: go there cautiously by a covered route, stopping to return fire. sneak: crawl there flat on the ground by the most covered route: very slow (0.6 m/s), hard to see and to hit, no firing on the way, and the team stays low and holds fire when it arrives until weaponsfree or fire; a pinned team can still sneak, though not toward an enemy it sees. rush: run there by the direct route without firing. defend: go there (or stay), take the best cover or the windows of a building, face "face". ambush: defend and wait for a visible target in the forward 120-degree sector and team trigger range; a casualty, heavy suppression or a very close threat can spring it. fire: stay put and fire on the place or contact in "at" for 45 s (the tank shells it, a launcher fires rockets at it, rifles suppress it). hold: stop, preserving fire discipline. holdfire / weaponsfree: change infantry fire discipline without changing movement; at may be empty. For the mortar team, fire is a mission of HE rounds on the place. smoke: a rifle team throws one of its smoke grenades toward "at" (up to 35 m; farther and it lands as far as it can be thrown) and carries on with the order it has; may be given alongside another order for the same unit. For the mortar team, smoke is a mission of smoke rounds on the place, anywhere in its range' },
          at: { type: 'string', description: 'A named landmark, contact id such as c12, or map coordinates "x,y" in metres. For APC load, use the nearby friendly rifle squad id. For hold or unload, use "".' },
          face: { type: 'string', description: 'for defend and ambush: what to face, as a landmark name, a contact id or "x,y". "" otherwise or when unsure' },
          formation: { type: 'string', enum: ['', ...FORMS], description: 'the formation the unit takes with this order and keeps afterwards: wedge (an arrowhead, the usual one), line (abreast, facing the enemy: every weapon to the front), file (single file: every man on the covered route). "" leaves it as it is. Not for the tank or for smoke' },
        },
      },
    },
    artillery: { type: 'string', description: 'the target of one new fire mission, as a landmark name, a contact id or "x,y"; "" for none, which is the answer at most reviews: missions are few, and a target named here is fired as soon as the battery is ready. Six shells, the first about 25 s later: on target only if one of your units can see the place (ranging shells are then corrected) or it was ranged in before; unobserved, the whole mission may fall 50 m or more off' },
    radio: { type: 'string', description: 'one short radio transmission to your own troops, in character, under 140 characters. The enemy may intercept it late and garbled' },
    notes: { type: 'string', description: 'your own notes for next time, under 300 characters: what you are waiting for and why. They come back to you unchanged' },
    nextReviewIn: { type: 'integer', description: 'seconds until you want to be consulted again, 10 to 45: short while things are fluid, long when a plan needs time to work' },
  },
  required: ['intent', 'orders', 'artillery', 'radio', 'notes', 'nextReviewIn'],
};

const clean = (v, n) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '';

// ctx: { units: [ids of our live units], landmarks: [{name, x, y}], contacts: [{id, x, y}], w, h }.
// Returns { intent, orders: [{unit, order, x, y, fx, fy, at, form}], artillery: {x, y, at} | null, radio, notes, nextReviewIn,
// dropped: [{unit, why}] } or null when the answer is not usable at all. Unknown units and places are dropped, never guessed.
// It also accepts its own output (places already resolved to x, y), so the server and then the page can both run it.
export function validateOrders(raw, ctx) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.orders)) return null;
  const W = ctx.w || 1000, H = ctx.h || 1000;
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);
  const xy = (x, y, at) => ({ x: Math.min(W - 4, Math.max(4, x)), y: Math.min(H - 4, Math.max(4, y)), at: at || `${Math.round(x)},${Math.round(y)}` });
  const place = (s) => {
    if (s && typeof s === 'object') return fin(s.x) && fin(s.y) ? xy(s.x, s.y, clean(s.at, 60)) : null;      // resolved already
    s = clean(s, 60); if (!s) return null;
    const lm = ctx.landmarks.find(l => l.name.toLowerCase() === s.toLowerCase()); if (lm) return { x: lm.x, y: lm.y, at: lm.name };
    const c = (ctx.contacts || []).find(k => k.id === s); if (c) return { x: c.x, y: c.y, at: s };
    const m = /^\[?\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*\]?$/.exec(s);
    if (m) return xy(+m[1], +m[2]);
    return null;
  };
  const orders = [], dropped = [], seen = new Set();
  for (const o of raw.orders.slice(0, 16)) {
    if (!o || typeof o !== 'object') continue;
    const unit = clean(o.unit, 8).toUpperCase();
    if (!ctx.units.includes(unit)) { dropped.push({ unit: unit || '?', why: 'no such unit' }); continue; }
    const key = o.order === 'smoke' ? unit + ':smoke' : unit;      // smoke is thrown on top of the unit's order, not instead of it
    if (seen.has(key)) continue;
    if (!ORDER_KINDS.includes(o.order)) { dropped.push({ unit, why: 'unknown order' }); continue; }
    const loading = o.order === 'load', squad = loading ? clean(o.at, 8).toUpperCase() : '';
    if (loading && (!/^R\d+$/.test(squad) || !ctx.units.includes(squad))) { dropped.push({ unit, why: 'no such rifle squad' }); continue; }
    const p = !loading && (place(o.at) || (fin(o.x) && fin(o.y) ? xy(o.x, o.y, clean(o.at, 60)) : null)), f = place(o.face) || (fin(o.fx) && fin(o.fy) ? xy(o.fx, o.fy) : null);
    if (!['hold', 'holdfire', 'weaponsfree', 'load', 'unload'].includes(o.order) && !p) { dropped.push({ unit, why: `no such place "${clean(o.at, 30)}"` }); continue; }
    seen.add(key);
    const form = FORMS.includes(o.formation) ? o.formation : FORMS.includes(o.form) ? o.form : '';      // o.form: resolved already
    orders.push({ unit, order: o.order, x: p ? p.x : null, y: p ? p.y : null, at: p ? p.at : squad, fx: f ? f.x : null, fy: f ? f.y : null, form });
  }
  const a = place(raw.artillery);
  const n = Number.isFinite(+raw.nextReviewIn) ? Math.round(Math.min(45, Math.max(10, +raw.nextReviewIn))) : 20;
  return { intent: clean(raw.intent, 400), orders, artillery: a, radio: clean(raw.radio, 140), notes: clean(raw.notes, 300), nextReviewIn: n, dropped };
}

// "Defend at Church" names a spot in the open: a flag stands on a crossroads or in a yard, a village name on its
// street. Taken at its word it walked a garrison out of its building to lie beside the flag. So a defend or an
// ambush at a flag the side holds, or at a part of the village, means the buildings there: a team already in one
// (or in a building for which the report gives that place as the nearest) stays in it and turns to face, any other
// takes one with windows free. A flag that is the enemy's, or that he
// is taking, is different: there the men must stand on the flag itself, and the place is left as given.
// Returns { x, y, bld, stays } or null.
function holdPlace(game, side, o) {
  const lm = game.map.landmarks.find(l => l.name === o.at);
  if (!lm || (lm.kind !== 'flag' && lm.kind !== 'village')) return null;
  const f = lm.kind === 'flag' ? game.flags.find(k => k.name === lm.name) : null;
  if (f && (f.owner !== side || f.capBy >= 0)) return null;
  return game.garrisonNear(side, o.unit, lm.x, lm.y, f ? f.def : null);
}

// Carry a validated plan out. Returns what happened to each order: [{unit, order, at, form, ok, why, note}]. A refusal
// (a pinned team told to advance, a broken one told anything) also stays on the unit, and so reaches the next sitrep.
// note: where a defend at a named place was taken to mean a building there (holdPlace).
export function applyOrders(game, side, plan) {
  const out = [];
  for (const o of plan.orders) {
    const type = o.order === 'ambush' ? 'defend' : o.order, hold = type === 'defend' ? holdPlace(game, side, o) : null;
    const x = hold ? hold.x : o.x, y = hold ? hold.y : o.y;
    // a tank told to fire on a place it has no line to would only shell what stands in the way, its own houses among it
    const blind = type === 'fire' ? game.noLineOfFire(side, o.unit, o.x, o.y) : null;
    const discipline = o.order === 'holdfire' ? 'hold' : o.order === 'weaponsfree' ? 'free' : null;
    const r = discipline ? game.setFireMode(side, o.unit, discipline) : blind ? { ok: false, why: blind } : type === 'smoke' ? game.throwSmoke(side, o.unit, o.x, o.y)
      : game.order(side, o.unit, { type, x, y, fx: o.fx, fy: o.fy, ambush: o.order === 'ambush', form: o.form || undefined, squad: type === 'load' ? o.at : undefined });
    out.push({ unit: o.unit, order: o.order, at: o.at, form: type !== 'smoke' && o.form ? o.form : undefined, ok: r.ok, why: r.ok ? undefined : r.why, note: hold && r.ok ? (hold.stays ? 'stays in its building' : 'into a building there') : undefined });
  }
  if (plan.artillery) { const r = game.callArtillery(side, plan.artillery.x, plan.artillery.y); out.push({ unit: 'ARTY', order: 'fire mission', at: plan.artillery.at, ok: r.ok, why: r.ok ? undefined : r.why }); }
  return out;
}
