# Hold the Wadi — R4 dedicated Wadi materials

Date: 2026-12-09
Beads: `nc-fgu.5`
Status: complete. Four 512 px albedo/normal pairs are installed at layers 20–23, existing layers 0–19 are unchanged, and the material/graphics tests pass.

## Generation route and fallback

The approved route was Cloudflare Workers AI `@cf/black-forest-labs/flux-2-klein-4b` with seed 7 and the owner's references under `/Users/macmini/projects/terrain`. This checkout could not resolve the Cloudflare API host (DNS `Errno 8`), so the issue's authorised local fallback was used. No Cloudflare image was returned and no cache hit was recorded.

| Material | Reference | Cloudflare attempts | Cache hits | Final source |
| --- | --- | ---: | ---: | --- |
| `wadi_alluvium` | `SCR-20261129-jwys.jpeg` | 3 | 0 | Deterministic procedural fallback |
| `wadi_scree` | `SCR-20261129-jtyw.jpeg` | 3 | 0 | Deterministic procedural fallback |
| `wadi_gravel` | `construction-site-from-above.jpg` | 3 | 0 | Deterministic procedural fallback |
| `wadi_track` | `SCR-20261129-kibw.jpeg` | 3 | 0 | Deterministic procedural fallback |

`tools/gen_textures.py` now records Workers AI requests, cache hits, failures and fallback use in `tools/.cache/requests.jsonl`. The request log is a local cache artifact; the per-material provenance is also in `assets/CREDITS.md` and `assets/tex/manifest.json`.

The fallback is not a separate asset format: `procedural_surface` creates periodic 1024 px sources, then the existing `process` pipeline applies wrap-safe resampling, de-lighting, palette grading and luminance-derived normal maps. The same recipes, prompts and real-world scales are used when Cloudflare is available.

## Installed materials

| Layer | Material | Tile | Mean sRGB | Seam x / inner | Seam y / inner | Blotch | Normal mean Z |
| ---: | --- | ---: | --- | --- | --- | ---: | ---: |
| 20 | `wadi_alluvium` | 6 m | `[154,137,106]` | 9.72 / 8.77 (1.11x) | 8.62 / 8.82 (0.98x) | 1.00% | 0.97 |
| 21 | `wadi_scree` | 4 m | `[142,132,114]` | 7.71 / 6.21 (1.24x) | 5.69 / 6.21 (0.92x) | 1.20% | 0.90 |
| 22 | `wadi_gravel` | 3 m | `[146,133,110]` | 11.19 / 10.21 (1.10x) | 11.54 / 11.02 (1.05x) | 1.50% | 0.92 |
| 23 | `wadi_track` | 6 m | `[153,134,103]` | 9.32 / 8.87 (1.05x) | 9.73 / 8.89 (1.09x) | 1.60% | 0.96 |

Each material has a 512 px albedo and normal map. Normal Z values are the mean encoded blue-channel direction, so the maps remain mostly upward-facing rather than flat.

## Renderer integration

- `MAT_LAYERS` is 24, and the tile uniform array now has six `vec4f` entries. Existing material indices 0–19, including the Market Ward sprite layers 18 and 19, are unchanged.
- `MAT_FALLBACK` now has 24 matching entries so a failed texture load still binds every layer.
- `WADI_LAYERS` names the appended assignments: alluvium 20, scree 21, gravel 22, track 23.
- Wadi base ground now uses `wadi_alluvium`; ridge/scree uses `wadi_scree`; channel gravel uses `wadi_gravel`; packed roads use `wadi_track`.
- The old dirt/ford-gravel/rubble stand-ins and the high-contrast procedural scree bedding were removed from the Wadi surface. Cane plots and debris keep their existing materials.
- `wadiMaterial` limits anti-repetition work to tactical/wide views. It blends the native tile with a second sample at 0.73 scale and a shifted origin, using low-frequency variation, so close views keep full detail while wide views do not show a single tile lattice.
- Tile sizes are the real-world spans from the recipes, not arbitrary shader multiples.

## Captures

Offline material/terrain previews were rendered from the actual map splat, heightfield, material WebPs and the same material weights/anti-repetition curve as the shader. The browser harness was unavailable in this tool sandbox, so these are explicitly **offline previews, not engine screenshots**:

| Capture | Camera | Zoom | Purpose |
| --- | --- | ---: | --- |
| `docs/screenshots/fob-wadi-r4-close-alluvium.png` | `(450,600)` | 12 | Fine alluvium detail |
| `docs/screenshots/fob-wadi-r4-close-scree.png` | `(750,700)` | 10 | Angular scree and relief |
| `docs/screenshots/fob-wadi-r4-close-gravel.png` | `(500,100)` | 10 | Channel gravel scale |
| `docs/screenshots/fob-wadi-r4-close-track.png` | `(500,700)` | 10 | Packed track and wheel wear |
| `docs/screenshots/fob-wadi-r4-tactical.png` | `(500,500)` | 3 | FOB/approach blend |
| `docs/screenshots/fob-wadi-r4-wide.png` | `(500,500)` | 1.25 | Wide tiling/repetition check |
| `docs/screenshots/fob-wadi-r4-material-sheet.png` | — | — | Direct albedo contact sheet |

The previews were generated at 1200×900. The mean colours are non-black and distinct for the material-specific views, and the scree view has the highest local contrast, as expected.

## Tests

- `tools/wadi-materials-test.mjs`: layer count/order, 512 px WebP dimensions, tile scales, mean palettes, references, source provenance, shader assignments, anti-repetition and fallback array size.
- `tools/market-ward-test.mjs`: existing layers 16–19 and Market Ward rendering/gameplay are unchanged.
- `tools/battlefield-graphics-test.mjs`: existing terrain/Wadi graphics, light map and performance paths pass.
- Full `npm test` result: **exit code 0**. [Full test log](fob-wadi-r4-npm-test.log.txt).
  - Crossroads: 60 matches in 295.0 s; attacker won 37/60 (61.7%), mean 11.3 minutes; mean losses attacker 32.1/58, defender 17.3/28.
  - Same-seed determinism and all eight odd-force matches passed.
  - All Wadi, camera, graphics, transport and other named-scenario tests passed.