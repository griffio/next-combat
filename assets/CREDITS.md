# Art credits

All of the game's art is generated: no photographs, scans or third-party artwork are used.

It was made with Google Gemini image models through the Gemini API, working from procedural guides written
for this game. Images produced by these models carry Google's invisible SynthID watermark, and that applies
to everything listed here that a model touched.

| Asset | How it was made | Model |
| --- | --- | --- |
| `assets/tex/*_d.webp`, `*_n.webp` (twelve terrain and roof materials) | Text-to-image "straight-down survey photo" of each surface, then made tileable, de-lit, graded to one muted palette and given a normal map derived from luminance, all in numpy. `tools/gen_textures.py` | `gemini-3.1-flash-image` |
| `assets/atlas/atlas_a.webp`, `atlas_n.webp`, `manifest.json` (soldiers, tanks, trees) | Modelled procedurally and rendered from straight above by a small software renderer, which also produces every outline, normal, height and ambient-occlusion texel. `tools/render_sprites.py` | none |
| `assets/atlas/repaint/*.webp` (albedo detail of the tanks, the tree crowns, the shell-torn trees and the soldier bodies) | Each procedural render was sent to the model as a guide for a constrained repaint ("same shape, outline, size and position, strict plan view"); a take was used only if its outline matched the guide, and only its painted detail was kept: outline, palette, normals and shading stay the procedural ones. `tools/repaint_sprites.py` | `gemini-3.1-flash-image` |
| `assets/ui/title.webp` (lobby background) | One text-to-image painting, cropped and darkened in the centre for the menu text. `tools/gen_title.py` | `gemini-3-pro-image` |

The soldiers' legs, the casualties and the tree stumps are purely procedural.

The two forces, Blue and Red, their uniforms and their tank are fictional; nothing depicts a real army,
country, unit or place.

Every prompt is in the tool that sends it. The tools read the API key from `.env`, cache each response
under `tools/.cache/` (not committed), and can be re-run without making a new request.
