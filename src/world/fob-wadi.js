import { Terrain } from './terrain.js';

// With the defender's south-up view, the smaller world y is the bottom of the screen.
export function makeFobWadi(seed = 41) {
  const terrain = new Terrain(1000, 1000);
  const toc = { id: 'FOB', name: 'The TOC', x: 500, y: 210, def: [] };
  return {
    name: 'Hold the Wadi', seed, w: terrain.w, h: terrain.h, terrain,
    flags: [toc], landmarks: [{ name: toc.name, x: toc.x, y: toc.y, kind: 'flag' }],
    zones: { defend: [400, 170, 600, 280], attack: [300, 760, 700, 820] },
    spawns: { defend: { face: Math.PI / 2 }, attack: { face: -Math.PI / 2 } },
    buildings: [], trees: [], positions: [], walls: [], hedges: [], roads: [],
    allowMines: false,
  };
}
