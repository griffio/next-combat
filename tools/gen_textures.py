#!/usr/bin/env python3
"""Generate terrain and roof materials (assets/tex) with Gemini or Cloudflare Workers AI.

    python3 tools/gen_textures.py                      # every material in assets/tex/manifest.json
    python3 tools/gen_textures.py cobble roof_tile     # only these
    python3 tools/gen_textures.py --sheet DIR          # also write 3x3-tiled contact sheets into DIR
    python3 tools/gen_textures.py --model @cf/black-forest-labs/flux-2-klein-4b --out DIR dirt roof_thatch

Per material: one text-to-image request (a straight-down, evenly lit photo of the surface), then, in numpy:
  1. low-frequency lighting is divided out (heavy blur) so no blotch repeats with the tile;
  2. row materials (furrows, stubble, cobble courses, roofs) are de-skewed so the rows run along x;
  3. the image is made to tile by blending it with itself offset by one tile period: the strip just beyond
     the right/bottom edge is laid over the left/top edge along a minimum-difference seam with a smooth
     feather. The period is chosen (within about 12%) where the two strips agree best, which lands it on
     a whole number of courses / furrows. Nothing is duplicated inside the tile, unlike a half-offset blend;
  4. it is resampled to 512, graded to a muted palette (each material's mean colour is pinned, saturation and
     contrast are limited) and a tangent-space normal map (OpenGL convention, +Y up) is derived from luminance
     as a height field at two scales.
The wrap seam is then measured (mean absolute difference between the last and first column/row against the
same measure between interior neighbours) and printed with the mean colour.

The API key is read from the environment or the project's .env (GEMINI_API_KEY) and is never printed. Every
response is cached under tools/.cache/gemini/ keyed by model + prompt + input image, so re-runs cost nothing.
This module also holds the small Gemini client used by repaint_sprites.py and gen_title.py.
"""
import argparse, base64, hashlib, io, json, math, os, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX = os.path.join(ROOT, 'assets', 'tex')
CACHE = os.path.join(ROOT, 'tools', '.cache')
GEMINI_CACHE = os.path.join(CACHE, 'gemini')
REQUEST_LOG = os.path.join(CACHE, 'requests.jsonl')
API = 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent'
FLASH, PRO = 'gemini-3.1-flash-image', 'gemini-3-pro-image'
KLEIN = '@cf/black-forest-labs/flux-2-klein-4b'
BUDGET = int(os.environ.get('GEMINI_BUDGET', '75'))      # hard stop on image requests ever made from this checkout
N = 512


# ------------------------------------------------------------------------------------------- Gemini client
def env_value(name):
    """A setting from the environment or the project's .env. Never printed."""
    v = os.environ.get(name)
    if v: return v
    path = os.path.join(ROOT, '.env')
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                k, sep, val = line.strip().partition('=')
                if sep and k.strip() == name: return val.strip().strip('"\'')
    return None


def klein_image(prompt, seed, image=None, size=(1024, 1024)):
    """Generate or edit an image on native Workers AI. Cache the exact request."""
    ref = None
    request = hashlib.sha256(f'{KLEIN}\0{seed}\0{prompt}'.encode())
    if image is not None:
        guide = image.copy()
        guide.thumbnail((496, 496), Image.LANCZOS)
        buf = io.BytesIO()
        guide.save(buf, 'PNG')
        ref = buf.getvalue()
        request.update(ref)
    if size != (1024, 1024):
        request.update(str(size).encode())
    ident = request.hexdigest()
    dest = os.path.join(CACHE, 'workers-ai', ident + '.png')
    if os.path.isfile(dest):
        with Image.open(dest) as img: return img.convert('RGB'), True

    account = env_value('CLOUDFLARE_ACCOUNT_ID') or env_value('CLOUDFLARE_API_ACCOUNT')
    token = env_value('CLOUDFLARE_API_TOKEN') or env_value('CLOUDFLARE_API_KEY')
    if not account or not token:
        raise RuntimeError('Cloudflare account ID and Workers AI API token are required')
    boundary = uuid4().hex
    parts = []
    for key, val in {'prompt': prompt, 'width': size[0], 'height': size[1], 'seed': seed}.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{val}\r\n'.encode())
    if ref is not None:
        parts.extend([f'--{boundary}\r\nContent-Disposition: form-data; name="input_image_0"; filename="sprite.png"\r\n'
                      'Content-Type: image/png\r\n\r\n'.encode(), ref, b'\r\n'])
    parts.append(f'--{boundary}--\r\n'.encode())
    req = urllib.request.Request(f'https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{KLEIN}', b''.join(parts), {
        'Authorization': f'Bearer {token}', 'Content-Type': f'multipart/form-data; boundary={boundary}'
    })
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            result = json.load(res)
        data = base64.b64decode(result['result']['image'], validate=True)
        with Image.open(io.BytesIO(data)) as img: image = img.convert('RGB')
    except urllib.error.HTTPError as e:
        try:
            err = json.load(e).get('errors', [{}])[0]
            detail = f'{err.get("code", "")}: {err.get("message", "")}'.strip(': ')
        except (ValueError, IndexError, AttributeError):
            detail = ''
        raise RuntimeError(f'Workers AI HTTP {e.code} {detail}'.replace(token, '***').replace(account, '***')) from None
    except (ValueError, KeyError, TypeError, OSError) as e:
        raise RuntimeError(f'Workers AI received no usable image ({type(e).__name__}: {getattr(e, "reason", "")})') from None
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    image.save(dest, 'PNG')
    return image, False


def requests_made():
    """Image requests that reached the model and returned an image (from the request log)."""
    if not os.path.exists(REQUEST_LOG): return 0
    with open(REQUEST_LOG) as f:
        return sum(1 for line in f if '"status": "ok"' in line)


def _log(**kw):
    os.makedirs(CACHE, exist_ok=True)
    with open(REQUEST_LOG, 'a') as f: f.write(json.dumps(dict(t=time.strftime('%Y-%m-%dT%H:%M:%S'), **kw)) + '\n')


def _cache_path(prompt, model, image, aspect, size, variant):
    png = None
    if image is not None:
        buf = io.BytesIO(); image.save(buf, 'PNG'); png = buf.getvalue()
    h = hashlib.sha256()
    for part in (model.encode(), prompt.encode(), png or b'', f'{aspect}|{size}|{variant}'.encode()):
        h.update(part); h.update(b'\0')
    key = h.hexdigest()[:24]
    return key, os.path.join(GEMINI_CACHE, key + '.img'), png


def is_cached(prompt, model=FLASH, image=None, aspect=None, size=None, variant=0):
    """Whether gemini_image would answer this from the cache, without a request."""
    return os.path.exists(_cache_path(prompt, model, image, aspect, size, variant)[1])


def gemini_image(prompt, model=FLASH, image=None, aspect=None, size=None, variant=0, tag=''):
    """One image from a Gemini image model (text-to-image, or an edit of `image`). Returns (PIL RGB, cached).
    Cached by a hash of model + prompt + input image + options; `variant` asks for another take."""
    key, path, png = _cache_path(prompt, model, image, aspect, size, variant)
    if os.path.exists(path): return Image.open(path).convert('RGB'), True
    api_key = env_value('GEMINI_API_KEY')
    if not api_key: raise RuntimeError('GEMINI_API_KEY is not set (environment or .env)')
    if requests_made() >= BUDGET: raise RuntimeError(f'request budget of {BUDGET} reached (GEMINI_BUDGET raises it)')
    parts = [{'text': prompt}]
    if png: parts.append({'inline_data': {'mime_type': 'image/png', 'data': base64.b64encode(png).decode()}})
    img_cfg = {k: v for k, v in (('aspectRatio', aspect), ('imageSize', size)) if v}
    configs = [{'responseModalities': ['IMAGE'], 'imageConfig': img_cfg}] if img_cfg else []
    configs += [{'responseModalities': ['IMAGE']}, None]          # fall back if a field is rejected
    last = 'no attempt'
    for cfg in configs:
        body = {'contents': [{'parts': parts}]}
        if cfg: body['generationConfig'] = cfg
        req = urllib.request.Request(API.format(model=model), data=json.dumps(body).encode(),
                                     headers={'x-goog-api-key': api_key, 'Content-Type': 'application/json'})
        d = None
        for attempt in range(5):
            t0 = time.time()
            try:
                with urllib.request.urlopen(req, timeout=300) as r: d = json.load(r)
                break
            except urllib.error.HTTPError as e:
                msg = e.read().decode(errors='replace')
                try: msg = json.loads(msg)['error']['message']
                except Exception: pass
                last = f'HTTP {e.code}: {msg[:300]}'
                _log(model=model, key=key, tag=tag, status=f'http {e.code}', secs=round(time.time() - t0, 1))
                if e.code in (429, 500, 502, 503, 504) and attempt < 4: time.sleep(8 * (attempt + 1)); continue
                break
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                last = f'network: {e}'
                _log(model=model, key=key, tag=tag, status='network', secs=round(time.time() - t0, 1))
                if attempt < 4: time.sleep(8 * (attempt + 1)); continue
                break
        if d is None:
            if last.startswith('HTTP 400') and cfg is not None: continue     # unknown field: try a plainer config
            raise RuntimeError(last)
        data, note = None, []
        for cand in d.get('candidates', []):
            note.append(str(cand.get('finishReason', '')))
            for p in (cand.get('content') or {}).get('parts', []):
                if p.get('thought'): continue
                blob = p.get('inlineData') or p.get('inline_data')
                if blob and blob.get('data'): data = base64.b64decode(blob['data'])
                elif p.get('text'): note.append(p['text'][:200])
        if data is None:
            _log(model=model, key=key, tag=tag, status='no image', secs=round(time.time() - t0, 1))
            raise RuntimeError('no image in the response: ' + ' '.join(note + [str(d.get('promptFeedback', ''))])[:400])
        os.makedirs(GEMINI_CACHE, exist_ok=True)
        with open(path, 'wb') as f: f.write(data)
        with open(os.path.join(GEMINI_CACHE, key + '.json'), 'w') as f:
            json.dump({'model': model, 'prompt': prompt, 'tag': tag, 'variant': variant, 'aspect': aspect, 'size': size, 'input': bool(png)}, f, indent=1)
        _log(model=model, key=key, tag=tag, status='ok', secs=round(time.time() - t0, 1))
        return Image.open(io.BytesIO(data)).convert('RGB'), False
    raise RuntimeError(last)


# ------------------------------------------------------------------------------------------- materials
COMMON = ('A seamless ground texture photographed from directly overhead: a perfectly straight-down orthographic view, '
          'like a drone photograph taken from 15 metres up with the camera pointing vertically at the ground, with no perspective at all. '
          'The surface fills the entire square frame from edge to edge at one uniform scale, and the frame covers an area about {m} metres across. '
          'The light is flat, even, overcast daylight: there are no cast shadows, no sun glare, no bright or dark patches and no vignette, '
          'and the same density of detail and the same colours continue evenly across the whole image. '
          'There are no objects, no people, no tools, no vehicles, no footprints, no borders, no horizon, no sky, and no text, labels or watermark anywhere. '
          'The colours are muted, natural and slightly desaturated, as in an unprocessed aerial survey photograph. The surface is: ')

# desc: the surface; span: the width in metres the prompt asks the frame to cover; tile: metres one repeat covers in the game,
# written to the manifest when the model's courses came out finer than asked (otherwise the manifest's value stands);
# target: mean sRGB after grading; rows: courses run along x (de-skew and align the wrap to them);
# sat/contrast: saturation scale and luminance standard deviation after grading; bump: RMS slope of the normal map;
# feather: seam feather (source px); even: extra flattening of mid-size patches (0..1), for surfaces whose patches would
# otherwise repeat visibly; variant: bump to ask the model for another take (the first cobble take was refused as a
# 'recitation', the first dirt take was all wheel ruts, the first rubble take was an illustration with bare patches).
MATERIALS = {
    'meadow': dict(span=8, tile=6.5, target=(104, 115, 76), sat=0.82, contrast=0.077, bump=0.25, feather=28, even=0.35,
                   desc='short, rough European pasture grass, grazed low and a little uneven, with a scattering of small clover leaves and a few '
                        'drier, yellower tufts mixed evenly through the green. It is ordinary dull farm grass, not a lawn and not lush.'),
    'stubble': dict(span=8, target=(172, 153, 108), sat=0.85, contrast=0.075, bump=0.34, feather=14, rows=True,
                    desc='a harvested wheat field: short pale straw stubble standing in faint, straight, parallel drill rows that run exactly '
                         'horizontally from the left edge to the right edge, with dry pale-brown earth and bits of chopped straw between the rows.'),
    'ploughed': dict(span=8, tile=6, target=(101, 80, 61), sat=0.85, contrast=0.075, bump=0.46, feather=14, rows=True,
                     desc='freshly ploughed dark brown soil in straight, parallel furrows that run exactly horizontally from the left edge to the '
                          'right edge, about twenty furrows from top to bottom, with crumbly clods along the ridges and no plants.'),
    'dirt': dict(span=6, target=(151, 133, 104), sat=0.80, contrast=0.060, bump=0.30, feather=22, variant=1,
                 desc='the packed pale-brown earth of an unpaved farm track: dry, hard, dusty soil with fine gravel and small stones pressed '
                      'into it, evenly speckled all over. Only the faintest trace of old, shallow wheel ruts is visible; the surface has no '
                      'stripes, streaks or strong lines in any direction. There is no grass and there are no puddles.'),
    'cobble': dict(span=4, target=(128, 126, 121), sat=0.60, contrast=0.085, bump=0.50, feather=8, rows=True, variant=1,
                   desc='the paving of an old village square, made of hand-cut granite setts: small, worn, squarish grey stones of slightly '
                        'different sizes and slightly different greys, some bluish and some warmer, their tops rounded by centuries of traffic. '
                        'They are fitted closely together in roughly straight horizontal courses, about twenty-five courses from top to bottom, '
                        'with narrow dark joints packed with earth and a little moss. There is no kerb, no drain cover and no road marking.'),
    'forest': dict(span=8, target=(76, 71, 51), sat=0.85, contrast=0.070, bump=0.40, feather=22, even=0.4,
                   desc='a woodland floor under trees: a dark layer of old brown fallen leaves, small twigs, patches of green moss and a little '
                        'bare dark earth, evenly mixed. There are no tree trunks, no large branches, no ferns and no dappled sunlight.'),
    'rubble': dict(span=5, target=(137, 120, 107), sat=0.80, contrast=0.095, bump=0.50, feather=16, variant=1,
                   desc='the rubble of a demolished brick house, spread flat so that it covers the ground completely and evenly with no bare '
                        'patches: many small broken red-brown bricks and brick fragments, crumbled pale mortar, chunks of grey plaster and '
                        'short splintered pieces of timber, all jumbled together and dusted with pale mortar dust. It is a real photograph, '
                        'not an illustration, and every part of the frame is as densely covered as every other.'),
    'scorched': dict(span=6, target=(64, 60, 56), sat=0.60, contrast=0.065, bump=0.36, feather=22, even=0.6,
                     desc='burnt ground after a fire: black and dark grey scorched earth covered with fine pale-grey ash, cinders and small '
                          'charred fragments of wood. There are no flames, no smoke and no glowing embers.'),
    'roof_tile': dict(span=3, tile=4.5, target=(158, 96, 70), sat=0.85, contrast=0.100, bump=0.50, feather=8, rows=True,
                      desc='the surface of an old farmhouse roof seen square-on, filling the frame: weathered red-orange clay roof tiles laid in '
                           'straight, regular, overlapping horizontal rows that run exactly from the left edge to the right edge, about ten rows '
                           'from top to bottom, every tile the same size, with a little dark lichen and age staining. There is no ridge, no '
                           'gutter, no chimney and no roof edge.'),
    'roof_slate': dict(span=3, tile=4, target=(92, 93, 95), sat=0.55, contrast=0.090, bump=0.42, feather=8, rows=True,
                       desc='the surface of an old village roof seen square-on, filling the frame: dark grey rectangular roofing slates laid in '
                            'straight, regular, overlapping horizontal rows that run exactly from the left edge to the right edge, about ten rows '
                            'from top to bottom, with staggered joints, every slate the same size, weathered with a little pale lichen. There is '
                            'no ridge, no gutter, no chimney and no roof edge.'),
    'roof_thatch': dict(span=3, tile=4, target=(146, 124, 82), sat=0.75, contrast=0.085, bump=0.50, feather=12, rows=True,
                        desc='the surface of an old thatched cottage roof seen square-on, filling the frame: thick, weathered, golden-brown straw '
                             'thatch, every straw combed straight down from the top edge to the bottom edge, laid in soft overlapping horizontal '
                             'courses that run exactly from the left edge to the right edge, about six courses from top to bottom, with a few '
                             'darker damp streaks and a little green moss. There is no ridge, no netting, no gutter, no chimney and no roof edge.'),
    'roof_tin': dict(span=3, tile=3.5, target=(116, 121, 119), sat=0.55, contrast=0.085, bump=0.55, feather=8, rows=True,
                     desc='the surface of an old barn roof seen square-on, filling the frame: weathered grey galvanised corrugated iron sheets, '
                          'the corrugations running straight down from the top edge to the bottom edge, the sheets overlapping in straight '
                          'horizontal rows that run exactly from the left edge to the right edge, about three rows from top to bottom, with '
                          'lines of nail heads, dull patches and streaks of orange-brown rust. There is no ridge, no gutter and no roof edge.'),
    'stone_wall': dict(span=3, tile=3, target=(143, 136, 117), sat=0.65, contrast=0.095, bump=0.42, feather=15,
                       desc='irregular, rough grey-brown limestone capstones of a low dry-stone wall. The flat stones fit tightly together, '
                            'with thin shadowed joints, chipped edges and small muted patches of moss in a few joints. Natural stone sizes vary '
                            'between 25 and 55 cm. Only the stones fill the frame, without the edge of the wall.'),
    'ford_gravel': dict(span=3.6, tile=3.6, target=(146, 138, 122), sat=0.72, contrast=0.102, bump=0.48, feather=20,
                       desc='small rounded river pebbles, light grey and muted tan mixed with charcoal, packed into damp grey-brown silt. '
                            'Tiny angular chips fill the gaps. The grain is evenly distributed without wheel ruts, water or vegetation.'),
    'bridge_oak': dict(span=4, tile=4, target=(116, 93, 69), sat=0.76, contrast=0.105, bump=0.35, feather=12, rows=True,
                      desc='fourteen weathered rough-sawn oak deck planks running horizontally edge to edge, with tight seams, open grain, '
                           'and occasional small nail marks. Grey-brown timber with warm undertones.'),
    'bridge_steel': dict(span=2, tile=2, target=(94, 99, 98), sat=0.70, contrast=0.073, bump=0.18, feather=22,
                        desc='aged bridge steel with subtle speckles of rust, fine scratches and scuffed matte charcoal-grey surfaces. '
                             'Only the material fills the frame, without rivets, panel lines or edges.'),
    'ward_setts': dict(span=5, tile=5, target=(117, 119, 115), sat=0.65, contrast=0.107, bump=0.41, feather=13,
                      desc='old basalt and granite street setts laid in staggered fan arcs, with worn slate-grey faces and moist pale joints.'),
    'ward_flagstones': dict(span=4.5, tile=4.5, target=(159, 149, 125), sat=0.67, contrast=0.09, bump=0.32, feather=14,
                           desc='historic courtyard paving with weathered limestone slabs in running bond, worn ochre patina, grey joints and fine cracks.'),
    'farm_wood': dict(span=1.4, target=(134, 103, 70), sat=0.65, contrast=0.10, bump=0.25, feather=12, rows=True,
                      desc='a single continuous face of old grey-brown oak wood, with fine grain running horizontally, faint splits and '
                           'an occasional knot. Matte, rough-sawn lumber. No plank seams, nails, paint or end grain.'),
    'tank_paint': dict(span=2, target=(115, 115, 115), sat=0.0, contrast=0.145, bump=0.25, feather=16,
                       desc='flat weathered vehicle steel covered with uneven matte medium-grey paint. Dense overlapping crossed scratches, '
                            'scuffed chalky patches a handspan across, and irregular chips that expose lighter silvery steel. Paint covers '
                            'most of the panel. Fine dirt and dark wear stains give varied texture even seen from a distance. '
                            'The material fills the frame without panel edges, holes, lettering, or logos.'),
    'tank_track': dict(span=1.6, target=(100, 93, 79), sat=0.65, contrast=0.14, bump=0.25, feather=16,
                       desc='flat scuffed dark grey steel partly covered with dried brown clay. The clay forms small gritty patches with worn '
                            'steel peeking through. The frame is a close material study without a complete object, track links, or machine parts.'),
}

KLEIN_SURFACES = {
    'meadow': 'Photorealistic, grazed Normandy pasture in late summer. A low, tangled sward of fine curved grass blades, small clover '
              'leaves, thin straw tips, and a few narrow gaps of matte grey-brown soil. Intermingled dull olive, sage green and muted '
              'straw colours. At this scale, many ragged hand-sized clumps and a few loose knee-wide patches of shorter and longer grass '
              'make up the surface. The plant details have irregular shapes and each clump leans in a different direction. Crisp natural '
              'aerial survey texture, evenly distributed edge to edge, without mowing lines, paths, flowers or prominent bare patches.',
    'roof_thatch': 'Weathered golden-brown reed thatch. Dense, hairlike reeds run vertically down the image; softly feathered bundles '
                   'overlap in irregular horizontal courses. A handful of reeds stick out across the softly scalloped edges. '
                   'Faint damp streaks and faded wheat tones. The surface is made of reeds and fills the frame with no roof outline.',
    'roof_tin': 'Old corrugated galvanised iron on a working farm barn. The ribs run straight down the full length of the frame. '
                'Grey metal, dull brown oxidisation and subtle narrow overlaps between sheets. Long unevenly aged panels. '
                'Full-frame material study of the sheet surface, with no roof outline.',
    'dirt': 'A compacted rural farmyard of sandy brown earth with scattered fine grey gravel, chips of stone as large as 10 centimetres, '
            'crumbled topsoil, and gently mottled dry and slightly damp dust. Even random distribution, with no tracks, '
            'impressions, large patches, cracks, or lines.',
}


def prompt_for(name, model=FLASH):
    material = MATERIALS[name]
    desc = KLEIN_SURFACES.get(name, material['desc']) if model == KLEIN else material['desc']
    return COMMON.format(m=f'{material["span"]:g}') + desc


# ------------------------------------------------------------------------------------------- image maths
def gblur(a, sigma, wrap=True):
    """Gaussian blur of an (H,W) or (H,W,C) float array by FFT; wrap=False reflects at the edges instead."""
    p = 0
    if not wrap:
        p = int(min(3 * sigma, min(a.shape[:2]) - 1))
        a = np.pad(a, ((p, p), (p, p)) + ((0, 0),) * (a.ndim - 2), mode='reflect')
    h, w = a.shape[:2]
    fy = np.fft.fftfreq(h)[:, None]; fx = np.fft.rfftfreq(w)[None, :]
    g = np.exp(-2 * np.pi ** 2 * sigma ** 2 * (fx * fx + fy * fy))
    if a.ndim == 3: g = g[..., None]
    out = np.fft.irfft2(np.fft.rfft2(a, axes=(0, 1)) * g, s=(h, w), axes=(0, 1))
    if p: out = out[p:-p, p:-p]
    return out.astype(np.float32)


def luma(a):
    return a @ np.array([0.299, 0.587, 0.114], np.float32)


def flatten(a, sigma, strength=1.0, wrap=False):
    """Divide out lighting and colour drift at scales above sigma."""
    low = np.maximum(gblur(a, sigma, wrap), 1e-3)
    return np.clip(a * (a.mean((0, 1)) / low) ** strength, 0, 1)


def deband(a, sigma, strength):
    """Row materials: even out whole courses that are lighter or darker than the rest (bands across the tile)."""
    prof = a.mean(1, keepdims=True)                                    # (H,1,3)
    low = np.maximum(gblur(np.repeat(prof, 8, 1), sigma)[:, :1], 1e-3)
    return np.clip(a * (prof.mean(0, keepdims=True) / low) ** strength, 0, 1)


def deskew(a, max_deg=4.0):
    """Rotate so row structure runs along x (the angle that maximises the variance of the row means). Returns
    (image cropped to the area still covered, angle in degrees)."""
    S = a.shape[0]
    lum = luma(a); lum = lum - gblur(lum, 24, wrap=False)
    small = Image.fromarray((np.clip(lum * 4 + 0.5, 0, 1) * 255).astype(np.uint8)).resize((384, 384), Image.BILINEAR)
    best = (-1.0, 0.0); base = 0.0
    for ang in np.arange(-max_deg, max_deg + 1e-6, 0.25):
        r = np.asarray(small.rotate(float(ang), Image.BICUBIC), np.float32)[58:-58, 58:-58]
        score = float(r.mean(1).std())
        if abs(ang) < 1e-6: base = score
        if score > best[0]: best = (score, float(ang))
    ang = best[1]
    if abs(ang) < 0.2 or best[0] < base * 1.04: return a, 0.0
    im = Image.fromarray((a * 255 + 0.5).astype(np.uint8)).rotate(ang, Image.BICUBIC)
    m = int(math.ceil(S * math.tan(math.radians(abs(ang))) / 2)) + 2
    return np.asarray(im, np.float32)[m:S - m, m:S - m] / 255, ang


def seam_path(cost):
    """Cheapest top-to-bottom path through cost (H,B), moving at most one column per row and starting and ending
    in the same column, so the seam itself wraps."""
    H, B = cost.shape
    c0 = int(np.argmin(cost.mean(0)))
    big = np.float64(1e18)
    acc = np.full(B, big); acc[c0] = cost[0, c0]
    back = np.zeros((H, B), np.int8)
    for y in range(1, H):
        st = np.stack([np.concatenate(([big], acc[:-1])), acc, np.concatenate((acc[1:], [big]))])
        k = st.argmin(0)
        acc = st[k, np.arange(B)] + cost[y]; back[y] = k - 1
    p = np.zeros(H, np.int64); p[-1] = c0
    for y in range(H - 1, 0, -1): p[y - 1] = p[y] + back[y, p[y]]
    return p


def wrap_x(a, band, feather, lo):
    """Make a tile along x: choose a period P in [lo, W-band] where the strip beyond the right edge agrees best
    with the strip at the left edge, and lay that strip over the left edge along a minimum-difference seam.
    Returns (a[:, :P] made periodic, P, mismatch at P relative to the mean mismatch over the range)."""
    W = a.shape[1]
    g = gblur(luma(a), 2.0, wrap=False)
    cand = np.arange(lo, W - band + 1)
    mis = np.array([np.abs(g[:, :band] - g[:, P:P + band]).mean() for P in cand])
    P = int(cand[int(np.argmin(mis))])
    L, R = a[:, :band], a[:, P:P + band]
    soft = gblur(a, 1.2, wrap=False)
    cost = ((soft[:, :band] - soft[:, P:P + band]) ** 2).sum(-1).astype(np.float64)
    cost[:, :feather] = 1e6; cost[:, band - feather:] = 1e6
    path = seam_path(cost)
    x = np.arange(band)[None, :] - path[:, None]
    t = np.clip(x / (2.0 * feather) + 0.5, 0, 1); w = (t * t * (3 - 2 * t))[..., None].astype(np.float32)   # weight of L
    mu = a.mean((0, 1))
    dl, dr = L - mu, R - mu
    rho = float(np.clip((dl * dr).mean() / max(1e-9, math.sqrt((dl * dl).mean() * (dr * dr).mean())), 0, 1))
    # keep the texture's contrast through the feather (a plain cross-fade of unrelated detail goes soft)
    norm = np.sqrt(w * w + (1 - w) ** 2 + 2 * rho * w * (1 - w))
    out = a[:, :P].copy()
    out[:, :band] = np.clip(mu + (dr * (1 - w) + dl * w) / norm, 0, 1)
    return out, P, float(mis.min() / mis.mean())


def make_tile(a, band, feather, lo_frac=0.80):
    lo = int(a.shape[1] * lo_frac)
    ax, px, qx = wrap_x(a, band, feather, lo)
    ay, py, qy = wrap_x(np.ascontiguousarray(ax.transpose(1, 0, 2)), band, feather, int(a.shape[0] * lo_frac))
    return np.ascontiguousarray(ay.transpose(1, 0, 2)), (px, py), (qx, qy)


def resample_wrap(a, n):
    """Resize a periodic (H,W,3) float tile to n×n with a filter that reads across the wrap."""
    h, w = a.shape[:2]; p = 24
    padded = np.pad(a, ((p, p), (p, p), (0, 0)), mode='wrap')
    chans = [Image.fromarray(np.ascontiguousarray(padded[..., i])).resize((n, n), Image.LANCZOS, box=(p, p, p + w, p + h)) for i in range(3)]
    return np.clip(np.dstack([np.asarray(c, np.float32) for c in chans]), 0, 1)


def grade(a, target, sat, contrast):
    """Pull a material towards its place in the palette: limit saturation and contrast, pin the mean colour."""
    target = np.array(target, np.float32) / 255
    lum = luma(a)[..., None]
    a = lum + (a - lum) * sat
    for _ in range(3):
        mean = a.mean((0, 1))
        k = float(np.clip(contrast / max(1e-6, luma(a).std()), 0.55, 1.25))
        a = np.clip(mean + (a - mean) * k, 0, 1)
        a = np.clip(a * (target / np.maximum(a.mean((0, 1)), 1e-4)), 0, 1)
        if abs(luma(a).std() - contrast) < 0.004 and np.abs(a.mean((0, 1)) - target).max() < 0.004: break
    return a


def normal_map(a, bump):
    """Tangent-space normal map from luminance as height: gradients at a fine and a broad scale, scaled so the
    RMS slope is `bump`. OpenGL convention (+X right, +Y up the image, +Z out), encoded 0..255."""
    h = luma(a); h = (h - h.mean()) / max(1e-6, h.std())
    gx = np.zeros_like(h); gy = np.zeros_like(h)
    for sigma, wgt in ((0.9, 1.0), (3.5, 2.2)):
        s = gblur(h, sigma)
        # Sobel, wrapped
        sx = (np.roll(s, -1, 1) - np.roll(s, 1, 1)); sy = (np.roll(s, -1, 0) - np.roll(s, 1, 0))
        gx += wgt * (2 * sx + np.roll(sx, 1, 0) + np.roll(sx, -1, 0)) / 8
        gy += wgt * (2 * sy + np.roll(sy, 1, 1) + np.roll(sy, -1, 1)) / 8
    k = bump / max(1e-6, math.sqrt(float((gx * gx + gy * gy).mean())))
    nx, ny = -gx * k, gy * k                       # image y grows downward, tangent-space y grows upward
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + 1)
    n = np.dstack([nx * inv, ny * inv, inv])
    return (np.clip(n * 0.5 + 0.5, 0, 1) * 255 + 0.5).astype(np.uint8)


def seam_report(a):
    """Mean absolute difference across the wrap seam and between interior neighbours, per axis, in 8-bit units."""
    a = a.astype(np.float32) * 255
    sx = np.abs(a[:, 0] - a[:, -1]).mean(); ix = np.abs(a[:, 1:] - a[:, :-1]).mean()
    sy = np.abs(a[0] - a[-1]).mean(); iy = np.abs(a[1:] - a[:-1]).mean()
    low = gblur(luma(a), 40)                         # what is left at blotch scale, % of the mean
    return dict(seam_x=float(sx), inner_x=float(ix), seam_y=float(sy), inner_y=float(iy), blotch=float(low.std() / low.mean() * 100))


def process(name, src):
    """Model image -> (albedo float (N,N,3), normal uint8 (N,N,3), info)."""
    M = MATERIALS[name]
    S = min(src.size)
    a = np.asarray(src.crop(((src.width - S) // 2, (src.height - S) // 2, (src.width + S) // 2, (src.height + S) // 2)), np.float32) / 255
    m = max(4, S // 128); a = a[m:-m, m:-m]                      # the outermost pixels are often a soft border
    a = flatten(a, a.shape[0] / 7.0)
    ang = 0.0
    if M.get('rows'): a, ang = deskew(a)
    sc = a.shape[0] / 1008.0
    tile, period, fit = make_tile(a, int(96 * sc), max(3, int(M['feather'] * sc)))
    t = resample_wrap(tile, N)
    t = flatten(t, N / 6.0, 0.85, wrap=True)
    if M.get('even'): t = flatten(t, N / 14.0, M['even'], wrap=True)
    if M.get('rows'): t = deband(t, N / 14.0, 0.8)
    t = grade(t, M['target'], M['sat'], M['contrast'])
    info = dict(src=list(src.size), skew=round(ang, 2), period=list(period), fit=[round(f, 2) for f in fit])
    return t, normal_map(t, M['bump']), info


def tiled(a, reps, size):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    big = Image.new('RGB', (N * reps, N * reps))
    for j in range(reps):
        for i in range(reps): big.paste(im, (i * N, j * N))
    return big.resize((size, size), Image.LANCZOS)


def write_sheets(out_dir, results):
    """3x3-tiled previews: four materials per sheet at 768 px a cell, plus an overview of them all."""
    from PIL import ImageDraw
    os.makedirs(out_dir, exist_ok=True)
    names = list(results); paths = []
    for s in range(0, len(names), 4):
        sheet = Image.new('RGB', (2 * 776 + 8, 2 * 776 + 8), (20, 20, 20)); dr = ImageDraw.Draw(sheet)
        for i, nme in enumerate(names[s:s + 4]):
            x, y = 8 + (i % 2) * 776, 8 + (i // 2) * 776
            sheet.paste(tiled(results[nme], 3, 768), (x, y))
            dr.rectangle((x, y, x + 8 + 7 * len(nme), y + 14), fill=(0, 0, 0)); dr.text((x + 3, y + 2), nme, fill=(255, 255, 255))
        p = os.path.join(out_dir, f'tex_sheet_{s // 4 + 1}.jpg'); sheet.save(p, quality=90); paths.append(p)
    cols = 5; rows = (len(names) + cols - 1) // cols
    over = Image.new('RGB', (cols * 392 + 8, rows * 392 + 8), (20, 20, 20)); dr = ImageDraw.Draw(over)
    for i, nme in enumerate(names):
        x, y = 8 + (i % cols) * 392, 8 + (i // cols) * 392
        over.paste(tiled(results[nme], 3, 384), (x, y))
        dr.rectangle((x, y, x + 8 + 7 * len(nme), y + 14), fill=(0, 0, 0)); dr.text((x + 3, y + 2), nme, fill=(255, 255, 255))
    p = os.path.join(out_dir, 'tex_overview.jpg'); over.save(p, quality=90); paths.append(p)
    return paths


def write_atlas_material(name):
    src, cached = klein_image(prompt_for(name, KLEIN), seed=7)
    albedo, _, _ = process(name, src)
    out = os.path.join(ROOT, 'tools', 'art', name + '.webp')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    Image.fromarray((albedo * 255 + 0.5).astype(np.uint8)).save(out, quality=88, method=6)
    print(f'{name} {"cache" if cached else "NEW"} {out}')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('names', nargs='*', help='materials to (re)build; default all')
    ap.add_argument('--sheet', metavar='DIR', help='write 3x3-tiled contact sheets into DIR')
    ap.add_argument('--model', default=FLASH)
    ap.add_argument('--out', default=TEX, metavar='DIR', help='write candidates and their manifest to DIR')
    atlas = ap.add_mutually_exclusive_group()
    atlas.add_argument('--farm-wood', action='store_true', help='generate the baked prop wood with Cloudflare Workers AI')
    atlas.add_argument('--tank-materials', action='store_true', help='generate the baked tank paint and track textures with Cloudflare Workers AI')
    args = ap.parse_args()
    if args.farm_wood or args.tank_materials:
        try:
            for name in (('farm_wood',) if args.farm_wood else ('tank_paint', 'tank_track')):
                write_atlas_material(name)
        except RuntimeError as e: sys.exit(str(e))
        return
    man_path = os.path.join(TEX, 'manifest.json')
    with open(man_path) as f: man = json.load(f)
    if man['size'] != N: sys.exit(f'manifest size is {man["size"]}, this script writes {N}')
    order = [m['name'] for m in man['materials'] if m.get('kind') != 'sprite']
    for nme in order:
        if nme not in MATERIALS: sys.exit(f'no recipe for material {nme}')
    todo = args.names or order
    if 'stone_wall' in todo and 'stone_wall' not in order:
        order.append('stone_wall')
    for nme in todo:
        if nme not in order: sys.exit(f'{nme} is not in the manifest')
    workers_ai = args.model == KLEIN

    def fetch(nme):
        v = MATERIALS[nme].get('variant', 0)
        try:
            if workers_ai: return klein_image(prompt_for(nme, KLEIN), seed=7 + v)
            return gemini_image(prompt_for(nme), args.model, aspect='1:1', size='1K', variant=v, tag='tex:' + nme)
        except RuntimeError as e: return e
    with ThreadPoolExecutor(4) as ex: got = dict(zip(todo, ex.map(fetch, todo)))

    os.makedirs(args.out, exist_ok=True)
    results, failed, new_requests = {}, [], 0
    print(f'{"material":11s} {"mean RGB":>15s}  {"seam x":>6s} {"inner":>6s} {"ratio":>5s}  {"seam y":>6s} {"inner":>6s} {"ratio":>5s}  {"blotch%":>7s}  nz    notes')
    for nme in todo:
        if isinstance(got[nme], Exception):
            print(f'{nme:11s} FAILED: {got[nme]}'); failed.append(nme); continue
        src, cached = got[nme]
        new_requests += not cached
        alb, nrm, info = process(nme, src)
        albedo_path = os.path.join(args.out, nme + '_d.webp')
        Image.fromarray((alb * 255 + 0.5).astype(np.uint8)).save(albedo_path, quality=88, method=6)
        Image.fromarray(nrm).save(os.path.join(args.out, nme + '_n.webp'), quality=88, method=6)
        saved = np.asarray(Image.open(albedo_path).convert('RGB'), np.float32) / 255
        r = seam_report(saved); mean = (saved.mean((0, 1)) * 255).round().astype(int)
        nz = float((nrm[..., 2].astype(np.float32) / 255 * 2 - 1).mean())
        print(f'{nme:11s} ({mean[0]:3d},{mean[1]:3d},{mean[2]:3d})  {r["seam_x"]:6.2f} {r["inner_x"]:6.2f} {r["seam_x"] / r["inner_x"]:5.2f}  '
              f'{r["seam_y"]:6.2f} {r["inner_y"]:6.2f} {r["seam_y"] / r["inner_y"]:5.2f}  {r["blotch"]:7.2f}  {nz:.2f}  '
              f'{"cache" if cached else "NEW"} src {info["src"][0]}x{info["src"][1]} skew {info["skew"]} period {info["period"]} fit {info["fit"]}')
        results[nme] = saved
        m = next((entry for entry in man['materials'] if entry['name'] == nme), None)
        if m is None:
            m = {'name': nme}
            man['materials'].append(m)
        if 'tile' in MATERIALS[nme]: m['tile'] = MATERIALS[nme]['tile']
        source = f'Cloudflare Workers AI {KLEIN}' if workers_ai else f'Google Gemini {args.model} (SynthID watermarked)'
        m['source'] = f'{source}, post-processed by tools/gen_textures.py'
        m['mean'] = [int(v) for v in mean]
    man['_note'] = ('Order is the texture-array layer index used by the terrain and roof shaders. Files are <name>_d.webp (albedo) and '
                    '<name>_n.webp (tangent-space normal, OpenGL convention). tile: metres one repeat covers. mean: mean sRGB of the albedo. '
                    'Generated by tools/gen_textures.py.')
    with open(os.path.join(args.out, 'manifest.json'), 'w') as f:
        f.write('{\n "size": %d,\n "_note": %s,\n "materials": [\n' % (man['size'], json.dumps(man['_note'])))
        f.write(',\n'.join('  ' + json.dumps(m) for m in man['materials']) + '\n ]\n}\n')
    if args.sheet:
        for nme in order:
            existing = os.path.join(TEX, nme + '_d.webp')
            if nme not in results and os.path.isfile(existing):
                results[nme] = np.asarray(Image.open(existing).convert('RGB'), np.float32) / 255
        if results:
            for p in write_sheets(args.sheet, {nme: results[nme] for nme in order if nme in results}): print('sheet', p)
    print(f'new images this run: {new_requests}')
    if failed: print('failed:', ' '.join(failed)); return 1


if __name__ == '__main__':
    sys.exit(main())
