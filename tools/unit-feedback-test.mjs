import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Hud } from '../src/ui/hud.js';
import { Game } from '../src/sim/game.js';
import { unitFeedback, selectionFeedback } from '../src/ui/unit-feedback.js';
import { DEAD } from '../src/sim/data.js';
import { springAmbush } from '../src/sim/fire-control.js';
import { noteIncomingFire } from '../src/sim/incoming-fire.js';
const g = new Game({ seed: 3, blueRole: 'defend' }), u = g.unit(0, 'R1');
const initial = g.hash();
assert.equal(unitFeedback(g, u).primary, 'Ambush 100m');
assert.equal(g.hash(), initial, 'feedback is read only');
assert.ok(unitFeedback(g, u).cover.startsWith('Building'));
u.state = 'pinned'; u.fireMode = 'hold';
let f = unitFeedback(g, u);
assert.equal(f.primary, 'Pinned', 'urgent morale state takes priority over discipline');
assert.ok(f.task.startsWith('Hold fire'), 'urgent status must not hide persistent silence');
assert.ok(f.detail.includes('sideways or back') && f.detail.includes('will not advance'));
u.state = 'broken'; assert.equal(unitFeedback(g, u).primary, 'Broken');
u.state = 'steady'; u.suppAvg = 50; assert.equal(unitFeedback(g, u).primary, 'Under fire');
u.suppAvg = 0; u.men[0].supp = 80; assert.equal(unitFeedback(g, u).primary, 'Under fire', 'individual pinned men still produce pressure feedback');
u.men[0].supp = 0; f = unitFeedback(g, u); assert.equal(f.primary, 'Hold fire'); assert.ok(f.detail.includes('observing'));
u.fireMode = 'ambush'; u.sprung = false; assert.ok(unitFeedback(g, u).detail.includes('sector'));
u.sprung = true; assert.equal(unitFeedback(g, u).primary, 'Ambush sprung');
assert.ok(unitFeedback(g, u).detail.includes('rearm'));
u.refused = { why: 'pinned: will not advance', t: g.t };
f = unitFeedback(g, u); assert.ok(f.detail.startsWith('Last order refused: pinned: will not advance'));
g.t += 13; assert.equal(unitFeedback(g, u).refusal, '', 'old refusals do not stick on the current task');
u.refused = null;

const trench = g.map.positions[0], h = new Game({ blueRole: 'defend' });
assert.ok(h.deploy(0, 'R1', trench.x, trench.y).ok);
const dug = h.unit(0, 'R1'); assert.equal(unitFeedback(h, dug).cover, 'Trench 7/7');
dug.men[0].moving = true; assert.equal(unitFeedback(h, dug).cover, 'Moving', 'a reservation alone is not settled protection');
dug.men[0].moving = false; dug.path = [[dug.x, dug.y], [dug.x, dug.y + 30]]; dug.moving = false;
assert.equal(unitFeedback(h, dug).cover, 'Trench 7/7', 'paused route orders do not hide existing protection');
dug.path = null;
dug.men[0].x += 30; assert.equal(unitFeedback(h, dug).cover, 'Trench 6/7', 'coverage counts actual occupied places');
const s = h.unit(0, 'S1'); assert.ok(h.deploy(0, 'S1', 844, 398).ok); assert.equal(unitFeedback(h, s).cover, 'Foxhole 2/2');
const tank = h.unit(0, 'T1'); tank.immob = true;
assert.equal(unitFeedback(h, tank).primary, 'Track disabled'); assert.ok(unitFeedback(h, tank).detail.includes('turret'));
const mortar = h.unit(0, 'M1'); mortar.readyAt = h.t + 5;
assert.equal(unitFeedback(h, mortar).primary, 'Setting up');
mortar.readyAt = 0; mortar.mission = { kind: 'smoke', left: 3 };
assert.equal(unitFeedback(h, mortar).primary, 'Laying smoke'); assert.ok(unitFeedback(h, mortar).task.includes('3 rounds'));
mortar.mission = null; mortar.he = mortar.smk = 0; assert.equal(unitFeedback(h, mortar).primary, 'No rounds');
const rocket = h.unit(0, 'K1'); rocket.fireMode = 'free'; rocket.rockets = 0;
assert.equal(unitFeedback(h, rocket).primary, 'Rockets spent');
s.alive = false; s.men.forEach(m => { m.state = DEAD; });
assert.equal(unitFeedback(h, s).task, 'No orders');
assert.equal(unitFeedback(h, s).cover, '—'); assert.equal(unitFeedback(h, s).primary, 'Lost');
assert.ok(!selectionFeedback(h, [s]).detail.includes('Morale'), 'lost units do not show stale readiness');
assert.equal(selectionFeedback(h, []), null);
dug.state = 'pinned'; rocket.state = 'broken';
const group = selectionFeedback(h, [dug, rocket, s]);
assert.equal(group.title, '3 units selected'); assert.ok(group.detail.includes('1 pinned') && group.detail.includes('1 broken') && group.detail.includes('1 lost'));
assert.equal(selectionFeedback(h, [s, s]).tone, 'lost');
// Exercise the real HUD update against a minimal DOM, including cards, selection and disabled orders.
class Element {
  constructor() {
    const names = new Set(); this.classList = { toggle: (name, on) => on ? names.add(name) : names.delete(name), contains: name => names.has(name) };
    this.style = {}; this.dataset = {}; this.childrenBySelector = new Map(); this.attrs = {}; this.parentElement = { title: '' };
  }
  querySelector(selector) { if (!this.childrenBySelector.has(selector)) this.childrenBySelector.set(selector, new Element()); return this.childrenBySelector.get(selector); }
  querySelectorAll() { return this.buttons || []; }
  setAttribute(name, value) { this.attrs[name] = value; }
}
const ids = [...fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
const elements = new Map(ids.map(id => [id, new Element()]));
globalThis.document = { getElementById: id => { assert.ok(elements.has(id), `HUD refers to missing element ${id}`); return elements.get(id); } };
const trigger = elements.get('ambush-range'), current = trigger.querySelector('[data-current-range]');
trigger.options = [{ value: '' }, { value: '100' }, current];
for (const [group, key, values] of [['speed', 'speed', ['0', '1', '2', '4']], ['fire-control', 'fire', ['free', 'ambush', 'hold']]]) {
  elements.get(group).buttons = values.map(value => { const e = new Element(); e.dataset[key] = value; return e; });
}
const real = new Game({ blueRole: 'defend' });
for (const flag of real.flags) { const node = elements.get('flags').querySelector(`[data-f="${flag.id}"]`); node.firstElementChild = new Element(); }
const hud = Object.create(Hud.prototype);
hud.cards = new Map(real.units.filter(u => u.side === 0).map(u => [u.uid, Object.fromEntries(['el', 'form', 'men', 'bar', 'supp', 'st', 'task', 'cover'].map(key => [key, new Element()]))]));
hud.logI = 0;
const focus = real.unit(0, 'R1');
hud.app = { game: real, side: 0, selected: new Set([focus.uid]), smokers: () => [], speed: 1, time: 0, mapOn: true, sightTarget: 0, ui() {} };
const hash = real.hash(); hud.update();
assert.ok(elements.get('field-guide').classList.contains('selected'));
assert.ok(elements.get('field-guide').querySelector('b').textContent.includes('R1'));
assert.equal(hud.cards.get(focus.uid).st.textContent, 'Ambush 100m');
assert.equal(real.hash(), hash);
springAmbush(real, focus, 'casualty'); hud.update();
assert.equal(hud.cards.get(focus.uid).st.textContent, 'Ambush disrupted');
assert.equal(elements.get('field-guide').dataset.tone, 'warn');
assert.ok(elements.get('field-guide').querySelector('span').textContent.includes('a casualty released fire discipline'));
real.setFireMode(0, focus.id, 'ambush'); hud.update();
assert.equal(hud.cards.get(focus.uid).st.textContent, 'Ambush 100m');
assert.ok(!elements.get('field-guide').querySelector('span').textContent.includes('a casualty'));
assert.ok(real.faceUnit(0, focus.id, null, 140).ok);
hud.update();
assert.equal(trigger.value, '140', 'a range picked with the arrow appears in the selector');
assert.equal(current.textContent, '140 m');
assert.equal(current.hidden, false);
real.setFireMode(0, focus.id, 'ambush', 100);
hud.update();
assert.equal(trigger.value, '100');
assert.equal(current.hidden, true);
hud.app.lanesOn = true; hud.app.lanes = { teams: 2 }; hud.update();
assert.equal(elements.get('btn-lanes').attrs['aria-pressed'], 'true');
assert.ok(!elements.get('lanes-key').classList.contains('hidden'));
assert.ok(elements.get('lanes-copy').textContent.includes('2 settled teams'));
assert.ok(elements.get('sight-key').classList.contains('hidden'), 'fire-lane legend replaces observation shading legend');
assert.ok(!elements.get('sight-target').classList.contains('hidden'), 'target posture is available for fire lanes');
hud.app.lanes.teams = 0; hud.update();
assert.ok(elements.get('lanes-copy').textContent.includes('Hold fire'), 'empty selections explain which teams qualify');
hud.app.lanesOn = false; hud.update();
assert.ok(elements.get('lanes-key').classList.contains('hidden'));
noteIncomingFire(focus, real.t, focus.x, focus.y, focus.x + 100, focus.y, 18);
noteIncomingFire(focus, real.t, focus.x, focus.y, focus.x - 100, focus.y, 18); hud.update();
assert.equal(hud.cards.get(focus.uid).st.textContent, 'Crossfire');
assert.ok(elements.get('field-guide').querySelector('span').textContent.includes('Approx. incoming fire: E / W'));
focus.state = 'pinned'; focus.fireMode = 'hold'; focus.refused = { t: real.t, why: 'pinned: will not advance' }; hud.update();
assert.equal(hud.cards.get(focus.uid).st.textContent, 'Pinned');
assert.ok(hud.cards.get(focus.uid).task.textContent.includes('Hold fire'));
assert.ok(elements.get('field-guide').querySelector('span').textContent.includes('pinned: will not advance'));
real.t += 9; hud.update();
assert.ok(!elements.get('field-guide').querySelector('span').textContent.includes('incoming fire:'), 'the HUD clears stale directions');
assert.ok(!hud.cards.get(focus.uid).task.textContent.includes('Crossfire'));
focus.alive = false; focus.men.forEach(m => { m.state = DEAD; }); hud.update();
assert.equal(hud.cards.get(focus.uid).bar.style.width, '0%');
assert.ok(elements.get('fire-control').buttons.every(b => b.disabled), 'lost-only selections cannot change fire discipline');
hud.app.selected.clear(); hud.update();
assert.ok(!elements.get('field-guide').classList.contains('selected'));
assert.equal(elements.get('field-guide').querySelector('b').textContent, 'PIN → FLANK → CAPTURE');
// Click the real feed buttons: friendly reports select survivors; contacts and lost teams only centre the view.
const feed = elements.get('feed'), nodes = [];
feed.children = nodes; feed.appendChild = node => nodes.push(node);
document.createElement = () => ({ remove() { nodes.splice(nodes.indexOf(this), 1); } });
const originalTimeout = globalThis.setTimeout;
let chosen = null, centred = null;
hud.app.select = uid => { chosen = uid; }; hud.app.centreOn = at => { centred = { x: at.x, y: at.y }; };
globalThis.setTimeout = () => 0;
try {
  const survivor = real.unit(0, 'R2'), at = { uid: survivor.uid, x: 300, y: 400 };
  hud.feed('Ambush sprung', 'ambush', at); nodes.at(-1).onclick();
  assert.equal(chosen, survivor.uid); assert.deepEqual(centred, { x: 300, y: 400 }, 'reports centre on the snapshot');
  chosen = null; hud.feed('Enemy spotted', 'contact', { x: 500, y: 600 }); nodes.at(-1).onclick();
  assert.equal(chosen, null); assert.deepEqual(centred, { x: 500, y: 600 });
  hud.feed('Lost ambush team', 'ambush-disrupted', { uid: focus.uid, x: 250, y: 350 }); nodes.at(-1).onclick();
  assert.equal(chosen, null, 'a team lost after reporting cannot become an active selection');
  const enemy = real.units.find(u => u.side === 1);
  hud.feed('Forged unit reference', 'contact', { uid: enemy.uid, x: 450, y: 550 }); nodes.at(-1).onclick();
  assert.equal(chosen, null, 'report clicks cannot select an enemy');
} finally { globalThis.setTimeout = originalTimeout; }
console.log('PASS: urgent status, discipline, ambush explanations/rearming, refusals, actual cover, setup/ammo/track feedback, loss, groups and report clicks');
