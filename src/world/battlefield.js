import { clamp } from '../util.js';
import { F, Terrain } from './terrain.js';

export function stampBuildings(T, definitions) {
  return definitions.map(([x, y, w, h, rot, height, kind, name], id) => {
    let sum = 0, count = 0;
    T.stampRect(x, y, w + 4, h + 4, rot, k => { sum += T.ground[k]; count++; });
    const level = sum / Math.max(1, count);
    T.stampRect(x, y, w + 4, h + 4, rot, k => {
      T.ground[k] = level;
      T.veg[k] = 0;
      if (T.flags[k] & (F.HEDGE | F.WALL)) {
        T.flags[k] &= ~(F.HEDGE | F.WALL);
        T.obj[k] = 0;
      }
    });
    T.stampRect(x, y, w, h, rot, k => { T.obj[k] = height; T.flags[k] |= F.BUILDING; T.bld[k] = id; });
    const hp = clamp(Math.round(w * h / 36), 3, 9);
    const slots = [], ca = Math.cos(rot), sa = Math.sin(rot);
    const slot = (lx, ly, ox, oy) => [x + lx * ca - ly * sa, y + lx * sa + ly * ca, ox * ca - oy * sa, ox * sa + oy * ca];
    const inx = w / 2 - 1.3, iny = h / 2 - 1.3;
    for (let lx = -inx; lx <= inx + 0.01; lx += Math.max(2.6, (2 * inx) / Math.max(1, Math.round(2 * inx / 3)))) {
      slots.push(slot(lx, -iny, 0, -1), slot(lx, iny, 0, 1));
    }
    for (let ly = -iny + 2.6; ly <= iny - 2.59; ly += 2.6) {
      slots.push(slot(-inx, ly, -1, 0), slot(inx, ly, 1, 0));
    }
    // Small towers have side openings as well as the front and rear windows used for default placements.
    const sideSlots = kind === 'tower' && iny < 2.6 ? [slot(-inx, 0, -1, 0), slot(inx, 0, 1, 0)] : null;
    return { id, x, y, w, h, rot, height, kind, name: name || null, hp, hp0: hp, state: 0, slots, sideSlots, r: Math.hypot(w, h) / 2 };
  });
}

// A match may reshape the terrain, destroy buildings and fell trees.
const copyPoints = points => points?.map(point => [...point]);
function copyLane(lane) {
  return {
    ...lane,
    spawn: [...lane.spawn], outward: [...lane.outward],
    waypoints: copyPoints(lane.waypoints), cover: copyPoints(lane.cover),
    crossing: copyPoints(lane.crossing), approach: copyPoints(lane.approach),
    withdrawal: copyPoints(lane.withdrawal), objective: copyPoints(lane.objective),
    vehicleStage: lane.vehicleStage && [...lane.vehicleStage],
    breach: lane.breach && [...lane.breach], inside: lane.inside && [...lane.inside],
    gate: lane.gate && [...lane.gate],
  };
}

export function copyBattlefield(base) {
  const source = base.terrain;
  const terrain = new Terrain(source.w, source.h, source.cell);
  for (const key of ['ground', 'obj', 'veg', 'rubble', 'splat', 'flags', 'bld', 'position']) terrain[key].set(source[key]);
  terrain.water = source.water;
  return {
    ...base, terrain, decals: [],
    buildings: base.buildings.map(b => ({
      ...b, ...(b.parapetBlocks && { parapetBlocks: b.parapetBlocks.map(block => ({ ...block })) }),
    })),
    trees: base.trees.map(t => ({ ...t })),
    positions: base.positions.map(p => ({ ...p, slots: p.slots.map(s => [...s]) })),
    landmarks: base.landmarks.map(l => ({ ...l })),
    flags: base.flags.map(f => ({ ...f })),
    ...(base.fixedLights && { fixedLights: base.fixedLights.map(light => ({ ...light, tint: [...light.tint] })) }),
    ...(base.powerSite && { powerSite: { ...base.powerSite } }),
    ...(base.entryLanes && { entryLanes: base.entryLanes.map(copyLane) }),
    ...(base.approachSectors && { approachSectors: base.approachSectors.map(copyLane) }),
  };
}
