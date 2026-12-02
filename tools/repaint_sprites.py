#!/usr/bin/env python3
"""
Repaint sprites with an image-editing model (Google Gemini image models), keeping the shapes modelled by
tools/render_sprites.py and replacing only their albedo.

    python3 tools/repaint_sprites.py                       # repaint, in PLAN order, every sprite not decided yet
    python3 tools/repaint_sprites.py --only tank_blue_hull --force
    python3 tools/repaint_sprites.py --soldiers            # go on to the other soldier bodies after the pilot
    python3 tools/repaint_sprites.py --reject tree_2 --why "lost the lumps"   # drop a repaint: the modelled paint is used
    python3 tools/repaint_sprites.py --apply               # rebuild the atlas with the kept repaints, no API calls
    python3 tools/repaint_sprites.py --dry                 # write the model inputs to the cache only
    python3 tools/repaint_sprites.py --selftest            # only test the outline scorer

The API key comes from the environment or the project's .env (GEMINI_API_KEY, git-ignored) and is never printed.
Responses are cached by gen_textures.gemini_image (tools/.cache/gemini), so a re-run with unchanged models and
prompts makes no request.

How it works, per sprite:
  1. The sprite is rendered afresh by render_sprites (so a repaint never feeds on an earlier repaint) and cropped
     to its covered area. Its albedo is shaded with a soft top-left light so the model can read the forms,
     upscaled, and put on a flat key-colour canvas (green; magenta for trees) at one of the model's own sizes.
  2. The model repaints it with a sprite-specific prompt asking for the same outline and a straight overhead camera.
  3. The result's non-key area is checked against the input outline, allowing a few pixels of drift (a small
     uniform shift or zoom of the take is registered away first). Takes below --min-match (0.95) are retried
     (--attempts, then once with the pro model); if the best is still below it the sprite keeps its modelled paint.
     The scorer is first run on deliberately wrong images and the run stops if it does not mark them down.
  4. The take is scaled back to atlas size, the input shading is divided out again (the game lights sprites at
     runtime from atlas_n), its colour is pulled towards the original paint area by area (--match; fine detail
     stays) so the palette stays consistent, texels the model left as background keep the original paint, and
     colour is bled into transparent texels for clean mips. Coverage alpha is the original, so outlines, shadows
     and selection boxes are unchanged: the model only adds painted detail.
  5. The repaint is saved to assets/atlas/repaint/<name>.webp with its score in repaint/manifest.json, and the atlas
     is rebuilt by render_sprites, which re-applies every kept repaint whose sprite shape has not changed since.

Inputs, raw takes and before/after sheets (compare_<name>.jpg) are kept in tools/.cache/repaint/.
"""
import argparse, hashlib, json, os, sys, time
import numpy as np
from PIL import Image, ImageDraw
import render_sprites
from gen_textures import FLASH, PRO, KLEIN, REQUEST_LOG, gemini_image, is_cached, klein_image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPRITES = os.path.join(ROOT, 'assets', 'atlas')
REPAINT = os.path.join(SPRITES, 'repaint')
CACHE = os.path.join(ROOT, 'tools', '.cache', 'repaint')
KEYS = {'green': (0.24, 0.78, 0.16), 'magenta': (0.86, 0.14, 0.78)}      # canvas backgrounds, keyed out of the result
SUN = np.array([-0.45, -0.45, 0.77]) / np.linalg.norm([-0.45, -0.45, 0.77])
# the model's own 1K output sizes, so a take comes back on the same pixel grid as the canvas that went in
CANVASES = {'1:1': (1024, 1024), '5:4': (1152, 928), '4:3': (1200, 896), '3:2': (1264, 848), '16:9': (1376, 768), '21:9': (1584, 672)}
BUDGET = 40                     # repaint requests in all (counted from the request log)

# per kind: key colour, texels at and above which colour is matched to the original paint, blur of the shading
# that is divided out (leaf-scale shading is too fine to divide out of a take that is a texel or two adrift)
KIND = {'hull': dict(key='green', sigma=5.0, sh_blur=0.0), 'turret': dict(key='green', sigma=5.0, sh_blur=0.0),
        'tree': dict(key='magenta', sigma=9.0, sh_blur=1.6), 'soldier': dict(key='green', sigma=3.0, sh_blur=0.0)}

RULES = ('Keep exactly the same shape, outline, proportions, size and position of every part, the same overall colours, and the same '
         'straight-overhead camera with no perspective, so that the result could be laid exactly over the original. Use soft, even, '
         'overcast light with no cast shadows and no glare. Keep the flat bright {key} background completely unchanged and add nothing '
         'to it: no ground, no shadow, no text, no border. ')
VEHICLE = ('This image is a plain 3D render of {what}, seen from directly above in a strict plan view, on a flat bright green background. '
           'Repaint it in place as a finely detailed, realistic, hand-painted top-down sprite for a tactics game: {detail} '
           'There are no markings, numbers, flags or insignia. ' + RULES + 'The front of the vehicle points to the right.')
TREE = ('This image is a plain 3D render of {what}, seen from directly above in a strict plan view, on a flat bright magenta background. '
        'Repaint it in place as a finely detailed, realistic, hand-painted top-down sprite for a tactics game: {detail} '
        'The colours stay muted, natural greens, not bright or neon. ' + RULES)
SOLDIER = ('This image is a plain 3D render of a single soldier seen from directly above in a strict plan view, on a flat bright green '
           'background: we look straight down on the top of his helmet, his shoulders and his pack, so his face is not visible, and he '
           'faces to the right. He is {pose}. Repaint him in place as a finely detailed, realistic, hand-painted top-down miniature for '
           'a tactics game: {detail} He belongs to a fictional army and wears no insignia, flags or text. He must remain seen from '
           'directly above; do not turn him into a side view or a three-quarter view. ' + RULES)
CASUALTY = ('This image is a plain 3D render of a single fallen soldier seen from directly above in a strict plan view, on a flat bright '
            'green background. He is {pose}. Repaint him in place as a finely detailed, realistic, hand-painted top-down miniature for a '
            'tactics game: {detail} There is no blood and no wound. He belongs to a fictional army and wears no insignia, flags or text. '
            'He must remain seen from directly above. ' + RULES)
DOWN = ['lying sprawled face down on the ground, one arm flung forward and his rifle dropped beside him',
        'lying on his back on the ground with his arms spread and one knee drawn up, his helmet fallen off beside his head and his rifle dropped beside him']
TANK = {
    'blue': ('dark slate blue-grey painted steel armour', 'angular welded turret with a stowage basket at the back (left)'),
    'red': ('dark olive-brown painted steel armour, keeping the red recognition stripe', 'rounded cast turret with a red recognition stripe across its roof'),
}
UNIFORM = {'blue': 'blue-grey combat fatigues, a blue steel helmet, dark slate webbing and a small dark pack on his back',
           'red': 'khaki-brown combat fatigues, a dull red steel helmet, dark brown webbing and a small brown pack on his back'}
POSE = {'stand': 'standing', 'crouch': 'kneeling on one knee', 'prone': 'lying prone on his stomach'}
ARMS = {'rifle': 'aiming a short black assault rifle to the right',
        'sniper': 'aiming a long scoped sniper rifle to the right, with a camouflage veil over his shoulders',
        'rocket': 'carrying a rocket launcher tube on his right shoulder, pointing to the right',
        'lmg': 'aiming a black light machine gun to the right, with its ammunition box hung on the side and its bipod under the barrel'}
# the commandos (the machine gunners): darker kit, a beret, pouches and no pack
COMMANDO = {'blue': 'dark navy-blue special-forces fatigues, a dark blue cloth beret with a small brass badge, black webbing and belt pouches',
            'red': 'dark brown special-forces fatigues, a dark maroon cloth beret with a small brass badge, dark brown webbing and belt pouches'}


def prompt_for(name):
    p = name.split('_')
    if p[0] in ('apc', 'humvee'):
        paint, _ = TANK[p[1]]
        what, details = {
            'apc': ('the hull of a six-wheel armoured personnel carrier', 'the troop hatches, closed rear ramp, dark tyre treads, engine vents and little glass vision blocks'),
            'humvee': ('the hull of an armoured Humvee with an empty circular roof mount', 'the split windscreen, hood grilles, rubber tyres, hinges and the spare tyre on the rear shelf'),
        }[p[0]]
        return VEHICLE.format(key='green', what=what, detail=f'{paint}. Refine {details}. Add worn fasteners, subtle mud, paint chips and dust around the existing features. ')
    if name.startswith('tank_'):
        paint, turret = TANK[p[1]]
        if p[2] == 'hull':
            return VEHICLE.format(key='green', what='the hull of a fictional medium battle tank without its turret',
                                  detail=f'{paint} with weld seams, bolts, hatches and hinges, louvred engine deck grilles at the rear (left), a sloped glacis '
                                         'plate at the front (right), stowage bins on the track guards and worn steel tracks along both sides, with chipped '
                                         'paint, dust, and a little rust and oil staining. The large black circle is the open turret ring and stays plain black.')
        return VEHICLE.format(key='green', what='the turret of a fictional medium battle tank on its own, with its long gun',
                              detail=f'{paint}: a {turret}, a commander\'s cupola with a hatch and a small machine gun, a second roof hatch, '
                                     'the gun mantlet and the long, thin gun barrel with its fume extractor and muzzle brake, with chipped paint and dust.')
    if name.startswith('tree_torn'):
        return TREE.format(key='magenta', what='a broadleaf tree that shellfire has torn half the crown from',
                           detail='on one side the surviving canopy, dense masses of small leaves in clusters with yellow-green sunlit tops and deep green '
                                  'hollows; on the other side bare, broken grey-brown limbs with pale splintered ends, exactly where they are now. The leafy '
                                  'part stays an unbroken mass of leaves: do not draw a trunk, a stump or any limbs on top of it or showing through it.')
    if name.startswith('tree_'):
        return TREE.format(key='magenta', what='the crown of a large broadleaf tree, such as an old oak',
                           detail='dense masses of small leaves gathered in rounded clusters, with yellow-green sunlit tops, deep green shaded hollows between '
                                  'the clusters and a few glimpses of dark branches, filling exactly the same lumpy outline.')
    side, stance, weapon = p[1], p[2], p[3]
    if stance == 'down':
        return CASUALTY.format(key='green', pose=DOWN[int(weapon)], detail=f'{UNIFORM[side]}, with cloth folds, straps, pouches and a worn, dark weapon.')
    if weapon == 'lmg':
        return SOLDIER.format(key='green', pose=f'{POSE[stance]} and {ARMS[weapon]}',
                              detail=f'{COMMANDO[side]}, with cloth folds, straps, gloved hands and a worn, dark weapon.').replace(
                                  'the top of his helmet, his shoulders and his pack', 'the top of his beret and his shoulders')
    return SOLDIER.format(key='green', pose=f'{POSE[stance]} and {ARMS[weapon]}',
                          detail=f'{UNIFORM[side]}, with cloth folds, straps, pouches, gloved hands and a worn, dark weapon.')


# repaint order: armour, tree crowns, torn trees, then a pilot on two soldier bodies; the other bodies only with --soldiers
PILOT = ['sol_blue_stand_rifle', 'sol_red_prone_rifle']
PLAN = ['tank_blue_hull', 'tank_blue_turret', 'tank_red_hull', 'tank_red_turret'] + [f'tree_{i}' for i in range(6)] + \
       [f'tree_torn_{i}' for i in range(3)] + PILOT
SOLDIERS = [f'sol_{s}_{st}_{w}' for s in ('blue', 'red') for st in render_sprites.SOL_STANCES for w in render_sprites.SOL_WEAPONS] + \
           [f'sol_{s}_down_{v}' for s in ('blue', 'red') for v in range(2)]      # bodies, then the casualties; legs stay as modelled


# ------------------------------------------------------------------------------------------- image helpers
def load_manifest():
    with open(os.path.join(SPRITES, 'manifest.json')) as f: return json.load(f)


def rect(man, name):
    W, H = man['size']; u, v, w, h = man['sprites'][name]['uv']
    x0, y0 = round(u * W), round(v * H)
    return x0, y0, x0 + round(w * W), y0 + round(h * H)


def shading(n, blur=0.0):
    """Soft top-left light plus AO from an atlas_n crop (float 0..1), as a per-texel multiplier."""
    nx, ny = n[..., 0] * 2 - 1, n[..., 1] * 2 - 1
    nz = np.sqrt(np.clip(1 - nx * nx - ny * ny, 0, 1))
    lam = np.clip(nx * SUN[0] + ny * SUN[1] + nz * SUN[2], 0, 1)
    sh = ((0.62 + 0.45 * lam) * (0.55 + 0.45 * n[..., 3])).astype(np.float32)
    return render_sprites.gblur(sh, blur) if blur > 0 else sh


def alpha_sha(alpha):
    return hashlib.sha1(np.ascontiguousarray(alpha).tobytes()).hexdigest()[:16]


def layout(w, h):
    """Canvas (one of the model's output sizes) and upscale factor for a w×h sprite: the one it fills best."""
    best = None
    for aspect, (cw, ch) in CANVASES.items():
        s = min(cw * 0.86 / w, ch * 0.84 / h)
        fill = s * s / (cw * ch)
        if best is None or fill > best[0]: best = (fill, s, cw, ch, aspect)
    return best[1:]


def key_mask(rgb, key='green'):
    """Pixels that are not the key-colour background."""
    r, g, b = (rgb[..., i].astype(np.int32) for i in range(3))
    if key == 'magenta': return ~((r > g + 50) & (b > g + 50))
    return ~((g > r + 40) & (g > b + 40))


def dilate(m, r):
    """Binary dilation by a (2r+1)² square, separable; nothing wraps round the edges."""
    if r < 1: return m.copy()
    out = np.pad(m, r)
    for axis in (0, 1):
        acc = out.copy()
        for d in range(1, r + 1): acc |= np.roll(out, d, axis) | np.roll(out, -d, axis)
        out = acc
    return out[r:-r, r:-r]


def erode(m, r):
    return ~dilate(~m, r)


def bbox(alpha, pad=3):
    ys, xs = np.nonzero(alpha > 0.02)
    h, w = alpha.shape
    return max(0, xs.min() - pad), max(0, ys.min() - pad), min(w, xs.max() + 1 + pad), min(h, ys.max() + 1 + pad)


def bleed(col, filled, steps=12):
    """Spread colour into uncovered texels so mips don't fringe (as render_sprites.Sprite.finish does)."""
    col = col.copy(); filled = filled.copy()
    for _ in range(steps):
        if filled.all(): break
        acc = np.zeros_like(col); wsum = np.zeros(filled.shape, np.float32)
        for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
            m = np.roll(filled, (dy, dx), (0, 1)).astype(np.float32)
            acc += np.roll(col, (dy, dx), (0, 1)) * m[..., None]; wsum += m
        grow = (~filled) & (wsum > 0)
        col[grow] = acc[grow] / wsum[grow][:, None]; filled |= grow
    if filled.any(): col[~filled] = col[filled].mean(0)
    return col


# ------------------------------------------------------------------------------------------- per sprite
def prepare(a, n, kind):
    """Model input for one sprite: (canvas image, sprite bbox, its box on the canvas, shading to divide out, aspect).
    Only the covered part of the sprite (bbox) is sent, scaled up to fill the canvas."""
    K = KIND[kind]; key = KEYS[K['key']]
    sh = shading(n)
    bx = bbox(a[..., 3])
    sub = a[bx[1]:bx[3], bx[0]:bx[2]]
    h, w = sub.shape[:2]
    s, cw, ch, aspect = layout(w, h)
    lit = np.clip(sub[..., :3] * sh[bx[1]:bx[3], bx[0]:bx[2], None], 0, 1)
    al = sub[..., 3:]
    img = lit * al + np.array(key) * (1 - al)
    sw, shh = round(w * s), round(h * s)
    big = Image.fromarray((img * 255 + 0.5).astype(np.uint8)).resize((sw, shh), Image.LANCZOS)
    canvas = Image.new('RGB', (cw, ch), tuple(round(c * 255) for c in key))
    box = ((cw - sw) // 2, (ch - shh) // 2, (cw - sw) // 2 + sw, (ch - shh) // 2 + shh)
    canvas.paste(big, box[:2])
    return canvas, bx, box, shading(n, K['sh_blur']), aspect


def finish(take, size, bx, box, a, sh, match, kind):
    """Turn a model take back into atlas albedo (RGBA float) for a sprite with original texels a.
    Texels the model left as background (dropped barrels, edge spill) keep the original paint."""
    K = KIND[kind]
    h, w = bx[3] - bx[1], bx[2] - bx[0]
    crop = take.resize(size, Image.LANCZOS).crop(box)
    good = erode(key_mask(np.asarray(crop), K['key']), 3)          # solid, spill-free model paint
    good = np.asarray(Image.fromarray((good * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR)) > 250
    rgb = a[..., :3].copy()
    sub = np.asarray(crop.resize((w, h), Image.LANCZOS)).astype(np.float32) / 255
    sub = np.clip(sub / np.maximum(sh[bx[1]:bx[3], bx[0]:bx[2], None], 0.2), 0, 1)
    cov = np.zeros(a.shape[:2], bool); cov[bx[1]:bx[3], bx[0]:bx[2]] = good
    cov &= a[..., 3] > 0.5
    c = cov[bx[1]:bx[3], bx[0]:bx[2]]
    if match > 0 and c.any():
        # keep the model's fine detail but the original paint's colour in each area (blurred ratio), so the
        # palette, the two sides' colours and the recognition stripes survive and the set stays consistent
        wgt = c.astype(np.float32)
        def low(x):
            return np.dstack([render_sprites.gblur(x[..., i] * wgt, K['sigma']) for i in range(3)]) / \
                np.maximum(render_sprites.gblur(wgt, K['sigma']), 1e-4)[..., None]
        gain = (low(a[bx[1]:bx[3], bx[0]:bx[2], :3]) + 0.02) / (low(sub) + 0.02)
        sub = np.clip(sub * gain ** match, 0, 1)
    rgb[cov] = sub[c]
    col = bleed(rgb, a[..., 3] > 0.02)
    return np.dstack([col, a[..., 3]])


def fill_holes(m):
    """Silhouette without holes: everything not reachable from the canvas corner through background."""
    im = Image.fromarray((m * 255).astype(np.uint8)).copy()     # fromarray can share a read-only buffer: floodfill would do nothing
    ImageDraw.floodfill(im, (0, 0), 128)
    return np.asarray(im) != 128


def outline_match(size, take, inmask, key='green', tol=6):
    """Outline agreement allowing tol px of drift: the smaller of (take inside the dilated input) and
    (input inside the dilated take). Plain IoU punishes thin parts such as gun barrels too hard. Holes are
    filled first: the model may paint over a gap in a crown, and the original alpha is kept anyway."""
    m1 = fill_holes(key_mask(np.asarray(take.resize(size, Image.BILINEAR)), key))
    inmask = fill_holes(inmask)
    prec = (m1 & dilate(inmask, tol)).sum() / max(1, m1.sum())
    rec = (inmask & dilate(m1, tol)).sum() / max(1, inmask.sum())
    return float(min(prec, rec))


def register(take, size, inmask, key):
    """Takes come back shifted or zoomed by a few per cent (the model re-frames its subject). Map the take's
    silhouette bounding box onto the input's (scale and shift per axis) when that correction is under 12%; the
    caller keeps whichever scores better, and the outline check still decides whether the shape was kept."""
    t = take.resize(size, Image.LANCZOS)
    m = fill_holes(key_mask(np.asarray(t), key))
    if not m.any(): return None
    def bb(mask):
        ys, xs = np.nonzero(mask); return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
    a, b = bb(m), bb(fill_holes(inmask))
    sx, sy = (b[2] - b[0]) / (a[2] - a[0]), (b[3] - b[1]) / (a[3] - a[1])
    if not (0.88 < sx < 1.14 and 0.88 < sy < 1.14): return None
    if abs(sx - 1) < 0.002 and abs(sy - 1) < 0.002 and abs(a[0] - b[0]) < 1 and abs(a[1] - b[1]) < 1: return None
    fill = tuple(round(c * 255) for c in KEYS[key])
    return t.transform(size, Image.AFFINE, (1 / sx, 0, a[0] - b[0] / sx, 0, 1 / sy, a[1] - b[1] / sy), Image.BICUBIC, fillcolor=fill)


def selftest(sprites):
    """The scorer must tell a faithful take from wrong ones (a scorer whose flood fill does nothing scores every
    image 1.000). Run on real sprite canvases: the canvas itself, shifted, shrunk, a plain blob, an empty
    canvas, and the sprite on a background that is not the key colour."""
    rows = []
    for sp in sprites:
        a = np.asarray(sp.img_a).astype(np.float32) / 255; n = np.asarray(sp.img_n).astype(np.float32) / 255
        kind = sp.meta['kind']; key = KIND[kind]['key']
        canvas, bx, box, sh, aspect = prepare(a, n, kind)
        inmask = key_mask(np.asarray(canvas), key)
        fill = tuple(round(c * 255) for c in KEYS[key])
        W, H = canvas.size
        shifted = Image.new('RGB', (W, H), fill); shifted.paste(canvas, (W // 9, H // 12))
        small = Image.new('RGB', (W, H), fill)
        s2 = canvas.resize((int(W * 0.7), int(H * 0.7)), Image.LANCZOS); small.paste(s2, ((W - s2.width) // 2, (H - s2.height) // 2))
        blob = Image.new('RGB', (W, H), fill); ImageDraw.Draw(blob).ellipse((W * 0.3, H * 0.15, W * 0.7, H * 0.85), fill=(90, 90, 90))
        empty = Image.new('RGB', (W, H), fill)
        nokey = Image.new('RGB', (W, H), (120, 120, 120)); nokey.paste(canvas.crop(box), box[:2])
        for label, im, ok in [('identical', canvas, True), ('shifted 11%', shifted, False), ('shrunk to 70%', small, False),
                              ('plain ellipse', blob, False), ('empty canvas', empty, False), ('background lost', nokey, False)]:
            rows.append((sp.name, label, outline_match(canvas.size, im, inmask, key), ok))
    print('outline scorer self-test (a faithful take must score 1.000, wrong images well under 0.95):')
    bad = False
    for name, label, score, ok in rows:
        verdict = 'ok' if (score > 0.99 if ok else score < 0.85) else 'WRONG'
        bad |= verdict == 'WRONG'
        print(f'  {name:22s} {label:16s} {score:.3f}  {verdict}')
    if bad: sys.exit('the outline scorer cannot tell a wrong image from a right one: not repainting')


def to_img(rgba):
    return Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8))


# ------------------------------------------------------------------------------------------- atlas
def load_meta():
    path = os.path.join(REPAINT, 'manifest.json')
    if not os.path.exists(path): return {}
    with open(path) as f: return json.load(f)


def save_meta(meta):
    os.makedirs(REPAINT, exist_ok=True)
    with open(os.path.join(REPAINT, 'manifest.json'), 'w') as f: json.dump(meta, f, indent=1, sort_keys=True)


def apply_saved(A, man, verbose=True):
    """Paste kept repaints into atlas image A (PIL RGBA) in place; returns the names applied."""
    meta = load_meta()
    done = []
    for name, m in sorted(meta.items()):
        path = os.path.join(REPAINT, name + '.webp')
        if not m.get('kept') or name not in man['sprites'] or not os.path.exists(path): continue
        box = rect(man, name)
        alpha = np.asarray(A.crop(box))[..., 3]
        if alpha_sha(alpha) != m['alpha']:
            if verbose: print(f'  repaint {name}: sprite shape changed since it was repainted, skipped (rerun repaint_sprites.py --only {name} --force)')
            continue
        A.paste(Image.open(path).convert('RGBA'), box[:2]); done.append(name)
    return done


def compare_sheet(rows, path, zoom=2.0):
    """Before/after sheet: lit original | lit repaint, enlarged and at about in-game size, on meadow green."""
    if not rows: return
    pad = 8
    cells = []
    for orig, new, sh in rows:
        h, w = orig.shape[:2]
        lit = lambda x: Image.fromarray((np.clip(np.dstack([x[..., :3] * sh[..., None], x[..., 3]]), 0, 1) * 255).astype(np.uint8))
        a, b = lit(orig), lit(new)
        big = [im.resize((round(w * zoom), round(h * zoom)), Image.LANCZOS) for im in (a, b)]
        small = [im.resize((max(1, round(w * 0.4)), max(1, round(h * 0.4))), Image.LANCZOS) for im in (a, b)]
        cells.append((big, small))
    W = max(2 * c[0][0].width + 2 * c[1][0].width + 5 * pad for c in cells)
    H = sum(c[0][0].height + pad for c in cells) + pad
    sheet = Image.new('RGBA', (W, H), (104, 118, 72, 255))
    y = pad
    for big, small in cells:
        x = pad
        for im in big + small:
            sheet.alpha_composite(im, (x, y)); x += im.width + pad
        y += big[0].height + pad
    sheet.convert('RGB').save(path, quality=92)


def repaint_requests():
    """Repaint requests that returned an image, from the request log."""
    if not os.path.exists(REQUEST_LOG): return 0
    n = 0
    with open(REQUEST_LOG) as f:
        for line in f:
            try: d = json.loads(line)
            except ValueError: continue
            if d.get('status') == 'ok' and str(d.get('tag', '')).startswith('repaint:'): n += 1
    return n


def pristine(names):
    """Freshly modelled sprites for the names asked for (never a repainted atlas)."""
    groups = set('tank' if n.startswith('tank_') else 'tree' if n.startswith('tree_') else 'soldier' for n in names)
    sp = []
    if 'tank' in groups: sp += render_sprites.tanks()
    if 'tree' in groups: sp += render_sprites.trees()
    if any(n.startswith(('apc_', 'humvee_')) for n in names): sp += render_sprites.light_vehicles()
    if any(n.startswith(('sol_', 'legs_')) for n in names): sp += render_sprites.soldiers()
    return {s.name: s for s in sp}


# ------------------------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--only', nargs='+', help='sprite names (default: PLAN, in order)')
    ap.add_argument('--soldiers', action='store_true', help='also repaint the other soldier bodies and the casualties (once the pilot has been judged)')
    ap.add_argument('--klein', action='store_true', help='edit the APC and Humvee hulls with Flux.2 Klein on Cloudflare Workers AI')
    ap.add_argument('--force', action='store_true', help='repaint even if the sprite has been decided')
    ap.add_argument('--attempts', type=int, default=3, help='takes per sprite before keeping the best')
    ap.add_argument('--first-take', type=int, default=0, help='start from this take number (to ask again when a take passed the outline check but was rejected on inspection)')
    ap.add_argument('--min-match', type=float, default=0.95, help='outline match (0..1) a take needs; anything lower is rejected')
    ap.add_argument('--match', type=float, default=0.85, help='0..1, how far to pull each area\'s colour back to the original paint')
    ap.add_argument('--budget', type=int, default=BUDGET, help='stop when this many repaint requests have been made in all')
    ap.add_argument('--no-pro', action='store_true', help='do not fall back to the pro model for a sprite that fails')
    ap.add_argument('--dry', action='store_true', help='write model inputs to the cache, no API calls')
    ap.add_argument('--apply', action='store_true', help='only rebuild the atlas with the kept repaints')
    ap.add_argument('--reject', nargs='+', metavar='NAME', help='drop these repaints and rebuild the atlas')
    ap.add_argument('--why', default='', help='reason recorded with --reject')
    ap.add_argument('--selftest', action='store_true', help='only run the outline scorer self-test')
    args = ap.parse_args()

    if args.apply: return render_sprites.main()
    meta = load_meta()
    if args.reject:
        for nme in args.reject:
            if nme not in meta: sys.exit(f'{nme} has no repaint')
            meta[nme]['kept'] = False; meta[nme]['why'] = args.why or meta[nme].get('why', 'rejected on inspection')
            path = os.path.join(REPAINT, nme + '.webp')
            if os.path.exists(path): os.remove(path)
        save_meta(meta)
        return render_sprites.main()

    probe = ['tank_blue_turret', 'tree_0', 'sol_blue_stand_rifle']
    if args.selftest:
        src = pristine(probe); selftest([src[n] for n in probe]); return
    man = load_manifest()
    light_hulls = [f'{kind}_{side}_hull' for kind in ('apc', 'humvee') for side in ('blue', 'red')]
    names = args.only or (light_hulls if args.klein else PLAN + [n for n in SOLDIERS if n not in PLAN] if args.soldiers else PLAN)
    for nme in names:
        if nme not in man['sprites']: sys.exit(f'unknown sprite: {nme}')
    todo = [n for n in names if args.force or n not in meta]
    for n in names:
        if n not in todo: print(f'{n}: already decided ({"kept" if meta[n].get("kept") else "not kept"}, match {meta[n].get("match")}); --force to redo')
    if not todo: print('nothing to repaint'); return
    os.makedirs(REPAINT, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
    src = pristine(todo)
    selftest([src[n] for n in probe if n in src] or [src[todo[0]]])

    done, failed, out_of_budget = [], [], False
    for name in todo:
        sp = src[name]; kind = sp.meta['kind']; key = KIND[kind]['key']
        x0, y0, x1, y1 = rect(man, name)
        if sp.img_a.size != (x1 - x0, y1 - y0): sys.exit(f'{name}: atlas is out of date, run tools/render_sprites.py first')
        a = np.asarray(sp.img_a).astype(np.float32) / 255
        n = np.asarray(sp.img_n).astype(np.float32) / 255
        canvas, bx, box, sh, aspect = prepare(a, n, kind)
        canvas.save(os.path.join(CACHE, f'{name}.in.png'))
        if args.dry: print(f'{name}: input {canvas.size} ({aspect}) written'); continue
        inmask = key_mask(np.asarray(canvas), key)
        prompt = prompt_for(name)
        best = None
        models = [(KLEIN if args.klein else FLASH, args.first_take + i) for i in range(args.attempts)]
        if not args.klein and not args.no_pro: models.append((PRO, args.first_take))
        for model, variant in models:
            opts = dict(image=canvas, aspect=aspect, size='1K', variant=variant)
            if model != KLEIN and not is_cached(prompt, model, **opts) and repaint_requests() >= args.budget: out_of_budget = True; break
            t0 = time.time()
            try:
                if model == KLEIN: take, cached = klein_image(prompt, seed=7 + variant, image=canvas, size=canvas.size)
                else: take, cached = gemini_image(prompt, model, tag='repaint:' + name, **opts)
            except RuntimeError as e:
                print(f'{name}: {model} take {variant} failed: {e}'); continue
            take.save(os.path.join(CACHE, f'{name}.{model.rsplit("/", 1)[-1]}.{variant}.jpg'), quality=92)
            raw_size = take.size
            score = outline_match(canvas.size, take, inmask, key)
            note = ''
            reg = register(take, canvas.size, inmask, key)
            if reg is not None:
                s2 = outline_match(canvas.size, reg, inmask, key)
                if s2 > score: note = f' (registered; {score:.3f} as returned)'; score, take = s2, reg
            print(f'{name}: {model} take {variant} {raw_size[0]}x{raw_size[1]} outline match {score:.3f}{note} '
                  f'({"cache" if cached else f"{time.time() - t0:.1f}s"})')
            if best is None or score > best[0]: best = (score, model, variant, take)
            if score >= args.min_match: break
        if best is None and out_of_budget: break
        if best is None and args.klein: failed.append(name); continue
        if best is None or best[0] < args.min_match:
            why = f'best outline match {best[0]:.3f} is under {args.min_match:.2f}' if best else 'no take from the model'
            print(f'{name}: no usable take ({why}); keeping the modelled paint')
            meta[name] = {'kept': False, 'why': why, 'match': round(best[0], 3) if best else None, 'model': best[1] if best else None}
            path = os.path.join(REPAINT, name + '.webp')
            if os.path.exists(path): os.remove(path)
            save_meta(meta); failed.append(name)
        else:
            score, model, variant, take = best
            new = finish(take, canvas.size, bx, box, a, sh, args.match, kind)
            to_img(new).save(os.path.join(REPAINT, name + '.webp'), lossless=True, exact=True)
            meta[name] = {'kept': True, 'alpha': alpha_sha((a[..., 3] * 255 + 0.5).astype(np.uint8)), 'variant': variant, 'match': round(score, 3), 'model': model}
            save_meta(meta)
            compare_sheet([(a, new, shading(n))], os.path.join(CACHE, f'compare_{name}.jpg'), 4.0 if kind == 'soldier' else 2.0)
            done.append(name)
        if out_of_budget: break

    if args.dry: return
    if args.klein and not done and failed: return 1
    if out_of_budget: print(f'request budget of {args.budget} used: stopped')
    print(f'repainted {len(done)}: {" ".join(done)}; before/after sheets in tools/.cache/repaint/compare_<name>.jpg')
    print(f'repaint requests so far: {repaint_requests()} of {args.budget}')
    if failed: print('kept their modelled paint:', ' '.join(failed))
    return render_sprites.main()


if __name__ == '__main__':
    sys.exit(main())
