import { makeCrossroads } from '../world/crossroads.js';
import { makeRelayRidge } from '../world/relay-ridge.js';
import { makeMillCrossing } from '../world/mill-crossing.js';
import { makeMarketWard } from '../world/market-ward.js';
import { makeFobWadi } from '../world/fob-wadi.js';
import { WADI_LIGHT, WADI_MARINES, WADI_OBJECTIVE, WADI_POWER, WADI_WAVES } from './data.js';

export const SCENARIOS = new Map([
  ['farm', {
    seed: 17, sky: 'midday', matchTime: 300, objective: 'farm',
    camera: { x: 221, y: 510, width: 240, height: 400 },
    forces: [{ rifle: 2, commando: 1 }, { rifle: 1 }],
    attack: { inf: [[168, 542], [184, 568], [163, 566]] },
    defend: { inf: [[238, 404]] },
    briefing: 'Take the Farm. Your teams start near the West Wood and behind the south hedge. Select a team, tap its destination, then choose an order. Press Play when ready.',
  }],
  ['farm-specialists', {
    seed: 17, sky: 'midday', matchTime: 300, objective: 'farm',
    camera: { x: 222, y: 453, width: 290, height: 300 },
    forces: [{ rifle: 2, engineer: 1, flamethrower: 1 }, { rifle: 1, rocket: 1 }],
    attack: { inf: [[215, 567], [186, 486]], engineer: [[192, 438]], flamethrower: [[184, 458]] },
    defend: { inf: [[230, 442]], rocket: [[274, 428]] },
    minePlan: [['ap', 193, 463]],
    briefing: 'Your rifle squads start behind the hedges. Breach the west wall and bring a squad up to the gap. Use Flame burst on the Gate Shed, then send the squad into the yard.',
  }],
  ['church', {
    seed: 29, sky: 'midday', matchTime: 480, holdTime: 180,
    camera: { x: 510, y: 487, width: 710, height: 440 },
    forces: [{ rifle: 4, commando: 1 }, { rifle: 3, sniper: 2 }],
    attack: { inf: [[428, 568], [550, 648], [372, 587], [729, 568], [466, 553]] },
    defend: { inf: [[548, 446], [525, 321], [657, 405]], sniper: [[238, 404], [780, 394]] },
    briefing: 'Take the Church within eight minutes. The first capture starts a three-minute countdown. Take the Farm and Orchard Hill first to cut off their defenders.',
  }],
  ['relay-ridge', {
    seed: 37, sky: 'afternoon', matchTime: 720, objective: 'control', makeMap: makeRelayRidge,
    camera: { x: 505, y: 622, width: 760, height: 425 },
    forces: [{ rifle: 4, commando: 1 }, { rifle: 4, commando: 1 }],
    guide: ['CONTEST THE RIDGE', 'Stage in a draw and use Ambush at its exit. Hold more crossings than Red when the twelve-minute clock ends.'],
    briefing: 'Quarry Cut, Relay Hut and East Saddle start neutral. Stay below the crest to stage an ambush or switch routes. Control more crossings than Red when the twelve-minute clock ends.',
  }],
  ['mill-crossing', {
    seed: 52, sky: 'overcast', matchTime: 720, objective: 'control', makeMap: makeMillCrossing,
    camera: { x: 374, y: 514, width: 720, height: 760 },
    forces: [{ rifle: 4, commando: 1, apc: 1 }, { rifle: 4, commando: 1, apc: 1 }],
    guide: ['CONTROL THE CROSSINGS', 'The APC can cross at Mill Bridge. Infantry can also use Gravel Ford and Rail Footbridge. Hold more crossings than Red at the deadline.'],
    briefing: 'The three crossings start neutral. Stage behind the Old Mill or follow the bank to a crossing. Infantry captures the flags. Hold more crossings than Red when the twelve-minute clock ends.',
  }],
  ['market-ward', {
    seed: 73, sky: 'afternoon', matchTime: 720, objective: 'control', makeMap: makeMarketWard,
    camera: { x: 411, y: 626, width: 760, height: 680 },
    forces: [{ rifle: 4, commando: 1, apc: 1 }, { rifle: 4, commando: 1, apc: 1 }],
    guide: ['TAKE THE PASSAGES', 'Stage a squad in an alley before using Ambush at the corner. The tram street is the wide approach. Hold more passages than Red at the deadline.'],
    briefing: 'Tram Gate, Market Court, and Laundry Yard start neutral. Use the sidings and back alleys to stage out of sight. Hold more passages than Red when the twelve-minute clock ends.',
  }],
  ['fob-wadi', {
    seed: 41, sky: 'dawn', objective: 'hold', makeMap: makeFobWadi, lighting: WADI_LIGHT,
    commanderTier: 'recruit',
    waves: WADI_WAVES, matchTime: WADI_WAVES.firstLight, wadiObjective: WADI_OBJECTIVE, wadiPower: WADI_POWER,
    blueRole: 'defend', manualDeployment: true, sideNames: ['US Marines', 'Insurgents'],
    camera: { x: 514, y: 549, width: 420, height: 400 },
    deploymentCamera: { x: 500, y: 500, width: 280, height: 345 },
    forces: [WADI_MARINES.force, {}], marineForce: WADI_MARINES,
    deploymentBriefing: 'Hold the command post until dawn. Drag teams onto wall walks or into watchtowers and nests. You can also select a team and tap a post.',
    briefing: 'Hold the command post until dawn. When you hear movement, fire a flare beyond the wire.',
  }],
]);

export function makeScenarioMap(scenario, seed) {
  return (SCENARIOS.get(scenario)?.makeMap ?? makeCrossroads)(seed);
}
