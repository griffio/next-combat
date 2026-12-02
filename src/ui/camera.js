// A half-turn changes the view, never the simulation's world coordinates.
export const viewSignForRole = role => role === 'defend' ? -1 : 1;
export function screenToWorld(cam, width, height, x, y, sign = 1) {
  return [cam.x + sign * (x - width / 2) / cam.zoom, cam.y + sign * (y - height / 2) / cam.zoom];
}
export function worldProjection(cam, width, height, sign = 1) {
  return {
    X: x => width / 2 + sign * (x - cam.x) * cam.zoom,
    Y: y => height / 2 + sign * (y - cam.y) * cam.zoom,
  };
}
// Used by wheel zoom and pinch: hold a world point under the same screen point.
export function anchorCamera(cam, width, height, sx, sy, wx, wy, sign = 1) {
  const [x, y] = screenToWorld(cam, width, height, sx, sy, sign);
  cam.x += wx - x; cam.y += wy - y;
}
export function frameContact(cam, width, height, unit) {
  const order = unit.order;
  const target = order.type === 'fire' && order.fx !== null ? [order.fx, order.fy] : unit.path?.at(-1);
  if (!target) return { x: unit.x, y: unit.y, zoom: cam.zoom };
  const [x, y] = target;
  // Leave space around the unit and its destination for the HUD and map labels.
  const zoom = Math.min(cam.zoom, width * 0.72 / (Math.abs(x - unit.x) + 20), height * 0.48 / (Math.abs(y - unit.y) + 20));
  return { x: (unit.x + x) / 2, y: (unit.y + y) / 2, zoom };
}
export function mapCoordinate(value, extent, pixels, sign = 1) {
  return (sign === -1 ? extent - value : value) * pixels / extent;
}
export function mapWorldCoordinate(value, pixels, extent, sign = 1) {
  const t = Math.max(0, Math.min(1, value / pixels));
  return (sign === -1 ? 1 - t : t) * extent;
}
