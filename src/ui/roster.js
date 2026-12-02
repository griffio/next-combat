// The roster: what rises above a unit's card. Who is in the unit and how each man is doing: a small portrait (his
// headgear by the kind of unit, his head down when he is under fire, a bandage when he is hit), his rank and its
// insignia, his job and weapon, what he is doing now and how hard he is being shot at; and for the unit its morale,
// its order, where it is, what it carries and how many of the enemy it has hit. A tank shows its commander, hull,
// tracks, gun and armour. rosterHtml() builds the panel's markup from the game as it stands; the HUD puts it up.
import { RULES, UNITS, W, VEHICLES, OK, DEAD, PRONE } from '../sim/data.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hashOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const S = RULES.supp;

export const RANK_NAME = { Capt: 'Captain', Lt: 'Lieutenant', Sgt: 'Sergeant', Cpl: 'Corporal', Pvt: 'Private' };
const FORM = { wedge: ['∴', 'Arrow'], line: ['⋯', 'Abreast'], file: ['⋮', 'Single file'] };
// each side's kit: coat, headgear, its shadow. Commandos wear theirs darker.
const KIT = [{ coat: '#4d7dae', hat: '#3b6690', shade: '#294a6b' }, { coat: '#b05a4c', hat: '#8f463a', shade: '#69302a' }];
const DARK = [{ coat: '#2f4b6b', hat: '#22384f', shade: '#172738' }, { coat: '#6e3830', hat: '#552a24', shade: '#3a1b17' }];
const SKIN = ['#ecc9a6', '#dcae82', '#c48f62', '#f2d6ba', '#a9754d', '#e3b790'];

// chevrons for the ranks, bars for the officers
function insignia(rank) {
  const chev = (n) => Array.from({ length: n }, (_, i) => `<path d="M2.5 ${5.2 + i * 3.3} L7 ${2.4 + i * 3.3} L11.5 ${5.2 + i * 3.3}"/>`).join('');
  const bars = (n) => Array.from({ length: n }, (_, i) => `<rect x="${n === 1 ? 5.4 : 3 + i * 4.8}" y="2.4" width="3.2" height="9.2" rx="0.7"/>`).join('');
  const officer = rank === 'Capt' || rank === 'Lt';
  return `<svg class="ro-ins ${officer ? 'bar' : 'chev'}" viewBox="0 0 14 14" aria-hidden="true">${officer ? bars(rank === 'Capt' ? 2 : 1) : chev(rank === 'Sgt' ? 3 : rank === 'Cpl' ? 2 : 1)}</svg>`;
}

// A head and shoulders, 40 by 40. hat: helmet | beret (commandos) | scrim (snipers: a helmet with leaves in its net)
// | tanker (a padded helmet and goggles). The same man always has the same face: it comes from his name.
function portrait(name, side, hat, look) {
  const kit = (hat === 'beret' ? DARK : KIT)[side] || KIT[0], h = hashOf(name), skin = SKIN[h % SKIN.length], stubble = (h >> 5) % 3 === 0;
  const dy = look === 'pin' ? 5 : look === 'supp' ? 2.5 : 0;      // head down as the fire comes in
  let top;
  if (hat === 'beret') top = `<path d="M10.2 17.6 C8.6 10.2 27.8 8 31.4 15 C32.2 16.6 30.6 18 28.6 17.8 Z" fill="${kit.hat}"/><path d="M10.6 17.4 L28.8 17.7" stroke="${kit.shade}" stroke-width="1.4"/><circle cx="14.4" cy="13.8" r="1.5" fill="#d9c27a"/>`;
  else if (hat === 'tanker') top = `<path d="M10.6 17.4 C10 7.2 30 7.2 29.4 17.4 L28.4 24 L26.4 18.2 L13.6 18.2 L11.6 24 Z" fill="#4a4034"/><path d="M12.6 11.4 H27.4 M15 8.8 H25" stroke="#2f2820" stroke-width="1.5"/><rect x="12.4" y="13.2" width="6.8" height="3.8" rx="1.7" fill="#1d2228" stroke="#8b9299" stroke-width="0.8"/><rect x="20.8" y="13.2" width="6.8" height="3.8" rx="1.7" fill="#1d2228" stroke="#8b9299" stroke-width="0.8"/>`;
  else top = `<path d="M9.4 17.2 C8.8 6.4 31.2 6.4 30.6 17.2 L32 18.6 L8 18.6 Z" fill="${kit.hat}"/><path d="M11.4 11.8 C15 7.4 25 7.4 28.6 11.8" fill="none" stroke="${kit.shade}" stroke-width="1" opacity="0.7"/>`
    + (hat === 'scrim' ? [[12.5, 11], [17, 8.6], [22.4, 9], [27, 11.6], [19.6, 12.6], [14.6, 14.8], [25, 15]].map(([x, y], i) => `<ellipse cx="${x}" cy="${y}" rx="2.3" ry="1.1" transform="rotate(${(i * 47) % 180} ${x} ${y})" fill="${i % 2 ? '#6f8f4a' : '#4f6f36'}"/>`).join('') : '');
  // eyes: open; screwed shut under fire; one under the dressing when he is hit; none on the dead
  const eyes = look === 'dead' ? '' : look === 'pin' || look === 'supp' ? `<path d="M15.6 22.2 H18.2 M21.8 22.2 H24.4" stroke="#2a2118" stroke-width="1" stroke-linecap="round"/>`
    : `${look === 'down' ? '' : '<circle cx="23.1" cy="22" r="0.95" fill="#2a2118"/>'}<circle cx="16.9" cy="22" r="0.95" fill="#2a2118"/>`;
  const mouth = look === 'dead' ? '' : `<path d="${look === 'pin' ? 'M18 26.9 H22' : look === 'fire' ? 'M18.2 26.6 Q20 27.6 21.8 26.6' : 'M18.2 26.8 Q20 27.3 21.8 26.8'}" fill="none" stroke="#7a4a3a" stroke-width="0.8" stroke-linecap="round"/>`;
  const face = `<rect x="16.6" y="25" width="6.8" height="6" fill="${skin}"/><ellipse cx="20" cy="21.6" rx="7" ry="7.6" fill="${skin}"/>`
    + (stubble ? `<path d="M13.6 24.6 C15.6 30.2 24.4 30.2 26.4 24.6 C24 27.6 16 27.6 13.6 24.6 Z" fill="#000" opacity="0.15"/>` : '')
    + eyes + mouth
    + `<path d="M13.2 19.6 Q20 33 26.8 19.6" fill="none" stroke="${kit.shade}" stroke-width="0.9" opacity="${hat === 'beret' ? 0 : 0.75}"/>`;
  const extra = look === 'down' ? `<path d="M12.8 21 L27.4 18.4 L27.8 21.6 L13.2 24.2 Z" fill="#efe9da"/><circle cx="24" cy="20.6" r="1.4" fill="#c2463a"/>`      // a field dressing
    : look === 'pin' || look === 'supp' ? `<path d="M3 ${8 - dy * 0.4} L15 ${5.4 - dy * 0.4} M24 ${4.6 - dy * 0.4} L38 ${1.8 - dy * 0.4}${look === 'pin' ? ` M6 ${12.6 - dy * 0.4} L19 ${10 - dy * 0.4}` : ''}" stroke="#f1c56a" stroke-width="1.1" stroke-linecap="round" opacity="0.9"/>`      // rounds going over
    : look === 'fire' ? `<path d="M33.5 27 L35 30.4 L38.6 31 L35.6 33 L36 36.6 L33.5 34.4 L31 36.6 L31.4 33 L28.4 31 L32 30.4 Z" fill="#ffd27a"/>` : '';      // his muzzle flash
  return `<svg class="ro-face" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="6" fill="rgba(233,230,214,0.07)"/>`
    + `<g transform="translate(0 ${dy})"><path d="M4 41 C5 30.6 12.6 28.4 20 28.4 C27.4 28.4 35 30.6 36 41 Z" fill="${kit.coat}"/><path d="M15.4 29 L20 33.6 L24.6 29" fill="none" stroke="${kit.shade}" stroke-width="1.3"/>${face}${top}</g>${extra}</svg>`;
}

// the weapon, drawn small: rifle, machine gun (box and bipod), sniper rifle (scope), launcher (a tube), mortar
const GUN = {
  rifle: 'M2 7.4 L7 4.8 H19 M19 4.8 H27 M11.4 4.8 L10.4 8.8 M15 4.8 L14.6 7.4',
  lmg: 'M2 7.4 L7 4.8 H19 M19 4.8 H28.5 M11.4 4.8 L10.4 8.8 M13.4 4.8 V8 H17.6 V4.8 M23.6 4.8 L21.6 9.2 M23.6 4.8 L25.6 9.2',
  sniper: 'M2 7.4 L7 4.8 H18 M18 4.8 H29.4 M11.4 4.8 L10.4 8.8 M10 2.2 H17.4 M11.6 2.2 V4.8 M15.8 2.2 V4.8',
  rocket: 'M3.4 5 H25 M25 2.4 L28.8 5 L25 7.6 M1.4 3.4 V6.6 M12 5.4 L11 9.2 M16.4 5.4 V8.4',
  mortar: 'M9 8.8 L20.4 1.6 M4.6 9.2 H13 M17 3.8 L15 9.2 M17 3.8 L22.4 9.2',
};
const gun = (w) => `<svg class="ro-gun${w === 'rocket' ? ' fat' : ''}" viewBox="0 0 30 10" aria-hidden="true"><path d="${GUN[w === 'hmg' ? 'lmg' : w] || GUN.rifle}"/></svg>`;

const JOB = {
  rifle: (i) => i === 0 ? 'Squad leader' : i === 1 ? 'Second in command' : 'Rifleman',
  commando: (i) => i === 0 ? 'Team leader' : 'Machine gunner',
  sniper: (i) => i === 0 ? 'Sniper' : 'Second sniper',
  rocket: (i, w) => w === 'rocket' ? 'Launcher' : 'Loader',
  mortar: (i) => i === 0 ? 'Mortar No. 1' : 'Mortar No. 2',
  mg: (i, w) => w === 'hmg' ? 'Gunner' : 'Assistant gunner',
};
const HAT = { rifle: 'helmet', rocket: 'helmet', mortar: 'helmet', commando: 'beret', sniper: 'scrim', tank: 'tanker' };

// how a man is, and what he is doing: [class, words]
function condition(g, u, m) {
  if (m.state === DEAD) return ['dead', 'Killed'];
  if (m.state !== OK) return ['down', 'Wounded'];
  if (u.carrierUid != null) return ['fit', 'Embarked'];
  if (u.state === 'broken') return ['pin', 'Running'];
  if (m.supp >= S.pinned) return ['pin', 'Pinned down'];
  if (g.t - m.firedT < 1.5) return ['fire', 'Firing'];
  if (m.supp >= S.suppressed) return ['supp', 'Under fire'];
  if (m.moving) return ['fit', u.low ? 'Crawling' : u.order.type === 'rush' && u.path ? 'Running' : 'Moving'];
  if (m.inB) return ['fit', 'At a window'];
  return ['fit', m.stance === PRONE ? 'Lying up' : 'Ready'];
}

const meter = (cls, pct, label) => `<div class="ro-meter ${cls}" title="${esc(label)}"><i style="width:${Math.max(0, Math.min(100, pct)).toFixed(0)}%"></i></div>`;
const chip = (text, cls = '') => `<span class="ro-chip ${cls}">${esc(text)}</span>`;

// where a unit is, in words
function place(g, u) {
  if (u.carrierUid != null) return `Aboard ${g.units[u.carrierUid].id}`;
  if (u.bld >= 0) { const b = g.buildings[u.bld]; return `In ${b && b.name ? 'the ' + b.name : 'a building'} at ${g.nearestLandmark(u.x, u.y).name}`; }
  const n = g.nearestLandmark(u.x, u.y);
  return n.d < 15 ? `At ${n.name}` : `${n.d} m from ${n.name}`;
}

// order: what the unit is doing, as its card says it
export function rosterHtml(g, u, order) {
  const spec = UNITS[u.kind], side = u.side, vehicle = VEHICLES[u.kind];
  const title = `<div class="ro-title"><b>${esc(u.label)}</b>${chip(u.id, 'id')}<span class="ro-kind">${esc(spec.name)}</span>${vehicle || u.carrierUid != null ? '' : `<span class="ro-form" title="Formation">${FORM[u.form][0]} ${FORM[u.form][1]}</span>`}</div>`;
  if (vehicle) {
    const hp = Math.round(100 * u.hp / vehicle.hp), look = !u.alive ? 'dead' : g.t < u.shockT ? 'supp' : g.t - u.firedT < 1.5 ? 'fire' : 'fit';
    const passenger = g.units[u.passengerUid], runningGear = u.kind === 'tank' ? 'Tracks' : 'Wheels';
    const mount = u.kind === 'tank' ? `Tank commander · ${W.cannon.name} and ${W.coax.name}` : u.kind === 'humvee' ? W.mk19.name : 'Transport crew';
    const status = u.kind === 'tank' ? 'Gun: ' + (!u.alive ? 'Knocked out' : u.cdMain > 0.2 ? `Loading, ${u.cdMain.toFixed(0)} s` : 'Loaded')
      : u.kind === 'humvee' ? `HE ${u.he} · Smoke ${u.smk}` : passenger ? `${passenger.id} · ${passenger.fit} aboard` : 'Empty · one rifle squad';
    return `<div class="ro-head s${side}">${title}<div class="ro-line">${esc(u.alive ? place(g, u) : 'Destroyed')} · <em>${esc(order)}</em></div>`
      + `<div class="ro-bars"><span>Hull</span>${meter(hp < 35 ? 'bad' : hp < 65 ? 'warn' : 'good', hp, 'Hull')}<b>${hp}%</b></div>`
      + `<div class="ro-chips">${chip(runningGear + (u.immob ? ': immobilised' : ': sound'), u.immob ? 'bad' : '')}${chip(status)}${u.kills ? chip(`Enemy hit: ${u.kills}`, 'tally') : ''}</div></div>`
      + `<div class="ro-men"><div class="ro-man ${look}">${portrait(u.cmdr, side, 'tanker', look)}<div class="ro-who"><div class="ro-name">${insignia(spec.ranks[0])}<b>${esc(u.cmdr.split(' ')[0])}</b> ${esc(u.cmdr.split(' ').slice(1).join(' '))}</div><div class="ro-job">${esc(mount)}</div></div>`
      + `<div class="ro-cond"><span>${!u.alive ? 'Lost' : look === 'supp' ? 'Shaken by a hit' : look === 'fire' ? 'Firing' : Math.abs(u.speed) > 0.3 ? 'Moving' : 'Ready'}</span></div></div>`
      + `<div class="ro-armour"><span>Armour</span><b>${vehicle.armor[0]}</b> front <b>${vehicle.armor[1]}</b> side <b>${vehicle.armor[2]}</b> rear, mm.${u.kind === 'tank' ? ' Rockets beat the side and rear.' : ''}</div></div>`;
  }
  const fit = u.men.filter(m => m.state === OK).length, dead = u.men.filter(m => m.state === DEAD).length, down = u.men.length - fit - dead;
  const mor = Math.round(u.morale), ms = u.mission;
  const kit = [UNITS[u.kind].frags ? `Frag ${u.frags}` : '', UNITS[u.kind].frags ? `Smoke ${u.smokes}` : '', u.kind === 'rocket' ? `Rockets ${u.rockets}` : '', u.kind === 'mortar' ? `HE ${u.he}` : '', u.kind === 'mortar' ? `Smoke ${u.smk}` : ''].filter(Boolean);
  const head = `<div class="ro-head s${side}">${title}`
    + `<div class="ro-line">${esc(u.alive ? place(g, u) : 'Lost')} · <em>${esc(order)}</em>${ms ? ` · ${ms.left} round${ms.left === 1 ? '' : 's'} to go` : ''}</div>`
    + `<div class="ro-bars"><span>Morale</span>${meter(mor < 35 ? 'bad' : mor < 60 ? 'warn' : 'good', u.alive ? mor : 0, 'Morale')}<b class="st-${u.alive ? u.state : 'broken'}">${u.alive ? esc(u.state) : 'lost'}</b></div>`
    + `<div class="ro-chips">${chip(`${fit} of ${u.men.length} fit`, fit === u.men.length ? '' : 'warn')}${down ? chip(`${down} wounded`, 'warn') : ''}${dead ? chip(`${dead} killed`, 'bad') : ''}${kit.map(k => chip(k)).join('')}${u.kills ? chip(`Enemy hit: ${u.kills}`, 'tally') : ''}</div></div>`;
  const men = u.men.map((m, i) => {
    const [cls, words] = condition(g, u, m), w = m.state === OK ? m.w : m.w0 || m.w;      // a man who has fallen is shown with what he carried
    return `<div class="ro-man ${cls}">${portrait(m.first + ' ' + m.last, side, HAT[u.kind], cls)}`
      + `<div class="ro-who"><div class="ro-name">${insignia(m.rank)}<b title="${RANK_NAME[m.rank] || ''}">${esc(m.rank)}</b> ${esc(m.first)} ${esc(m.last)}</div><div class="ro-job">${gun(w)}${esc(JOB[u.kind](i, w))} · ${esc(W[w].name)}</div></div>`
      + `<div class="ro-cond"><span>${words}</span>${m.state === OK ? meter('fire', m.supp, 'How hard he is being shot at') : ''}</div></div>`;
  }).join('');
  return head + `<div class="ro-men">${men}</div>`;
}
