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
| `assets/atlas/repaint/*.webp` (albedo detail for tree crowns, shell-torn trees and soldier bodies, plus archived tank repaints) | Each procedural render served as a guide for a constrained repaint. A take was used only if its outline matched the guide. `tools/repaint_sprites.py` | `gemini-3.1-flash-image` |
| `assets/ui/title.webp` (lobby background) | One text-to-image painting, cropped and darkened in the centre for the menu text. `tools/gen_title.py` | `gemini-3-pro-image` |

The soldiers' legs, the casualties and the tree stumps are purely procedural.

The two forces, Blue and Red, their uniforms and their tank are fictional; nothing depicts a real army,
country, unit or place.

Every prompt is in the tool that sends it. The tools read the API key from `.env`, cache each response
under `tools/.cache/` (not committed), and can be re-run without making a new request.
