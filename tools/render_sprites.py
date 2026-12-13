#!/usr/bin/env python3
"""Pre-render the game's top-down sprites (soldiers, tanks, trees) with a tiny 2.5-D software renderer.

  python3 tools/render_sprites.py          # writes assets/atlas/{atlas_a.webp, atlas_n.webp, manifest.json}
  python3 tools/render_sprites.py --wadi-only  # rebuilds just the Wadi strip and its manifest entries

Everything is modelled procedurally from simple solids (tubes, bevelled prisms, ellipsoids) composited into a
height buffer seen from straight above, 2x supersampled. Outputs, per sprite:
  atlas_a  albedo RGB + coverage alpha (colour bled into transparent texels so mips don't fringe)
  atlas_n  surface normal XY (R,G), height above the sprite's base / 8 m (B), ambient occlusion (A)
The game lights sprites at runtime with the sun rotated into each sprite's frame, so lighting stays correct as
units turn. Sprite space: +x = forward (muzzle), +y = starboard (screen-down at rotation 0), metres.

manifest.json = {size:[W,H], hmax, sprites:{name:{uv:[u,v,w,h] normalised, half:[hx,hy] metres, kind, ...}}}:
  sol_<blue|red>_<stand|crouch|prone>_<rifle|sniper|rocket>   upper bodies       kind soldier, unit (m of figure per unit of
  legs_<blue|red>_<stand|crouch|prone>_<0|1|2>                legs under them    the game's soldier size); body and legs share
  sol_<blue|red>_down_<0|1>                                   casualties         one sprite size and centre per stance
  tank_<blue|red>_hull      kind hull: len, wid (m), pivot [x,y] = turret ring ahead of the sprite centre (m)
  tank_<blue|red>_turret    kind turret: rotation axis at the sprite centre (pivot [0,0]), muzzle = metres to the muzzle
  tree_0..5, tree_torn_0..2, tree_stump_0..1   kind tree: r = model crown radius (m), dmg 0 / 0.5 / 1
The two forces are fictional. No external art: the models are written below. tools/repaint_sprites.py can
repaint a sprite's albedo with an image model; saved repaints are re-applied here whenever the atlas is rebuilt.
"""
import json, math, os, random, sys
from functools import cache
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'atlas')
SS = 2            # supersampling
HMAX = 8.0        # height encoding range (m)
BG = -1e9


def vnoise(h, w, cell, seed, octaves=1):
    """Smooth value noise in [0,1] (bicubic-upsampled random lattice)."""
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w), np.float32); amp = 1.0; tot = 0.0
    for o in range(octaves):
        c = max(1.0, cell / (2 ** o))
        gh, gw = int(h / c) + 3, int(w / c) + 3
        g = Image.fromarray((rng.random((gh, gw)) * 255).astype(np.uint8))
        g = g.resize((int(gw * c), int(gh * c)), Image.BICUBIC)
        out += np.asarray(g, np.float32)[:h, :w] / 255.0 * amp
        tot += amp; amp *= 0.5
    return out / tot


def _box1(a, r, axis):
    # running mean of width 2r+1 along an axis, edge-clamped
    if r < 1: return a
    pad = [(0, 0)] * a.ndim; pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode='edge'), axis=axis, dtype=np.float64)
    hi = np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis)
    lo = np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)
    return ((hi - lo) / (2 * r + 1)).astype(np.float32)


def gblur(a, sigma):
    # three box passes approximate a gaussian
    r = max(1, int(round(sigma * 0.87)))
    for _ in range(3):
        a = _box1(_box1(a, r, 0), r, 1)
    return a


class Sprite:
    def __init__(self, name, wm, hm, ppm, pad=0.4):
        self.name, self.ppm = name, ppm * SS
        self.wm, self.hm = wm + pad * 2, hm + pad * 2
        self.W = int(math.ceil(self.wm * self.ppm / SS)) * SS
        self.H = int(math.ceil(self.hm * self.ppm / SS)) * SS
        self.z = np.full((self.H, self.W), BG, np.float32)
        self.col = np.zeros((self.H, self.W, 3), np.float32)
        ys, xs = np.mgrid[0:self.H, 0:self.W]
        self.X = ((xs + 0.5) - self.W / 2) / self.ppm
        self.Y = ((ys + 0.5) - self.H / 2) / self.ppm
        self.meta = {}

    # ---- helpers
    def _sl(self, x0, y0, x1, y1):
        p = self.ppm
        c0 = max(0, int((x0 * p) + self.W / 2) - 1); c1 = min(self.W, int((x1 * p) + self.W / 2) + 2)
        r0 = max(0, int((y0 * p) + self.H / 2) - 1); r1 = min(self.H, int((y1 * p) + self.H / 2) + 2)
        if c1 <= c0 or r1 <= r0: return None
        return (slice(r0, r1), slice(c0, c1))

    def _write(self, sl, z, color, mode='max'):
        Z = self.z[sl]
        m = ~np.isnan(z)
        if mode == 'max': m &= z > Z
        if not m.any(): return
        Z[m] = z[m]
        C = self.col[sl]
        if callable(color): color = color(self.X[sl], self.Y[sl])
        color = np.asarray(color, np.float32)
        if color.ndim == 1: C[m] = color
        else: C[m] = color[m]

    # ---- primitives
    def tube(self, a, b, r0, r1, z0, z1, color, roundness=1.0, mode='max'):
        a = np.asarray(a, np.float32); b = np.asarray(b, np.float32)
        R = max(r0, r1)
        sl = self._sl(min(a[0], b[0]) - R, min(a[1], b[1]) - R, max(a[0], b[0]) + R, max(a[1], b[1]) + R)
        if sl is None: return
        X, Y = self.X[sl], self.Y[sl]
        d = b - a; L2 = float(d @ d) or 1e-9
        t = np.clip(((X - a[0]) * d[0] + (Y - a[1]) * d[1]) / L2, 0, 1)
        px, py = X - (a[0] + t * d[0]), Y - (a[1] + t * d[1])
        dist2 = px * px + py * py
        r = r0 + (r1 - r0) * t
        inside = dist2 < r * r
        z = np.where(inside, z0 + (z1 - z0) * t + roundness * np.sqrt(np.maximum(r * r - dist2, 0)), np.nan)
        self._write(sl, z, color, mode)

    def prism(self, poly, z0, z1, bevel, color, mode='max', profile='round'):
        P = np.asarray(poly, np.float32)
        sl = self._sl(P[:, 0].min(), P[:, 1].min(), P[:, 0].max(), P[:, 1].max())
        if sl is None: return
        X, Y = self.X[sl], self.Y[sl]
        inside = np.zeros(X.shape, bool); dmin = np.full(X.shape, 1e9, np.float32)
        n = len(P)
        for i in range(n):
            ax, ay = P[i]; bx, by = P[(i + 1) % n]
            cond = ((ay > Y) != (by > Y)) & (X < (bx - ax) * (Y - ay) / (by - ay + 1e-12) + ax)
            inside ^= cond
            dx, dy = bx - ax, by - ay; L2 = dx * dx + dy * dy or 1e-12
            t = np.clip(((X - ax) * dx + (Y - ay) * dy) / L2, 0, 1)
            ex, ey = X - (ax + t * dx), Y - (ay + t * dy)
            dmin = np.minimum(dmin, np.sqrt(ex * ex + ey * ey))
        if bevel > 0:
            e = np.minimum(dmin, bevel)
            if profile == 'round': top = z1 - bevel + np.sqrt(np.maximum(bevel * bevel - (bevel - e) ** 2, 0))
            else: top = z1 - bevel + e
            top = np.maximum(top, z0)
        else:
            top = np.full(X.shape, z1, np.float32)
        z = np.where(inside, top, np.nan)
        self._write(sl, z, color, mode)

    def box(self, cx, cy, hx, hy, z0, z1, bevel, color, rot=0.0, mode='max', profile='round'):
        c, s = math.cos(rot), math.sin(rot)
        pts = [(cx + x * c - y * s, cy + x * s + y * c) for x, y in [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]]
        self.prism(pts, z0, z1, bevel, color, mode, profile)

    def disk(self, cx, cy, r, z0, z1, bevel, color, n=40, mode='max'):
        self.prism([(cx + r * math.cos(a), cy + r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, n, endpoint=False)], z0, z1, bevel, color, mode)

    def ellipsoid(self, cx, cy, rx, ry, zb, zh, color, rot=0.0, mode='max'):
        R = max(rx, ry)
        sl = self._sl(cx - R, cy - R, cx + R, cy + R)
        if sl is None: return
        X, Y = self.X[sl] - cx, self.Y[sl] - cy
        c, s = math.cos(rot), math.sin(rot)
        u, v = (X * c + Y * s) / rx, (-X * s + Y * c) / ry
        q = 1 - u * u - v * v
        z = np.where(q > 0, zb + zh * np.sqrt(np.maximum(q, 0)), np.nan)
        self._write(sl, z, color, mode)

    def ramp(self, poly, zfun, color, mode='max'):
        """Polygon whose top is zfun(X, Y): sloped plates such as a glacis."""
        P = np.asarray(poly, np.float32)
        sl = self._sl(P[:, 0].min(), P[:, 1].min(), P[:, 0].max(), P[:, 1].max())
        if sl is None: return
        X, Y = self.X[sl], self.Y[sl]
        inside = np.zeros(X.shape, bool)
        n = len(P)
        for i in range(n):
            ax, ay = P[i]; bx, by = P[(i + 1) % n]
            inside ^= ((ay > Y) != (by > Y)) & (X < (bx - ax) * (Y - ay) / (by - ay + 1e-12) + ax)
        self._write(sl, np.where(inside, zfun(X, Y), np.nan).astype(np.float32), color, mode)

    # ---- output
    def finish(self, tint_noise=0.0, seed=0):
        cov = self.z > BG / 2
        z = np.where(cov, self.z, 0.0).astype(np.float32)
        col = self.col.copy()
        if tint_noise:
            n = vnoise(self.H, self.W, 6 * SS, seed, 3)
            col *= (1 - tint_noise + 2 * tint_noise * n)[..., None]
        # normals from the height field (y grows down the image)
        gy, gx = np.gradient(z, 1.0 / self.ppm)
        gx = np.clip(gx, -6, 6); gy = np.clip(gy, -6, 6)
        nrm = np.stack([-gx, -gy, np.ones_like(z)], -1)
        nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
        # ambient occlusion: how far each texel sits below its blurred surroundings at a few radii
        ao = np.ones_like(z)
        for rad, k in [(0.15, 1.6), (0.45, 0.9), (1.2, 0.35)]:
            blur = gblur(z, rad * self.ppm)
            ao *= np.clip(1 - np.maximum(blur - z, 0) * k, 0, 1)
        ao = np.clip(ao, 0.25, 1)
        # downsample (premultiplied by coverage)
        h, w = self.H // SS, self.W // SS
        def down(a):
            return a.reshape(h, SS, w, SS, *a.shape[2:]).mean((1, 3))
        a = down(cov.astype(np.float32))
        ca = down(col * cov[..., None]); na = down(nrm * cov[..., None]); za = down(z * cov); aoa = down(ao * cov)
        safe = np.maximum(a, 1e-6)
        col_s = ca / safe[..., None]; n_s = na / safe[..., None]; z_s = za / safe; ao_s = aoa / safe
        n_s /= np.maximum(np.linalg.norm(n_s, axis=-1, keepdims=True), 1e-6)
        # bleed colour/normal into transparent texels (avoids dark fringes in mips)
        filled = a > 0.02
        for _ in range(12):
            if filled.all(): break
            acc_c = np.zeros_like(col_s); acc_n = np.zeros_like(n_s); acc_w = np.zeros_like(a)
            for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
                m = np.roll(filled, (dy, dx), (0, 1)).astype(np.float32)
                acc_c += np.roll(col_s, (dy, dx), (0, 1)) * m[..., None]
                acc_n += np.roll(n_s, (dy, dx), (0, 1)) * m[..., None]; acc_w += m
            grow = (~filled) & (acc_w > 0)
            col_s[grow] = acc_c[grow] / acc_w[grow][:, None]; n_s[grow] = acc_n[grow] / acc_w[grow][:, None]
            filled |= grow
        col_s[~filled] = col_s[filled].mean(0) if filled.any() else 0.5
        n_s[~filled] = (0, 0, 1)
        rgba = np.dstack([np.clip(col_s, 0, 1), a])
        nz = np.dstack([n_s[..., 0] * 0.5 + 0.5, n_s[..., 1] * 0.5 + 0.5, np.clip(z_s / HMAX, 0, 1), np.where(a > 0, ao_s, 1)])
        self.img_a = Image.fromarray((rgba * 255 + 0.5).astype(np.uint8))
        self.img_n = Image.fromarray((np.clip(nz, 0, 1) * 255 + 0.5).astype(np.uint8))
        self.half = (self.wm / 2, self.hm / 2)
        return self



# --------------------------------------------------------------------------------------------- shared
def lerp(a, b, t): return a + (b - a) * t
def mixc(a, b, t): return tuple(lerp(x, y, t) for x, y in zip(a, b))
def scale(c, k): return tuple(min(1.0, v * k) for v in c)


DARK = (0.10, 0.10, 0.09)
STEEL = (0.30, 0.30, 0.29)
GUN = (0.09, 0.09, 0.10)          # blued steel
GUN2 = (0.17, 0.17, 0.16)         # polymer furniture
WOOD = (0.40, 0.29, 0.18)
SKIN = (0.74, 0.55, 0.42)
RED = (0.62, 0.15, 0.12)          # Red's recognition stripe
BARK = (0.29, 0.24, 0.18)
SPLINTER = (0.68, 0.57, 0.38)     # freshly torn wood

# The two fictional forces. Blue: blue-grey fatigues, blue helmet, slate-blue armour. Red: khaki-brown fatigues,
# dull red helmet, olive-brown armour with a red recognition stripe.
SIDES = {
    'blue': dict(uni=(0.33, 0.39, 0.50), leg=(0.27, 0.32, 0.42), kit=(0.18, 0.22, 0.29), helm=(0.19, 0.31, 0.54),
                 boot=(0.09, 0.09, 0.10), tank=(0.27, 0.32, 0.39)),
    'red': dict(uni=(0.53, 0.42, 0.27), leg=(0.45, 0.36, 0.23), kit=(0.30, 0.25, 0.15), helm=(0.57, 0.20, 0.16),
                boot=(0.16, 0.11, 0.08), tank=(0.31, 0.28, 0.17)),
}


def paint(base, sp, seed, wear=0.25):
    """Colour function: base paint with mottling, edge wear and dust."""
    def f(X, Y):
        h, w = X.shape
        n = vnoise(h, w, 10, seed, 3)
        c = np.ones((h, w, 3), np.float32) * np.array(base, np.float32)
        c *= (0.88 + 0.24 * n)[..., None]
        dust = vnoise(h, w, 40, seed + 7, 2)
        c = c * (1 - 0.25 * dust[..., None] * wear) + np.array((0.66, 0.6, 0.48)) * 0.25 * dust[..., None] * wear
        return c
    return f


def banded(col, band, test):
    """Colour function `col` with `band` painted where test(X, Y) holds (recognition stripes)."""
    def f(X, Y):
        c = col(X, Y)
        b = np.array(band, np.float32) * (0.9 + 0.2 * vnoise(*X.shape, 8, 5, 2))[..., None]
        return np.where(test(X, Y)[..., None], b, c)
    return f


# --------------------------------------------------------------------------------------------- tanks
TANK_LEN, TANK_WID = 7.0, 3.4      # hull (m)
TANK_PIVOT = 0.3                   # turret ring centre ahead of the hull sprite's centre (m)
TANK_MUZZLE = 5.3                  # muzzle ahead of the turret's rotation axis (m)


@cache
def tank_material(name):
    with Image.open(os.path.join(ROOT, 'tools', 'art', name + '.webp')) as im:
        tile = np.asarray(im.convert('RGB'), np.float32) / 255
    return tile - tile.mean((0, 1))


def tank_finish(base, phase, name='tank_paint', repeat=2.0, strength=0.55):
    """Sample baked steel or clay wear in metres and tint it with the tank's paint."""
    tile = tank_material(name)
    h, w = tile.shape[:2]
    base = np.asarray(base, np.float32)

    def colour(X, Y):
        u = (X / repeat + 0.21 * phase) % 1.0
        v = (Y / repeat + 0.13 * phase) % 1.0
        return np.clip(base + strength * tile[(v * h).astype(int) % h, (u * w).astype(int) % w], 0, 1)

    return colour


def weather_tank(S, seed):
    """Catch rub marks on raised edges and collect dirt where plates and fittings meet."""
    covered = S.z > BG / 2
    z = np.where(covered, S.z, 0.0)
    step = max(1, round(S.ppm * 0.042))
    adjacent = [np.roll(z, o, axis) for o in (-step, step) for axis in (0, 1)]
    rise = np.maximum(0, z - np.minimum.reduce(adjacent))
    recess = np.maximum(0, np.maximum.reduce(adjacent) - z)
    flecks = vnoise(S.H, S.W, 6, seed + 6, 2)
    rubbed = np.clip((rise - 0.017) / 0.13, 0, 1) * np.clip((flecks - 0.27) / 0.65, 0, 1) * 0.53
    dirt = np.clip(recess / 0.18, 0, 1) * 0.16
    S.col *= (1 - dirt * covered)[..., None]
    wear = (rubbed * covered * (z > 0.95))[..., None]
    S.col += (np.array((0.54, 0.51, 0.45)) - S.col) * wear
    return S.finish(0.10, seed)


def tracks(S, x0, x1, y, w, z, seed, red):
    """Twin running bands with split pads, exposed metal at the edges and mud over both."""
    def track(col, strength):
        return tank_finish(col, seed, 'tank_track', repeat=1.6, strength=strength)

    color = track((0.24, 0.23, 0.20), 0.43)
    pad = track((0.16, 0.15, 0.13) if red else (0.14, 0.15, 0.14), 0.52)
    metal = track((0.39, 0.36, 0.30), 0.38)
    half_length = (x1 - x0) / 2
    S.box((x0 + x1) / 2, y, (x1 - x0) / 2, w / 2, 0, z, 0.12, color)
    for sign in (-1, 1):
        S.box((x0 + x1) / 2, y + sign * w * 0.39, half_length - 0.08, w * 0.065, 0, z + 0.018, 0.012, metal)
    n = int((x1 - x0) / 0.17)
    pitch = (x1 - x0) / n
    for i in range(n):
        x = x0 + (i + 0.5) * pitch
        for sign in (-1, 1):
            S.box(x + 0.013 * sign, y + sign * w * 0.165, pitch * 0.35, w * 0.145, 0, z + 0.05, 0.018, pad)
        S.box(x + pitch * 0.43, y, pitch * 0.083, w * 0.40, 0, z + 0.028, 0.01, metal)


def tank_hull(name, side, seed):
    """Hull of the fictional medium tank, without its turret: tracks, fenders, glacis, turret ring, engine deck.
    The turret ring is TANK_PIVOT ahead of the sprite centre (manifest: pivot)."""
    L, W = TANK_LEN, TANK_WID
    S = Sprite(name, L, W, 40)
    c = SIDES[side]; red = side == 'red'
    body = tank_finish(scale(c['tank'], 1.05), seed, strength=0.89)
    plate = tank_finish(scale(c['tank'], 0.91), seed + 2, strength=0.56)
    rim = scale(c['tank'], 1.37)
    grille = (0.092, 0.095, 0.089)
    hx, hy, tw = L / 2, W / 2, 0.58
    Z = 1.38                                                                    # hull roof
    for sy in (-1, 1):
        y = sy * (hy - tw / 2)
        tracks(S, -hx + 0.04, hx - 0.04, y, tw, 0.9, seed + sy, red)
        S.box(-0.15, y - sy * 0.13, hx - 0.55, tw / 2 - 0.12, 0, 1.04, 0.03, body)   # fender over the inner run
        S.box(-0.15, y - sy * 0.13 + sy * (tw / 2 - 0.13), hx - 0.55, 0.015, 0, 1.07, 0, plate)   # its rolled edge
    hull = [(-hx + 0.2, -1.13), (2.3, -1.13), (hx - 0.12, -0.82), (hx - 0.12, 0.82), (2.3, 1.13), (-hx + 0.2, 1.13)]
    hullc = banded(body, RED, lambda X, Y: (X > 2.52) & (X < 2.74)) if red else body
    S.prism(hull, 0, Z, 0.14, hullc, profile='lin')
    glz = lambda X, Y: Z - np.clip((X - 2.1) / (hx - 0.12 - 2.1), 0, 1) * 0.55        # glacis slopes down to the nose
    S.ramp([(2.1, -1.13), (2.3, -1.13), (hx - 0.12, -0.82), (hx - 0.12, 0.82), (2.3, 1.13), (2.1, 1.13)], glz, hullc, mode='set')
    S.ramp([(-hx + 0.22, -1.1), (-hx + 0.6, -1.1), (-hx + 0.6, 1.1), (-hx + 0.22, 1.1)],
           lambda X, Y: Z - np.clip((-hx + 0.6 - X) / 0.38, 0, 1) * 0.3, body, mode='set')   # sloped stern plate
    # driver: hatch and periscopes on the left of the glacis roof, bow lights, spare track links
    S.disk(1.75, -0.5, 0.3, 0, Z + 0.05, 0.05, plate)
    S.box(1.75, -0.5, 0.03, 0.22, 0, Z + 0.07, 0, grille)
    for dy in (-0.2, 0.0, 0.2):
        S.box(2.06, -0.5 + dy, 0.052, 0.078, 0, Z + 0.06, 0.015, grille)
        S.box(2.085, -0.5 + dy, 0.022, 0.054, 0, Z + 0.073, 0.006, (0.29, 0.39, 0.40))
    for sy in (-1, 1):
        S.disk(hx - 0.42, sy * 0.72, 0.085, 0, 1.0, 0.03, (0.66, 0.66, 0.58))
        S.box(hx - 0.42, sy * 0.72, 0.11, 0.11, 0, 0.95, 0.02, plate)
    for i in range(4): S.box(2.78, 0.12 + i * 0.2, 0.1, 0.08, 0, 1.12, 0.02, (0.20, 0.19, 0.17))
    # turret ring (the turret sprite sits on it)
    S.disk(TANK_PIVOT, 0, 1.1, 0, Z + 0.04, 0.05, plate, n=56)
    S.disk(TANK_PIVOT, 0, 0.96, 0, Z + 0.0, 0.02, (0.07, 0.07, 0.07), n=56, mode='set')
    # engine deck: raised plate, louvred grilles, fan cover, filler caps, exhausts
    S.box(-2.15, 0, 1.0, 1.0, 0, Z + 0.07, 0.05, plate)
    for sy in (-1, 1):
        y = sy * 0.52
        S.box(-2.5, y, 0.61, 0.37, 0, Z + 0.083, 0.03, rim)
        S.box(-2.5, y, 0.54, 0.30, 0, Z + 0.09, 0.02, grille)
        for i in range(9): S.box(-2.98 + i * 0.12, y, 0.027, 0.30, 0, Z + 0.125, 0.01, plate)
        S.box(-1.55, sy * 0.62, 0.28, 0.25, 0, Z + 0.09, 0.02, grille)
        for i in range(5): S.box(-1.75 + i * 0.1, sy * 0.62, 0.02, 0.24, 0, Z + 0.11, 0, plate)
        S.tube((-hx + 0.75, sy * 1.2), (-hx + 0.18, sy * 1.2), 0.075, 0.075, 1.12, 1.1, (0.30, 0.20, 0.14))   # exhaust
        S.disk(-hx + 0.16, sy * 1.2, 0.05, 0, 1.2, 0, (0.05, 0.05, 0.05))
        for x in (-3.04, -1.96):
            S.disk(x, y + sy * 0.335, 0.029, 0, Z + 0.1, 0.007, rim, n=8)
    S.disk(-1.55, 0, 0.27, 0, Z + 0.12, 0.05, plate, n=28)
    S.disk(-1.55, 0, 0.19, 0, Z + 0.1, 0, grille, n=24, mode='set')
    for y in (-0.3, 0.3): S.disk(-0.98, y, 0.07, 0, Z + 0.1, 0.02, plate, n=12)
    # stowage on the fenders: bins, pioneer tools, tow cable
    for sy in (-1, 1):
        y = sy * (hy - tw / 2 - 0.13)
        bx = 0.9 if sy > 0 else 0.45
        S.box(bx, y, 0.55, 0.15, 0, 1.24, 0.04, plate)
        S.box(bx, y, 0.49, 0.10, 0, 1.255, 0.018, body)
        for dx in (-0.23, 0.23): S.box(bx + dx, y, 0.024, 0.15, 0, 1.264, 0.01, grille)
        S.box(-1.25, y, 0.4, 0.14, 0, 1.2, 0.04, plate if red else body)
    S.tube((-0.75, hy - tw / 2 - 0.2), (0.3, hy - tw / 2 - 0.06), 0.016, 0.016, 1.09, 1.09, (0.2, 0.2, 0.19))   # tow cable
    S.tube((2.2, 0.95), (0.9, 1.0), 0.016, 0.016, Z + 0.01, Z + 0.01, (0.2, 0.2, 0.19))
    if red:
        for sy in (-1, 1):                                                        # jettisonable fuel drums at the stern
            S.tube((-hx + 0.45, sy * 0.12), (-hx + 0.45, sy * 1.02), 0.2, 0.2, 1.3, 1.3, plate)
            for t in (0.25, 0.75): S.tube((-hx + 0.45, sy * lerp(0.12, 1.02, t) - 0.015), (-hx + 0.45, sy * lerp(0.12, 1.02, t) + 0.015), 0.212, 0.212, 1.3, 1.3, grille)
    else:
        S.box(-hx + 0.42, 0, 0.16, 0.9, 0, Z + 0.02, 0.05, plate)                  # stern stowage bin
        for y in (-0.45, 0, 0.45): S.box(-hx + 0.42, y, 0.16, 0.012, 0, Z + 0.03, 0, grille)
    S.meta = {'kind': 'hull', 'len': L, 'wid': W, 'pivot': [TANK_PIVOT, 0.0]}
    return weather_tank(S, seed)


def tank_turret(name, side, seed):
    """Turret and gun, rotation axis at the sprite centre. Blue's is welded and angular with a stowage basket;
    Red's is a rounded casting with a recognition stripe across the roof."""
    S = Sprite(name, TANK_MUZZLE * 2 + 0.2, 2.5, 40)
    c = SIDES[side]; red = side == 'red'
    body = tank_finish(scale(c['tank'], 1.10), seed + 1, strength=0.89)
    plate = tank_finish(scale(c['tank'], 0.91), seed + 3, strength=0.56)
    rim = scale(c['tank'], 1.40)
    grille = (0.092, 0.095, 0.089)
    Z0, Z1, GZ = 1.4, 2.22, 1.86
    if red:
        dome = banded(body, RED, lambda X, Y: (X > -0.98) & (X < -0.7))
        S.ellipsoid(-0.05, 0, 1.42, 1.1, Z0, Z1 - Z0 + 0.06, dome)
        S.ellipsoid(-1.05, 0, 0.62, 0.72, Z0, 0.62, dome)                                 # bustle
        S.ellipsoid(1.22, 0, 0.42, 0.46, Z0 + 0.1, 0.52, body)                            # mantlet
        for sy in (-1, 1): S.tube((-0.9, sy * 1.0), (0.5, sy * 1.07), 0.022, 0.022, Z0 + 0.42, Z0 + 0.42, plate)   # grab rails
    else:
        poly = [(1.3, -0.5), (1.3, 0.5), (0.55, 1.02), (-1.0, 1.02), (-1.6, 0.74), (-1.6, -0.74), (-1.0, -1.02), (0.55, -1.02)]
        S.prism(poly, Z0, Z1, 0.3, body, profile='lin')
        for sy in (-1, 1):
            S.tube((-1.02, sy * 0.72), (0.47, sy * 0.72), 0.022, 0.022, Z1, Z1, plate)
            S.tube((0.47, sy * 0.72), (1.02, sy * 0.41), 0.022, 0.022, Z1, Z1, plate)
        S.box(1.42, 0, 0.2, 0.43, Z0, Z1 - 0.28, 0.1, plate)                              # mantlet
        S.box(-1.92, 0, 0.3, 0.78, 0, Z1 - 0.5, 0.04, grille)                             # stowage basket
        S.tube((-1.94, -0.55), (-1.94, 0.03), 0.19, 0.19, Z1 - 0.45, Z1 - 0.45, (0.34, 0.35, 0.26))
        for y in (-0.43, -0.11): S.box(-1.94, y, 0.19, 0.023, 0, Z1 - 0.25, 0.015, (0.18, 0.19, 0.15))
        S.box(-1.92, 0.44, 0.22, 0.24, 0, Z1 - 0.24, 0.05, (0.39, 0.36, 0.26))
        S.box(-1.92, 0.44, 0.02, 0.24, 0, Z1 - 0.22, 0.014, (0.23, 0.21, 0.16))
        for sy in (-1, 1):
            S.tube((-2.2, sy * 0.78), (-1.62, sy * 0.78), 0.02, 0.02, Z1 - 0.42, Z1 - 0.42, plate)
            for i in range(3):                                                           # smoke dischargers
                S.tube((0.78 + i * 0.13, sy * (0.9 - i * 0.085)), (0.98 + i * 0.13, sy * (1.02 - i * 0.085)), 0.045, 0.045, Z1 - 0.38, Z1 - 0.34, grille)
        S.tube((-2.2, -0.78), (-2.2, 0.78), 0.02, 0.02, Z1 - 0.42, Z1 - 0.42, plate)
    # gun: barrel, fume extractor, muzzle brake
    S.tube((1.45, 0), (TANK_MUZZLE - 0.02, 0), 0.085, 0.068, GZ, GZ, body)
    S.tube((3.25, 0), (3.85, 0), 0.118, 0.118, GZ, GZ, plate)
    S.tube((TANK_MUZZLE - 0.3, 0), (TANK_MUZZLE - 0.06, 0), 0.098, 0.098, GZ, GZ, plate)
    S.disk(TANK_MUZZLE - 0.02, 0, 0.05, 0, GZ + 0.1, 0, (0.04, 0.04, 0.04), n=10)
    # roof: commander's cupola with its machine gun, loader's hatch, sight, aerial base
    S.disk(-0.35, 0.47, 0.34, 0, Z1 + 0.14, 0.06, plate, n=28)
    S.disk(-0.35, 0.47, 0.23, 0, Z1 + 0.16, 0.03, body, n=24)
    for angle in (-0.7, 0.2, 1.15, 3.45):
        x, y = -0.35 + 0.27 * math.cos(angle), 0.47 + 0.27 * math.sin(angle)
        S.box(x, y, 0.028, 0.055, 0, Z1 + 0.15, 0.008, grille, rot=angle)
        S.box(x, y, 0.013, 0.040, 0, Z1 + 0.158, 0.005, (0.28, 0.35, 0.36), rot=angle)
    S.box(-0.35, 0.47, 0.012, 0.22, 0, Z1 + 0.17, 0, grille)
    S.tube((-0.3, 0.2), (0.62, 0.26), 0.035, 0.028, Z1 + 0.28, Z1 + 0.26, DARK)
    S.box(-0.12, 0.21, 0.13, 0.05, 0, Z1 + 0.3, 0.02, GUN2)
    S.box(-0.3, -0.5, 0.32, 0.26, 0, Z1 + 0.016, 0.05, rim)
    S.box(-0.3, -0.5, 0.28, 0.22, 0, Z1 + 0.06, 0.045, plate)
    S.box(-0.3, -0.5, 0.3, 0.012, 0, Z1 + 0.07, 0, grille)
    for x in (-0.49, -0.11): S.box(x, -0.69, 0.055, 0.034, 0, Z1 + 0.08, 0.02, rim)
    S.box(0.62, -0.52, 0.11, 0.09, 0, Z1 + 0.1, 0.03, plate)
    S.box(0.74, -0.52, 0.02, 0.07, 0, Z1 + 0.11, 0, (0.10, 0.14, 0.16))
    S.disk(-1.15, -0.62, 0.055, 0, Z1 + 0.12, 0.02, DARK, n=10)
    S.meta = {'kind': 'turret', 'pivot': [0.0, 0.0], 'muzzle': TANK_MUZZLE}
    return weather_tank(S, seed)


def tanks():
    sp = []
    for i, side in enumerate(('blue', 'red')):
        sp += [tank_hull(f'tank_{side}_hull', side, 41 + i * 10), tank_turret(f'tank_{side}_turret', side, 42 + i * 10)]
    return sp


# ----------------------------------------------------------------------------------------- wheeled vehicles
def light_vehicle(kind, side, seed):
    """Overhead hull with exposed rubber tyres and a separate roof mount on the Humvee."""
    apc = kind == 'apc'
    length, width = (6.8, 3.0) if apc else (4.9, 2.38)
    lx, wy = length / 2, width / 2
    base = SIDES[side]['tank']
    paint = tank_finish(scale(base, 1.25 if apc else 1.36), seed, strength=0.81)
    edge = tank_finish(scale(base, 0.82), seed + 1, strength=0.57)
    rubber = tank_finish((0.135, 0.13, 0.12), seed, 'tank_track', repeat=0.83, strength=0.26)
    grille, glass = (0.09, 0.10, 0.095), (0.18, 0.25, 0.27)
    S = Sprite(f'{kind}_{side}_hull', length, width, 43)
    centres = [-2.3, -0.96, 2.08] if apc else [-1.52, 1.46]
    for sign in (-1, 1):
        y = sign * (wy - (0.23 if apc else 0.19))
        for x in centres:
            half = 0.57 if apc else 0.43
            S.box(x, y, half, 0.23 if apc else 0.19, 0, 0.99 if apc else 0.88, 0.12, rubber)
            for i in range(6):
                S.box(x + (i - 2.5) * half * 0.3, y, 0.019, 0.16, 0, 1.00 if apc else 0.89, 0.009, grille)
        for x in centres:
            S.box(x, sign * (wy - 0.43), 0.66 if apc else 0.52, 0.16, 0, 1.17 if apc else 1.07, 0.065, edge)
        S.box(-lx + 0.14, sign * (wy - 0.5), 0.09, 0.085, 0, 1.23, 0.022, (0.48, 0.16, 0.12))

    if apc:
        # Tall troop compartment, bevelled bow, rear ramp and two rectangular access hatches.
        hull = [(-3.23, -1.06), (-2.8, -1.18), (1.62, -1.17), (3.31, -0.71),
                (3.31, 0.71), (1.62, 1.17), (-2.8, 1.18), (-3.23, 1.06)]
        S.prism(hull, 0, 1.87, 0.16, paint, profile='lin')
        S.ramp([(1.53, -1.17), (3.31, -0.71), (3.31, 0.71), (1.53, 1.17)],
               lambda X, Y: 1.87 - np.clip((X - 1.53) / 1.78, 0, 1) * 0.83, paint, mode='set')
        S.box(-1.24, 0, 1.37, 0.91, 1.82, 1.98, 0.085, edge)
        S.box(-3.08, 0, 0.17, 0.92, 0, 1.92, 0.05, paint)
        for sign in (-1, 1):
            S.box(-1.32, sign * 0.47, 0.89, 0.31, 0, 2.04, 0.06, paint)
            S.box(-2.04, sign * 0.46, 0.04, 0.21, 0, 2.07, 0.018, grille)
            S.box(-2.94, sign * 0.75, 0.16, 0.08, 0, 2.00, 0.03, grille)
            S.box(1.88, sign * 0.53, 0.12, 0.31, 0, 1.75, 0.035, grille)
            S.box(1.94, sign * 0.53, 0.047, 0.24, 0, 1.77, 0.02, glass)
            for x in (-2.54, -2.42, -2.30, -2.18):
                S.box(x, sign * 0.99, 0.026, 0.11, 0, 1.97, 0.01, grille)
        S.disk(0.93, -0.45, 0.30, 0, 1.98, 0.05, paint)
        S.box(0.97, 0.56, 0.40, 0.25, 0, 1.96, 0.043, grille)
        for x in (0.69, 0.83, 0.97, 1.11, 1.25):
            S.box(x, 0.56, 0.026, 0.24, 0, 1.99, 0.012, paint)
    else:
        # Flat hood and split windscreen, low rear cargo shelf, spare tyre and roof ring.
        S.box(-0.05, 0, 2.29, 0.86, 0, 1.11, 0.14, paint)
        S.box(0.06, 0, 1.04, 0.91, 0, 1.75, 0.12, paint)
        S.prism([(0.95, -0.75), (1.96, -0.75), (2.32, -0.60), (2.32, 0.60), (1.96, 0.75), (0.95, 0.75)],
                0, 1.37, 0.085, paint, profile='lin')
        S.box(2.26, 0, 0.055, 0.51, 0, 1.36, 0.018, grille)
        for sign in (-1, 1):
            S.box(1.01, sign * 0.43, 0.24, 0.36, 0, 1.71, 0.055, grille)
            S.box(1.04, sign * 0.43, 0.17, 0.30, 0, 1.73, 0.042, glass)
            S.box(0.83, sign * 0.97, 0.11, 0.12, 0, 1.46, 0.027, edge)
            for i in range(5):
                S.box(1.51 + i * 0.095, sign * 0.39, 0.025, 0.21, 0, 1.39, 0.013, grille)
        S.disk(-1.72, -0.3, 0.41, 0, 1.38, 0.091, rubber)
        S.disk(-1.72, -0.3, 0.21, 0, 1.41, 0.035, edge)
        S.box(-1.71, 0.48, 0.30, 0.20, 0, 1.47, 0.06, edge)
        S.disk(-0.48, 0, 0.45, 0, 1.82, 0.04, edge)
        S.disk(-0.48, 0, 0.32, 0, 1.75, 0.03, grille, mode='set')
    for sign in (-1, 1):
        S.disk(lx - (0.29 if apc else 0.21), sign * 0.57, 0.085, 0, 1.24 if apc else 1.41, 0.03, (0.73, 0.66, 0.49))
    if side == 'red':
        S.box(0.24 if apc else 0.35, 0, 0.07, 0.84 if apc else 0.82,
              0, 1.94 if apc else 1.79, 0.015, RED)
    S.meta = dict(kind='hull', len=length, wid=width, pivot=[0 if apc else -0.48, 0])
    return weather_tank(S, seed)


def light_vehicles():
    sprites = []
    for i, side in enumerate(('blue', 'red')):
        sprites += [light_vehicle('apc', side, 138 + i), light_vehicle('humvee', side, 141 + i)]
        mount = Sprite(f'humvee_{side}_turret', 2.32, 1.1, 58, pad=0.12)
        steel = (0.16, 0.17, 0.16)
        paint = tank_finish(scale(SIDES[side]['tank'], 1.22), 25 + i)
        mount.disk(0, 0, 0.38, 0, 2.06, 0.067, paint)
        mount.box(0.16, 0, 0.34, 0.12, 0, 2.21, 0.039, steel)
        mount.box(-0.04, 0.22, 0.22, 0.12, 0, 2.16, 0.033, paint)
        mount.tube((0.25, 0), (1.05, 0), 0.081, 0.049, 2.12, 2.12, steel)
        mount.box(1.04, 0, 0.09, 0.075, 0, 2.20, 0.021, steel)
        mount.meta = dict(kind='turret', muzzle=1.13)
        sprites.append(weather_tank(mount, 142 + i))
    return sprites


# --------------------------------------------------------------------------------------------- soldiers
SOL_UNIT = 0.48         # m of real figure per unit of the game's soldier size (figures are drawn about 2x life size)
SOL_UNIT_PRONE = 0.78   # prone and fallen figures, drawn about 1.3x life size (2x would make them 5 m long)
SOL_SIZE = {'stand': (2.8, 1.0), 'crouch': (2.8, 1.0), 'prone': (3.6, 1.1), 'down': (2.6, 1.7)}
SOL_STANCES = ('stand', 'crouch', 'prone')
SOL_WEAPONS = ('rifle', 'sniper', 'rocket', 'lmg')      # lmg: the commandos' machine gun, and the commandos' own kit with it
WADI_UNIFORMS = {
    'marine': dict(uni=(0.57, 0.54, 0.40), leg=(0.51, 0.49, 0.35), kit=(0.42, 0.41, 0.27), helm=(0.65, 0.60, 0.45), boot=(0.49, 0.40, 0.29)),
    'fighter': dict(uni=(0.43, 0.32, 0.24), leg=(0.57, 0.50, 0.40), kit=(0.34, 0.30, 0.25), helm=(0.69, 0.64, 0.54), boot=(0.31, 0.25, 0.21)),
}
WADI_WEAPONS = {'marine': ('rifle', 'sniper', 'hmg'), 'fighter': ('rifle', 'rocket')}


def _sol_colours(side, seed, dim=1.0):
    c = WADI_UNIFORMS[side] if side in WADI_UNIFORMS else SIDES[side]
    d = lambda col: tuple(v * dim for v in col)
    helm = paint(d(c['helm']), None, seed + 1, 0.12)
    return dict(side=side, uni=paint(d(c['uni']), None, seed, 0.3), leg=paint(d(c['leg']), None, seed + 2, 0.35), kit=d(c['kit']),
                helm=helm, rim=d(scale(c['helm'], 0.7)), boot=d(c['boot']))


def _sol_sprite(name, stance):
    w, h = SOL_SIZE[stance]
    return Sprite(name, w, h, 42 if name.startswith('wadi_') else 64, pad=0.15)


def _sol_done(S, stance):
    S.meta = {'kind': 'soldier', 'unit': SOL_UNIT if stance in ('stand', 'crouch') else SOL_UNIT_PRONE}
    return S.finish(0.0, 0)


def _helmet(S, c, x, y, z):
    """Helmet from above: brim and dome, a little longer than it is wide, in the side's colour."""
    if c['side'] == 'fighter':
        S.ellipsoid(x, y, 0.143, 0.135, z, 0.13, SKIN)
        S.ellipsoid(x - 0.035, y, 0.155, 0.15, z + 0.075, 0.095, c['helm'])
        for sy in (-1, 1):
            S.tube((x - 0.155, y + sy * 0.02), (x - 0.072, y + sy * 0.12), 0.024, 0.019, z + 0.13, z + 0.15, c['rim'])
        return
    S.ellipsoid(x, y, 0.182, 0.162, z, 0.07, c['rim'])
    S.ellipsoid(x + 0.005, y, 0.152, 0.136, z + 0.03, 0.19, c['helm'])


def _beret(S, c, x, y, z):
    """A commando's beret from above: a flat cloth cap pulled down to one side, a badge at the front."""
    S.ellipsoid(x, y, 0.158, 0.15, z, 0.1, SKIN)                                   # the head under it
    S.ellipsoid(x - 0.01, y + 0.03, 0.175, 0.19, z + 0.07, 0.075, c['rim'], rot=0.35)
    S.disk(x + 0.11, y - 0.07, 0.03, z + 0.1, z + 0.13, 0.01, (0.72, 0.62, 0.3), n=10)


def _arm(S, c, sh, el, hand, z_sh, z_el, z_hand):
    S.tube(sh, el, 0.074, 0.063, z_sh, z_el, c['uni'])
    S.tube(el, hand, 0.063, 0.05, z_el, z_hand, c['uni'])
    S.disk(hand[0], hand[1], 0.05, 0, z_hand + 0.05, 0.02, SKIN, n=12)


def _gun(S, kind, butt, ang, z, prone):
    """Shouldered long arm from the butt along ang at height z. Returns where the firing and the supporting hand go."""
    ca, sa = math.cos(ang), math.sin(ang)
    P = lambda d, o=0.0: (butt[0] + ca * d - sa * o, butt[1] + sa * d + ca * o)
    if kind == 'sniper':
        S.tube(P(0), P(0.36), 0.046, 0.036, z, z, WOOD)                               # stock
        S.tube(P(0.34), P(0.66), 0.036, 0.032, z + 0.005, z + 0.005, GUN)             # action
        S.tube(P(0.64), P(1.22), 0.021, 0.017, z, z, GUN)                             # long barrel
        S.tube(P(1.2), P(1.29), 0.03, 0.03, z, z, GUN2)                               # muzzle brake
        S.tube(P(0.36), P(0.7), 0.026, 0.026, z + 0.07, z + 0.07, GUN2)               # telescopic sight
        S.tube(P(0.68), P(0.76), 0.036, 0.036, z + 0.07, z + 0.07, GUN2)
        for o in (-1, 1):                                                              # bipod: splayed when prone, folded otherwise
            if prone: S.tube(P(0.92), P(1.0, o * 0.17), 0.013, 0.013, z - 0.03, 0.02, GUN)
            else: S.tube(P(0.7, o * 0.03), P(0.95, o * 0.03), 0.011, 0.011, z - 0.03, z - 0.03, GUN)
        return P(0.36, 0.045), P(0.78, -0.04)
    if kind in ('lmg', 'hmg'):
        S.tube(P(0), P(0.27), 0.047, 0.038, z, z, GUN2)                               # stock
        S.tube(P(0.25), P(0.64), 0.046, 0.043, z + 0.008, z + 0.008, GUN)             # long receiver, its feed cover on top
        S.box(*P(0.44), 0.11, 0.03, 0, z + 0.085, 0.012, GUN2, rot=ang)
        S.box(*P(0.46, -0.085), 0.085, 0.05, 0, z + 0.03, 0.02, (0.21, 0.24, 0.18), rot=ang)   # the ammunition box hung on its left
        S.tube(P(0.62), P(0.92), 0.036, 0.034, z, z, GUN2)                            # barrel jacket
        S.tube(P(0.9), P(1.1), 0.026, 0.023, z, z, GUN)                               # heavy barrel
        S.tube(P(1.08), P(1.15), 0.033, 0.03, z, z, GUN2)                             # flash hider
        S.tube(P(0.56), P(0.8), 0.013, 0.013, z + 0.1, z + 0.1, GUN2)                 # carrying handle
        for o in (-1, 1):                                                              # bipod: down when prone, folded back otherwise
            if prone: S.tube(P(0.98), P(1.07, o * 0.2), 0.014, 0.014, z - 0.03, 0.02, GUN)
            else: S.tube(P(0.74, o * 0.04), P(1.0, o * 0.04), 0.012, 0.012, z - 0.04, z - 0.04, GUN)
        return P(0.3, 0.045), P(0.72, -0.045)
    S.tube(P(0), P(0.25), 0.042, 0.034, z, z, GUN2)                                   # stock
    S.tube(P(0.23), P(0.53), 0.037, 0.035, z + 0.008, z + 0.008, GUN)                 # receiver
    S.tube(P(0.51), P(0.75), 0.034, 0.03, z, z, GUN2)                                 # handguard
    S.tube(P(0.73), P(0.88), 0.017, 0.017, z, z, GUN)                                 # barrel
    S.box(*P(0.38), 0.055, 0.02, 0, z + 0.075, 0.01, (0.05, 0.05, 0.06), rot=ang)     # optic
    return P(0.28, 0.045), P(0.62, -0.042)


def _launcher(S, a, b, z):
    """Shoulder-fired rocket launcher: tube with a flared venturi behind and the rocket's nose in front."""
    tube = (0.25, 0.28, 0.20)
    d = (b[0] - a[0], b[1] - a[1]); P = lambda t: (a[0] + d[0] * t, a[1] + d[1] * t)
    S.tube(a, b, 0.052, 0.052, z, z, tube)
    S.tube(P(0.0), P(0.1), 0.075, 0.055, z, z, scale(tube, 0.75))                      # venturi
    S.tube(P(0.42), P(0.5), 0.062, 0.062, z, z, WOOD)                                 # heat shield
    S.tube(P(0.94), P(1.0), 0.06, 0.06, z, z, scale(tube, 0.7))
    S.tube(P(1.0), P(1.17), 0.068, 0.02, z, z, (0.34, 0.36, 0.30))                    # warhead
    S.box(*P(0.66), 0.04, 0.02, 0, z + 0.09, 0.01, (0.05, 0.05, 0.06), rot=math.atan2(d[1], d[0]))   # sight


def _scrim(S, c, cx, cy, rx, ry, z, seed):
    """A sniper's camouflage veil: ragged scraps over the back and shoulders."""
    rnd = random.Random(seed)
    base = c['kit']
    for _ in range(34):
        a = rnd.random() * 6.283; d = math.sqrt(rnd.random())
        x, y = cx + math.cos(a) * rx * d, cy + math.sin(a) * ry * d
        col = mixc(mixc(base, (0.30, 0.31, 0.20), rnd.random() * 0.8), (0.42, 0.37, 0.25), rnd.random() * 0.45)
        S.ellipsoid(x, y, rnd.uniform(0.045, 0.085), rnd.uniform(0.035, 0.06), z - 0.06 * d, rnd.uniform(0.04, 0.07), col, rot=rnd.random() * 3.14)


def soldier_body(name, side, stance, weapon, seed):
    """Upper body seen from above, facing +x: back and shoulders, pack, arms, weapon, helmet. The legs are a
    separate sprite (soldier_legs) drawn underneath, so they can be animated under any weapon."""
    commando = weapon == 'lmg'                                       # dark kit, a beret, webbing and no pack
    c = _sol_colours(side, seed, 0.72 if commando else 1.0); uni, kit = c['uni'], c['kit']
    hat = _beret if commando else _helmet
    S = _sol_sprite(name, stance)
    if stance == 'prone':
        S.ellipsoid(-0.05, 0, 0.43, 0.215, 0.05, 0.21, uni)                                             # back
        for sy in (-1, 1): S.ellipsoid(0.2, sy * 0.2, 0.105, 0.09, 0.08, 0.17, uni)                     # shoulders
        if commando:
            for sy in (-1, 1): S.box(-0.16, sy * 0.13, 0.07, 0.05, 0, 0.31, 0.03, scale(kit, 0.8))      # pouches on his belt
        else:
            S.box(-0.12, 0, 0.17, 0.15, 0, 0.36, 0.05, kit)                                             # pack
            S.box(-0.12, 0, 0.012, 0.15, 0, 0.365, 0, scale(kit, 1.5))
        if weapon == 'sniper': _scrim(S, c, -0.02, 0, 0.42, 0.27, 0.4, seed)
        if weapon == 'rocket':
            _launcher(S, (-0.3, 0.25), (0.82, 0.215), 0.36)
            _arm(S, c, (0.2, 0.22), (0.38, 0.4), (0.5, 0.29), 0.2, 0.1, 0.22)
            _arm(S, c, (0.2, -0.22), (0.52, -0.3), (0.7, 0.13), 0.2, 0.1, 0.22)
        else:
            grip, fore = _gun(S, weapon, (0.3, 0.14), -0.075, 0.2, True)
            _arm(S, c, (0.2, 0.22), (0.4, 0.38), grip, 0.2, 0.1, 0.16)
            _arm(S, c, (0.2, -0.22), (0.56, -0.33), fore, 0.2, 0.1, 0.16)
        hat(S, c, 0.47, 0.0, 0.1)
        return _sol_done(S, stance)
    crouch = stance == 'crouch'
    top = 1.02 if crouch else 1.42                       # shoulder height
    ln = 0.1 if crouch else 0.0                          # a kneeling man leans forward: more of his back shows
    S.ellipsoid(ln - 0.03 - (0.05 if crouch else 0), 0, 0.2 if crouch else 0.155, 0.262, top - 0.2, 0.2, uni)      # back and chest
    for sy in (-1, 1): S.ellipsoid(ln, sy * 0.225, 0.1, 0.092, top - 0.15, 0.16, uni)                              # shoulders
    px = ln - (0.27 if crouch else 0.2)
    if commando:
        for sy in (-1, 1): S.box(px + 0.04, sy * 0.13, 0.06, 0.05, 0, top - 0.09, 0.03, scale(kit, 0.8))            # pouches on his belt
    else:
        S.box(px, 0, 0.13 if crouch else 0.1, 0.15, 0, top - 0.03, 0.05, kit)                                       # pack
        S.box(px, 0, 0.012, 0.15, 0, top - 0.025, 0, scale(kit, 1.5))
    for sy in (-1, 1): S.tube((px + 0.08, sy * 0.115), (ln + 0.1, sy * 0.125), 0.027, 0.027, top - 0.01, top - 0.035, kit)   # straps
    if weapon == 'sniper': _scrim(S, c, ln - 0.1, 0, 0.24, 0.3, top + 0.04, seed)
    if weapon == 'rocket':
        _launcher(S, (ln - 0.52, 0.225), (ln + 0.6, 0.205), top + 0.05)
        _arm(S, c, (ln, 0.25), (ln + 0.17, 0.37), (ln + 0.3, 0.29), top - 0.06, top - 0.22, top - 0.06)
        _arm(S, c, (ln, -0.25), (ln + 0.28, -0.13), (ln + 0.47, 0.125), top - 0.06, top - 0.22, top - 0.06)
    else:
        wz = top - 0.07
        grip, fore = _gun(S, weapon, (ln + 0.06, 0.17), -0.09, wz, False)
        _arm(S, c, (ln, 0.25), (ln + 0.17, 0.34), grip, top - 0.06, top - 0.24, wz - 0.045)
        _arm(S, c, (ln, -0.25), (ln + 0.31, -0.2), fore, top - 0.06, top - 0.24, wz - 0.045)
    hat(S, c, ln + 0.075, 0.0, top + 0.09)
    return _sol_done(S, stance)


def soldier_legs(name, side, stance, frame, seed):
    """Legs and boots for a stance; frames 1 and 2 are the two halves of a stride (or crawl)."""
    c = _sol_colours(side, seed); leg, boot = c['leg'], c['boot']
    S = _sol_sprite(name, stance)
    f = (0, 1, -1)[frame]
    def shoe(x, y, rot=0.0, z=0.12): S.box(x, y, 0.135, 0.056, 0, z, 0.04, boot, rot=rot)
    if stance == 'prone':
        S.ellipsoid(-0.38, 0, 0.17, 0.2, 0.04, 0.17, leg)                                                 # seat
        for sy in (-1, 1):
            hip = (-0.4, sy * 0.1)
            if f == sy:                                                                                   # crawl: this knee drawn up
                knee, foot = (-0.66, sy * 0.4), (-0.98, sy * 0.3)
                S.tube(hip, knee, 0.1, 0.086, 0.1, 0.1, leg); S.tube(knee, foot, 0.086, 0.07, 0.1, 0.08, leg)
                shoe(-1.07, sy * 0.3, rot=sy * 0.2)
            else:
                mid, foot = (-0.72, sy * 0.15), (-1.06, sy * 0.2)
                S.tube(hip, mid, 0.1, 0.086, 0.1, 0.1, leg); S.tube(mid, foot, 0.086, 0.07, 0.1, 0.08, leg)
                shoe(-1.16, sy * 0.215, rot=sy * 0.22)
    elif stance == 'crouch':
        fw = -1 if f >= 0 else 1                                                                          # side of the raised knee
        reach = 0.38 if f == 0 else 0.46
        S.tube((0.0, fw * 0.11), (reach - 0.04, fw * 0.15), 0.085, 0.076, 0.5, 0.46, leg)                 # thigh of the raised knee
        shoe(reach + 0.03, fw * 0.15, z=0.13)
        back = -0.4 - (0.08 if f else 0)
        S.tube((0.0, -fw * 0.11), (0.1, -fw * 0.14), 0.085, 0.076, 0.46, 0.14, leg)                       # the knee on the ground
        S.tube((0.1, -fw * 0.14), (back + 0.08, -fw * 0.13), 0.072, 0.064, 0.1, 0.09, leg)                # shin laid back
        shoe(back, -fw * 0.13, z=0.14)
    else:
        for sy in (-1, 1):
            if f == 0:                                                                                    # at rest: left foot a little forward
                shoe(0.15 if sy < 0 else -0.13, sy * 0.115)
            else:
                x = 0.36 * f * -sy                                                                        # stride
                S.tube((0.0, sy * 0.1), (x * 0.8, sy * 0.11), 0.082, 0.068, 0.85, 0.22, leg)
                shoe(x + (0.04 if x > 0 else -0.04), sy * 0.11)
    return _sol_done(S, stance)


def soldier_down(name, side, variant, seed):
    """A casualty lying sprawled. 0: face down, one arm flung forward, rifle dropped. 1: on his back, arms out,
    one knee up, helmet rolled away."""
    c = _sol_colours(side, seed, 0.84); uni, leg, kit, boot = c['uni'], c['leg'], c['kit'], c['boot']
    S = _sol_sprite(name, 'down')
    def limb(pts, r0, r1, col, z=0.09):
        for i in range(len(pts) - 1):
            S.tube(pts[i], pts[i + 1], lerp(r0, r1, i / (len(pts) - 1)), lerp(r0, r1, (i + 1) / (len(pts) - 1)), z, z, col)
    def shoe(x, y, rot): S.box(x, y, 0.14, 0.064, 0, 0.13, 0.04, boot, rot=rot)
    def hand(x, y): S.disk(x, y, 0.052, 0, 0.12, 0.02, SKIN, n=12)
    if variant == 0:
        S.ellipsoid(0.0, 0.0, 0.43, 0.235, 0.04, 0.2, uni, rot=0.12)
        S.ellipsoid(-0.36, -0.05, 0.18, 0.2, 0.04, 0.17, leg)
        S.box(-0.08, -0.01, 0.17, 0.15, 0, 0.34, 0.05, kit, rot=0.12)
        limb([(-0.38, 0.06), (-0.75, 0.3), (-1.02, 0.5)], 0.105, 0.074, leg); shoe(-1.1, 0.56, 0.65)
        limb([(-0.38, -0.14), (-0.74, -0.24), (-1.08, -0.2)], 0.105, 0.074, leg); shoe(-1.18, -0.19, -0.15)
        limb([(0.22, 0.24), (0.52, 0.42), (0.86, 0.36)], 0.078, 0.054, uni); hand(0.9, 0.35)
        limb([(0.2, -0.2), (0.3, -0.52), (0.04, -0.64)], 0.078, 0.054, uni); hand(0.0, -0.66)
        _helmet(S, c, 0.5, 0.07, 0.06)
        S.tube((0.42, 0.7), (1.14, 0.56), 0.02, 0.018, 0.04, 0.04, GUN)                                  # the dropped rifle
        S.tube((0.3, 0.725), (0.62, 0.66), 0.038, 0.032, 0.045, 0.045, GUN2)
    else:
        S.ellipsoid(0.0, 0.0, 0.42, 0.24, 0.04, 0.2, uni, rot=-0.1)
        S.ellipsoid(0.08, -0.01, 0.24, 0.17, 0.08, 0.19, kit, rot=-0.1)                                  # chest rig
        S.ellipsoid(-0.36, 0.04, 0.18, 0.2, 0.04, 0.17, leg)
        limb([(-0.4, 0.14), (-0.76, 0.2), (-1.1, 0.14)], 0.105, 0.074, leg); shoe(-1.2, 0.13, 0.1)
        S.tube((-0.4, -0.08), (-0.68, -0.3), 0.105, 0.092, 0.1, 0.42, leg)                               # knee drawn up
        S.tube((-0.68, -0.3), (-0.9, -0.42), 0.09, 0.074, 0.42, 0.1, leg); shoe(-0.98, -0.47, -0.5)
        limb([(0.2, 0.22), (0.12, 0.56), (0.42, 0.72)], 0.078, 0.054, uni); hand(0.46, 0.74)
        limb([(0.2, -0.24), (-0.02, -0.52), (-0.3, -0.6)], 0.078, 0.054, uni); hand(-0.35, -0.61)
        S.ellipsoid(0.5, -0.06, 0.12, 0.105, 0.04, 0.15, (0.24, 0.18, 0.13))                             # bare head
        S.ellipsoid(0.535, -0.065, 0.085, 0.08, 0.06, 0.14, scale(SKIN, 0.86))
        _helmet(S, c, 0.86, -0.45, 0.0)
        S.tube((-0.25, 0.74), (0.3, 0.6), 0.036, 0.03, 0.045, 0.045, GUN2)
        S.tube((0.28, 0.605), (0.6, 0.53), 0.018, 0.018, 0.04, 0.04, GUN)
    return _sol_done(S, 'down')


def soldiers():
    """Infantry: sol_<side>_<stance>_<weapon> bodies, legs_<side>_<stance>_<frame>, sol_<side>_down_<variant>."""
    sp, seed = [], 800
    for side in ('blue', 'red'):
        for stance in SOL_STANCES:
            for w in SOL_WEAPONS[:3]:
                seed += 1; sp.append(soldier_body(f'sol_{side}_{stance}_{w}', side, stance, w, seed))
            # (weapons added since take seeds of their own: the running one also shapes the snipers' veils, which
            # must stay as they were when they were repainted)
            for k, w in enumerate(SOL_WEAPONS[3:]):
                sp.append(soldier_body(f'sol_{side}_{stance}_{w}', side, stance, w, 900 + seed * 7 + k))
            for f in range(3):
                seed += 1; sp.append(soldier_legs(f'legs_{side}_{stance}_{f}', side, stance, f, seed))
        for v in range(2):
            seed += 1; sp.append(soldier_down(f'sol_{side}_down_{v}', side, v, seed))
    return sp


# --------------------------------------------------------------------------------------------- props
def mortar_prop(name='prop_mortar'):
    """A mortar set up to fire, facing +x: baseplate, tube raised on its bipod, a sight, and bombs laid out beside an
    open ammunition box. Drawn at the soldiers' scale."""
    S = Sprite(name, 1.9, 1.5, 64, pad=0.15)
    steel, olive, box = (0.2, 0.21, 0.19), (0.27, 0.3, 0.2), (0.32, 0.3, 0.19)
    S.disk(-0.42, 0, 0.27, 0, 0.06, 0.02, steel, n=28)                                  # baseplate, and the ribs across it
    for a in (0.0, 1.05, 2.1): S.box(-0.42, 0, 0.25, 0.022, 0, 0.085, 0.01, scale(steel, 1.35), rot=a)
    S.tube((-0.42, 0), (0.42, 0), 0.062, 0.058, 0.1, 0.95, olive)                       # the tube, rising to its muzzle
    S.tube((0.38, 0), (0.46, 0), 0.07, 0.07, 0.93, 1.0, scale(olive, 0.7))             # muzzle ring
    S.disk(0.44, 0, 0.045, 0.98, 1.0, 0.0, (0.03, 0.03, 0.03), n=14)                   # the bore
    for o in (-1, 1): S.tube((0.2, 0), (0.46, o * 0.4), 0.02, 0.018, 0.62, 0.02, steel)  # bipod legs, and the feet they stand on
    for o in (-1, 1): S.disk(0.46, o * 0.4, 0.045, 0, 0.03, 0.01, steel, n=10)
    S.tube((0.2, -0.16), (0.2, 0.16), 0.016, 0.016, 0.6, 0.6, scale(steel, 1.3))        # the cross bar, with the sight on its left
    S.box(0.14, 0.13, 0.04, 0.03, 0, 0.72, 0.01, (0.08, 0.08, 0.09))
    S.box(-0.2, -0.52, 0.2, 0.12, 0, 0.16, 0.02, box, rot=0.12)                         # an open ammunition box
    S.box(-0.2, -0.52, 0.17, 0.09, 0, 0.165, 0.0, scale(box, 0.45), rot=0.12)
    for i in range(3):                                                                  # bombs laid ready: body, tail fins
        bx, by = 0.1 + i * 0.01, -0.44 - i * 0.1
        S.tube((bx - 0.06, by), (bx + 0.08, by), 0.038, 0.02, 0.06, 0.06, (0.33, 0.36, 0.26))
        S.tube((bx - 0.15, by), (bx - 0.06, by), 0.014, 0.014, 0.05, 0.05, steel)
        S.box(bx - 0.16, by, 0.02, 0.035, 0, 0.07, 0.0, steel)
    S.meta = {'kind': 'prop', 'unit': SOL_UNIT}
    return S.finish(0.0, 0)


def scenery_props():
    with Image.open(os.path.join(ROOT, 'tools', 'art', 'farm_wood.webp')) as im:
        wood = np.asarray(im.convert('RGB'), np.float32) / 255
    h, w = wood.shape[:2]

    def grain(x0, y0, turn=0.0, tone=1.0):
        ca, sa = math.cos(turn), math.sin(turn)

        def sample(X, Y):
            x, y = X - x0, Y - y0
            u = ((x * ca + y * sa) / 1.4 + 0.5) % 1.0
            v = ((-x * sa + y * ca) / 1.4 + 0.5) % 1.0
            return np.clip(wood[(v * h).astype(int) % h, (u * w).astype(int) % w] * tone, 0, 1)

        return sample

    crates = Sprite('prop_farm_crates', 3.0, 2.0, 62, pad=0.14)
    for cx, cy, hx, hy, z, tone in [(-0.68, -0.09, 0.70, 0.49, 0.57, 0.96), (0.72, -0.37, 0.57, 0.42, 0.48, 1.08),
                                    (0.62, 0.52, 0.51, 0.33, 0.40, 0.85), (-0.64, -0.13, 0.50, 0.34, 1.02, 1.02)]:
        crates.box(cx, cy, hx, hy, 0, z, 0.035, grain(cx, cy, tone=tone * 0.73))
        for i in range(4):
            py = cy + (i - 1.5) * hy * 0.43
            crates.box(cx, py, hx - 0.05, hy * 0.20, z, z + 0.025, 0.018, grain(cx, py + i * 0.12, tone=tone + i * 0.02))
        for sign in (-1, 1):
            px = cx + sign * (hx - 0.12)
            crates.box(px, cy, 0.06, hy - 0.025, z, z + 0.065, 0.018, grain(px, cy, math.pi / 2, tone * 0.9))

    barrels = Sprite('prop_farm_barrels', 2.0, 2.0, 62, pad=0.14)
    for cx, cy, radius, z, a in [(-0.45, -0.34, 0.37, 0.86, 0.18), (0.42, -0.37, 0.34, 0.76, -0.35),
                                 (0.04, 0.43, 0.40, 0.91, 0.59)]:
        barrels.disk(cx, cy, radius, 0, z, 0.075, (0.29, 0.27, 0.22))
        barrels.disk(cx, cy, radius * 0.89, z, z + 0.015, 0.015, grain(cx, cy, a))
        for q, k in [(-0.35, 0.76), (0.29, 0.83)]:
            px, py = cx - math.sin(a) * radius * q, cy + math.cos(a) * radius * q
            barrels.box(px, py, radius * k, 0.012, z, z + 0.019, 0.002, (0.22, 0.17, 0.12), rot=a)

    grave = Sprite('prop_church_grave', 1.1, 2.1, 72, pad=0.12)
    grave.box(0, 0.10, 0.46, 0.87, 0, 0.08, 0.055, (0.32, 0.32, 0.26))
    grave.box(0, 0.10, 0.38, 0.78, 0, 0.13, 0.05, paint((0.56, 0.53, 0.45), None, 183, 0.25))
    grave.box(0, -0.68, 0.43, 0.14, 0, 0.47, 0.08, paint((0.65, 0.62, 0.54), None, 184, 0.25))
    grave.box(0, -0.68, 0.35, 0.076, 0, 0.50, 0.035, (0.66, 0.64, 0.58))

    fruit = Sprite('prop_orchard_spill', 3.4, 2.0, 72, pad=0.14)
    fruit.box(-0.81, -0.13, 0.57, 0.41, 0, 0.26, 0.035, grain(-0.8, 0, tone=0.94), rot=-0.22)
    fruit.box(-0.72, -0.15, 0.46, 0.31, 0.26, 0.29, 0.02, grain(-0.8, 0, tone=0.58), rot=-0.22)
    for py in (-0.39, 0.19):
        fruit.box(-0.72, py, 0.52, 0.042, 0.27, 0.43, 0.014, grain(-0.8, py, tone=1.12), rot=-0.22)
    for px, py, angle in [(0.18, 0.62, -0.4), (0.82, -0.47, 0.38)]:
        fruit.box(px, py, 0.29, 0.057, 0, 0.052, 0.012, grain(px, py, angle), rot=angle)
    rand = random.Random(211)
    apples = ((0.65, 0.24, 0.14), (0.37, 0.45, 0.19), (0.65, 0.48, 0.20))
    for i in range(30):
        x = rand.uniform(-0.65, 1.48)
        y = rand.uniform(-0.46, 0.57) * (0.65 + (x + 0.65) * 0.29)
        size = rand.uniform(0.046, 0.088)
        fruit.ellipsoid(x, y, size, size * 0.88, 0.29 if x < -0.25 else 0, size * 0.85, apples[i % 3])

    for prop in (crates, barrels, grave, fruit):
        prop.meta = {'kind': 'prop'}
    return [crates.finish(), barrels.finish(), grave.finish(), fruit.finish()]


def props():
    return [mortar_prop(), *scenery_props()]


# --------------------------------------------------------------------------------------------- trees
# crown radius (m) and foliage of the six broadleaf crowns; the torn trees and stumps reuse them
TREES = [(3.6, 'ash'), (4.2, 'oak'), (4.7, 'beech'), (5.1, 'oak'), (5.5, 'ash'), (3.9, 'beech')]
LEAF = {  # shade, mid, sunlit
    'oak': ((0.12, 0.185, 0.08), (0.205, 0.285, 0.12), (0.32, 0.385, 0.165)),
    'ash': ((0.15, 0.215, 0.09), (0.255, 0.33, 0.14), (0.385, 0.44, 0.195)),
    'beech': ((0.11, 0.195, 0.10), (0.19, 0.30, 0.145), (0.295, 0.405, 0.195)),
}
CROWN_BASE = 1.8     # height of the crown's skirt above the sprite's base: limbs and the trunk top sit below it


def _leaf(kind, t, seed):
    """Foliage colour function: t 0 (shaded) .. 1 (sunlit), speckled leaf by leaf; the lighter leaves lean yellow."""
    dark, mid, light = LEAF[kind]
    base = mixc(dark, mid, t * 2) if t < 0.5 else mixc(mid, light, t * 2 - 1)
    def f(X, Y):
        n = vnoise(*X.shape, 3, seed, 2)
        return np.dstack([base[0] * (0.78 + 0.46 * n), base[1] * (0.8 + 0.4 * n), base[2] * (0.84 + 0.3 * n)])
    return f


def _bark(seed, base=BARK):
    def f(X, Y):
        h, w = X.shape
        return np.ones((h, w, 3), np.float32) * np.array(base, np.float32) * (0.8 + 0.4 * vnoise(h, w, 4, seed, 2))[..., None]
    return f


def _limb(S, rnd, p, a, L, r, z, tip=False, depth=2, rise=0.06, leaves=None):
    """A branch as a chain of tapering tubes that forks; tip: splintered pale end; leaves: withered foliage at the end."""
    x, y = p; n = 4
    bark = _bark(rnd.randint(0, 9999))
    for i in range(n):
        a += rnd.uniform(-0.2, 0.2)
        nx, ny = x + math.cos(a) * L / n, y + math.sin(a) * L / n
        r0, r1 = r * (1 - 0.62 * i / n), r * (1 - 0.62 * (i + 1) / n)
        S.tube((x, y), (nx, ny), r0, r1, z + rise * i, z + rise * (i + 1), bark)
        if depth > 0 and i in (1, 2) and rnd.random() < 0.85:
            _limb(S, rnd, (nx, ny), a + rnd.choice((-1, 1)) * rnd.uniform(0.45, 0.9), L * rnd.uniform(0.35, 0.55), r1 * 0.72,
                  z + rise * (i + 1), tip and rnd.random() < 0.5, depth - 1, rise, leaves)
        x, y = nx, ny
    zt = z + rise * n
    if tip:
        for _ in range(3):
            b = a + rnd.uniform(-0.5, 0.5); l = rnd.uniform(0.12, 0.3)
            S.tube((x, y), (x + math.cos(b) * l, y + math.sin(b) * l), r * 0.4, 0.012, zt + 0.02, zt + 0.02, SPLINTER)
    if leaves:
        for _ in range(rnd.randint(3, 6)):
            b = rnd.random() * 6.283; d = rnd.uniform(0, 0.55); rr = rnd.uniform(0.22, 0.42)
            S.ellipsoid(x + math.cos(b) * d, y + math.sin(b) * d, rr, rr * rnd.uniform(0.7, 1), zt - 0.05, rr * 0.6,
                        _leaf(leaves, rnd.uniform(0.1, 0.6), rnd.randint(0, 9999)) if rnd.random() < 0.5 else
                        paint(mixc((0.36, 0.33, 0.17), (0.40, 0.29, 0.16), rnd.random()), None, rnd.randint(0, 9999), 0.2))


def tree(name, seed, R, kind, dmg=0.0):
    """Broadleaf crown from above: a lumpy dome of leaf clumps, each studded with smaller bunches, inside a lobed
    outline. dmg > 0: a shell has torn away more than half of it, leaving the trunk top and bare, broken limbs."""
    rnd = random.Random(seed)
    S = Sprite(name, 2 * R + 1.4, 2 * R + 1.4, 30, pad=0.2)
    lobes = [(n, amp, rnd.random() * 6.283) for n, amp in ((2, rnd.uniform(0.04, 0.09)), (3, rnd.uniform(0.03, 0.08)), (5, rnd.uniform(0.03, 0.06)))]
    edge = lambda a: R * (0.9 + sum(amp * math.sin(n * a + ph) for n, amp, ph in lobes))
    Hc = 2.0 + 0.45 * R
    gone_a, gone_w = rnd.random() * 6.283, math.radians(rnd.uniform(100, 125))      # the missing sector (half-width)
    off = lambda a: abs((a - gone_a + math.pi) % (2 * math.pi) - math.pi)
    pts = []
    step = 0.95; rows = int(R / (step * 0.866)) + 2
    for j in range(-rows, rows + 1):                                                 # interior: jittered hexagonal grid
        for i in range(-rows, rows + 1):
            x = (i + 0.5 * (j & 1)) * step + rnd.uniform(-0.25, 0.25); y = j * step * 0.866 + rnd.uniform(-0.25, 0.25)
            cr = rnd.uniform(0.72, 1.15)
            if math.hypot(x, y) + cr * 0.8 <= edge(math.atan2(y, x)): pts.append((x, y, cr))
    ne = int(2 * math.pi * R / 0.75)
    for k in range(ne):                                                              # the outline: clumps that reach it, more or less
        a = (k + rnd.uniform(-0.3, 0.3)) / ne * 6.283; cr = rnd.uniform(0.6, 1.1)
        d = edge(a) - cr * rnd.uniform(0.78, 1.12)
        pts.append((math.cos(a) * d, math.sin(a) * d, cr))
    for x, y, cr in pts:
        d, a = math.hypot(x, y), math.atan2(y, x)
        if dmg > 0 and off(a) < gone_w + rnd.uniform(-0.3, 0.3) and d > 0.9 * rnd.random(): continue
        if dmg > 0 and rnd.random() < 0.12: continue
        fr = min(1.0, d / edge(a))
        zb = CROWN_BASE + Hc * (1 - fr * fr) ** 0.6 * rnd.uniform(0.86, 1.0)
        t = min(1.0, max(0.0, 0.22 + 0.55 * (1 - fr) + rnd.uniform(-0.22, 0.22)))
        S.ellipsoid(x, y, cr, cr * rnd.uniform(0.85, 1.0), zb - cr * 0.4, cr * 0.85, _leaf(kind, t, rnd.randint(0, 9999)), rot=rnd.random() * 3.14)
        for _ in range(rnd.randint(5, 8)):                                           # bunches of leaves on the clump
            rr = rnd.uniform(0.22, 0.42); b = rnd.random() * 6.283; dd = cr * math.sqrt(rnd.random()) * 0.82
            bz = zb - cr * 0.4 + cr * 0.85 * math.sqrt(max(0.0, 1 - (dd / cr) ** 2))
            S.ellipsoid(x + math.cos(b) * dd, y + math.sin(b) * dd, rr, rr * rnd.uniform(0.7, 1.0), bz - rr * 0.35, rr * 0.75,
                        _leaf(kind, min(1.0, max(0.0, t + rnd.uniform(-0.2, 0.35))), rnd.randint(0, 9999)), rot=rnd.random() * 3.14)
    # leaves: break the smooth clumps up, in height (so the sun rakes across them) and in tone
    fol = S.z > BG / 2
    fine, mid = vnoise(S.H, S.W, 5, seed + 1, 2), vnoise(S.H, S.W, 16, seed + 2, 2)
    S.z[fol] += ((fine - 0.5) * 0.3 + (mid - 0.5) * 0.35)[fol]
    S.col[fol] *= (0.74 + 0.5 * fine * (0.6 + 0.4 * mid))[fol][:, None]
    if dmg > 0:
        S.disk(0, 0, 0.42, 0, 1.25, 0.1, _bark(seed), n=20)
        nl = rnd.randint(7, 9)
        for k in range(nl):
            a = k / nl * 6.283 + rnd.uniform(-0.25, 0.25)
            broken = off(a) < gone_w
            L = edge(a) * (rnd.uniform(0.3, 0.62) if broken else rnd.uniform(0.6, 0.8))
            _limb(S, rnd, (math.cos(a) * 0.25, math.sin(a) * 0.25), a, L, rnd.uniform(0.17, 0.24), 1.1, tip=broken, depth=2)
    S.meta = {'kind': 'tree', 'r': R, 'dmg': dmg}
    return S.finish(0.03, seed)


def stump(name, seed, R, kind):
    """What is left of a tree: a splintered stump, with a few limbs of the fallen crown lying round it."""
    rnd = random.Random(seed)
    S = Sprite(name, 2 * R, 2 * R, 30, pad=0.2)
    tr = rnd.uniform(0.4, 0.5); bark = _bark(seed)
    for k in range(6):                                                               # root flare
        a = k / 6 * 6.283 + rnd.uniform(-0.3, 0.3); l = rnd.uniform(0.45, 0.75)
        S.tube((math.cos(a) * tr * 0.6, math.sin(a) * tr * 0.6), (math.cos(a) * (tr + l), math.sin(a) * (tr + l)), 0.2, 0.05, 0.22, 0.0, bark)
    S.disk(0, 0, tr, 0, 0.85, 0.1, bark, n=20)
    S.disk(0, 0, tr * 0.78, 0, 0.9, 0.04, paint(SPLINTER, None, seed, 0.1), n=18)
    for _ in range(14):                                                              # the torn top
        a = rnd.random() * 6.283; d0 = rnd.uniform(0.05, tr * 0.75); l = rnd.uniform(0.12, 0.4)
        S.tube((math.cos(a) * d0, math.sin(a) * d0), (math.cos(a) * (d0 + l), math.sin(a) * (d0 + l)), 0.055, 0.012, 0.95, rnd.uniform(1.1, 1.6),
               mixc(SPLINTER, BARK, rnd.random() * 0.5))
    for k in range(rnd.randint(3, 4)):                                               # fallen limbs
        a0 = k * 6.283 / 3.5 + rnd.uniform(-0.5, 0.5); d0 = rnd.uniform(1.0, 1.9)
        L = min(rnd.uniform(1.9, 3.2), R - 1.1 - d0)
        _limb(S, rnd, (math.cos(a0) * d0, math.sin(a0) * d0), a0 + rnd.uniform(-0.9, 0.9), L, rnd.uniform(0.13, 0.2), 0.14,
              tip=True, depth=2, rise=0.0, leaves=kind if rnd.random() < 0.75 else None)
    for _ in range(46):                                                              # chips and torn leaves
        a = rnd.random() * 6.283; d = rnd.uniform(0.5, R * 0.62) * math.sqrt(rnd.random()) + 0.3
        chip = rnd.random() < 0.5
        col = mixc(SPLINTER, (0.50, 0.42, 0.30), rnd.random()) if chip else mixc((0.30, 0.33, 0.16), (0.38, 0.31, 0.17), rnd.random())
        S.ellipsoid(math.cos(a) * d, math.sin(a) * d, rnd.uniform(0.04, 0.1) if chip else rnd.uniform(0.08, 0.18), rnd.uniform(0.03, 0.07) if chip else rnd.uniform(0.06, 0.13),
                    0.0, 0.05, col, rot=rnd.random() * 3.14)
    S.meta = {'kind': 'tree', 'r': R, 'dmg': 1.0}
    return S.finish(0.03, seed)


def trees():
    sp = [tree(f'tree_{i}', 100 + i, R, kind) for i, (R, kind) in enumerate(TREES)]
    sp += [tree(f'tree_torn_{i}', 200 + i, *TREES[j], dmg=0.5) for i, j in enumerate((1, 2, 3))]
    sp += [stump(f'tree_stump_{i}', 300 + i, 4.5, kind) for i, kind in enumerate(('oak', 'beech'))]
    return sp


# --------------------------------------------------------------------------------------------- Wadi variants
def load_pixelcore(S):
    # The checked-in bake is sufficient to rebuild the atlas.
    S.half = (S.wm / 2, S.hm / 2)
    S.meta['localRelief'] = True
    for channel in ('a', 'n'):
        file = os.path.join(OUT, 'pixelcore', f'{S.name}_{channel}.png')
        with Image.open(file) as source:
            if source.size != (S.W // SS, S.H // SS) or source.mode != 'RGBA':
                raise ValueError(f'{file} does not match the RGBA sprite slot')
            setattr(S, f'img_{channel}', source.copy())
    return S


def wadi_soldiers():
    sprites = []
    for i, (side, weapons) in enumerate(WADI_WEAPONS.items()):
        seed = 2100 + 100 * i
        for j, stance in enumerate(SOL_STANCES):
            for k, weapon in enumerate(weapons):
                name = f'wadi_sol_{side}_{stance}_{weapon}'
                if side == 'marine' and weapon == 'rifle':
                    S = _sol_sprite(name, stance)
                    S.meta = dict(kind='soldier', unit=SOL_UNIT_PRONE if stance == 'prone' else SOL_UNIT)
                    sprites.append(load_pixelcore(S))
                else:
                    sprites.append(soldier_body(name, side, stance, weapon, seed + 10*j + k))
            sprites += [soldier_legs(f'wadi_legs_{side}_{stance}_{f}', side, stance, f, seed + 10*j + 4 + f)
                        for f in range(3)]
        sprites += [soldier_down(f'wadi_sol_{side}_down_{v}', side, v, seed + 35 + v) for v in range(2)]
    return sprites


def wadi_pickup():
    length, width = 4.9, 2.38
    hull = Sprite('wadi_technical_hull', length, width, 44, pad=0.22)
    hull.meta = dict(kind='hull', len=length, wid=width, pivot=[-1.27, 0])
    turret = Sprite('wadi_technical_turret', 2.55, 1.08, 50, pad=0.12)
    turret.meta = dict(kind='turret')
    return [load_pixelcore(hull), load_pixelcore(turret)]


def wadi_scenery():
    sprites = []
    sand, stone, timber = (0.62, 0.52, 0.36), (0.59, 0.57, 0.52), (0.42, 0.30, 0.19)
    steel = (0.39, 0.38, 0.32)

    def prop(name, w, h, draw, ppm=25):
        S = Sprite('wadi_' + name, w, h, ppm, pad=0.12)
        draw(S)
        S.meta = dict(kind='prop', len=w, wid=h)
        sprites.append(S.finish(0.07, len(sprites) + 2450))

    def pixelcore_prop(name, w, h, ppm):
        S = Sprite('wadi_' + name, w, h, ppm, pad=0.12)
        S.meta = dict(kind='prop', len=w, wid=h)
        return load_pixelcore(S)

    def bastion(S):
        for i in range(8):
            x = (i - 3.5) * 1.4
            S.box(x, 0, 0.696, 0.88, 0, 1.65, 0.11, paint(scale(sand, 0.9 + 0.03*(i % 4)), None, 12 + i, 0.34))
            for sign in (-1, 1):
                S.tube((x - 0.67, sign * 0.83), (x + 0.67, sign * 0.83), 0.022, 0.022, 1.60, 1.60, steel)
                for j in range(7):
                    y = sign * 0.74
                    S.tube((x - 0.6 + j*0.2, y), (x - 0.6 + j*0.2, sign * 0.87), 0.014, 0.014, 1.63, 1.60, steel)
            S.tube((x - 0.675, -0.83), (x - 0.675, 0.83), 0.029, 0.029, 1.61, 1.61, steel)

    def bags(S):
        for row, y in enumerate((-0.32, 0.28)):
            for i in range(6):
                x = (i - 2.5) * 0.81 + (row - 0.5) * 0.20
                colour = scale(sand, 0.87 + 0.055*((i + 2 * row) % 5))
                S.box(x, y, 0.405, 0.37, 0, 0.39, 0.18, colour, rot=0.06 * ((i % 3) - 1))
                S.tube((x - 0.26, y + 0.24), (x + 0.26, y + 0.24), 0.016, 0.016, 0.38, 0.38, scale(colour, 0.8))

    def barrier(S):
        for i in range(6):
            x = (i - 2.5) * 1.4
            S.box(x, 0, 0.69, 0.82, 0, 0.28, 0.055, scale(stone, 0.76))
            S.box(x, 0.07, 0.66, 0.28, 0, 1.75, 0.06, scale(stone, 0.93 + (i % 3) * 0.05))
            S.box(x, 0.18, 0.61, 0.05, 0, 1.754, 0, scale(stone, 1.07))

    def tower(S):
        for i in range(10):
            S.box(0, (i - 4.5) * 0.53, 2.65, 0.26, 0, 1.8, 0.042, scale(timber, 0.85 + (i % 4) * 0.14))
        for sign in (-1, 1):
            for j in range(7):
                S.box((j - 3) * 0.66, sign * 2.13, 0.35, 0.33, 0, 2.03, 0.13, scale(sand, 0.93 + (j % 3)*0.07))
            for j in range(6):
                S.box(sign * 2.30, (j - 2.5) * 0.69, 0.32, 0.36, 0, 2.05, 0.12, sand)
            S.box(sign * 1.47, -0.97, 0.25, 0.52, 0, 1.88, 0.025, scale(timber, 1.30))

    def hut(S):
        for i in range(11):
            x = (i - 5) * 0.70
            S.box(x, 0, 0.347, 2.24, 0, 2.0 - 0.039*i, 0.039, scale(timber, 1.17 + (i % 4) * 0.13))
        S.box(0.91, -0.79, 1.03, 1.1, 0, 2.09, 0.041, (0.49, 0.48, 0.43))
        for j in range(7):
            S.box(0.91, (j - 3) * 0.265 - 0.79, 0.96, 0.028, 0, 2.115, 0.016, steel)

    def wire(S):
        for y in (-0.51, 0.51):
            S.tube((-3.22, y), (3.22, y), 0.024, 0.024, 0.34, 0.34, steel)
        for i in range(12):
            x = (i - 5.5) * 0.48
            angles = np.linspace(0, 2*math.pi, 19)
            points = [(x + 0.31*math.cos(a) + (i/18 - 0.5)*0.29, 0.57*math.sin(a), 0.36 + 0.23*math.cos(a))
                      for i, a in enumerate(angles)]
            for (ax, ay, az), (bx, by, bz) in zip(points, points[1:]):
                S.tube((ax, ay), (bx, by), 0.027, 0.027, az, bz, scale(steel, 1.32))
        for x in (-3.03, 3.03):
            S.box(x, 0, 0.08, 0.76, 0, 0.26, 0.032, timber)

    prop('bastion', 11.2, 1.8, bastion)
    prop('sandbags', 5.2, 1.4, bags)
    prop('barrier', 8.4, 1.7, barrier)
    prop('tower', 5.3, 5.3, tower)
    prop('hut', 7.7, 4.5, hut)
    sprites.append(pixelcore_prop('container', 9.5, 4.7, 25))
    prop('wire', 6.5, 1.65, wire, 32)
    for v in range(2):
        rng = random.Random(2470 + v)
        def cane(S):
            for i in range(9):
                x, y = (i - 4) * 0.185 + rng.uniform(-0.10, 0.10), rng.uniform(-0.24, 0.24)
                z = rng.uniform(1.58, 2.22)
                leaf = mixc((0.29, 0.34, 0.13), (0.50, 0.52, 0.27), rng.random())
                for j in range(5):
                    a = rng.uniform(-math.pi, math.pi)
                    reach = rng.uniform(0.30, 0.68)
                    ex, ey = x + reach * math.cos(a), y + reach * math.sin(a)
                    S.tube((x, y), (ex, ey), 0.05, 0.014, z - j * 0.07, z - 0.24, leaf)
        prop(f'cane_{v}', 2.9, 2.0, cane, 32)
    sprites.extend([pixelcore_prop('bunker', 16, 11, 12),
                    pixelcore_prop('gate_bastion', 12.6, 5, 15),
                    pixelcore_prop('floodlight', 3.4, 2.8, 15)])
    return sprites


# --------------------------------------------------------------------------------------------- atlas
def expected_names():
    n = [f'sol_{s}_{st}_{w}' for s in ('blue', 'red') for st in SOL_STANCES for w in SOL_WEAPONS]
    n += [f'legs_{s}_{st}_{f}' for s in ('blue', 'red') for st in SOL_STANCES for f in range(3)]
    n += [f'sol_{s}_down_{v}' for s in ('blue', 'red') for v in range(2)]
    n += [f'tank_{s}_{p}' for s in ('blue', 'red') for p in ('hull', 'turret')]
    n += [f'{kind}_{s}_{p}' for s in ('blue', 'red') for kind, p in (('apc', 'hull'), ('humvee', 'hull'), ('humvee', 'turret'))]
    n += [f'tree_{i}' for i in range(6)] + [f'tree_torn_{i}' for i in range(3)] + [f'tree_stump_{i}' for i in range(2)]
    n += ['prop_mortar', 'prop_farm_crates', 'prop_farm_barrels', 'prop_church_grave', 'prop_orchard_spill']
    for side, weapons in WADI_WEAPONS.items():
        n += [f'wadi_sol_{side}_{stance}_{weapon}' for stance in SOL_STANCES for weapon in weapons]
        n += [f'wadi_legs_{side}_{stance}_{f}' for stance in SOL_STANCES for f in range(3)]
        n += [f'wadi_sol_{side}_down_{v}' for v in range(2)]
    n += ['wadi_' + name for name in ('technical_hull', 'technical_turret', 'bastion', 'gate_bastion', 'bunker', 'floodlight',
                                     'sandbags', 'barrier', 'tower', 'hut', 'container', 'wire', 'cane_0', 'cane_1')]
    return n


def models():
    """Every sprite, freshly modelled (tools/repaint_sprites.py renders these too, so a repaint never feeds on a repaint)."""
    return trees() + tanks() + soldiers() + props() + light_vehicles() + wadi_soldiers() + wadi_pickup() + wadi_scenery()


def _shelves(sprites, width, G=6):
    x = y = row = 0; pos = {}
    for s in sprites:
        w, h = s.img_a.size
        if x + w + G > width: x = 0; y += row + G; row = 0
        pos[s.name] = (x + G // 2, y + G // 2); x += w + G; row = max(row, h)
    H = y + row + G
    return pos, 1 << (H - 1).bit_length()


def pack(sprites, width=None):
    """Shelf-pack into a power-of-two atlas: the smallest of 1024/2048/4096 wide that fits (the squarest on a tie), at most 4096 high."""
    # Append new scenery in spare space after the original atlas and the farm props.
    sprites = sorted(sprites, key=lambda s: (
        3 if s.name.startswith(('apc_', 'humvee_')) else 2 if s.name.startswith(('prop_church_', 'prop_orchard_')) else int(s.name.startswith('prop_farm_')),
        -s.img_a.size[1]))
    widest = max(s.img_a.size[0] for s in sprites) + 6
    fits = []
    for wd in ([width] if width else [1024, 2048, 4096]):
        if wd < widest: continue
        pos, H = _shelves(sprites, wd)
        if H <= 4096: fits.append((wd * H, wd, H, pos))
    if not fits: raise SystemExit('sprites do not fit a 4096x4096 atlas')
    _, width, H, pos = min(fits, key=lambda f: (f[0], abs(f[1] - f[2])))
    A = Image.new('RGBA', (width, H), (96, 104, 76, 0)); N = Image.new('RGBA', (width, H), (128, 128, 0, 255))
    man = {'size': [width, H], 'hmax': HMAX, 'sprites': {}}
    for s in sprites:
        px, py = pos[s.name]; w, h = s.img_a.size
        A.paste(s.img_a, (px, py)); N.paste(s.img_n, (px, py))
        man['sprites'][s.name] = {'uv': [px / width, py / H, w / width, h / H], 'half': [round(s.half[0], 3), round(s.half[1], 3)], **s.meta}
    return A, N, man


def write_wadi_strip(manifest):
    """Fill the unused rows of the base atlas with a separately encoded strip, swapped in for Wadi maps."""
    w, h = manifest['size']
    bottom = max(round((s['uv'][1] + s['uv'][3]) * h) for s in manifest['sprites'].values())
    top = (bottom + 12 + 15) // 16 * 16
    height = h - top
    sprites = sorted(wadi_soldiers() + wadi_pickup() + wadi_scenery(),
                     key=lambda s: -(s.img_a.width * s.img_a.height))
    gutter = 6
    skyline = np.zeros(w, np.int32)
    albedo = Image.new('RGBA', (w, height), (96, 104, 76, 0))
    normal = Image.new('RGBA', (w, height), (128, 128, 0, 255))
    for sprite in sprites:
        sw, sh = sprite.img_a.size
        span = sw + gutter
        levels = np.lib.stride_tricks.sliding_window_view(skyline, span).max(axis=1)
        left = int(levels.argmin())
        x, y = left + gutter // 2, int(levels[left]) + gutter // 2
        if y + sh + gutter // 2 > height: raise SystemExit('Wadi sprites do not fit the free atlas rows')
        skyline[left:left + span] = y + sh + gutter // 2
        albedo.paste(sprite.img_a, (x, y))
        normal.paste(sprite.img_n, (x, y))
        manifest['sprites'][sprite.name] = {'uv': [x / w, (top + y) / h, sw / w, sh / h],
                                            'half': [round(v, 3) for v in sprite.half], **sprite.meta}
    manifest['wadiStrip'] = {'y': top, 'height': height}
    albedo.save(os.path.join(OUT, 'wadi_a.webp'), quality=90, method=6, exact=True)
    normal.save(os.path.join(OUT, 'wadi_n.webp'), lossless=True, method=4)


def main():
    os.makedirs(OUT, exist_ok=True)
    manifest_file = os.path.join(OUT, 'manifest.json')
    if sys.argv[1:] == ['--wadi-only']:
        with open(manifest_file) as file:
            manifest = json.load(file)
        manifest['sprites'] = {name: entry for name, entry in manifest['sprites'].items()
                               if not name.startswith('wadi_')}
        write_wadi_strip(manifest)
        with open(manifest_file, 'w') as file:
            json.dump(manifest, file, indent=1)
        print('Wadi sprites done')
        return
    sp = trees(); print('trees', len(sp))
    sp += tanks(); print('tanks done')
    sp += soldiers(); print('soldiers done')
    sp += props(); print('props done')
    sp += light_vehicles(); print('wheeled vehicles done')
    A, N, man = pack(sp)
    write_wadi_strip(man); print('Wadi sprites done')
    missing = [n for n in expected_names() if n not in man['sprites']]
    if missing: sys.exit('missing sprites: ' + ' '.join(missing))
    from repaint_sprites import apply_saved      # model-repainted albedo (tools/repaint_sprites.py), where one was kept
    print('repaints', apply_saved(A, man))
    A.save(os.path.join(OUT, 'atlas_a.webp'), quality=90, method=6, exact=True)    # exact: keep the colour bled under alpha 0
    N.save(os.path.join(OUT, 'atlas_n.webp'), lossless=True, method=4)
    with open(manifest_file, 'w') as f: json.dump(man, f, indent=1)
    print('atlas', man['size'], 'sprites', len(man['sprites']))


if __name__ == '__main__':
    sys.exit(main())
