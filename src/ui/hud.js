// The DOM around the map: clock, flag chips, the enemy HQ line, unit cards, the message feed, the
// signals-intercept feed, the unit action menu, the lobby and the debrief.
import { RULES, UNITS, KINDS, BUDGET, MAX_UNITS, DEFAULT_FORCE, VEHICLE_FORCE, VEHICLES, isVehicle, forceCost, forceSize, checkForce, checkMarineForce, OK, DOWN, DEAD } from '../sim/data.js';

import { unitFeedback, selectionFeedback } from './unit-feedback.js';
import { POSTURE_NAME } from '../sim/sight.js';
import { deploymentObserver } from './deployment-preview.js';
import { MINES, minesLeft } from '../sim/mines.js';
import { supportsFireControl } from '../sim/fire-control.js';
import { SPECIAL } from '../sim/specialists.js';
import { SCENARIOS } from '../sim/scenarios.js';
import { countWadiCasualties, wadiLullReport, wadiWaveSummaries } from '../sim/wadi-waves.js';
import { canRestoreWadiPower, wadiPowerPhase } from '../sim/wadi-power.js';
import { rosterHtml } from './roster.js';
import { showBattleReview } from './debrief-map.js';
import { ActionMenu, syncAmbushRange } from './action-menu.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const WADI_WAVE_PHASE = { ready: 'Ready', inbound: 'Inbound', engaged: 'Engaged', lull: 'Lull', cleared: 'Cleared' };
const WADI_POWER_CALLS = new Set(['wadi-power-warning', 'wadi-power-out', 'wadi-power-restored']);
const WADI_TIMELINE = new Set([
  'wave-inbound', 'wave-cue', 'wave-contact', 'wave-withdrawal', 'wave-clear',
  'wadi-wire', 'wadi-overrun', 'wadi-recapture', 'wadi-dawn', 'wadi-relief', ...WADI_POWER_CALLS,
]);
export const WADI_OPENING_HINTS = new Map([
  ['wave-cue', 'Select Flare or press U, then aim past the wire where you heard movement.'],
]);
export const TIER_NAMES = { recruit: 'Recruit (scripted)', regular: 'Regular · Haiku 5.5', veteran: 'Veteran · Sonnet 5.5', elite: 'Elite · Opus 5.5' };

const forceText = (f) => KINDS.filter(k => f[k]).map(k => `${f[k]} ${UNITS[k].short.toLowerCase()}`).join(', ');
const WADI_ID = 'fob-wadi';
const WADI_SETUP = SCENARIOS.get(WADI_ID);

function forceRow(kind, { desc = UNITS[kind].desc, limit } = {}) {
  const u = UNITS[kind], name = esc(u.name);
  const men = u.men.length ? `${u.men.length} men` : '';
  return `<div class="frow" data-kind="${kind}"><div class="fname"><b>${name}</b><span class="men">${men}</span><span class="cost">${u.cost} pts${limit ? ` · max ${limit}` : ''}</span></div>
    <div class="fdesc">${esc(desc)}</div><div class="step"><button type="button" data-d="-1" aria-label="Remove one ${name}">−</button><output aria-label="${name} count"></output><button type="button" data-d="1" aria-label="Add one ${name}">+</button></div></div>`;
}

function drawForceCount(row, count) {
  const out = row.querySelector('output');
  out.textContent = count;
  out.classList.toggle('zero', !count);
  row.classList.toggle('has', count > 0);
}

export const FORM_NAME = { wedge: 'arrow', line: 'abreast', file: 'single file' };
const FORM_MARK = { wedge: '∴', line: '⋯', file: '⋮' };      // on a unit's card: dots in the shape
export class Hud {
  constructor(app) {
    this.app = app; this.cards = new Map(); this.logI = 0; this.cardKey = '';
    this.actionMenu = new ActionMenu(app);
    for (const b of $('speed').querySelectorAll('[data-speed]')) b.onclick = () => app.setSpeed(+b.dataset.speed);
    $('run-until-contact').onclick = () => app.toggleRunUntilContact();
    $('contact-stop-report').onclick = () => app.showContactStop();
    for (const b of $('fire-control').querySelectorAll('button[data-fire]')) b.onclick = () => app.setFireMode(b.dataset.fire);
    $('ambush-range').onchange = () => { if ($('ambush-range').value) app.setFireMode('ambush', +$('ambush-range').value); };
    $('btn-arty').onclick = () => app.arm('arty');
    $('btn-illumination').onclick = () => app.arm('illumination');
    $('wadi-restore').onclick = () => app.restoreWadiLights();
    $('wadi-relief-skip').onclick = () => app.showDebrief();
    $('wadi-new-run').onclick = () => app.startScenario(WADI_ID, app.startOpts.force, true);
    document.addEventListener('pointerdown', (e) => { if (this.rosterPinned && !(e.target.closest && e.target.closest('.card'))) this.hideRoster(); }, true);      // a tap elsewhere puts a tapped-up roster away
    $('cards').addEventListener('scroll', () => { if (this.rosterUid != null) this.drawRoster(); }, { passive: true });
    $('btn-tactics').onclick = () => app.toggle('tactics');
    $('btn-power').onclick = () => app.setLowPower(!app.lowPower);
    $('btn-contours').onclick = () => app.toggle('contours');
    $('btn-los').onclick = () => app.toggle('losTool');
    $('btn-lanes').onclick = () => app.toggle('lanesOn');
    $('sight-target').onchange = () => { app.sightTarget = +$('sight-target').value; app.visAt = null; this.update(); };
    $('btn-map').onclick = () => app.toggle('mapOn');
    $('deploy-go').onclick = () => app.finishDeploy(); $('deploy-reset').onclick = () => app.resetDeploy();
    $('deploy-setup').onclick = () => {
      const unit = [...app.selected].map(uid => app.game.units[uid]).find(u => u?.alive && u.carrierUid == null);
      if (app.deploying && unit) this.actionMenu.open([unit.x, unit.y]);
    };
    for (const b of $('mine-controls').querySelectorAll('button')) b.onclick = () => app.armMine(b.dataset.mine);
    $('btn-sound').onclick = () => app.toggle('muted');
    $('btn-quit').onclick = () => app.quit();
    const tools = $('btn-battle-tools');
    tools.onclick = () => tools.setAttribute('aria-expanded', String(tools.getAttribute('aria-expanded') !== 'true'));
    for (const id of ['pick-role', 'pick-tier', 'pick-sky']) for (const b of $(id).querySelectorAll('button')) b.onclick = () => {
      for (const o of $(id).querySelectorAll('button')) o.classList.toggle('on', o === b);
      if (id === 'pick-role') this.drawForce();
      if (id === 'pick-sky') { try { localStorage.setItem('nc.sky', b.dataset.sky); } catch { /* no storage: it lasts the visit */ } }
    };
    try { const sky = localStorage.getItem('nc.sky'), b = sky && $('pick-sky').querySelector(`[data-sky="${sky.replace(/[^a-z]/g, '')}"]`); if (b) b.onclick(); } catch { /* no storage */ }
    for (const button of $('lobby').querySelectorAll('[data-scenario]')) button.onclick = () => {
      const scenario = button.dataset.scenario;
      const force = scenario === WADI_ID && !$('wadi-options').open ? null : this.forces[scenario];
      app.startScenario(scenario, force ? { ...force } : null);
    };
    for (const label of $('lobby').querySelectorAll('[data-scenario-commander]')) {
      const tier = SCENARIOS.get(label.dataset.scenarioCommander)?.commanderTier;
      if (tier) label.textContent = `Enemy commander · ${TIER_NAMES[tier]}`;
    }
    $('retry-scenario').onclick = () => app.retryDeployment();
    $('crossroads-options').ontoggle = () => { if ($('crossroads-options').open) app.muster(); };
    $('start').onclick = () => { const role = this.role(); if (checkForce(this.forces[role], role) === null) app.begin({ role, tier: $('pick-tier').querySelector('.on').dataset.tier, force: { ...this.forces[role] }, sky: $('pick-sky').querySelector('.on').dataset.sky }); };
    this.initForce();
    this.initWadiForce();
    $('again').onclick = () => app.toLobby();
    // a flag's chip takes the view to that flag
    $('flags').onclick = (e) => { const el = e.target.closest('.flag'), f = el && app.game && app.game.flags.find(x => x.id === el.dataset.f); if (f) { app.centreOn(f); app.ui('select'); } };
  }
  // ---- the force builder: points to spend on units, a force kept for each mission (and remembered between visits)
  role() { return $('pick-role').querySelector('.on').dataset.role; }
  initForce() {
    const tidy = (f) => Object.fromEntries(KINDS.map(k => [k, Number.isInteger(f[k]) ? f[k] : 0]));
    this.forces = {};
    for (const r of ['attack', 'defend']) {
      let f = null; try { f = JSON.parse(localStorage.getItem('nc.force.' + r)); } catch { /* private mode, or not JSON */ }
      const oldStandard = r === 'attack' ? { ...DEFAULT_FORCE.attack, rifle: 4 } : { ...DEFAULT_FORCE.defend, mg: 0 };
      const saved = f && typeof f === 'object' ? tidy(f) : null;
      if (saved && !Object.hasOwn(f, 'mg') && KINDS.every(k => saved[k] === (oldStandard[k] || 0))) f = DEFAULT_FORCE[r];
      this.forces[r] = f && typeof f === 'object' && checkForce(tidy(f), r) === null ? tidy(f) : tidy(DEFAULT_FORCE[r]);
    }
    for (const b of $('pick-role').querySelectorAll('button')) b.querySelector('span').textContent += ` ${BUDGET[b.dataset.role]} points to spend, ${RULES.arty[b.dataset.role]} artillery fire missions.`;
    $('force-rows').innerHTML = KINDS.map(k => forceRow(k)).join('');
    $('force-rows').onclick = (e) => {
      const b = e.target.closest('button[data-d]'); if (!b || b.disabled) return;
      const f = this.forces[this.role()], k = b.closest('.frow').dataset.kind;
      f[k] += +b.dataset.d; this.saveForce(); this.drawForce(); this.app.ui('select');
    };
    const choose = preset => {
      const role = this.role();
      this.forces[role] = tidy(preset[role]);
      this.saveForce(); this.drawForce(); this.app.ui('select');
    };
    $('force-reset').onclick = () => choose(DEFAULT_FORCE);
    $('force-vehicles').onclick = () => choose(VEHICLE_FORCE);
    this.drawForce();
  }
  // the battle is waiting for its roster of names
  starting(on) {
    $('start-farm').disabled = $('start-farm-specialists').disabled = $('start-church').disabled = on;
    $('start').textContent = on ? 'Calling the roll…' : 'Deploy your force';
    if (on) $('start').disabled = true; else this.drawForce();
  }
  saveForce(key = this.role()) { try { localStorage.setItem('nc.force.' + key, JSON.stringify(this.forces[key])); } catch { /* no storage: the force lasts the visit */ } }
  drawForce() {
    const role = this.role(), f = this.forces[role], cost = forceCost(f), n = forceSize(f), limit = MAX_UNITS[role], left = BUDGET[role] - cost, why = checkForce(f, role);
    const men = KINDS.reduce((s, k) => s + f[k] * UNITS[k].men.length, 0);
    for (const row of $('force-rows').children) {
      const k = row.dataset.kind, u = UNITS[k], [less, more] = row.querySelectorAll('button');
      row.classList.toggle('hidden', !!u.role && u.role !== role);
      drawForceCount(row, f[k]);
      less.disabled = f[k] <= 0;
      more.disabled = f[k] >= u.max || u.cost > left || n >= limit;
      more.title = f[k] >= u.max ? `No more than ${u.max}` : u.cost > left ? 'Not enough points left' : n >= limit ? `No more than ${limit} units` : '';
    }
    $('force-sum').innerHTML = `<b>${cost}</b> of ${BUDGET[role]} points · <b>${n}</b> of ${limit} units · ${men} men${left > 0 ? ` · ${left} to spare` : ''}`;
    $('force-sum').classList.toggle('over', left < 0);
    $('force-bar').firstElementChild.style.width = Math.min(100, 100 * cost / BUDGET[role]) + '%';
    const enemy = role === 'attack' ? 'defend' : 'attack';
    // not refused, but worth saying: the enemy may bring a tank, and little else stops one
    const risk = f.tank ? '' : role === 'defend' ? ' Anti-tank mines are available during deployment.' : f.rocket ? ' You have no tank. Your rocket teams can damage enemy armour.' : ' You have no tank or rocket team.';
    $('force-note').textContent = why ? why[0].toUpperCase() + why.slice(1) + '.' : `The enemy builds its own force with ${BUDGET[enemy]} points to ${enemy}. You learn what it brought when your men see it.${risk}`;
    $('force-note').classList.toggle('bad', !!why); $('force-note').classList.toggle('warn', !why && !!risk);
    $('start').disabled = !!why;
  }

  initWadiForce() {
    const { marineForce, lighting, waves, wadiObjective } = WADI_SETUP;
    const { flare, illumination } = lighting.flares;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('nc.force.' + WADI_ID)); } catch { /* no storage or invalid JSON */ }
    this.forces[WADI_ID] = { ...(checkMarineForce(saved) === null ? saved : marineForce.force) };
    $('wadi-briefing').textContent = `Hold through ${waves.schedule.length} waves until dawn. If the command post falls, you have ${wadiObjective.overrunTime} seconds to retake it.`;
    const descriptions = {
      rifle: `Can retake the command post. Carries ${marineForce.rifleFrags} grenades and ${flare.stock} hand flares.`,
      sniper: 'Scoped marksmen spot better in low light and can use the guard towers.',
      mg: 'Holds prepared nests, pins infantry and can disable technicals.',
    };
    const rows = $('wadi-force-rows');
    rows.innerHTML = Object.entries(marineForce.max).map(([kind, limit]) => forceRow(kind, { desc: descriptions[kind], limit })).join('');
    $('wadi-options').querySelector('[data-light-stock]').textContent = `Start with ${illumination.stock} base flares and restock between waves. Aim beyond the wire so you light the approach.`;
    const choose = force => {
      this.forces[WADI_ID] = force;
      this.saveForce(WADI_ID);
      this.drawWadiForce();
      this.app.ui('select');
    };
    rows.onclick = e => {
      const button = e.target.closest('button[data-d]');
      if (!button || button.disabled) return;
      const kind = button.closest('.frow').dataset.kind, force = this.forces[WADI_ID];
      const next = { ...force, [kind]: (force[kind] ?? 0) + Number(button.dataset.d) };
      if (checkMarineForce(next) === null) choose(next);
    };
    $('wadi-force-reset').onclick = () => choose({ ...marineForce.force });
    this.drawWadiForce();
  }

  drawWadiForce() {
    const force = this.forces[WADI_ID], { budget } = WADI_SETUP.marineForce;
    const cost = forceCost(force), remaining = budget - cost;
    for (const row of $('wadi-force-rows').children) {
      const kind = row.dataset.kind, count = force[kind] ?? 0;
      drawForceCount(row, count);
      for (const button of row.querySelectorAll('button')) {
        const next = count + Number(button.dataset.d);
        const why = next < 0 ? 'None to remove' : checkMarineForce({ ...force, [kind]: next });
        button.disabled = !!why;
        button.title = why ?? '';
      }
    }
    $('wadi-force-sum').innerHTML = `<b>${cost}</b> of ${budget} points · ${remaining} left`;
  }

  // the bar shown while the player is placing his units before the battle
  deploying(on) {
    $('deploy').classList.toggle('hidden', !on);
    $('hud').classList.toggle('placing-units', on);
    if (on) $('feed').innerHTML = '';
  }
  drawMineControls() {
    const app = this.app, g = app.game, controls = $('mine-controls');
    const show = app.deploying && g.defender === app.side && g.map.allowMines !== false;
    controls.classList.toggle('hidden', !show);
    if (!show) return;
    for (const button of controls.querySelectorAll('button')) {
      const kind = button.dataset.mine, active = app.mineMode === kind;
      if (kind === 'remove') button.disabled = !g.mines.length;
      else {
        const left = minesLeft(g, app.side, kind);
        button.querySelector('span').textContent = `${left}/${MINES[kind].count}`;
        button.disabled = left === 0;
      }
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  // ---- the roster: a unit's men and how each is doing, in a panel above its card (roster.js draws it)
  showRoster(uid, pinned) { this.rosterUid = uid; this.rosterPinned = pinned; this.update(); this.drawRoster(); }
  hideRoster(uid) { if (uid !== undefined && uid !== this.rosterUid) return; this.rosterUid = null; this.rosterPinned = false; $('roster').classList.remove('show'); }
  drawRoster() {
    const el = $('roster'), g = this.app.game, c = this.cards.get(this.rosterUid), u = g && g.units[this.rosterUid];
    if (!c || !u || this.app.screen !== 'battle') return this.hideRoster();
    const html = rosterHtml(g, u, c.order || '');
    if (html !== this.rosterMarkup) { el.innerHTML = html; this.rosterMarkup = html; }      // only when something has changed
    const r = c.el.getBoundingClientRect(), w = el.offsetWidth, mid = r.left + r.width / 2, left = Math.max(8, Math.min(window.innerWidth - w - 8, mid - w / 2));
    el.style.left = left + 'px'; el.style.bottom = (window.innerHeight - r.top + 11) + 'px'; el.style.setProperty('--caret', Math.max(14, Math.min(w - 14, mid - left)) + 'px');
    el.classList.add('show');
  }

  screen(name) {
    if (name !== 'battle') {
      this.hideRoster();
      this.actionMenu.close(false);
      this.showWadiRelief();
    }
    for (const s of ['lobby', 'debrief', 'fatal']) $(s).classList.toggle('hidden', s !== name);
    $('hud').classList.toggle('hidden', name !== 'battle');
  }
  fatal(msg) { $('fatal-msg').textContent = msg; this.screen('fatal'); }
  lobbyNote(text) { $('lobby-note').textContent = text; }

  newGame(g) {
    const setup = SCENARIOS.get(g.scenario);
    this.wadiHints = g.wave ? { seen: new Set(), pending: [] } : null;
    this.hint('');
    $('hud').classList.toggle('wadi-hud', !!g.wave);
    $('btn-battle-tools').setAttribute('aria-expanded', 'false');
    $('wadi-status').classList.toggle('hidden', !g.wave);
    this.showWadiRelief();
    $('deploy-copy').textContent = setup?.manualDeployment ? setup.deploymentBriefing ?? setup.briefing : g.sides[this.app.side].role === 'defend'
      ? 'Drag teams into buildings, trenches or foxholes to preview sightlines. Choose a mine type and tap clear ground inside your zone. Friendly troops can pass over your mines.'
      : 'Drag a team inside the marked zone to preview sightlines before dropping it, or select a team and tap the ground. Fire lanes tests overlap with other selected teams.';
    this.drawMineControls();
    this.logI = 0; this.cards.clear(); $('cards').innerHTML = ''; $('feed').innerHTML = ''; $('intercept').innerHTML = ''; this.cardKey = '';
    for (const u of g.units) {
      if (u.side !== this.app.side) continue;
      const el = document.createElement('div'); el.className = 'card';
      el.innerHTML = `<div class="top"><span class="id">${u.id}</span><span class="form"></span><span class="kind">${esc(UNITS[u.kind].short)}</span></div><div class="men"></div><div class="bar"><i></i></div><div class="bar supp"><i></i></div><div class="st"></div><div class="task"></div><div class="cover"></div>`;
      // the roster rises above the card: while the mouse is over it, or for a finger at a tap (a second tap, or one
      // anywhere else, puts it away)
      let last = 0, pointer = 'mouse';
      el.onpointerdown = (e) => { pointer = e.pointerType || 'mouse'; };
      el.onpointerenter = (e) => { if (e.pointerType === 'mouse') this.showRoster(u.uid, false); };
      el.onpointerleave = (e) => { if (e.pointerType === 'mouse' && !this.rosterPinned) this.hideRoster(u.uid); };
      el.onclick = (e) => {
        const now = performance.now(); this.app.select(u.uid, e.shiftKey); if (now - last < 350) this.app.centreOn(u); last = now;
        if (pointer !== 'mouse') { if (this.rosterUid === u.uid && this.rosterPinned) this.hideRoster(); else this.showRoster(u.uid, true); }
      };
      $('cards').appendChild(el);
      this.cards.set(u.uid, { el, form: el.querySelector('.form'), men: el.querySelector('.men'), bar: el.querySelector('.bar i'), supp: el.querySelector('.supp i'), st: el.querySelector('.st'), task: el.querySelector('.task'), cover: el.querySelector('.cover'), key: '' });
    }
    $('cards').classList.toggle('many', this.cards.size > 9);
    $('flags').innerHTML = g.flags.map(f => {
      const optional = g.church && f !== g.church ? '<small>Optional</small>' : '';
      return `<button class="flag" data-f="${f.id}" title="Go to ${esc(f.name)}">${esc(f.name)}${optional}<i></i></button>`;
    }).join('');
  }

  updateWadiStatus(g) {
    const { current, phase, rules } = g.wave;
    const active = phase === 'inbound' || phase === 'engaged';
    const status = active && current?.timedOut ? 'Withdrawing' : WADI_WAVE_PHASE[phase];
    const wave = `Wave ${current?.number ?? 1}/${rules.schedule.length} · ${status}`;
    if ($('wadi-wave').textContent !== wave) $('wadi-wave').textContent = wave;

    const defender = this.app.side === g.defender && !g.over;
    const phaseOfPower = defender ? wadiPowerPhase(g.wadiPower, g.t) : 'on';
    const off = phaseOfPower === 'off', warning = phaseOfPower === 'warning';
    $('wadi-power').classList.toggle('hidden', !(off || warning));
    if (off || warning) {
      const repair = g.wadiPower.repair, squad = this.app.selectedUnit();
      const canRepair = canRestoreWadiPower(squad, this.app.side);
      const message = warning ? 'East gate lamps flickering' : repair
        ? `${g.units[repair.uid].id} restoring power · ${Math.ceil(repair.readyAt - g.t)} s`
        : canRepair ? 'East gate dark' : 'East gate dark · Select a fit rifle squad';
      $('wadi-power-message').textContent = message;
      const restore = $('wadi-restore');
      restore.classList.toggle('hidden', !off || !!repair);
      restore.disabled = !canRepair;
    }

    const report = defender ? wadiLullReport(g) : null;
    $('wadi-lull').classList.toggle('hidden', !report);
    if (!report) return;
    const { contact, walls, fit, seconds } = report;
    $('wadi-lull-clock').textContent = `Next wave in ${seconds} s`;
    $('wadi-lull-contact').textContent = contact
      ? `${contact.confirmed ? 'Last sighting' : 'Last movement report'} · ${contact.name} at ${mmss(contact.t)}`
      : 'No contact reported in the last wave';
    const damage = walls.map(({ sector, damaged, breached }) => {
      const bays = [damaged && `${damaged} damaged`, breached && `${breached} breached`].filter(Boolean);
      return `${sector[0].toUpperCase()}${sector.slice(1)} ${bays.join(', ')}`;
    });
    $('wadi-lull-walls').textContent = damage.length ? `Wall bays · ${damage.join(' · ')}` : 'Walls intact';
    $('wadi-lull-teams').textContent = fit.length ? `Teams ready · ${fit.join(', ')}` : 'No teams ready to reposition';
  }

  showWadiRelief(line = '') {
    $('hud').classList.toggle('wadi-relief-active', !!line);
    $('wadi-relief').classList.toggle('hidden', !line);
    if (line) {
      this.hideRoster();
      this.actionMenu.close(false);
      $('wadi-relief-line').textContent = line;
      $('wadi-relief-skip').focus({ preventScroll: true });
    }
  }

  wadiOpening() {
    const app = this.app, g = app.game;
    return this.wadiHints && app.screen === 'battle' && !app.deploying && !app.perf &&
      !app.scripted?.[0] && app.side === g.defender && g.started && !g.over &&
      g.wave.current?.number === 1 && (g.wave.phase === 'inbound' || g.wave.phase === 'engaged');
  }

  showWadiHint() {
    if (!this.wadiHints?.pending.length || !this.wadiOpening()) return;
    const app = this.app;
    if (app.armed || app.losTool || this.actionMenu?.target || $('hint').classList.contains('show')) return;
    this.hint(this.wadiHints.pending.shift(), 6500, true);
  }

  update(invalidateView = true) {
    const app = this.app, g = app.game; if (!g) return;
    if (invalidateView) app.viewRevision++;
    $('btn-power').classList.toggle('on', app.lowPower);
    $('btn-power').setAttribute('aria-pressed', String(app.lowPower));
    $('btn-tactics').classList.toggle('on', app.tactics);
    $('btn-tactics').setAttribute('aria-pressed', String(app.tactics));
    $('terrain-key').classList.toggle('hidden', !app.tactics);
    $('btn-lanes').classList.toggle('on', !!app.lanesOn);
    $('btn-lanes').setAttribute('aria-pressed', String(!!app.lanesOn));
    const dragging = !!(app.deploying && app.dragUnit);
    $('sight-target').classList.toggle('hidden', !app.losTool && !app.lanesOn && !dragging);
    const seenUnit = app.selected.size === 1 ? g.units[[...app.selected][0]] : null;
    const observer = deploymentObserver(g, app.selected, app.deploying, app.dragUnit, app.deploymentView);
    $('sight-key').classList.toggle('hidden', !observer || !!app.lanesOn);
    if (observer) $('sight-key').textContent = `${dragging ? 'DEPLOYMENT PREVIEW · ' : ''}${seenUnit.id}: ${observer.label} → ${POSTURE_NAME[app.sightTarget ?? 0]} target · Potential sightlines · Grey: blocked/partial · Amber: concealment · Amber route: likely exposure`;
    $('lanes-key').classList.toggle('hidden', !app.lanesOn);
    $('lanes-copy').textContent = dragging && !app.deploymentView ? 'Invalid deployment: dragged team excluded; other selected teams remain shown.' : app.lanes?.teams
      ? `${dragging ? 'DEPLOYMENT PREVIEW · ' : ''}${app.lanes.teams} ${dragging ? 'planned' : 'settled'} team${app.lanes.teams === 1 ? '' : 's'} · ${POSTURE_NAME[app.sightTarget ?? 0]} target · Lead observer estimates; may rise to fire. Spotting still required.`
      : 'Select settled rifle, commando or sniper teams. Moving, broken and Hold fire teams are excluded.';

    const selected = [...app.selected].map(id => g.units[id]).filter(Boolean), feedback = selectionFeedback(g, selected);
    const guide = $('field-guide'); guide.classList.toggle('selected', !!feedback); guide.classList.toggle('hidden', app.deploying || (!!g.wave && !feedback));
    guide.dataset.tone = feedback ? feedback.tone : 'steady';
    const holdingChurch = g.churchHoldUntil !== null;
    const churchLost = holdingChurch && g.church.owner !== app.side;
    let guideTitle = 'PIN → FLANK → CAPTURE';
    let guideDetail = 'Use Fire to pin defenders. Move another team through cover. Rush across short gaps.';
    if (g.church) {
      guideTitle = churchLost ? 'RETAKE THE CHURCH' : holdingChurch ? 'HOLD THE CHURCH' : 'TAKE THE CHURCH';
      if (churchLost) guideDetail = 'Take back the Church before the original countdown runs out.';
      else if (holdingChurch) guideDetail = 'Control the Church when the countdown ends.';
      else guideDetail = 'The first capture starts the three-minute countdown. Take the Farm and Orchard Hill to keep their defenders out of the counterattack.';
    } else if (SCENARIOS.get(g.scenario)?.guide) {
      [guideTitle, guideDetail] = SCENARIOS.get(g.scenario).guide;
    } else if (g.scenario === 'farm-specialists') {
      guideTitle = 'TAKE THE FARM';
      guideDetail = SCENARIOS.get(g.scenario).briefing;
    } else if (g.scenario === 'farm') {
      guideTitle = 'TAKE THE FARM';
      guideDetail = 'Get infantry inside the Farm capture ring for 10 uncontested seconds. Choose the south gate or the western ditch.';
    }
    guide.querySelector('b').textContent = feedback ? feedback.title : guideTitle;
    guide.querySelector('span').textContent = feedback ? feedback.detail : guideDetail;
    guide.querySelector('small').textContent = feedback ? feedback.foot : 'Right-click: move / attack · Space: pause and plan · T: terrain';
    $('terrain-key').classList.toggle('hidden', !app.tactics || !!observer || !!app.lanesOn || !!g.wave);
    if (g.wave) this.updateWadiStatus(g);
    const wadi = g.wadiObjective, overrun = wadi?.overrunLeft ?? null;
    const left = overrun ?? (g.deadline - g.t);
    const phase = g.church ? (churchLost ? 'Retake' : holdingChurch ? 'Hold' : 'Capture')
      : overrun !== null ? 'Retake post' : wadi ? 'Until dawn' : '';
    if ($('clock-phase').textContent !== phase) $('clock-phase').textContent = phase;
    $('clock-time').textContent = mmss(g.church || wadi ? Math.ceil(left - 1e-8) : left);
    const clock = $('clock');
    clock.classList.toggle('holding', holdingChurch);
    clock.classList.toggle('retake', churchLost || overrun !== null);
    clock.classList.toggle('low', left < (holdingChurch ? 30 : 180));
    clock.classList.toggle('wadi-overrun', overrun !== null);
    clock.title = overrun !== null ? 'Time to retake the command post' : wadi ? 'Time until dawn' : 'Time left';
    for (const f of g.flags) {
      const el = $('flags').querySelector(`[data-f="${f.id}"]`);
      el.className = f.owner < 0 ? 'flag' : 'flag s' + f.owner;
      const progress = el.querySelector('i');
      progress.style.width = (f.capBy >= 0 ? f.prog * 100 : 0) + '%';
      progress.style.background = f.capBy === 0 ? 'var(--blue)' : 'var(--red)';
    }
    for (const u of g.units) {
      const c = this.cards.get(u.uid); if (!c) continue;
      const o = u.order, where = u.path ? ' → ' + g.nearestLandmark(o.x, o.y).name : o.type === 'fire' ? ' on ' + g.nearestLandmark(o.fx, o.fy).name : '';
      const ord = (o.type === 'defend' && o.ambush ? 'ambush' : o.type) + where;
      const vehicle = VEHICLES[u.kind], hull = vehicle ? 100 * u.hp / vehicle.hp : 0;
      const men = vehicle ? (u.alive ? `HULL ${Math.round(hull)}%${u.immob ? u.kind === 'tank' ? ' · TRACK' : ' · WHEEL' : ''}` : '') : u.men.map(m => m.state === OK ? '●' : '<s>●</s>').join('');
      const ms = u.mission, MS = { ranging: 'ranging', blind: 'unobserved', ffe: 'fire for effect' };
      const supply = u.kind === 'engineer' ? ` · ${u.charges} charges` : u.kind === 'flamethrower' ? ` · ${u.fuel} bursts` : '';
      const task = u.special ? `${SPECIAL[u.special.type].label} · ${Math.ceil(u.special.until - g.t)} s` : ms ? `${MS[ms.state]} ${ms.fired}/${ms.fired + ms.left} ±${Math.round(ms.sigma)} m → ${g.nearestLandmark(ms.x, ms.y).name}` : u.kind === 'mortar' && g.t < u.readyAt && !u.path ? 'setting up' : ord;
      const feedback = unitFeedback(g, u), st = feedback.primary;
      c.order = !u.alive ? 'lost' : vehicle || u.carrierUid != null ? feedback.task : task + supply;
      const key = [u.alive, app.selected.has(u.uid), men, task, supply, Math.round(u.morale), Math.round(u.suppAvg || 0), st, feedback.tone, feedback.task, feedback.cover, feedback.coverDetail, feedback.detail, feedback.refusal, u.rockets, u.frags, u.smokes, u.he, u.smk, u.form].join('|');
      if (key === c.key) continue; c.key = key;
      c.el.className = 'card' + (app.selected.has(u.uid) ? ' sel' : '') + (u.alive ? '' : ' gone');
      c.form.textContent = vehicle || !u.alive || u.carrierUid != null ? '' : FORM_MARK[u.form]; c.form.title = FORM_NAME[u.form] || '';
      c.men.innerHTML = men + (u.kind === 'rocket' && u.alive ? ` <span style="color:var(--amber)">${u.rockets}⟫</span>` : '')
        + (UNITS[u.kind].frags && u.alive ? ` <span class="gren" title="frag grenades · smoke grenades">F${u.frags} S${u.smokes}</span>` : '')
        + ((u.kind === 'mortar' || u.kind === 'humvee') && u.alive ? ` <span class="gren" title="HE rounds · smoke rounds">HE${u.he} S${u.smk}</span>` : '');
      c.bar.style.width = (u.alive ? vehicle ? hull : u.morale : 0) + '%'; c.bar.style.background = vehicle ? 'var(--blue)' : u.morale < 35 ? 'var(--red)' : u.morale < 60 ? 'var(--amber)' : 'var(--ok)';
      c.supp.style.width = (u.alive ? u.suppAvg || 0 : 0) + '%';
      c.st.className = 'st ' + feedback.tone; c.st.textContent = st;
      c.task.textContent = feedback.refusal ? `Refused: ${feedback.task}` : (u.special ? task : feedback.task) + supply;
      c.task.classList.toggle('refused', !!feedback.refusal); c.task.title = feedback.refusal || feedback.task;
      c.cover.textContent = feedback.cover; c.cover.title = feedback.coverDetail;
      c.el.title = `${u.id}: ${feedback.primary}. ${feedback.task}. ${feedback.coverDetail} ${feedback.detail}`;
      c.bar.parentElement.title = vehicle ? feedback.strength : `Morale ${feedback.morale}%`;
      c.supp.parentElement.title = `Suppression pressure ${feedback.pressure}%`;
    }
    const live = selected.filter(u => u.alive && u.carrierUid == null);
    const controlled = live.filter(supportsFireControl);
    for (const b of $('fire-control').querySelectorAll('button[data-fire]')) {
      b.disabled = !controlled.length; b.classList.toggle('on', !!controlled.length && controlled.every(u => u.fireMode === b.dataset.fire));
      b.setAttribute('aria-pressed', String(!!controlled.length && controlled.every(u => u.fireMode === b.dataset.fire)));
    }
    const trigger = $('ambush-range');
    trigger.disabled = !controlled.length;
    const range = controlled.length && controlled.every(u => u.ambushRange === controlled[0].ambushRange) ? String(controlled[0].ambushRange) : '';
    syncAmbushRange(trigger, range);
    if (this.rosterUid != null) this.drawRoster();
    const s = g.sides[app.side].arty;
    $('arty-n').textContent = s.left + (s.left && g.t < s.readyAt ? ` · ${Math.ceil(s.readyAt - g.t)}s` : '');
    $('btn-arty').classList.toggle('hidden', !s.left || app.deploying);
    const illumination = $('btn-illumination'), support = g.illumination;
    illumination.classList.toggle('hidden', !support || app.side !== g.defender);
    if (support) {
      $('wadi-illumination').textContent = support.left;
      const wait = Math.max(0, Math.ceil(support.readyAt - g.t));
      const pending = g.flares.find(flare => flare.type === 'illumination' && flare.start > g.t);
      $('illumination-cooldown').textContent = pending ? ` · up in ${Math.ceil(pending.start - g.t)}s`
        : support.left && wait ? ` · ${wait}s` : '';
      illumination.disabled = !g.started || !!g.over || !support.left || !!wait;
      const aiming = app.armed === 'illumination';
      illumination.classList.toggle('on', aiming);
      illumination.setAttribute('aria-pressed', String(aiming));
      if (aiming) $('btn-battle-tools').setAttribute('aria-expanded', 'false');
      illumination.title = !support.left ? 'No base flares left' : wait ? `Flare ready in ${wait} s` : 'Aim flare (U)';
    }
    const canSetUp = live.some(u => !isVehicle(u.kind)) || (selected.length === 1 && live[0]?.kind === 'apc');
    $('deploy-setup').classList.toggle('hidden', !app.deploying || !canSetUp);
    this.actionMenu?.sync();
    $('btn-arty').classList.toggle('on', app.armed === 'arty');
    $('btn-contours').classList.toggle('on', app.contours); $('btn-los').classList.toggle('on', app.losTool); $('btn-sound').classList.toggle('on', !app.muted);
    $('btn-map').classList.toggle('on', app.mapOn); $('minimap').classList.toggle('hidden', !app.mapOn);
    for (const b of $('speed').querySelectorAll('[data-speed]')) {
      b.classList.toggle('on', app.paused ? b.dataset.speed === '0' : !app.runningToContact && +b.dataset.speed === app.speed);
    }
    const run = $('run-until-contact');
    run.classList.toggle('on', app.runningToContact);
    run.setAttribute('aria-pressed', String(app.runningToContact));
    run.disabled = app.deploying || !!g.over;
    const contact = $('contact-stop-report');
    const contactText = app.contactStop?.text ?? '';
    contact.classList.toggle('hidden', !contactText);
    contact.disabled = !!g.over;
    if (contact.textContent !== contactText) contact.textContent = contactText;
    const pause = $('speed').querySelector('[data-speed="0"]');
    pause.textContent = app.paused ? 'Play' : 'Ⅱ';
    pause.title = app.paused ? 'Resume (Space)' : 'Pause (Space)';
    // the enemy headquarters
    const rc = app.remote, hq = $('hq');
    if (!rc) hq.textContent = `Enemy HQ · ${TIER_NAMES.recruit}`;
    else if (rc.down) hq.textContent = `Enemy HQ · no answer (${rc.stats.lastError}) · scripted commander in charge`;
    else if (rc.standIn) hq.textContent = `Enemy HQ · ${TIER_NAMES[rc.tier]} · slow to answer · scripted commander filling in`;
    else hq.textContent = `Enemy HQ · ${TIER_NAMES[rc.tier]} · ` + (rc.pending ? 'thinking…' : rc.stats.ok ? `last orders ${Math.round(g.t - rc.planAt)} s ago (${(rc.stats.lastMs / 1000).toFixed(1)} s to think)` : 'waiting');
    hq.classList.toggle('down', !!(rc && rc.standIn));
    // new log lines our side would know of
    const openingHints = this.wadiOpening() ? this.wadiHints : null;
    if (this.wadiHints && !openingHints && $('hint').classList.contains('wadi-opening')) this.hint('');
    let radio = false;
    for (; this.logI < g.log.length; this.logI++) {
      const e = g.log[this.logI]; if (e.type === 'spotted' || e.type === 'ambush') continue; if (e.side >= 0 && e.side !== app.side) continue;
      if (openingHints && WADI_OPENING_HINTS.has(e.type) && !openingHints.seen.has(e.type)) {
        openingHints.seen.add(e.type);
        openingHints.pending.push(WADI_OPENING_HINTS.get(e.type));
      }
      if (g.wave && (e.type === 'wave-cue' || e.type === 'wave-contact' || e.type === 'flare-up' || e.type === 'wadi-wire' || WADI_POWER_CALLS.has(e.type))) radio = true;
      const ours = /^Blue/.test(e.text);
      const cls = e.type === 'casualty' || e.type === 'wadi-wire' || (e.type === 'wiped' && ours) || (e.type === 'tankdead' && ours) ? 'bad' : e.type === 'flag' ? (ours ? 'good' : 'bad') : (e.type === 'wiped' || e.type === 'tankdead') ? 'good' : e.type === 'end' ? '' : 'warn';
      if (e.type === 'wave-contact' || e.type === 'wadi-wire') this.feed(e.text, e.type === 'wadi-wire' ? 'bad' : 'contact', e);
      else if (WADI_POWER_CALLS.has(e.type)) this.feed(e.text, e.type === 'wadi-power-restored' ? 'good' : 'warn', e);
      else if (e.type !== 'end' && e.type !== 'wave-inbound' && !(g.wave && e.type === 'flag')) this.feed(e.text, cls);
    }
    const reports = app.contactAlerts && app.contactAlerts.flush(app.time);
    if (reports) for (const a of reports.alerts) {
      if (!g.wave || a.cls === 'ambush-disrupted') this.feed(a.text, a.cls, a);
    }
    if (radio || reports?.tone) app.ui('radio');
    this.showWadiHint();
  }
  feed(text, cls = '', at = null) {
    const f = $('feed'), d = document.createElement(at ? 'button' : 'div');
    if (at) {
      d.type = 'button';
      d.onclick = () => {
        const u = at.uid == null ? null : this.app.game.units[at.uid];
        if (u && u.side === this.app.side && u.alive) this.app.select(u.uid, false);
        this.app.centreOn(at);
      };
    }
    d.className = cls; d.textContent = text; f.appendChild(d);
    while (f.children.length > 6) f.firstChild.remove(); setTimeout(() => d.remove(), 9000);
  }
  intercept(text) { const f = $('intercept'), d = document.createElement('div'); d.innerHTML = `<b>INTERCEPT</b> ${esc(text)}`; f.appendChild(d); while (f.children.length > 3) f.firstChild.remove(); setTimeout(() => d.remove(), 16000); }
  // ms: take it down again after that long, unless something else has been put up since
  hint(text, ms = 0, opening = false) {
    const h = $('hint'); h.textContent = text || ''; h.classList.toggle('show', !!text);
    h.classList.toggle('wadi-opening', opening);
    clearTimeout(this.hintT);
    if (text && ms) this.hintT = setTimeout(() => {
      if (h.textContent !== text) return;
      this.hint('');
      this.showWadiHint();
    }, ms);
  }

  drawWaveDebrief(g) {
    const section = $('db-waves');
    section.classList.toggle('hidden', !g.wave);
    if (!g.wave) return;
    const waves = wadiWaveSummaries(g);
    section.querySelector('table').classList.toggle('hidden', !waves.length);
    $('db-wave-definition').classList.toggle('hidden', !waves.length);
    section.querySelector('tbody').innerHTML = waves.map(wave => {
      const end = wave.clearedAt ?? g.over.t;
      const contact = wave.firstContactAt === null ? 'No contact' : mmss(end - wave.firstContactAt);
      const sectors = (wave.sectors ?? []).map(id => g.map.entryLanes.find(lane => lane.id === id)?.name ?? id).join(', ');
      const status = wave.clearedAt === null ? 'Battle ended' : wave.timedOut ? 'Withdrew' : 'Cleared';
      return `<tr><th scope="row">${wave.number}<small>${status}</small></th>
        <td>${esc(sectors)}</td><td>${wave.casualties[g.defender]}</td><td>${wave.casualties[g.attacker]}</td><td>${wave.flares}</td><td>${contact}</td></tr>`;
    }).join('');
    const outside = g.wave.flareCalls - waves.reduce((total, wave) => total + wave.flares, 0);
    const note = $('db-wave-note');
    note.textContent = !waves.length ? 'The battle ended before the first wave.'
      : outside === 1 ? '1 flare used outside the waves.' : outside > 1 ? `${outside} flares used outside the waves.` : '';
    note.classList.toggle('hidden', !note.textContent);
  }

  debrief(app) {
    const g = app.game, me = app.side, won = g.over.winner === me, draw = g.over.winner === null, rc = app.remote;
    const farm = SCENARIOS.get(g.scenario)?.objective === 'farm';
    const retry = $('retry-scenario');
    retry.classList.toggle('hidden', !app.deployment);
    retry.textContent = g.scenario === 'farm-specialists' ? 'Retry with specialists' : farm ? 'Try the other approach' : g.church ? 'Retry The Church' : g.control ? `Retry ${g.map.name}` : 'Retry this deployment';
    $('wadi-new-run').classList.toggle('hidden', !g.wave);
    $('again').classList.toggle('primary', !g.scenario);
    $('again').textContent = g.scenario ? 'Back to lobby' : 'Fight again';
    $('db-timeline-title').textContent = g.scenario ? 'Battle timeline' : 'What the enemy commander was thinking';
    $('db-title').textContent = draw ? 'Draw' : farm ? (won ? 'Farm captured' : 'Farm held') : g.church && won ? 'Church held' : won ? 'Victory' : 'Defeat';
    const result = draw ? 'Draw' : `${g.sides[g.over.winner].name} ${g.wadiObjective ? 'win' : 'wins'}`;
    const role = g.sides[me].role === 'attack' ? 'attacked' : 'defended';
    const mission = g.control ? `You contested ${g.map.name}.` : `You ${role} against ${TIER_NAMES[app.tier]}.`;
    const opposingForce = g.wadiObjective
      ? (() => {
        const groups = g.units.filter(u => u.side !== me && u.wave !== undefined);
        const sectors = [...new Set(groups.map(u => u.entrySector).filter(Boolean))]
          .map(id => g.map.entryLanes.find(lane => lane.id === id)?.name ?? id);
        return `Enemy groups arrived: ${groups.length}${sectors.length ? ` from ${sectors.join(', ')}` : ''}.`;
      })()
      : `The enemy's: ${forceText(g.sides[1 - me].force)}.`;
    $('db-sub').textContent = `${result} after ${mmss(g.over.t)}: ${g.over.reason}. ${mission} Your force: ${forceText(g.sides[me].force)}. ${opposingForce}`;
    showBattleReview($('db-review'), g, app.review, me, app.viewSign);
    this.drawWaveDebrief(g);
    const wadiCasualties = g.wave && countWadiCasualties(g);
    const lost = (s) => wadiCasualties?.[s] ?? g.men.filter(m => m.side === s && (m.state === DOWN || m.state === DEAD)).length;
    const all = (s) => g.men.filter(m => m.side === s).length + (g.wave ? g.vehicles
      .filter(u => u.side === s && u.crew).reduce((total, u) => total + Object.keys(u.crew).length, 0) : 0);
    const vehiclesLost = g.vehicles.filter(u => u.wreck || (!u.alive && u.withdrawnAt === undefined));
    const stat = (v, label) => `<div><b>${esc(v)}</b>${esc(label)}</div>`;
    $('db-stats').innerHTML = stat(`${g.held(me)} / ${g.flags.length}`, 'flags you hold') + stat(`${lost(me)} of ${all(me)}`, 'your men lost') + stat(`${lost(1 - me)} of ${all(1 - me)}`, 'enemy men lost')
      + stat(g.buildings.filter(b => b.state === 2).length, 'buildings destroyed') + stat(vehiclesLost.map(u => `${g.sides[u.side].name} ${u.id}`).join(', ') || 'none', 'vehicles lost')
      + (rc ? stat(`${rc.stats.ok} / ${rc.stats.calls}`, `enemy plans received · ${Math.round((rc.stats.inTokens + rc.stats.outTokens) / 1000)}k tokens`) : '');
    // your casualties, by name
    const roll = (state) => g.men.filter(m => m.side === me && m.state === state).map(m => `${esc(m.rank)} ${esc(m.first)} ${esc(m.last)} <span>(${esc(m.unit.label)})</span>`);
    const killed = roll(DEAD), hurt = roll(DOWN);
    $('db-roll').innerHTML = killed.length + hurt.length ? (killed.length ? `<p><b>Killed (${killed.length}).</b> ${killed.join(', ')}</p>` : '') + (hurt.length ? `<p><b>Wounded (${hurt.length}).</b> ${hurt.join(', ')}</p>` : '') : '<p>None: every man came through.</p>';
    const rows = [];
    if (rc) for (const h of rc.history) rows.push({ t: h.t, html: `<div class="tl plan"><time>${mmss(h.t)}</time><div><div>${esc(h.intent)}</div>${h.radio ? `<div class="radio">“${esc(h.radio)}”</div>` : ''}<div class="ords">${h.results.map(r => `<span class="${r.ok ? '' : 'no'}">${esc(r.unit)} ${esc(r.order)}${r.at ? ' ' + esc(r.at) : ''}${r.form ? ' in ' + esc(FORM_NAME[r.form] || r.form) : ''}${r.note ? ' (' + esc(r.note) + ')' : ''}${r.ok ? '' : ' (refused: ' + esc(r.why) + ')'}</span>`).join(' · ') || 'no new orders'}</div>${h.notes ? `<div class="notes">${esc(h.notes)}</div>` : ''}</div></div>` });
    for (const d of app.downLog) rows.push({ t: d.t, html: `<div class="tl down"><time>${mmss(d.t)}</time><div>${esc(d.text)}</div></div>` });
    for (const e of g.log) if (['flag', 'churchhold', 'tankdead', 'collapse', 'wiped', 'end'].includes(e.type) ||
      (e.type === 'ambush' && e.side === me) || (g.wave && WADI_TIMELINE.has(e.type) && (e.side === me || e.side < 0))) {
      rows.push({ t: e.t, html: `<div class="tl event"><time>${mmss(e.t)}</time><div>${esc(e.text)}</div></div>` });
    }
    rows.sort((a, b) => a.t - b.t);
    $('db-timeline').innerHTML = rows.map(r => r.html).join('') || '<div class="tl event"><time></time><div>The enemy was commanded by the script: there is no thinking to show.</div></div>';
    this.screen('debrief');
  }
}
