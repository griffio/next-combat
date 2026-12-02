import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { battleLOS, distanceToHull } from '../src/sim/vehicle-cover.js';
import { Terrain } from '../src/world/terrain.js';
import { RULES, STAND, TANK } from '../src/sim/data.js';
import { stepCombat, tankCoax } from '../src/sim/combat.js';
import { sightLine } from '../src/ui/viewshed.js';

const g = new Game({ forces: [{ rifle: 1, tank: 1 }, { rifle: 1, tank: 1 }] });
g.T = new Terrain(1000, 1000, 2);
const tank = g.unit(0, 'T1'), attackerTank = g.unit(1, 'T1');
Object.assign(tank, { x: 500, y: 500, dir: 0 });
Object.assign(attackerTank, { x: 410, y: 500, dir: 0, tdir: 0 });

assert.equal(distanceToHull(tank, 504, 500), 0, 'the nose is within the enlarged hull');
assert.ok(distanceToHull(tank, 500, 503) > 0);
const line = (x, y, eye = 1.55) => battleLOS(g, 420, y, eye, x, y, 0, 1.75);
assert.equal(line(512, 500).frac, 0, 'level rifle fire cannot pass through the tank');
assert.ok(Math.abs(line(512, 500).blockD - (80 - TANK.hullLength / 2)) < 1e-9);
assert.equal(line(512, 503).frac, 1, 'a rifle with a clear angle around the hull can fire past it');
assert.ok(line(512, 500, 16).frac > 0.5, 'a raised firing line can expose part of the target');
assert.equal(line(512, 500, 30).frac, 1, 'a high enough shooter can see over the hull');
tank.dir = Math.PI / 2;
assert.equal(line(512, 503).frac, 0, 'turning broadside changes which targets are screened');
tank.dir = 0;
tank.y = 515;
assert.equal(line(512, 500).frac, 1, 'moving the tank removes its screen immediately');
tank.y = 500;
assert.equal(sightLine(g.T, 420, 500, 1.55, 512, 500, 1.2, 1.75, [tank]).tankCover, true);
assert.equal(sightLine(g.T, 420, 500, 1.55, 512, 500).frac, 1, 'an unreported tank is not shown by the sight ruler');
assert.equal(battleLOS(g, 420, 500, 1.55, 500, 500, 0, TANK.height, 1.2, 1.2, null, tank).frac, 1, 'the tank remains a valid target');
assert.ok(battleLOS(g, 500, 500, 2.1, 512, 500, 0, 1.75, 1.2, 1.2, tank).frac > 0.9, 'the tank can fire out over its own hull');

const eyes = [{ x: 420, y: 500, z: 1.55, R: 400, q: 1, ig: 1.2 }];
assert.equal(g.spotChance(eyes, 512, 500, 0, 1.75, 1, 1.2, false), 0);
assert.ok(g.spotChance(eyes, 493, 500, 0, 1.75, 1, 1.2, false) > 0, 'infantry ahead of the tank is exposed');

const shooter = g.unit(1, 'R1').men[0], infantry = g.unit(0, 'R1').men[0];
shooter.unit.fireMode = 'free';
Object.assign(infantry, { x: 507, y: 500, visT: 1, inB: false, stance: STAND });
Object.assign(shooter, { x: 420, y: 500, target: infantry, cd: 0, aimT: 0, pickT: 1, inB: false });
g.men = [shooter]; // isolate this firing decision
stepCombat(g, RULES.dt, true);
assert.equal(g.events.filter(e => e.type === 'shot').length, 0, 'an already spotted team is still screened');
assert.equal(tankCoax(g, attackerTank, infantry, 97), false, 'the coaxial gun checks the same cover');
shooter.unit.order = { type: 'fire', fx: infantry.x, fy: infantry.y };
shooter.cd = 0;
shooter.pickT = 1;
g.men.push(infantry);
infantry.unit.fireMode = 'hold';
g.rng.gauss = () => 0;
stepCombat(g, RULES.dt, true);
assert.equal(infantry.supp, 0, 'area fire cannot suppress a soldier through the hull');
tank.y = 510;
shooter.cd = 0;
stepCombat(g, RULES.dt, true);
assert.ok(infantry.supp > 0, 'the same order suppresses the exposed infantry after the tank moves');
console.log('Vehicle cover: hull shape, flanks, height, moving cover, spotting, direct fire and area fire passed.');
