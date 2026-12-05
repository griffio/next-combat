import { mapCoordinate } from './camera.js';
import { bakeMapTerrain } from './minimap.js';
import { makeScenarioMap } from '../sim/scenarios.js';

const SIDE = ['#6fb1e6', '#e8705a'];
const AMBER = '#e6b455';
const located = moment => Number.isFinite(moment.x) && Number.isFinite(moment.y);
const clock = seconds => {
  const t = Math.round(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function draw(canvas, terrain, map, sign, moments, current, side) {
  const ctx = canvas.getContext('2d'), size = canvas.width;
  const X = x => mapCoordinate(x, map.w, size, sign), Y = y => mapCoordinate(y, map.h, size, sign);
  const moment = moments[current];
  ctx.save();
  if (sign === -1) { ctx.translate(size, size); ctx.rotate(Math.PI); }
  ctx.drawImage(terrain, 0, 0, size, size);
  ctx.restore();
  ctx.fillStyle = 'rgba(16,19,12,.28)'; ctx.fillRect(0, 0, size, size);

  for (const flag of moment.flags) {
    const x = X(flag.x), y = Y(flag.y);
    ctx.fillStyle = SIDE[flag.owner] ?? '#e9e6d6';
    ctx.strokeStyle = '#14170f'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 8, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 8, y); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.font = '600 15px system-ui'; ctx.textAlign = 'center';
    ctx.strokeStyle = '#14170f'; ctx.lineWidth = 4;
    ctx.strokeText(flag.name, x, y - 13);
    ctx.fillStyle = '#fff4df'; ctx.fillText(flag.name, x, y - 13);
  }

  for (const unit of moment.sides[side].units) {
    const x = X(unit.x), y = Y(unit.y);
    ctx.fillStyle = SIDE[side];
    ctx.strokeStyle = '#14170f'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(x - 4, y - 4, 8, 8); ctx.fill(); ctx.stroke();
  }
  for (const contact of moment.sides[side].contacts) {
    ctx.beginPath(); ctx.arc(X(contact.x), Y(contact.y), 5, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    if (contact.age === 0) {
      ctx.fillStyle = SIDE[1 - side]; ctx.strokeStyle = '#14170f';
      ctx.fill(); ctx.stroke();
    } else {
      ctx.strokeStyle = SIDE[1 - side]; ctx.stroke();
    }
  }
  ctx.strokeStyle = AMBER;
  ctx.globalAlpha = .6;
  ctx.lineWidth = 2;
  for (const other of moments) {
    if (other === moment || !located(other)) continue;
    ctx.beginPath(); ctx.arc(X(other.x), Y(other.y), 11, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (located(moment)) {
    ctx.beginPath(); ctx.arc(X(moment.x), Y(moment.y), 17, 0, Math.PI * 2);
    ctx.strokeStyle = AMBER; ctx.lineWidth = 3; ctx.stroke();
  }
  ctx.fillStyle = '#14170f'; ctx.fillRect(8, 8, 42, 26);
  ctx.fillStyle = '#fff4df'; ctx.textAlign = 'left'; ctx.font = '700 16px system-ui';
  ctx.fillText(sign === -1 ? 'S ↑' : 'N ↑', 15, 27);
}

export function showBattleReview(root, game, review, side, sign) {
  const moments = review?.turningPoints() ?? [];
  root.classList.toggle('hidden', !moments.length);
  if (!moments.length) return;

  const canvas = root.querySelector('canvas');
  const map = { w: game.map.w, h: game.map.h };
  const names = game.sides.map(({ name }) => name);
  const terrain = document.createElement('canvas');
  const battlefield = makeScenarioMap(game.scenario, game.map.seed);
  bakeMapTerrain(battlefield.terrain, terrain, null, battlefield.urban, battlefield.scenery?.wadi);
  const list = root.querySelector('#db-moments');
  const viewpoints = [...root.querySelectorAll('[data-perspective]')];
  const radio = root.querySelector('#db-radio');
  const caption = root.querySelector('#db-map-caption');
  let current = moments.findLastIndex(m => m.type === 'flag' || m.type === 'churchhold' ||
    m.type === 'wadi-overrun' || m.type === 'wadi-recapture');
  if (current < 0) current = 0;
  let perspective = side;

  const buttons = moments.map(({ t, text }, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    const time = document.createElement('time');
    time.textContent = clock(t);
    const description = document.createElement('span');
    description.textContent = text;
    button.append(time, description);
    button.onclick = () => { current = index; update(); };
    return button;
  });
  list.replaceChildren(...buttons);
  for (const button of viewpoints) button.onclick = () => {
    perspective = button.dataset.perspective === 'player' ? side : 1 - side;
    update();
  };
  canvas.onclick = event => {
    const box = canvas.getBoundingClientRect();
    const size = canvas.width;
    const x = (event.clientX - box.left) * size / box.width, y = (event.clientY - box.top) * size / box.height;
    const nearby = moments.map((moment, index) => ({
      index, distance: located(moment) ? Math.hypot(x - mapCoordinate(moment.x, map.w, size, sign), y - mapCoordinate(moment.y, map.h, size, sign)) : Infinity,
    })).filter(mark => mark.distance < 22 * size / box.width).sort((a, b) => a.distance - b.distance);
    if (!nearby.length) return;
    const closest = nearby.filter(mark => Math.abs(mark.distance - nearby[0].distance) < 1);
    const active = closest.findIndex(mark => mark.index === current);
    current = closest[(active + 1) % closest.length].index;
    update();
  };

  function update() {
    const moment = moments[current], { units, contacts } = moment.sides[perspective];
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(current === index)));
    viewpoints.forEach(button => button.setAttribute('aria-pressed', String(perspective === (button.dataset.perspective === 'player' ? side : 1 - side))));
    draw(canvas, terrain, map, sign, moments, current, perspective);
    const visible = contacts.filter(c => c.age === 0).length;
    caption.textContent = `${clock(moment.t)} · ${names[perspective]} view · ${units.length} friendly units · ${visible} visible · ${contacts.length - visible} last seen`;
    const intercept = review.interceptAt(moment.t);
    radio.classList.toggle('hidden', !intercept);
    if (intercept) {
      radio.querySelector('blockquote').textContent = `“${intercept.text}”`;
      radio.querySelector('h3').textContent = `Intercept heard at ${clock(intercept.heardAt)}`;
      radio.querySelector('p').textContent = `Red’s plan at ${clock(intercept.plan.t)}. ${intercept.plan.intent}`;
      const orders = intercept.plan.results.map(order => {
        const item = document.createElement('li');
        item.textContent = [order.unit, order.order, order.at, order.ok ? '' : `(refused: ${order.why})`].filter(Boolean).join(' ');
        return item;
      });
      radio.querySelector('ul').replaceChildren(...orders);
    }
  }
  update();
}
