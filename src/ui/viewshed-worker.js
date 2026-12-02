import { Terrain } from '../world/terrain.js';
import { applyViewshedPatches, viewshed } from './viewshed.js';

let terrain;
self.onmessage = ({ data }) => {
  if (data.terrain) terrain = Object.setPrototypeOf(data.terrain, Terrain.prototype);
  applyViewshedPatches(terrain, data.patches);
  terrain.smokes = data.smokes;
  const view = viewshed(terrain, ...data.args);
  self.postMessage(view, [view.data.buffer]);
};
