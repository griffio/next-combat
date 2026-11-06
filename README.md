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
- Pick the light: dawn (a low sun and mist in the low ground), midday, afternoon, dusk or overcast, or leave it to
  the battle. Cloud shadows drift over the map. It changes how the battle looks, not how it is fought.
- Build your force: 1300 points to attack, 950 to defend, at most 12 units. The lobby keeps a force for each mission
  between visits; Standard puts it back. The enemy brings one of the computer's forces for its role and you learn
  what is in it when your men see it.

  | Unit | Men | Points | Most | |
  |---|---|---|---|---|
  | Rifle squad (R) | 7 | 100 | 8 | assault rifles, 8 frag and 3 smoke grenades |
  | Commandos (C) | 4 | 150 | 4 | machine guns, 8 frag and 2 smoke grenades; 30% faster, take 40% less suppression and morale loss |
  | Snipers (S) | 2 | 70 | 3 | two sniper rifles, the best eyes on the field |
  | Rocket team (K) | 2 | 70 | 4 | a launcher and its loader, 6 rockets; with one man left it fires half as often |
  | Mortar team (M) | 2 | 110 | 2 | 18 HE and 6 smoke rounds, 60 to 650 m |
  | Tank (T) | | 250 | 1 | cannon and machine gun |

  A force needs at least one rifle squad or commandos. A force with no tank may start, but in scripted matches it
  lost to a force with one nearly every time: only rocket teams, from the side or rear, stop a tank.
- The battle opens with you deploying: nothing moves and the clock is stopped. Drag a unit to where it should
  start, or tap a unit and then the place; several selected units are placed together in their formation. You may
  use the ground inside the marked zone: the south edge of the map to attack, the village, the farm and Orchard
  Hill with the ground behind them to defend. A unit dropped on a building mans its windows; a tank may not start in
  a wood; two units may not stand on one spot. Formations can be set, and selecting one unit shades what it cannot
  see from there. Standard positions puts everyone back; Start the battle (or Enter) begins it. The enemy starts
  where the game puts it.
- Tap a unit or its card, then tap the ground and pick an order: Move (cautious, by a covered route), Sneak (a slow
  crawl, prone all the way, hard to see and to hit, no firing), Rush, Defend, Ambush, Fire, Smoke. Right-click is Move, or
  Fire on an enemy. Keys: M N R D A F H S, G artillery, V B I formation, Space pause, 1 2 3 speed,
  Tab next unit, C relief, L sight ruler, Z minimap.
- The minimap (bottom right; the Map button or Z hides it) shows the whole field: the flags in their owners'
  colours, your units, the enemy units your men see or saw lately (hollow where they were last seen), fire missions
  and the outline of the main view. Press or drag on it to move the view.
- Before an order is given the map shows what it would do: each unit's route, a ring where each man would stand
  (or the outline of the building they would man), the way they would face and about how long it would take; or,
  for a unit that would refuse, why. It shows while an order is armed and the mouse is over the map, and while the
  order menu is up (the order under the mouse, otherwise Move). With Defend or Ambush armed, press on the place and
  drag to choose the way they face.
- Formations (the Arrow, Abreast and File buttons, or V, B, I): how the men of the selected teams stand to one
  another, on the move and halted in the open. Arrow is the default: one man at the point, the others back on either
  side. Abreast puts every weapon to the front and is the widest (18 m for seven men): the one for a firing line
  along a hedge. File puts every man on the route, round its corners too, and brings the least fire to the front.
  A halted man takes the best cover within 4 m of his place; in a building the men take the windows whatever the
  formation. The foremost man, not the middle of the team, stops at the place ordered. Several units sent to one
  place take the same shape among themselves. The mark beside a unit's id on its card shows its formation.
- Artillery (G) is off the map: a mission is six shells on any point, the first 25 s after the call. If one of your
  units can see the place, ranging shells are corrected and the rest fall on target; the spot is then registered, and a
  later mission on it arrives in 15 s. If nobody can see it, the whole mission falls at once and may be 50 m or more off.
- A mortar team (M1, M2) carries 18 HE and 6 smoke rounds and reaches 60 to 650 m without needing to see the target
  itself. Fire is a mission of six HE rounds, Smoke a mission of three smoke rounds. It must stand still (8 s to set
  up after moving) and cannot fire from inside a building. Its accuracy depends on observation: the first round is
  off by about 15 m at 300 m if the crew sees the target, 27 m if another of your units does, 55 m if nobody does;
  every round one of your units sees land is corrected, and once it is ranged in it fires for effect within a few
  metres and remembers the spot until it moves. The circle on the map is how far off the rounds are likely to fall.
- Rifle squads and commandos carry frag and smoke grenades. Frags are thrown without orders at enemies within
  32 m (in buildings, flat on the ground, bunched, or very close). Smoke (S, or the Smoke order) is thrown up to 35 m:
  the cloud lasts about 50 seconds and neither side sees or shoots well through it.
- Every man has a rank and a name, and messages use them: "Pvt Smith (Rifle Sq 1) wounded by fire from the N",
  "Rifle Sq 2 (Sgt Novak) is pinned". The names are asked of Claude Haiku 5.5 while the lobby is up (about 4 s and
  a fraction of a cent, whichever commander you pick): a fresh mix of English, American and European names for
  every battle. Start waits up to 6 s for them; with no server, or no answer, the game uses its own list. Ranks
  come from the man's place: a side's first squad is led by its captain, other rifle squads by a sergeant with a
  corporal, commandos by a lieutenant. The debrief lists your casualties.
- A unit's roster rises above its card when the mouse is over it, or at a tap on the card (tap again, or anywhere
  else, to put it away): a portrait of each man with his rank, job and weapon, what he is doing, how hard he is
  being shot at, and whether he is wounded or killed; and for the unit its morale, order, where it is, what it has
  left and how many of the enemy it has hit. A tank shows its commander, hull, tracks, gun and armour.
- Drag to pan, scroll or pinch to zoom, long-press to add a unit to the selection.
- The whole map is always visible; enemy units only while your men can see them. Selecting one unit shades the
  ground it cannot see.
- The attacker wins with all three flags, or two when the 20-minute clock runs out. Either side loses when two thirds
  of its units are broken or gone.
- Enemy radio is intercepted 40 seconds late with words missing. The debrief shows what the enemy commander was
  actually thinking.

## Layout

| | |
|---|---|
| `src/sim`, `src/world` | the simulation; no browser imports, runs headless in Node |
| `src/ai` | the sitrep sent to the LLM, the order schema and validator, the remote commander |
| `server/commander.js` | `POST /commander` (the enemy commander) and `POST /names` (the men's names): the Claude calls, shared by `serve.mjs` and the optional Worker |
| `src/gpu` | WebGPU renderer (terrain pass, sprite atlas, effects) behind `gfx.js` |
| `src/ui`, `src/main.js` | input, HUD, the unit roster, the minimap, overlay, lobby, debrief, the frame loop |
| `src/audio` | WebAudio engine |
| `tools` | tests and the asset generators |
| `dev` | renderer and audio harness pages, and `shot.mjs` (headless Chrome screenshots) |

## Check it

```
npm test                        # 60 scripted matches (determinism, win-rate band, odd forces) + the rules, sitrep and validator tests
node tools/sim-test.mjs --forces --seeds 12    # the attacker's win rate for every pairing of the computer's forces
node tools/commander-test.mjs   # one live call per Claude tier (a few cents)
node tools/commander-test.mjs names    # two live rosters of names (a fraction of a cent)
node tools/sim-test.mjs --probe --seed 3    # one match, per-minute morale table
node dev/shot.mjs "http://localhost:8080/?autoplay=1&speed=30&reveal=1" out.png --wait 12000    # a screenshot
```

URL parameters: `autoplay=1` (both sides scripted), `role=attack|defend`, `tier=recruit|regular|veteran|elite`,
`seed=N`, `speed=N`, `reveal=1`, `sky=dawn|midday|afternoon|dusk|overcast`, `deploy=0` (with `role`: skip the deployment phase), `force=4,2,1,2,1,1` (your rifle squads, commandos, snipers, rocket teams, mortars,
tanks; needs `role` or `autoplay`), `names=0` (with `role`: the built-in names, no call to the model).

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

`wrangler.jsonc` and `worker/index.js` publish the game, `/commander` and `/names` as a Cloudflare Worker. A public
`/commander` or `/names` spends model tokens for anyone who finds it; the Worker has a small per-address rate limit and the
gateway has its own.
