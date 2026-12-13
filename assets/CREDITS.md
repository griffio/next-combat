# Art credits

All of the game's art is generated: no photographs, scans or third-party artwork are used.

The visual assets combine procedural artwork with generations from Google Gemini and Cloudflare Workers AI.
Gemini-generated images carry Google's invisible SynthID watermark.

| Asset | How it was made | Model |
| --- | --- | --- |
| `assets/tex/*_d.webp`, `*_n.webp` (terrain, roofs and stone walls) | Each surface is generated in plan view, then made tileable, de-lit, graded to the game's palette and given a normal map derived from luminance. `tools/gen_textures.py` | Cloudflare Workers AI `@cf/black-forest-labs/flux-2-klein-4b` and Google `gemini-3.1-flash-image` for the older materials. OpenAI ImageGen for the ford gravel, bridge oak and steel, and Market Ward paving. See `assets/tex/manifest.json` for individual sources. |
| `assets/tex/market_stall_*.webp`, `ward_tram_*.webp` | Top-down sprites with cutout alpha and separate normal maps | OpenAI ImageGen |
| `assets/atlas/atlas_a.webp`, `atlas_n.webp`, `manifest.json` (soldiers, vehicles, trees and props) | Modelled procedurally and rendered from straight above. The renderer supplies outlines, normals, heights and ambient occlusion. The Farm and Orchard crates share the baked wood grain. The tank, APC and Humvee share Klein-generated paint and tread textures. `tools/render_sprites.py` | Cloudflare Workers AI `@cf/black-forest-labs/flux-2-klein-4b` for the baked textures |
| `assets/atlas/wadi_a.webp`, `wadi_n.webp` (Wadi infantry, pickup, fortifications and cane) | Procedural models rendered locally by `tools/render_sprites.py` | Next Combat procedural artwork |
| `assets/atlas/pixelcore/wadi_container_*.png` (paired Wadi supply containers) | Pixelcore paints the corrugated roof forms, materials and crevice shading. `node tools/render_wadi_container.mjs` bakes the atlas inputs and `python3 tools/render_sprites.py --wadi-only` packs them into the Wadi strip. | Pixelcore procedural artwork |
| `assets/atlas/pixelcore/wadi_{bunker,gate_bastion,floodlight}_*.png` (command post and east gate) | Pixelcore paints the layered concrete, gabion cages and floodlight fixture. `node tools/render_wadi_compound.mjs` bakes the atlas inputs for the Wadi strip. | Pixelcore procedural artwork |
| `assets/atlas/pixelcore/wadi_sol_marine_*_rifle_*.png`, `wadi_technical_*.png`, `assets/tex/wadi_gate_grit_*.webp` | Pixelcore paints three rifleman postures, the pickup's hull and turret, and the seamless gravel along the East Gate track. `node tools/render_wadi_approach.mjs` bakes the sprites and material. | Pixelcore procedural artwork |
| `assets/atlas/repaint/*.webp` (albedo detail for tree crowns, shell-torn trees and soldier bodies, plus archived tank repaints) | Each procedural render served as a guide for a constrained repaint. A take was used only if its outline matched the guide. `tools/repaint_sprites.py` | `gemini-3.1-flash-image` |
| `assets/ui/title.webp` (lobby background) | One text-to-image painting, cropped and darkened in the centre for the menu text. `tools/gen_title.py` | `gemini-3-pro-image` |

### Wadi material set (R4)

Four dedicated 512 px albedo/normal pairs were added at material layers 20–23, leaving the existing 0–19 order untouched. The approved Cloudflare Workers AI KLEIN FLUX route (`@cf/black-forest-labs/flux-2-klein-4b`, seed 7) was attempted for each material, but this checkout had no DNS/network path to Cloudflare. The request log records **three attempts per material, zero cache hits and zero returned images**. The issue's authorised local fallback was used for the final assets.

| Material | Owner reference (art direction) | Cloudflare attempts / cache hits | Final source |
| --- | --- | --- | --- |
| `wadi_alluvium` | `SCR-20261129-jwys.jpeg` | 3 / 0 | Deterministic local procedural fallback |
| `wadi_scree` | `SCR-20261129-jtyw.jpeg` | 3 / 0 | Deterministic local procedural fallback |
| `wadi_gravel` | `construction-site-from-above.jpg` | 3 / 0 | Deterministic local procedural fallback |
| `wadi_track` | `SCR-20261129-kibw.jpeg` | 3 / 0 | Deterministic local procedural fallback |

The prompts and reference filenames are in `tools/gen_textures.py` (`COMMON`, `KLEIN_SURFACES`, `MATERIALS`). `procedural_surface` creates periodic 1024 px local sources from the same material recipes; `process` then applies the shared de-lighting, wrap-safe resampling, palette grading and luminance-derived normal maps. The owner's photographs were used only for art direction and were not embedded in the final procedural assets. Request/failure/fallback records are in `tools/.cache/requests.jsonl` (cache files are not committed).

The request cache key for each material (identical on each retry) was: `wadi_alluvium` `edcb8898d66bc6d9d462bf839429c593cd59c59b39a6415a588f0217a5877d3d`; `wadi_scree` `317939d73c2d41cf4f85daac51b0ea290e8910672d37d79f4f04e7295b4892f3`; `wadi_gravel` `7b7067cbf5f52e1386f0c5da1d81aebef780b692041b6253517214af6aa0149e`; `wadi_track` `b10071afd9fd4359ddd1676848abeb98689e2f9272db7ba6e2cce39c4b5d2f3f`.

The soldiers' legs, the casualties and the tree stumps are purely procedural.

The two forces, Blue and Red, their uniforms and their tank are fictional; nothing depicts a real army,
country, unit or place.

Every prompt is in the tool that sends it. The tools read the API key from `.env`, cache each response
under `tools/.cache/` (not committed), and can be re-run without making a new request.
