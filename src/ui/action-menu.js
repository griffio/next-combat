import { UNITS, isVehicle } from '../sim/data.js';
import { supportsFireControl } from '../sim/fire-control.js';
import { SPECIAL, specialPlan } from '../sim/specialists.js';
import { transportStopped } from '../sim/transport.js';
import { clamp } from '../util.js';
import { worldProjection } from './camera.js';
import { orderIcon } from './order-icons.js';
import { handFlareAim } from './flare-aim.js';

const GROUPS = [
  ['Movement', 'order', [['move', 'Move', 'M'], ['sneak', 'Sneak', 'N'], ['rush', 'Rush', 'R'],
    ['defend', 'Defend', 'D'], ['hold', 'Stop', 'H']]],
  ['Combat', 'order', [['fire', 'Fire', 'F'], ['smoke', 'Smoke', 'S'], ['flare', 'Hand flare', 'Y'], ['ambush', 'Set ambush', 'A']]],
  ['Transport', 'order', [['load', 'Load squad'], ['unload', 'Unload']]],
  ['Specialist', 'order', Object.entries(SPECIAL).map(([kind, spec]) => [kind, spec.label])],
  ['Fire discipline', 'fire', [['free', 'Fire at will'], ['ambush', 'Ambush'], ['hold', 'Hold fire']]],
  ['Formation', 'form', [['wedge', 'Arrow', 'V'], ['line', 'Abreast', 'B'], ['file', 'File', 'I']]],
  ['Aim on map', 'aim', [['defend', 'Defend with facing'], ['ambush', 'Ambush with facing'], ['smoke', 'Aim smoke'], ['flare', 'Aim hand flare', 'Y'], ['fire', 'Aim HE']]],
];
const QUICK = ['move', 'sneak', 'rush', 'defend', 'fire', 'smoke'];
const TRANSPORT = ['load', 'unload'];
const TARGET_ORDERS = new Set(['move', 'sneak', 'rush', 'defend', 'fire', 'smoke', 'flare', 'ambush', ...Object.keys(SPECIAL)]);
const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

function place(bounds, width, height, x, y, from, obstacles, sheet, touchPoint) {
  const gap = 23;
  const above = y - height - 38;
  const below = y + 28;
  const options = [
    [x + gap, y - height / 2], [x - width - gap, y - height / 2],
    [x - width / 2, below], [x - width / 2, above],
    [x + gap, below], [x - width - gap, below],
    [x + gap, above], [x - width - gap, above],
    [bounds.left, bounds.top], [bounds.right - width, bounds.bottom - height],
  ];
  let touchAbove, hand;
  if (touchPoint) {
    const [touchX, touchY] = touchPoint;
    touchAbove = Math.min(y, touchY) - 38;
    // Keep side placements out of the area below the finger where the hand rests.
    hand = { left: touchX - 56, right: touchX + 56, top: touchY - 12, bottom: bounds.bottom };
    options.unshift([touchX - width / 2, touchAbove - height]);
    options.push([hand.right, touchY - height / 2], [hand.left - width, touchY - height / 2]);
  } else if (sheet) {
    options.unshift([(bounds.left + bounds.right - width) / 2, bounds.bottom - height]);
  }
  const marker = { left: x - 20, right: x + 20, top: y - 34, bottom: y + 24 };
  const label = { left: x - 66, right: x + 66, top: y - 31, bottom: y - 13 };
  let best = null, bestAbove = null;
  for (const [left, top] of options) {
    const l = clamp(left, bounds.left, Math.max(bounds.left, bounds.right - width));
    const t = clamp(top, bounds.top, Math.max(bounds.top, bounds.bottom - height));
    const rect = { left: l, right: l + width, top: t, bottom: t + height };
    // Keep the target and as much of the approach visible as screen space permits.
    let route = 0;
    if (from) for (const fraction of [0.2, 0.4, 0.6, 0.8]) {
      const px = from[0] + (x - from[0]) * fraction, py = from[1] + (y - from[1]) * fraction;
      if (px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom) route++;
    }
    const distance = sheet && !touchPoint ? bounds.bottom - rect.bottom
      : Math.hypot(x - clamp(x, rect.left, rect.right), y - clamp(y, rect.top, rect.bottom));
    const targetCover = overlap(rect, marker);
    const hudCover = obstacles.reduce((n, r) => n + overlap(rect, r), 0);
    const score = targetCover * 18 + overlap(rect, label) * 2 + hudCover + 140 * route + distance
      + (hand ? overlap(rect, hand) : 0);
    const candidate = { left: l, top: t, score, targetCover };
    if (!best || score < best.score) best = candidate;
    if (touchPoint && rect.bottom <= touchAbove + 4 && !targetCover && !hudCover
      && (!bestAbove || score < bestAbove.score)) bestAbove = candidate;
  }
  return bestAbove ?? best;
}

export function syncAmbushRange(select, value) {
  const current = select.querySelector('[data-current-range]');
  const custom = value !== '' && !Array.from(select.options).some(option => option !== current && option.value === value);
  current.hidden = current.disabled = !custom;
  if (custom && current.value !== value) {
    current.value = value;
    current.textContent = `${value} m`;
  }
  if (select.value !== value) select.value = value;
}

export class ActionMenu {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('action-menu');
    this.panel = this.root.querySelector('.action-panel');
    this.title = this.root.querySelector('h2');
    this.back = this.root.querySelector('.action-back');
    this.cancel = this.root.querySelector('.action-close');
    this.quick = this.root.querySelector('.action-quick');
    this.grouped = this.root.querySelector('.action-groups');
    this.scroll = this.root.querySelector('.action-scroll');
    this.hud = document.getElementById('hud');
    this.topbar = document.getElementById('topbar');
    this.bottom = document.getElementById('bottom');
    this.obstacles = ['minimap', 'contact-stop-report', 'deploy', 'wadi-status'].map(id => document.getElementById(id));
    this.target = this.kind = null;

    const quickButtons = new Map();
    this.groups = GROUPS.map(([label, family, commands]) => {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = label;
      section.append(heading);
      const grid = document.createElement('div');
      grid.className = 'action-grid';
      section.append(grid);
      const actions = commands.map(([kind, label, shortcut]) => {
        const action = { family, kind, label, shortcut };
        action.button = this.button(action, true);
        grid.append(action.button);
        const contextual = TRANSPORT.includes(kind);
        if (family === 'order' && (QUICK.includes(kind) || contextual)) {
          action.quick = this.button(action, contextual);
          if (contextual) action.quick.className = 'action-contextual';
          quickButtons.set(kind, action.quick);
        }
        return action;
      });
      this.grouped.append(section);
      if (family === 'fire') {
        this.sourceRange = document.getElementById('ambush-range');
        this.range = this.sourceRange.cloneNode(true);
        this.range.removeAttribute('id');
        this.range.onchange = () => { if (this.range.value) this.run(() => this.app.setFireMode('ambush', +this.range.value)); };
        const rangeLabel = document.createElement('label');
        rangeLabel.className = 'action-range';
        rangeLabel.append('Ambush trigger range', this.range);
        section.append(rangeLabel);
      }
      return { section, actions };
    });
    for (const kind of TRANSPORT) this.quick.append(quickButtons.get(kind));
    const tiles = document.createElement('div');
    tiles.className = 'action-tiles';
    for (const kind of QUICK) tiles.append(quickButtons.get(kind));
    this.quick.append(tiles);

    const footer = document.createElement('div');
    footer.className = 'action-footer';
    this.selectCarrier = document.createElement('button');
    this.selectCarrier.type = 'button';
    this.selectCarrier.textContent = 'Select APC';
    this.selectCarrier.hidden = true;
    this.selectCarrier.onclick = () => {
      const carrier = this.loadTarget;
      if (carrier?.alive) this.run(() => app.select(carrier.uid, false));
    };
    this.all = document.createElement('button');
    this.all.type = 'button';
    this.all.className = 'action-all';
    this.all.textContent = 'All orders';
    this.all.onclick = () => this.showAll(true);
    footer.append(this.selectCarrier, this.all);
    this.quick.append(footer);
    this.back.onclick = () => this.showAll(false);
    this.cancel.onclick = () => this.close();

    document.addEventListener('pointerdown', e => {
      if (this.target && e.target !== app.ov && !this.panel.contains(e.target)) this.close();
    }, true);
    const resize = new ResizeObserver(() => { if (this.target) this.layout(); });
    for (const element of [this.panel, this.topbar, this.bottom, ...this.obstacles]) resize.observe(element);
  }

  button(action, labelled) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action.kind;
    button.dataset.family = action.family;
    const icon = action.family === 'fire' ? 'fire-' + action.kind : action.family === 'aim' ? 'aim' : action.kind;
    button.append(orderIcon(icon));
    if (labelled) {
      const text = document.createElement('span');
      text.className = 'action-text';
      text.append(document.createElement('span'), document.createElement('small'));
      button.append(text);
    }
    const preview = () => {
      if (button.disabled) return;
      if (action.family === 'order' && TRANSPORT.includes(action.kind)) this.kind = null;
      else this.kind = action.family === 'order' && TARGET_ORDERS.has(action.kind) ? action.kind : this.initialKind;
    };
    button.onfocus = preview;
    button.onpointerenter = e => { if (e.pointerType === 'mouse') preview(); };
    button.onpointerdown = preview;
    button.onclick = () => this.choose(action);
    return button;
  }

  open(target, { enemy = false, loadTarget = null, touchPoint = null } = {}) {
    this.previous = document.activeElement;
    this.target = target;
    this.loadTarget = loadTarget;
    this.touchPoint = touchPoint;
    this.setup = this.app.deploying;
    this.initialKind = this.setup ? null : enemy && this.app.fireUnits().length ? 'fire' : 'move';
    this.kind = this.initialKind;
    this.app.keys.clear();
    this.app.fly = null;
    this.app.hud.hideRoster();
    this.hud.classList.add('action-menu-open');
    this.root.hidden = false;
    this.showAll(this.setup, true);
    this.sync();
    if (!this.target) return;
    this.layout();
    const contextual = this.quick.querySelector('.action-contextual:not([hidden]):not([data-action="flare"])');
    const first = contextual || this.quick.querySelector(`[data-action="${this.initialKind}"]`);
    const focus = this.setup ? this.controls().find(el => el.dataset.family) || this.cancel
      : first.hidden || first.disabled ? this.all : first;
    focus.focus({ preventScroll: true });
  }

  close(restore = true) {
    if (!this.target) return;
    this.target = this.kind = this.loadTarget = this.touchPoint = null;
    this.root.hidden = true;
    this.hud.classList.remove('action-menu-open');
    const previous = this.previous;
    this.previous = null;
    if (restore) {
      const focus = previous !== document.body && previous?.getClientRects().length && !previous.disabled ? previous : this.app.ov;
      focus.focus({ preventScroll: true });
    }
  }

  run(perform) {
    const { game, screen } = this.app;
    if (!this.target) return;
    this.close();
    if (screen === 'battle' && !game.over) perform();
  }

  choose({ family, kind, button }) {
    this.sync();
    if (!this.target || button.disabled || button.hidden) return;
    const target = this.target;
    const carrier = this.loadTarget;
    this.run(() => {
      const app = this.app;
      if (family === 'fire') app.setFireMode(kind);
      else if (family === 'form') app.setForm(kind);
      else if (kind === 'load' && carrier) {
        app.transportAction(kind, app.selectedUnit().id, carrier);
      } else if (family === 'aim' || TRANSPORT.includes(kind)) app.arm(kind);
      else app.issue(kind, ...target);
    });
  }

  showAll(open, opening = false) {
    this.quick.hidden = open;
    this.grouped.hidden = !open;
    this.back.hidden = !open || this.setup;
    this.root.classList.toggle('action-expanded', open);
    this.scroll.scrollTop = 0;
    this.kind = this.initialKind;
    if (opening) return;
    this.layout();
    (open ? this.back : this.all).focus({ preventScroll: true });
  }

  controls() {
    return [...this.panel.querySelectorAll('button:not(:disabled), select:not(:disabled)')].filter(el => el.getClientRects().length);
  }

  keydown(e) {
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.code === 'Tab') {
      const controls = this.controls(), first = controls[0], last = controls.at(-1);
      const active = document.activeElement;
      if (!controls.includes(active) || active === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  }

  sync() {
    if (!this.target) return;
    const app = this.app, g = app.game;
    const live = [...app.selected].map(uid => g.units[uid]).filter(u => u?.alive && u.carrierUid == null);
    if (!live.length || this.setup !== app.deploying || g.over) { this.close(); return; }
    const title = live.length === 1 ? `${live[0].id} · ${UNITS[live[0].kind].short}` : `${live.length} units selected`;
    if (this.title.textContent !== title) this.title.textContent = title;
    this.selectCarrier.hidden = !this.loadTarget?.alive;
    const flare = live.some(u => u.flares !== undefined) ? handFlareAim(g, app.side, app.selected, ...this.target).aim : null;
    const context = {
      live,
      foot: live.filter(u => !isVehicle(u.kind)),
      controlled: live.filter(supportsFireControl),
      apc: app.selectedAPC(),
      humvee: live.length === 1 && live[0].kind === 'humvee',
      canAimHE: live.some(u => u.kind === 'humvee' && u.he > 0),
      canFire: app.fireUnits().length > 0,
      canSmoke: app.smokers().length > 0,
      hasSmokeOrders: live.some(u => UNITS[u.kind].smokes || u.kind === 'mortar' || u.kind === 'humvee'),
      flare,
    };
    for (const { section, actions } of this.groups) {
      for (const action of actions) this.syncAction(action, context);
      section.hidden = actions.every(({ button }) => button.hidden);
    }
    syncAmbushRange(this.range, this.sourceRange.value);
    this.range.disabled = this.sourceRange.disabled;
    const active = document.activeElement;
    if (!this.panel.contains(active) || active.disabled || !active.getClientRects().length) this.cancel.focus({ preventScroll: true });
  }

  syncAction({ label, shortcut, family, kind, button, quick }, context) {
    const { live, foot, controlled, apc, humvee, canAimHE, canFire, canSmoke, hasSmokeOrders, flare } = context;
    const transport = TRANSPORT.includes(kind);
    let hidden = this.setup && (family === 'aim' || (family === 'order' && !transport));
    let pressed = null;
    let reason = '';
    if (!hidden && family === 'order') {
      if (kind === 'fire') {
        hidden = live.every(u => u.kind === 'apc');
        if (humvee) label = 'Fire HE';
        if (!canFire) reason = 'No HE available';
      }
      if (kind === 'smoke') {
        hidden = !hasSmokeOrders;
        if (!canSmoke) reason = 'No smoke left';
      }
      if (kind === 'load' && this.loadTarget) {
        const { game, side } = this.app;
        const rifle = this.app.selectedUnit();
        hidden = rifle?.kind !== 'rifle';
        if (!hidden) {
          label = `Load into ${this.loadTarget.id}`;
          reason = game.plan(side, this.loadTarget.id, { type: kind, squad: rifle.id }).why ?? '';
        }
      } else if (kind === 'load' && live.length === 1 && live[0].kind === 'rifle') {
        const rifle = live[0];
        const { game, side } = this.app;
        hidden = !game.units.some(u => u.side === side && u.kind === 'apc' && u.alive
          && game.plan(side, rifle.id, { type: 'load', carrier: u.id }).ok);
        label = 'Load into APC';
      } else if (transport) {
        const { game, side } = this.app;
        const passenger = apc && game.units[apc.passengerUid];
        hidden = !apc || (kind === 'load' ? !!passenger : !passenger);
        if (!hidden && !transportStopped(apc)) reason = 'Stop the APC first';
        if (!hidden && !this.setup && kind === 'unload' && !reason) {
          reason = game.plan(side, apc.id, { type: kind }).why ?? '';
        }
        if (passenger && kind === 'unload') label = `Unload ${passenger.id}`;
      }
      const spec = SPECIAL[kind];
      if (spec) {
        const teams = live.filter(u => u.kind === spec.kind);
        hidden = !teams.length;
        const plans = teams.map(u => specialPlan(this.app.game, u, kind, ...this.target));
        if (!plans.some(plan => plan.ok)) reason = plans[0]?.why ?? '';
        const supply = kind === 'breach' ? 'charges' : kind === 'flame' ? 'fuel' : null;
        if (supply) label += ` · ${teams.reduce((n, u) => n + u[supply], 0)}`;
      }
    } else if (family === 'fire' || family === 'form') {
      const units = family === 'fire' ? controlled : foot;
      const property = family === 'fire' ? 'fireMode' : 'form';
      hidden = !units.length;
      pressed = String(!hidden && units.every(u => u[property] === kind));
    } else if (!hidden && family === 'aim') {
      if (kind === 'ambush') hidden = !controlled.length;
      if (kind === 'fire') hidden = !canAimHE;
      if (kind === 'smoke') hidden = !canSmoke;
    }
    if (!hidden && kind === 'flare') {
      hidden = !flare;
      reason = flare?.why ?? '';
    }

    const title = reason || (shortcut ? `${label} (${shortcut})` : label);
    button.hidden = hidden;
    button.disabled = !!reason;
    button.title = title;
    const text = button.lastElementChild;
    if (text.firstElementChild.textContent !== label) text.firstElementChild.textContent = label;
    if (text.lastElementChild.textContent !== reason) text.lastElementChild.textContent = reason;
    if (pressed !== null && button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    if (quick) {
      quick.hidden = hidden || !!reason || (kind === 'load' && !this.loadTarget && !(live.length === 1 && live[0].kind === 'rifle'));
      quick.disabled = !!reason;
      quick.title = title;
      if (quick.getAttribute('aria-label') !== label) quick.setAttribute('aria-label', label);
      if ((transport || kind === 'flare') && quick.lastElementChild.firstElementChild.textContent !== label) {
        quick.lastElementChild.firstElementChild.textContent = label;
      }
    }
  }

  layout() {
    if (!this.target) return;
    const app = this.app;
    const safe = this.root.getBoundingClientRect();
    const bounds = {
      left: safe.left, right: safe.right,
      top: Math.max(safe.top, this.topbar.getBoundingClientRect().bottom + 8),
      bottom: Math.min(safe.bottom, this.bottom.getBoundingClientRect().top - 8),
    };
    this.panel.style.maxHeight = Math.max(96, bounds.bottom - bounds.top) + 'px';
    const { X, Y } = worldProjection(app.cam, window.innerWidth, window.innerHeight, app.viewSign);
    const units = [...app.selected].map(uid => app.game.units[uid]).filter(u => u?.alive && u.carrierUid == null);
    const first = units[0];
    const x = X(this.target[0]), y = Y(this.target[1]);
    const origin = first ? [X(first.x), Y(first.y)] : null;
    const obstacles = this.obstacles.filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect());
    const sheet = window.innerWidth <= 570;
    const { width, height } = this.panel.getBoundingClientRect();
    let pos = place(bounds, width, height, x, y, origin, obstacles, sheet, this.touchPoint);
    const heightClearOfTarget = Math.max(y - 39 - bounds.top, bounds.bottom - y - 29);
    if (pos.targetCover > 0 && heightClearOfTarget >= 150 && heightClearOfTarget < height) {
      this.panel.style.maxHeight = heightClearOfTarget + 'px';
      const fitted = this.panel.getBoundingClientRect();
      pos = place(bounds, fitted.width, fitted.height, x, y, origin, obstacles, sheet, this.touchPoint);
    }
    this.panel.style.left = (pos.left - safe.left) + 'px';
    this.panel.style.top = (pos.top - safe.top) + 'px';
  }
}
