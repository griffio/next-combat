const dots = points => points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.55"/>`).join('');
const crosshair = '<circle cx="12" cy="12" r="6"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>';
const sector = '<path d="M12 20 4 7a14 14 0 0 1 16 0l-8 13Z"/><path d="m12 14 0-5"/>';
const carrier = '<path d="M2 14v-3l3-4h8v7M2 14h11"/><circle cx="4.5" cy="16" r="2"/><circle cx="10.5" cy="16" r="2"/>';
const icons = {
  move: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  sneak: '<circle cx="17.5" cy="8" r="2"/><path d="m3 16 4-3 4 1 3-3 3 4h4m-10-1-3 3H4M3 20h18"/>',
  rush: '<path d="m4 6 6 6-6 6m9-12 6 6-6 6"/>',
  defend: '<path d="M12 3 4 6v5c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6l-8-3Z"/>',
  fire: crosshair,
  smoke: '<path d="M6 16a3 3 0 1 1 .7-5.9 4.5 4.5 0 0 1 8.4-2.1 3.5 3.5 0 0 1 4 3.1 2.5 2.5 0 0 1-.6 4.9H6Zm1 4h10"/>',
  flare: '<circle cx="12" cy="8" r="3"/><path d="M12 1v2m0 10v2M5 8H3m18 0h-2M7 3 5 1m12 2 2-2m-9 13-3 6m7-6 3 6m-5-3v5"/>',
  hold: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  ambush: sector,
  load: carrier + '<path d="M22 11h-6m3-3-3 3 3 3"/>',
  unload: carrier + '<path d="M16 11h6m-3-3 3 3-3 3"/>',
  breach: '<path d="M3 4h8l-2 5 2 3-3 4 1 4H3V4Zm12 0h6v16h-8l2-4-2-4 2-3V4Z"/>',
  clear: '<circle cx="9" cy="10" r="4"/><path d="M9 3v1m0 12v1M2 10h1m12 0h1m-3 9 3 3 6-7"/>',
  flame: '<path d="M12 21a7 7 0 0 1-7-7c0-2.5 1.4-4.2 3-5.5 0 2 1 2.8 1 2.8 1.4-2 2.4-4.9 2.2-8.3C15.2 5.5 19 9.8 19 14a7 7 0 0 1-7 7Zm0 0a3 3 0 0 0 3-3c0-1.2-1.1-2.8-3-4-1.9 1.2-3 2.8-3 4a3 3 0 0 0 3 3Z"/>',
  'fire-free': crosshair,
  'fire-ambush': sector,
  'fire-hold': '<circle cx="12" cy="12" r="7"/><path d="m7 7 10 10"/>',
  wedge: dots([[12,5],[8,11],[16,11],[4,17],[20,17]]),
  line: dots([[3,12],[7.5,12],[12,12],[16.5,12],[21,12]]),
  file: dots([[12,3],[12,7.5],[12,12],[12,16.5],[12,21]]),
  aim: '<path d="m4 5 16 6-7 2-3 7-6-15Z"/>',
};

export function orderIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('order-icon');
  if (['wedge', 'line', 'file'].includes(name)) svg.classList.add('order-icon-dots');
  svg.innerHTML = icons[name];
  return svg;
}
