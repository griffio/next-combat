#!/usr/bin/env python3
"""Generate the lobby background (assets/ui/title.webp, 1920x1080) with a Google Gemini image model.

    python3 tools/gen_title.py               # gemini-3-pro-image, falling back to gemini-3.1-flash-image
    python3 tools/gen_title.py --variant 1   # ask for another take

One 16:9 text-to-image request; the response is cached (tools/.cache/gemini) so a re-run costs nothing. The
image is cropped to 16:9, scaled to 1920x1080 and its centre is darkened and calmed a little more, so the
title and menu text can sit on it. The API key is read from the environment or .env and is never printed.
"""
import argparse, os, sys
import numpy as np
from PIL import Image
from gen_textures import FLASH, PRO, ROOT, gblur, gemini_image, luma, requests_made

OUT = os.path.join(ROOT, 'assets', 'ui', 'title.webp')
W, H = 1920, 1080

PROMPT = ('A painterly, map-like view from directly above: a strict plan view with the camera pointing straight down, like a hand-painted '
          'tabletop wargame board or a gouache aerial survey painting, of quiet European farmland just before a battle. Because we look '
          'straight down, every roof is seen from above as a rectangle with its ridge line, no walls or house fronts are visible, and '
          'every tree is a round crown. A small village stands where two country roads cross: a stone church with a short square tower '
          'and a walled churchyard, and a dozen houses and barns with weathered red tile and grey slate roofs, their gardens and orchards '
          'behind them. Around the village lies a patchwork of small fields divided by thick dark hedges: green pasture, pale stubble and '
          'dark ploughed earth, with farm tracks between them. There are several woods of round broadleaf tree crowns and, towards one '
          'corner, a low hill covered in woodland. It is early morning, very still, with soft low light, short gentle shadows and a little '
          'mist lying in the hollows. Nobody is about: there are no people, no vehicles and no smoke. '
          'The village and the crossroads sit in the lower left third of the picture and the brighter fields lie towards the edges, while '
          'the middle of the picture is a broad, calm, darker expanse of deep green woodland with little detail, so that a title can be '
          'laid over it. '
          'The palette is muted and military: olive and grey greens, khaki, slate blue-grey and earth browns, with visible brushwork. '
          'There is no horizon, no sky and no perspective. There is no text, no lettering, no map labels, no symbols, no grid, no border, '
          'no logo and no flag, and nothing that identifies a real army, country or place.')


def calm_centre(a):
    """Darken, soften and slightly desaturate an ellipse in the middle (where the UI text goes), fading out smoothly."""
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    d = np.sqrt(((x - w / 2) / (w * 0.40)) ** 2 + ((y - h * 0.47) / (h * 0.36)) ** 2)
    m = np.clip(1.25 - d, 0, 1); m = (m * m * (3 - 2 * m))[..., None]             # 1 in the middle, 0 outside
    soft = gblur(a, 5.0, wrap=False)
    out = a * (1 - 0.55 * m) + soft * (0.55 * m)                                    # less detail under the text
    lum = luma(out)[..., None]
    out = lum + (out - lum) * (1 - 0.25 * m)
    return np.clip(out * (1 - 0.34 * m), 0, 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--variant', type=int, default=0)
    ap.add_argument('--model', default=PRO)
    args = ap.parse_args()
    before = requests_made()
    img = None
    for model in dict.fromkeys([args.model, FLASH]):
        try:
            img, cached = gemini_image(PROMPT, model, aspect='16:9', size='2K', variant=args.variant, tag='title')
            print(f'{model}: {img.size[0]}x{img.size[1]} ({"cache" if cached else "new"})'); break
        except RuntimeError as e:
            print(f'{model} failed: {e}')
    if img is None: sys.exit('no title image')
    w, h = img.size                                                                 # crop to 16:9 about the centre
    if w * H > h * W: cw, ch = round(h * W / H), h
    else: cw, ch = w, round(w * H / W)
    img = img.crop(((w - cw) // 2, (h - ch) // 2, (w - cw) // 2 + cw, (h - ch) // 2 + ch)).resize((W, H), Image.LANCZOS)
    a = calm_centre(np.asarray(img, np.float32) / 255)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray((a * 255 + 0.5).astype(np.uint8)).save(OUT, quality=82, method=6)
    mid = a[H // 3:2 * H // 3, W // 4:3 * W // 4]
    print(f'{os.path.relpath(OUT, ROOT)}: {W}x{H}, {os.path.getsize(OUT) // 1024} KB; centre mean luminance {luma(mid).mean():.2f} '
          f'against {luma(a).mean():.2f} overall; image requests this run: {requests_made() - before}')


if __name__ == '__main__':
    sys.exit(main())
