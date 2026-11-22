// The DOM around the map: clock, flag chips, the enemy HQ line, unit cards, the order bar, the message feed, the
// signals-intercept feed, the radial order menu, the lobby and the debrief.
import { RULES, UNITS, KINDS, BUDGET, MAX_UNITS, DEFAULT_FORCE, forceCost, forceSize, checkForce, OK, DEAD, TANK } from '../sim/data.js';

import { rosterHtml } from './roster.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const TIER_NAMES = { recruit: 'Recruit (scripted)', regular: 'Regular · Haiku 5.5', veteran: 'Veteran · Sonnet 5.5', elite: 'Elite · Opus 5.5' };
const RADIAL = { move: 'Move', sneak: 'Sneak', rush: 'Rush', defend: 'Defend', ambush: 'Ambush', fire: 'Fire', smoke: 'Smoke' };

const forceText = (f) => KINDS.filter(k => f[k]).map(k => `${f[k]} ${UNITS[k].short.toLowerCase()}`).join(', ');
export const FORM_NAME = { wedge: 'arrow', line: 'abreast', file: 'single file' };
const FORM_MARK = { wedge: '∴', line: '⋯', file: '⋮' };      // on a unit's card: dots in the shape
export class Hud {
  constructor(app) {
    this.app = app; this.cards = new Map(); this.logI = 0; this.cardKey = '';
    for (const b of $('speed').querySelectorAll('button')) b.onclick = () => app.setSpeed(+b.dataset.speed);
    for (const b of $('orders').querySelectorAll('button[data-order]')) b.onclick = () => app.arm(b.dataset.order);
    $('btn-arty').onclick = () => app.arm('arty');
    for (const b of $('forms').querySelectorAll('button')) b.onclick = () => app.setForm(b.dataset.form);
    document.addEventListener('pointerdown', (e) => { if (this.rosterPinned && !(e.target.closest && e.target.closest('.card'))) this.hideRoster(); }, true);      // a tap elsewhere puts a tapped-up roster away
    $('cards').addEventListener('scroll', () => { if (this.rosterUid != null) this.drawRoster(); }, { passive: true });
    $('btn-tactics').onclick = () => app.toggle('tactics');
    $('btn-advanced').onclick = () => { app.advanced = !app.advanced; this.update(); };
    $('btn-contours').onclick = () => app.toggle('contours');
    $('btn-los').onclick = () => app.toggle('losTool');
    $('btn-map').onclick = () => app.toggle('mapOn');
    $('deploy-go').onclick = () => app.finishDeploy(); $('deploy-reset').onclick = () => app.resetDeploy();
    $('btn-sound').onclick = () => app.toggle('muted');
    $('btn-quit').onclick = () => app.quit();
    for (const id of ['pick-role', 'pick-tier', 'pick-sky']) for (const b of $(id).querySelectorAll('button')) b.onclick = () => {
      for (const o of $(id).querySelectorAll('button')) o.classList.toggle('on', o === b);
      if (id === 'pick-role') this.drawForce();
      if (id === 'pick-sky') { try { localStorage.setItem('nc.sky', b.dataset.sky); } catch { /* no storage: it lasts the visit */ } }
    };
    try { const sky = localStorage.getItem('nc.sky'), b = sky && $('pick-sky').querySelector(`[data-sky="${sky.replace(/[^a-z]/g, '')}"]`); if (b) b.onclick(); } catch { /* no storage */ }
    $('start').onclick = () => { const role = this.role(); if (checkForce(this.forces[role], role) === null) app.begin({ role, tier: $('pick-tier').querySelector('.on').dataset.tier, force: { ...this.forces[role] }, sky: $('pick-sky').querySelector('.on').dataset.sky }); };
    this.initForce();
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
      this.forces[r] = f && typeof f === 'object' && checkForce(tidy(f), r) === null ? tidy(f) : tidy(DEFAULT_FORCE[r]);
    }
    for (const b of $('pick-role').querySelectorAll('button')) b.querySelector('span').textContent += ` ${BUDGET[b.dataset.role]} points to spend, ${RULES.arty[b.dataset.role]} artillery fire missions.`;
    $('force-rows').innerHTML = KINDS.map(k => { const u = UNITS[k]; return `<div class="frow" data-kind="${k}"><div class="fname"><b>${esc(u.name)}</b><span class="men">${u.men.length ? u.men.length + ' men' : ''}</span><span class="cost">${u.cost} pts</span></div><div class="fdesc">${esc(u.desc)}</div>`
      + `<div class="step"><button data-d="-1" aria-label="One fewer: ${esc(u.name)}">−</button><output></output><button data-d="1" aria-label="One more: ${esc(u.name)}">+</button></div></div>`; }).join('');
    $('force-rows').onclick = (e) => {
      const b = e.target.closest('button[data-d]'); if (!b || b.disabled) return;
      const f = this.forces[this.role()], k = b.closest('.frow').dataset.kind;
      f[k] += +b.dataset.d; this.saveForce(); this.drawForce(); this.app.ui('select');
    };
    $('force-reset').onclick = () => { const r = this.role(); this.forces[r] = tidy(DEFAULT_FORCE[r]); this.saveForce(); this.drawForce(); this.app.ui('select'); };
    this.drawForce();
  }
  // the battle is waiting for its roster of names
  starting(on) { $('start').textContent = on ? 'Calling the roll…' : 'Deploy your force'; if (on) $('start').disabled = true; else this.drawForce(); }
  saveForce() { const r = this.role(); try { localStorage.setItem('nc.force.' + r, JSON.stringify(this.forces[r])); } catch { /* no storage: the force lasts the visit */ } }
  drawForce() {
    const role = this.role(), f = this.forces[role], cost = forceCost(f), n = forceSize(f), left = BUDGET[role] - cost, why = checkForce(f, role);
    const men = KINDS.reduce((s, k) => s + f[k] * UNITS[k].men.length, 0);
    for (const row of $('force-rows').children) {
      const k = row.dataset.kind, u = UNITS[k], [less, more] = row.querySelectorAll('button'), out = row.querySelector('output');
      out.textContent = f[k]; out.classList.toggle('zero', !f[k]); row.classList.toggle('has', f[k] > 0);
      less.disabled = f[k] <= 0;
      more.disabled = f[k] >= u.max || u.cost > left || n >= MAX_UNITS;
      more.title = f[k] >= u.max ? `No more than ${u.max}` : u.cost > left ? 'Not enough points left' : n >= MAX_UNITS ? `No more than ${MAX_UNITS} units` : '';
    }
    $('force-sum').innerHTML = `<b>${cost}</b> of ${BUDGET[role]} points · <b>${n}</b> of ${MAX_UNITS} units · ${men} men${left > 0 ? ` · ${left} to spare` : ''}`;
    $('force-sum').classList.toggle('over', left < 0);
    $('force-bar').firstElementChild.style.width = Math.min(100, 100 * cost / BUDGET[role]) + '%';
    const enemy = role === 'attack' ? 'defend' : 'attack';
    // not refused, but worth saying: the enemy may bring a tank, and little else stops one
    const risk = f.tank ? '' : f.rocket ? ' You have no tank: if the enemy brings one, only your rocket teams can stop it, from its side or rear.' : ' You have no tank and no rocket team: nothing in this force can stop an enemy tank.';
    $('force-note').textContent = why ? why[0].toUpperCase() + why.slice(1) + '.' : `The enemy builds its own force with ${BUDGET[enemy]} points to ${enemy}. You learn what it brought when your men see it.${risk}`;
    $('force-note').classList.toggle('bad', !!why); $('force-note').classList.toggle('warn', !why && !!risk);
    $('start').disabled = !!why;
  }

  // the bar shown while the player is placing his units before the battle
  deploying(on) { $('deploy').classList.toggle('hidden', !on); if (on) $('feed').innerHTML = ''; }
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

  screen(name) { if (name !== 'battle') this.hideRoster(); for (const s of ['lobby', 'debrief', 'fatal']) $(s).classList.toggle('hidden', s !== name); $('hud').classList.toggle('hidden', name !== 'battle'); if (name !== 'battle') this.closeRadial(); }
  fatal(msg) { $('fatal-msg').textContent = msg; this.screen('fatal'); }
  lobbyNote(text) { $('lobby-note').textContent = text; }

  newGame(g) {
    this.logI = 0; this.cards.clear(); $('cards').innerHTML = ''; $('feed').innerHTML = ''; $('intercept').innerHTML = ''; this.cardKey = '';
    for (const u of g.units) {
      if (u.side !== this.app.side) continue;
      const el = document.createElement('div'); el.className = 'card';
      el.innerHTML = `<div class="top"><span class="id">${u.id}</span><span class="form"></span><span class="kind">${esc(UNITS[u.kind].short)}</span></div><div class="men"></div><div class="bar"><i></i></div><div class="bar supp"><i></i></div><div class="st"></div>`;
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
      this.cards.set(u.uid, { el, form: el.querySelector('.form'), men: el.querySelector('.men'), bar: el.querySelector('.bar i'), supp: el.querySelector('.supp i'), st: el.querySelector('.st'), key: '' });
    }
    $('cards').classList.toggle('many', this.cards.size > 9);
    $('flags').innerHTML = g.flags.map(f => `<button class="flag" data-f="${f.id}" title="Go to ${esc(f.name)}">${esc(f.name)}<i></i></button>`).join('');
  }

  update() {
    const app = this.app, g = app.game; if (!g) return;
    $('hud').classList.toggle('simple-orders', !app.advanced);
    $('btn-advanced').textContent = app.advanced ? 'Fewer orders' : 'More orders';
    $('btn-advanced').setAttribute('aria-expanded', String(app.advanced));
    $('btn-tactics').classList.toggle('on', app.tactics);
    $('btn-tactics').setAttribute('aria-pressed', String(app.tactics));
    $('terrain-key').classList.toggle('hidden', !app.tactics);
    $('field-guide').classList.toggle('hidden', app.deploying);
    const left = RULES.matchTime - g.t;
    $('clock').textContent = mmss(left); $('clock').classList.toggle('low', left < 180);
    for (const f of g.flags) { const el = $('flags').querySelector(`[data-f="${f.id}"]`); el.className = 'flag s' + f.owner; el.firstElementChild.style.width = (f.capBy >= 0 ? f.prog * 100 : 0) + '%'; el.firstElementChild.style.background = f.capBy === 0 ? 'var(--blue)' : 'var(--red)'; }
    for (const u of g.units) {
      const c = this.cards.get(u.uid); if (!c) continue;
      const o = u.order, where = u.path ? ' → ' + g.nearestLandmark(o.x, o.y).name : o.type === 'fire' ? ' on ' + g.nearestLandmark(o.fx, o.fy).name : '';
      const ord = (o.type === 'defend' && o.ambush ? 'ambush' : o.type) + where;
      const men = u.kind === 'tank' ? (u.alive ? `HULL ${Math.round(100 * u.hp / TANK.hp)}%${u.immob ? ' · TRACK' : ''}` : '') : u.men.map(m => m.state === OK ? '●' : '<s>●</s>').join('');
      const ms = u.mission, MS = { ranging: 'ranging', blind: 'unobserved', ffe: 'fire for effect' };
      const task = ms ? `${MS[ms.state]} ${ms.fired}/${ms.fired + ms.left} ±${Math.round(ms.sigma)} m → ${g.nearestLandmark(ms.x, ms.y).name}` : u.kind === 'mortar' && g.t < u.readyAt && !u.path ? 'setting up' : ord;
      const st = !u.alive ? 'lost' : u.kind === 'tank' ? ord : u.state === 'steady' ? task : `${u.state} · ${task}`;
      c.order = !u.alive ? 'lost' : u.kind === 'tank' ? ord : task;      // what it is doing, for its roster
      const key = [u.alive, app.selected.has(u.uid), men, Math.round(u.morale / 4), Math.round((u.suppAvg || 0) / 5), st, u.rockets, u.frags, u.smokes, u.he, u.smk, u.form].join('|');
      if (key === c.key) continue; c.key = key;
      c.el.className = 'card' + (app.selected.has(u.uid) ? ' sel' : '') + (u.alive ? '' : ' gone');
      c.form.textContent = u.kind === 'tank' || !u.alive ? '' : FORM_MARK[u.form]; c.form.title = FORM_NAME[u.form] || '';
      c.men.innerHTML = men + (u.kind === 'rocket' && u.alive ? ` <span style="color:var(--amber)">${u.rockets}⟫</span>` : '')
        + (UNITS[u.kind].frags && u.alive ? ` <span class="gren" title="frag grenades · smoke grenades">F${u.frags} S${u.smokes}</span>` : '')
        + (u.kind === 'mortar' && u.alive ? ` <span class="gren" title="HE rounds · smoke rounds">HE${u.he} S${u.smk}</span>` : '');
      c.bar.style.width = (u.kind === 'tank' ? 100 * u.hp / TANK.hp : u.morale) + '%'; c.bar.style.background = u.kind === 'tank' ? 'var(--blue)' : u.morale < 35 ? 'var(--red)' : u.morale < 60 ? 'var(--amber)' : 'var(--ok)';
      c.supp.style.width = (u.suppAvg || 0) + '%';
      c.st.className = 'st ' + (u.alive ? u.state : ''); c.st.textContent = st;
    }
    if (this.rosterUid != null) this.drawRoster();
    const s = g.sides[app.side].arty;
    $('arty-n').textContent = s.left + (s.left && g.t < s.readyAt ? ` · ${Math.ceil(s.readyAt - g.t)}s` : '');
    $('btn-arty').disabled = !s.left || app.deploying;
    const canSmoke = app.smokers().length > 0;
    const foot = [...app.selected].map(uid => g.units[uid]).filter(u => u.alive && u.kind !== 'tank');      // the selected teams that have a formation
    for (const b of $('forms').querySelectorAll('button')) { b.disabled = !foot.length; b.classList.toggle('on', foot.length > 0 && foot.every(u => u.form === b.dataset.form)); }
    for (const b of $('orders').querySelectorAll('button[data-order]')) { b.classList.toggle('on', app.armed === b.dataset.order); b.disabled = !app.selected.size || app.deploying || (b.dataset.order === 'smoke' && !canSmoke); }      // (no orders while deploying)
    $('btn-arty').classList.toggle('on', app.armed === 'arty');
    $('btn-contours').classList.toggle('on', app.contours); $('btn-los').classList.toggle('on', app.losTool); $('btn-sound').classList.toggle('on', !app.muted);
    $('btn-map').classList.toggle('on', app.mapOn); $('minimap').classList.toggle('hidden', !app.mapOn);
    for (const b of $('speed').querySelectorAll('button')) b.classList.toggle('on', +b.dataset.speed === (app.paused ? 0 : app.speed));
    // the enemy headquarters
    const rc = app.remote, hq = $('hq');
    if (!rc) hq.textContent = `Enemy HQ · ${TIER_NAMES.recruit}`;
    else if (rc.down) hq.textContent = `Enemy HQ · no answer (${rc.stats.lastError}) · scripted commander in charge`;
    else if (rc.standIn) hq.textContent = `Enemy HQ · ${TIER_NAMES[rc.tier]} · slow to answer · scripted commander filling in`;
    else hq.textContent = `Enemy HQ · ${TIER_NAMES[rc.tier]} · ` + (rc.pending ? 'thinking…' : rc.stats.ok ? `last orders ${Math.round(g.t - rc.planAt)} s ago (${(rc.stats.lastMs / 1000).toFixed(1)} s to think)` : 'waiting');
    hq.classList.toggle('down', !!(rc && rc.standIn));
    // new log lines our side would know of
    for (; this.logI < g.log.length; this.logI++) {
      const e = g.log[this.logI]; if (e.side >= 0 && e.side !== app.side) continue;
      const ours = /^Blue/.test(e.text);
      const cls = e.type === 'casualty' || (e.type === 'wiped' && ours) || (e.type === 'tankdead' && ours) ? 'bad' : e.type === 'flag' ? (ours ? 'good' : 'bad') : (e.type === 'wiped' || e.type === 'tankdead') ? 'good' : e.type === 'end' ? '' : 'warn';
      if (e.type !== 'end') this.feed(e.text, cls);
    }
  }
  feed(text, cls = '') { const f = $('feed'), d = document.createElement('div'); d.className = cls; d.textContent = text; f.appendChild(d); while (f.children.length > 6) f.firstChild.remove(); setTimeout(() => d.remove(), 9000); }
  intercept(text) { const f = $('intercept'), d = document.createElement('div'); d.innerHTML = `<b>INTERCEPT</b> ${esc(text)}`; f.appendChild(d); while (f.children.length > 3) f.firstChild.remove(); setTimeout(() => d.remove(), 16000); }
  // ms: take it down again after that long, unless something else has been put up since
  hint(text, ms = 0) { const h = $('hint'); h.textContent = text || ''; h.classList.toggle('show', !!text); clearTimeout(this.hintT); if (text && ms) this.hintT = setTimeout(() => { if (h.textContent === text) this.hint(''); }, ms); }

  // the order menu at the tapped point
  openRadial(sx, sy, kinds, pick) {
    const r = $('radial'); r.innerHTML = ''; r.style.left = sx + 'px'; r.style.top = sy + 'px'; r.classList.remove('hidden');
    const n = kinds.length, R = (matchMedia('(pointer: coarse)').matches ? 96 : 80) + Math.max(0, n - 5) * 13;      // a fuller ring is a wider one
    kinds.forEach((k, i) => {
      const a = -Math.PI / 2 + (i - (n - 1) / 2) * Math.min(1.15, 5.3 / Math.max(1, n - 1)), b = document.createElement('button');
      b.textContent = RADIAL[k]; b.style.left = Math.cos(a) * R + 'px'; b.style.top = Math.sin(a) * R + 'px';
      b.onclick = (e) => { e.stopPropagation(); this.closeRadial(); pick(k); };
      b.onpointerenter = (e) => { if (e.pointerType === 'mouse') this.app.radialKind = k; };      // the preview shows the order the mouse is over
      r.appendChild(b);
    });
    this.radialOpen = true;
  }
  closeRadial() { $('radial').classList.add('hidden'); this.radialOpen = false; this.app.radialAt = null; this.app.radialKind = null; }

  debrief(app) {
    const g = app.game, me = app.side, won = g.over.winner === me, rc = app.remote;
    $('db-title').textContent = won ? 'Victory' : 'Defeat';
    $('db-sub').textContent = `${g.sides[g.over.winner].name} wins after ${mmss(g.over.t)}: ${g.over.reason}. You ${g.sides[me].role === 'attack' ? 'attacked' : 'defended'} against ${TIER_NAMES[app.tier]}. Your force: ${forceText(g.sides[me].force)}. The enemy's: ${forceText(g.sides[1 - me].force)}.`;
    const men = (s) => g.men.filter(m => m.side === s && m.state === OK).length, all = (s) => g.men.filter(m => m.side === s).length;
    const stat = (v, label) => `<div><b>${esc(v)}</b>${esc(label)}</div>`;
    $('db-stats').innerHTML = stat(`${g.held(me)} / ${g.flags.length}`, 'flags you hold') + stat(`${all(me) - men(me)} of ${all(me)}`, 'your men lost') + stat(`${all(1 - me) - men(1 - me)} of ${all(1 - me)}`, 'enemy men lost')
      + stat(g.buildings.filter(b => b.state === 2).length, 'buildings destroyed') + stat(g.units.filter(u => u.kind === 'tank' && !u.alive).map(u => g.sides[u.side].name).join(' and ') || 'none', 'tanks lost')
      + (rc ? stat(`${rc.stats.ok} / ${rc.stats.calls}`, `enemy plans received · ${Math.round((rc.stats.inTokens + rc.stats.outTokens) / 1000)}k tokens`) : '');
    // your casualties, by name
    const roll = (state) => g.men.filter(m => m.side === me && m.state === state).map(m => `${esc(m.rank)} ${esc(m.first)} ${esc(m.last)} <span>(${esc(m.unit.label)})</span>`);
    const killed = roll(DEAD), hurt = g.men.filter(m => m.side === me && m.state !== OK && m.state !== DEAD).map(m => `${esc(m.rank)} ${esc(m.first)} ${esc(m.last)} <span>(${esc(m.unit.label)})</span>`);
    $('db-roll').innerHTML = killed.length + hurt.length ? (killed.length ? `<p><b>Killed (${killed.length}).</b> ${killed.join(', ')}</p>` : '') + (hurt.length ? `<p><b>Wounded (${hurt.length}).</b> ${hurt.join(', ')}</p>` : '') : '<p>None: every man came through.</p>';
    const rows = [];
    if (rc) for (const h of rc.history) rows.push({ t: h.t, html: `<div class="tl plan"><time>${mmss(h.t)}</time><div><div>${esc(h.intent)}</div>${h.radio ? `<div class="radio">“${esc(h.radio)}”</div>` : ''}<div class="ords">${h.results.map(r => `<span class="${r.ok ? '' : 'no'}">${esc(r.unit)} ${esc(r.order)}${r.at ? ' ' + esc(r.at) : ''}${r.form ? ' in ' + esc(FORM_NAME[r.form] || r.form) : ''}${r.note ? ' (' + esc(r.note) + ')' : ''}${r.ok ? '' : ' (refused: ' + esc(r.why) + ')'}</span>`).join(' · ') || 'no new orders'}</div>${h.notes ? `<div class="notes">${esc(h.notes)}</div>` : ''}</div></div>` });
    for (const d of app.downLog) rows.push({ t: d.t, html: `<div class="tl down"><time>${mmss(d.t)}</time><div>${esc(d.text)}</div></div>` });
    for (const e of g.log) if (['flag', 'tankdead', 'collapse', 'wiped', 'end'].includes(e.type)) rows.push({ t: e.t, html: `<div class="tl event"><time>${mmss(e.t)}</time><div>${esc(e.text)}</div></div>` });
    rows.sort((a, b) => a.t - b.t);
    $('db-timeline').innerHTML = rows.map(r => r.html).join('') || '<div class="tl event"><time></time><div>The enemy was commanded by the script: there is no thinking to show.</div></div>';
    this.screen('debrief');
  }
}
