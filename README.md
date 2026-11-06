# Next Combat

Close-quarters tactics on one square kilometre, in the browser: Blue against Red, 2D top-down, drawn with WebGPU.
You command Blue with a mouse or by touch; Red is commanded by an LLM.

## Run it

```
npm install          # once: the Anthropic SDK, used only by the commander server
node serve.mjs       # http://localhost:8080
```

Open it in Chrome or Edge on a desktop. For an iPad (Safari 26 or later), WebGPU needs HTTPS:

```
node serve.mjs --https     # prints https://<this machine's address>:8443; accept the self-signed certificate on the iPad
```

The enemy commander's keys are read from `.env` by the server and never reach the browser: `CF_AIG_TOKEN` and
`CLOUDFLARE_API_ACCOUNT` (Claude is called through the `pixel-ops` Cloudflare AI Gateway, which holds the Anthropic
key). Without the server, or with the Recruit commander, the game plays against its scripted commander.

## Play

- Pick Attack or Defend and the enemy commander: Recruit (scripted), Regular (Claude Haiku 5.5), Veteran (Sonnet 5.5)
  or Elite (Opus 5.5).
- Tap a unit or its card, then tap the ground and pick an order: Move (cautious, by a covered route), Sneak (a slow
  crawl, prone all the way, hard to see and to hit, no firing), Rush, Defend, Ambush, Fire, Smoke. Right-click is Move, or
  Fire on an enemy. Keys: M N R D A F H S, G artillery, Space pause, 1 2 3 speed,
  Tab next unit, C relief, L sight ruler.
- Rifle teams carry six frag grenades and two smoke grenades. Frags are thrown without orders at enemies within
  32 m (in buildings, flat on the ground, bunched, or very close). Smoke (S, or the Smoke order) is thrown up to 35 m:
  the cloud lasts about 50 seconds and neither side sees or shoots well through it.
- Drag to pan, scroll or pinch to zoom, long-press to add a unit to the selection.
- The whole map is always visible; enemy units only while your men can see them. Selecting one unit shades the
  ground it cannot see.
- The attacker wins with all three flags, or two when the 20-minute clock runs out. Either side loses when 70% of
  its units are broken or gone.
- Enemy radio is intercepted 40 seconds late with words missing. The debrief shows what the enemy commander was
  actually thinking.

## Layout

| | |
|---|---|
| `src/sim`, `src/world` | the simulation; no browser imports, runs headless in Node |
| `src/ai` | the sitrep sent to the LLM, the order schema and validator, the remote commander |
| `server/commander.js` | `POST /commander`: the Claude call, shared by `serve.mjs` and the optional Worker |
| `src/gpu` | WebGPU renderer (terrain pass, sprite atlas, effects) behind `gfx.js` |
| `src/ui`, `src/main.js` | input, HUD, overlay, lobby, debrief, the frame loop |
| `src/audio` | WebAudio engine |
| `tools` | tests and the asset generators |
| `dev` | renderer and audio harness pages, and `shot.mjs` (headless Chrome screenshots) |

## Check it

```
npm test                        # 60 scripted matches (determinism, win-rate band) + sitrep / fog-of-war / validator tests
node tools/commander-test.mjs   # one live call per Claude tier (a few cents)
node tools/sim-test.mjs --probe --seed 3    # one match, per-minute morale table
node dev/shot.mjs "http://localhost:8080/?autoplay=1&speed=30&reveal=1" out.png --wait 12000    # a screenshot
```

URL parameters: `autoplay=1` (both sides scripted), `role=attack|defend`, `tier=recruit|regular|veteran|elite`,
`seed=N`, `speed=N`, `reveal=1`.

## Regenerate the assets

All cached under `tools/.cache/`; re-running makes no new requests.

```
python3 tools/gen_textures.py       # terrain and roof materials (Gemini)
python3 tools/render_sprites.py     # sprite atlas (procedural)
python3 tools/repaint_sprites.py    # painted detail on tanks, trees, soldiers (Gemini)
python3 tools/gen_title.py          # title art (Gemini)
node tools/gen_sfx.mjs              # sound effects (ElevenLabs)
```

Credits and licences: `assets/CREDITS.md`, `assets/sfx/CREDITS.md`. The sound effects were made on the ElevenLabs
free tier, which requires attribution and allows non-commercial use only.

## Deploy (optional)

`wrangler.jsonc` and `worker/index.js` publish the game and `/commander` as a Cloudflare Worker. A public
`/commander` spends model tokens for anyone who finds it; the Worker has a small per-address rate limit and the
gateway has its own.
