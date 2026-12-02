// Visual effects: sim events turned into particles (muzzle flashes, tracers, explosions, smoke, dust, debris),
// short-lived lights, ground decals and camera shake.
import { K, DK } from '../kinds.js';

// Fire is colour-coded by side so it reads at a glance: Blue pale cyan-white, Red orange-red, with matching
// tints on the muzzle flash and the light it throws.
const SIDE_FX = [
  { tracer: [0.62, 0.93, 1.0], flash: [0.82, 0.95, 1.0], light: [0.78, 0.92, 1.0] },
  { tracer: [1.0, 0.27, 0.06], flash: [1.0, 0.52, 0.14], light: [1.0, 0.62, 0.32] },
];
const MAXP = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 3000 : 6000;
const SHADOW_DIR = [0.83, 1.0];      // where a thing in the air throws its shadow, per metre of height

export class FX {
  constructor(renderer) {
    this.r = renderer;
    this.p = [];             // particles
    this.jets = [];
    this.flashLights = [];
    this.shake = 0;          // camera shake asked for by events since the last frame: device px
    this.rnd = Math.random;
    this.sym = () => this.rnd() - 0.5;
  }
  clear() { this.p.length = 0; this.jets.length = 0; this.flashLights.length = 0; this.shake = 0; }
  add(o) { if (this.p.length < MAXP) this.p.push(o); }
  // kind, x, y, vx, vy, life, size, grow, colour [r, g, b, a], additive, rotation, delay before it appears,
  // drag (per second; 0 for smoke carried on the wind)
  P(kind, x, y, vx, vy, life, size, grow, c, add, rot = 0, delay = 0, drag = 1.5) {
    this.add({ kind, x, y, vx, vy, life, t: -delay, size, grow, c, add, rot, drag, seed: this.rnd() });
  }
  light(x, y, r, i, c, life) { if (this.flashLights.length < 32) this.flashLights.push({ x, y, r, i, c, life, t: 0 }); }
  // chunks thrown up and out: they fly, tumble, land and lie a while
  debris(x, y, n, speed, size, c) {
    const { rnd, sym } = this;
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.283, s = speed * (0.3 + rnd());
      this.add({ kind: K.DEBRIS, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 2.2 + rnd() * 2.5, t: 0, size: size * (0.5 + rnd()), grow: 0,
        c: [c[0] * (0.8 + rnd() * 0.4), c[1] * (0.8 + rnd() * 0.4), c[2] * (0.8 + rnd() * 0.4), 1], add: false, rot: rnd() * 6.283, spin: sym() * 14, air: 0.35 + rnd() * 0.5, hgt: 1.5 + rnd() * 3, seed: rnd() });
    }
  }
  // shake by the size of a blast and how far it is from the middle of the view; cam: {x, y, zoom}, vw: view width (m)
  jolt(x, y, px, cam, vw) {
    if (!cam) return;
    const d = Math.hypot(x - cam.x, y - cam.y);
    const k = Math.max(0, 1 - d / (vw * 0.6 + 90)) * Math.min(1, Math.max(0.3, cam.zoom / 4));
    this.shake = Math.max(this.shake, px * k);
  }

  // one sim event. g: the game (terrain and buildings are read to place decals); cam, vw: for the shake
  handle(e, g, cam, vw) {
    const { rnd, sym } = this;
    switch (e.type) {
      case 'flame': {
        const dx = e.tx - e.x, dy = e.ty - e.y, distance = Math.hypot(dx, dy);
        const travel = 0.15 + distance * 0.004;
        if (distance > 0.25) this.jets.push({ x: e.x, y: e.y, dx, dy, distance, travel, duration: 1.22, t: 0, seed: rnd() });
        for (let i = 0; i < 38; i++) {
          const scatter = rnd() * Math.PI * 2, speed = 1 + rnd() * 7;
          const delay = travel + i / 38 * 1.12;
          const vx = Math.cos(scatter) * speed, vy = Math.sin(scatter) * speed;
          this.P(K.FIRE, e.tx + sym() * 1.5, e.ty + sym() * 1.5, vx * 0.68, vy * 0.68,
            0.36 + rnd() * 0.44, 0.48 + rnd() * 0.52, 1.4, [1, 0.66, 0.22, 0.92], true, 0, delay, 3);
          if (i % 2 === 0) this.P(K.SPARK, e.tx, e.ty, vx * 1.65, vy * 1.65,
            0.34 + rnd() * 0.38, 0.14 + rnd() * 0.13, 0, [1, 0.52 + rnd() * 0.34, 0.12, 1], true, 0, delay, 2);
          if (i % 3 === 0) this.P(K.SMOKE, e.tx + sym() * 2, e.ty + sym() * 2, 1.8 + vx * 0.22, -1.1 + vy * 0.22,
            2.2 + rnd() * 2, 0.9, 1.35, [0.105, 0.081, 0.07, 0.52], false, 0, delay, 0.3);
        }
        if (!e.building) this.r.addDecal(DK.SCORCH, e.tx, e.ty, 3.3, 2.4, Math.atan2(dy, dx), rnd(), 0.78);
        this.light(e.x, e.y, 13, 0.85, [1, 0.65, 0.25], 1.2);
        this.light(e.tx, e.ty, 25, 1.25, [1, 0.44, 0.11], 1.75);
        break;
      }
      case 'breach':
        this.debris(e.x, e.y, 12, 7, 0.45, [0.62, 0.51, 0.37]);
        for (let i = 0; i < 8; i++) this.P(K.DUST, e.x + sym() * 2, e.y + sym() * 2, sym() * 3, sym() * 3,
          1.4 + rnd(), 1.1, 2.1, [0.66, 0.58, 0.44, 0.61], false);
        break;
      case 'shot': {
        const dx = e.tx - e.x, dy = e.ty - e.y, d = Math.hypot(dx, dy) || 1, rot = Math.atan2(dy, dx), ux = dx / d, uy = dy / d;
        const sf = SIDE_FX[e.side] || SIDE_FX[0];
        const sniper = e.w === 'sniper rifle', heavy = e.w === 'heavy machine gun', mg = heavy || e.w === 'coaxial MG' || e.w === 'machine gun';
        const fs = heavy ? 2.7 : sniper ? 1.9 : mg ? 2.2 : 1.5, n = Math.max(1, e.n | 0), gap = heavy ? 0.095 : mg ? 0.055 : 0.08, sp = sniper ? 1100 : 750;
        this.P(K.GLOW, e.x, e.y, 0, 0, 0.12 + n * gap, fs * 2.0, 0, [...sf.flash, 0.55], true);
        if (mg || sniper || rnd() < 0.6) this.light(e.x, e.y, mg ? 18 : 11, mg ? 0.9 : 0.6, sf.light, 0.08 + n * gap);
        for (let i = 0; i < n; i++) {
          // each round: a directional flash at the muzzle and a streak down range, the burst a little spread
          const a = rot + (sniper ? 0 : sym() * (mg ? 0.04 : 0.03)), ca = Math.cos(a), sa = Math.sin(a), delay = i * gap;
          const dd = Math.max(4, d * (e.hit && i === 0 ? 1 : 0.96 + rnd() * 0.12));
          this.add({ kind: K.MUZZLE, x: e.x + ux * fs * 0.45, y: e.y + uy * fs * 0.45, vx: 0, vy: 0, life: mg ? 0.07 : 0.075, t: -delay, size: fs, grow: 0, c: [...sf.flash, 1], add: true, rot, seed: rnd(), minPx: mg ? 13 : 10 });
          this.add({ kind: K.TRACER, x: e.x, y: e.y, vx: ca * sp, vy: sa * sp, life: dd / sp, t: -delay, size: sniper ? 10 : mg ? 4 : 3, grow: 0, c: [...sf.tracer, sniper ? 0.9 : 1], add: false, rot: a, seed: 0, w: sniper ? 0.05 : mg ? 0.07 : 0.06 });
          // a round that missed kicks up dirt where it lands
          if (!(e.hit && i === 0) && rnd() < 0.7) this.P(K.DUST, e.x + ca * dd, e.y + sa * dd, sym(), sym(), 0.5 + rnd() * 0.4, 0.4, 1.3, [0.62, 0.56, 0.44, 0.7], false, 0, delay + dd / sp);
        }
        break;
      }
      case 'launch': {
        const rot = Math.atan2(e.ty - e.y, e.tx - e.x), ux = Math.cos(rot), uy = Math.sin(rot);
        const sf = SIDE_FX[e.side] || SIDE_FX[0];
        if (e.w === 'mortar' || e.w === 'MK19 grenade launcher') {
          const mortar = e.w === 'mortar';
          this.P(K.FLASH, e.x, e.y, 0, 0, 0.1, mortar ? 1.4 : 0.8, 3, [1, 0.85, 0.55, 1], true);
          for (let i = 0; i < (mortar ? 5 : 2); i++) this.P(K.SMOKE, e.x + sym() * 0.4, e.y + sym() * 0.4, sym() * 1.2, sym() * 1.2 - 0.6, 1.6 + rnd() * 1.2, 0.8, 1.1, [0.7, 0.7, 0.68, 0.45], false);
          this.light(e.x, e.y, 14, 0.8, [1, 0.8, 0.5], 0.1);
          break;
        }
        if (e.w === 'tank gun') {
          // big flash, smoke rolling out of the barrel, a ring of dust blown off the ground round the tank
          this.add({ kind: K.MUZZLE, x: e.x + ux * 2.2, y: e.y + uy * 2.2, vx: 0, vy: 0, life: 0.15, t: 0, size: 5.5, grow: 0, c: [1, 0.78, 0.4, 1], add: true, rot, seed: rnd(), minPx: 16 });
          this.P(K.FLASH, e.x, e.y, 0, 0, 0.14, 4.5, 6, [1, 0.82, 0.5, 1], true);
          this.light(e.x, e.y, 46, 1.6, [1, 0.75, 0.45], 0.16);
          for (let i = 0; i < 7; i++) this.P(K.SMOKE, e.x + ux * i * 0.5, e.y + uy * i * 0.5, ux * (3 + rnd() * 7) + sym() * 2, uy * (3 + rnd() * 7) + sym() * 2, 2 + rnd() * 2.2, 1.3, 1.5, [0.72, 0.71, 0.68, 0.5], false);
          const cx = e.x - ux * 4.2, cy = e.y - uy * 4.2;
          for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283 + rnd() * 0.3, s = 5 + rnd() * 4; this.P(K.DUST, cx + Math.cos(a) * 3, cy + Math.sin(a) * 3, Math.cos(a) * s, Math.sin(a) * s, 1 + rnd() * 0.8, 1.3, 2, [0.64, 0.58, 0.46, 0.5], false); }
          this.jolt(e.x, e.y, 5, cam, vw);
        } else {
          // rocket: a flash at the tube and the back-blast behind the firer
          this.add({ kind: K.MUZZLE, x: e.x + ux * 1.0, y: e.y + uy * 1.0, vx: 0, vy: 0, life: 0.1, t: 0, size: 2.4, grow: 0, c: [1, 0.8, 0.45, 1], add: true, rot, seed: rnd(), minPx: 10 });
          this.light(e.x, e.y, 16, 0.9, sf.light, 0.12);
          for (let i = 0; i < 9; i++) { const s = 5 + rnd() * 9; this.P(i < 5 ? K.SMOKE : K.DUST, e.x - ux * 1.2, e.y - uy * 1.2, -ux * s + sym() * 4, -uy * s + sym() * 4, 1.2 + rnd() * 1.2, 0.9, 2.2, i < 5 ? [0.8, 0.79, 0.76, 0.55] : [0.66, 0.6, 0.48, 0.5], false); }
        }
        break;
      }
      case 'explosion': this.blast(e.x, e.y, e.r || 5, e.power || 1, g, cam, vw); break;
      case 'tankdead': {
        this.blast(e.x, e.y, 9, 2.4, g, cam, vw, true);
        for (let i = 0; i < 14; i++) { const a = rnd() * 6.283, s = 10 + rnd() * 28; this.P(K.SPARK, e.x, e.y, Math.cos(a) * s, Math.sin(a) * s, 0.5 + rnd() * 0.6, 0.35, 0, [1, 0.75, 0.3, 1], true); }
        this.debris(e.x, e.y, 10, 12, 0.5, [0.16, 0.15, 0.14]);
        for (let i = 0; i < 8; i++) this.P(K.SMOKE, e.x + sym() * 3, e.y + sym() * 3, sym() * 2 + 1, sym() * 2 - 0.5, 5 + rnd() * 5, 2.5, 1.6, [0.08, 0.075, 0.07, 0.8], false);
        break;
      }
      case 'collapse': {
        // the building comes down: a rolling dust cloud over the footprint, masonry thrown clear, a pall of plaster
        const ca = Math.cos(e.rot || 0), sa = Math.sin(e.rot || 0), n = Math.round(14 + e.w * e.h / 9);
        for (let i = 0; i < n; i++) {
          const lx = sym() * e.w, ly = sym() * e.h, x = e.x + lx * ca - ly * sa, y = e.y + lx * sa + ly * ca, a = Math.atan2(y - e.y, x - e.x), s = 1.5 + rnd() * 4.5;
          this.P(K.DUST, x, y, Math.cos(a) * s, Math.sin(a) * s, 4 + rnd() * 5, 2.2 + rnd() * 1.5, 1.5, i % 3 ? [0.68, 0.65, 0.6, 0.75] : [0.5, 0.47, 0.43, 0.7], false, 0, rnd() * 0.35);
        }
        this.debris(e.x, e.y, Math.round(12 + e.w * e.h / 12), 9, 0.55, [0.55, 0.5, 0.44]);
        this.debris(e.x, e.y, 8, 7, 0.5, [0.36, 0.2, 0.14]);
        this.r.addDecal(DK.DUST, e.x, e.y, e.w / 2 + 6, e.h / 2 + 6, e.rot || 0, rnd(), 1);
        for (let i = 0; i < 3; i++) { const lx = sym() * e.w * 0.7, ly = sym() * e.h * 0.7; this.r.addDecal(DK.SCORCH, e.x + lx * ca - ly * sa, e.y + lx * sa + ly * ca, 1.5 + rnd() * 1.5, 1.5 + rnd() * 1.5, rnd() * 6.283, rnd(), 0.6); }
        this.jolt(e.x, e.y, 9, cam, vw);
        break;
      }
      case 'bdamage':
        for (let i = 0; i < 9; i++) { const a = rnd() * 6.283, s = 1 + rnd() * 3; this.P(K.DUST, e.x + sym() * 5, e.y + sym() * 4, Math.cos(a) * s, Math.sin(a) * s, 2 + rnd() * 2.5, 1.6, 1.3, [0.66, 0.62, 0.56, 0.65], false); }
        this.debris(e.x, e.y, 9, 8, 0.4, [0.5, 0.36, 0.28]);
        break;
      case 'penetration':
        this.P(K.FLASH, e.x, e.y, 0, 0, 0.14, 2.6, 5, [1, 0.85, 0.55, 1], true);
        this.light(e.x, e.y, 26, 1.3, [1, 0.7, 0.4], 0.2);
        for (let i = 0; i < 12; i++) { const a = rnd() * 6.283, s = 8 + rnd() * 26; this.P(K.SPARK, e.x, e.y, Math.cos(a) * s, Math.sin(a) * s, 0.25 + rnd() * 0.4, 0.3, 0, [1, 0.8, 0.4, 1], true); }
        for (let i = 0; i < 3; i++) this.P(K.SMOKE, e.x + sym(), e.y + sym(), sym() * 2, sym() * 2, 2.5 + rnd() * 2, 1.4, 1.2, [0.2, 0.19, 0.18, 0.65], false);
        break;
      case 'ricochet':
        this.P(K.FLASH, e.x, e.y, 0, 0, 0.09, 1.5, 3, [1, 0.9, 0.7, 0.9], true);
        for (let i = 0; i < 6; i++) { const a = rnd() * 6.283, s = 12 + rnd() * 30; this.P(K.SPARK, e.x + sym() * 1.5, e.y + sym() * 1.5, Math.cos(a) * s, Math.sin(a) * s, 0.15 + rnd() * 0.25, 0.28, 0, [1, 0.9, 0.6, 1], true); }
        break;
      case 'throw': {      // a grenade in the air: a small lump on an arc, gone as it lands
        const T = Math.max(0.2, Math.hypot(e.tx - e.x, e.ty - e.y) / (e.speed || 15));
        this.add({ kind: K.DEBRIS, x: e.x, y: e.y, vx: (e.tx - e.x) / T, vy: (e.ty - e.y) / T, life: T + 0.25, t: 0, size: 0.32, grow: 0,
          c: e.kind === 'smoke' ? [0.62, 0.64, 0.6, 1] : [0.13, 0.15, 0.1, 1], add: false, rot: rnd() * 6.283, spin: 9, air: T, hgt: 2 + T * 1.2, seed: rnd() });
        break;
      }
      case 'smoke':        // it pops: a first burst of white before the cloud builds (scene.js feeds the cloud)
        for (let i = 0; i < 10; i++) this.P(K.SMOKE, e.x + sym() * 0.8, e.y + sym() * 0.8, sym() * 2.4, sym() * 2.4, 2.5 + rnd() * 2, 1.2, 1.6, [0.9, 0.9, 0.88, 0.6], false);
        break;
      case 'casualty':
        for (let i = 0; i < 2; i++) this.P(K.DUST, e.x + sym() * 0.6, e.y + sym() * 0.6, sym() * 1.2, sym() * 1.2, 0.7 + rnd() * 0.5, 0.5, 1.1, [0.6, 0.54, 0.43, 0.6], false);
        break;
      case 'crush':
        // a hedge, wall or sapling going under the tracks: leaves and dust
        for (let i = 0; i < 4; i++) this.P(K.DUST, e.x + sym() * 1.5, e.y + sym() * 1.5, sym() * 3, sym() * 3, 0.9 + rnd() * 0.8, 0.8, 1.4, i < 2 ? [0.36, 0.42, 0.22, 0.6] : [0.6, 0.55, 0.44, 0.55], false);
        this.debris(e.x, e.y, 3, 4, 0.22, [0.24, 0.3, 0.13]);
        break;
    }
  }

  // A shell burst: flash, fireball, smoke, a ring of dust, sparks, clods; a light, a scorch and (power >= 1.3, on
  // open ground) a crater decal; camera shake.
  blast(x, y, r, power, g, cam, vw, noCrater = false) {
    const { rnd } = this;
    const R = 1.2 + r * 0.42, p = power;        // visual radius: rocket 3.3 m, tank gun 4.6, artillery 7.1
    this.P(K.FLASH, x, y, 0, 0, 0.18, R * 1.6, R * 4, [1, 0.85, 0.5, 1], true);
    this.P(K.FIRE, x, y, 0, 0, 0.45 + p * 0.1, R * 0.75, R, [1, 1, 1, 1], true);
    this.light(x, y, R * 10, 2.2, [1, 0.7, 0.35], 0.35);
    for (let i = 0; i < 3 + R * 1.2; i++) {
      // smoke and thrown earth hang over the burst and drift off: dark at the heart, paler and browner outside
      const a = rnd() * 6.283, s = 0.6 + rnd() * R * 0.8, g1 = 0.24 + rnd() * 0.2;
      this.P(K.SMOKE, x + Math.cos(a) * R * 0.35, y + Math.sin(a) * R * 0.35, Math.cos(a) * s + 0.8, Math.sin(a) * s - 0.5, 3.5 + rnd() * 4.5 + p, R * 0.42, R * 0.3, [g1 * 1.08, g1, g1 * 0.9, 0.62], false);
    }
    for (let i = 0; i < 5 + R * 2.2; i++) {
      const a = rnd() * 6.283, s = 4 + rnd() * 4.5 * R;
      this.P(K.DUST, x, y, Math.cos(a) * s, Math.sin(a) * s, 0.8 + rnd() * 0.9, R * 0.25, R * 0.5, [0.6, 0.54, 0.42, 0.8], false);
      this.P(K.SPARK, x, y, Math.cos(a) * s * 2.2, Math.sin(a) * s * 2.2, 0.3 + rnd() * 0.3, 0.3, 0, [1, 0.7, 0.3, 1], true);
    }
    const inB = g && g.T.bldAt(x, y) >= 0;      // on a standing building: the roof takes it, the ground keeps no mark
    if (inB) this.debris(x, y, 6, 7, 0.4, [0.5, 0.36, 0.28]);
    else {
      this.debris(x, y, Math.round(2 + R), 4 + R * 1.6, 0.3, [0.3, 0.25, 0.18]);
      this.r.addDecal(DK.SCORCH, x, y, r * 0.5 + 0.8, r * 0.5 + 0.8, rnd() * 6.283, rnd(), 1);
      if (p >= 1.3 && !noCrater) this.r.addDecal(DK.CRATER, x, y, r * 0.58, r * 0.58, rnd() * 6.283, rnd(), 1);      // the lip is half way out: the rest is thrown earth
    }
    this.jolt(x, y, 3 + R * 1.6, cam, vw);
  }

  update(dt) {
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const jet = this.jets[i]; jet.t += dt;
      if (jet.t >= jet.duration + jet.travel) this.jets.splice(i, 1);
    }
    const p = this.p;
    for (let i = p.length - 1; i >= 0; i--) {
      const o = p[i];
      o.t += dt;
      if (o.t < 0) continue;                    // not yet fired
      if (o.t >= o.life) { p[i] = p[p.length - 1]; p.pop(); continue; }
      if (o.kind === K.DEBRIS) {                // flies for o.air seconds, then lies where it fell
        if (o.t < o.air) { o.x += o.vx * dt; o.y += o.vy * dt; o.rot += o.spin * dt; }
        continue;
      }
      o.x += o.vx * dt; o.y += o.vy * dt;
      if (o.drag) { const k = Math.max(0, 1 - dt * o.drag); o.vx *= k; o.vy *= k; }
      o.size += o.grow * dt;
    }
    for (let i = this.flashLights.length - 1; i >= 0; i--) { const l = this.flashLights[i]; l.t += dt; if (l.t > l.life) this.flashLights.splice(i, 1); }
  }

  // zoom: device px per metre, px: device px per CSS px. Flashes and tracers keep a minimum on-screen size so
  // fire stays legible zoomed out.
  build(alphaFx, addFx, view, zoom, px = 1) {
    const [x0, y0, x1, y1] = view;
    const pxm = px / Math.max(zoom, 0.05);      // metres per CSS pixel
    for (const jet of this.jets) {
      const head = Math.min(1, jet.t / jet.travel), tail = Math.max(0, (jet.t - jet.duration) / jet.travel);
      if (head <= tail) continue;
      const along = (head + tail) / 2, x = jet.x + jet.dx * along, y = jet.y + jet.dy * along;
      const halfLength = jet.distance * (head - tail) / 2;
      if (x + halfLength < x0 - 5 || x - halfLength > x1 + 5 || y + halfLength < y0 - 5 || y - halfLength > y1 + 5) continue;
      addFx.push(x, y, halfLength, Math.max(1.82, 2.8 * pxm), Math.atan2(jet.dy, jet.dx),
        K.FLAME_JET, tail, jet.seed, 1, 0.8, 0.45, 1, head);
    }
    for (const o of this.p) {
      if (o.t < 0 || o.x < x0 - 30 || o.x > x1 + 30 || o.y < y0 - 30 || o.y > y1 + 30) continue;
      const f = o.t / o.life;
      const c = o.c;
      let a = c[3];
      const L = o.add ? addFx : alphaFx;
      switch (o.kind) {
        case K.TRACER: {
          // a thin straight line: never under a pixel or so wide, and no glow at its head
          const len = Math.max(o.size, 9 * pxm), w = Math.max(o.w, 0.85 * pxm);
          alphaFx.push(o.x, o.y, len, w, o.rot, K.TRACER, 0, 0, c[0], c[1], c[2], c[3]);
          break;
        }
        case K.MUZZLE: { const s = Math.max(o.size, (o.minPx || 6) * pxm); L.push(o.x, o.y, s, s, o.rot, K.MUZZLE, 0, o.seed, c[0], c[1], c[2], 1 - f * f); break; }
        case K.GLOW: { const s = Math.max(o.size, 14 * pxm); L.push(o.x, o.y, s, s, o.rot, K.GLOW, 0, o.seed, c[0], c[1], c[2], a * (1 - f)); break; }
        case K.DEBRIS: {
          // in the air: a little bigger, its shadow thrown aside by its height; on the ground: fading out
          const fa = Math.min(1, o.t / o.air), h = Math.sin(fa * Math.PI) * o.hgt, s = Math.max(o.size, 1.2 * pxm) * (1 + h * 0.08);
          a = Math.min(1, (o.life - o.t) / 0.8);
          if (h > 0.1) alphaFx.push(o.x + SHADOW_DIR[0] * h, o.y + SHADOW_DIR[1] * h, s, s * 0.7, o.rot, K.SHADOW, 0, 0, 0, 0, 0, a * 0.8);
          alphaFx.push(o.x, o.y, s, s, o.rot, K.DEBRIS, 0, o.seed, c[0], c[1], c[2], a);
          break;
        }
        case K.SMOKE: case K.DUST: a *= f < 0.15 ? f / 0.15 : 1 - (f - 0.15) / 0.85; L.push(o.x, o.y, o.size, o.size, o.rot, o.kind, 0, o.seed, c[0], c[1], c[2], a); break;
        case K.FIRE: L.push(o.x, o.y, o.size, o.size, o.rot, o.kind, 0, o.seed, c[0], c[1], c[2], a * (1 - f * f)); break;
        default: L.push(o.x, o.y, o.size, o.size, o.rot, o.kind, 0, o.seed, c[0], c[1], c[2], a * (1 - f));   // flash, spark
      }
    }
  }
}
