# Hold the Wadi implementation notes

T0.1 · `fob-wadi` · source revision `d2cf868`. This is the pre-feature survey for implementing the scenario. References below name current files and symbols. The proposed Wadi map, director, and light model are future work.

## Starting conditions

- Blue commands the US Marines as defender. Red uses the Recruit script. Use the existing defender view. Keep the scenario fictional and the opposing faction generic and unnamed.
- Target about 20 minutes of game time from Wave 1 to first light at 1×. Deployment is outside the clock. Four 45-second lulls leave roughly 17 minutes for five approaches, engagements, withdrawals and dawn. Record actual durations across seeds. Treat per-wave light levels as targets on a continuous battle clock.
- Wave timeout orders a visible withdrawal. Start the lull once outstanding arrivals and withdrawals are resolved and the TOC has been recovered if necessary. While Red holds it, the overrun clock continues. Contest pauses accumulated progress, Blue recapture resets it. Resolve overrun expiry before a final-wave clear on the same tick. Also check the Marine force-break condition.
- Refill hand flares during lulls. Start with four illumination missions, grant one per lull, and cap the stock at eight. Either side can be illuminated.
- Treat 50–70% default Marine victories as a tuning guide. Compare different legal deployments with the same forces, seeds and scripted flare policy. Record losses and TOC time alongside victories to show where choices mattered.
- Use the owner's layered scree references under `/Users/macmini/projects/terrain`. Use a generic waterway for the irrigation canal, sculpt earth ditches, and dress cane as separate vegetation. Reference photos guide the blockout. Start with existing materials, procedural art and sounds.
- For bounded tasks, the Astra lead delegates to GPT-6.2 Sol at Medium effort with a specific deliverable, then verifies it. Keep one task per commit and record test results and deviations in Beads.

## Existing scenarios from lobby to debrief

| Scenario | World factory and authored content | How its data reaches the game |
| --- | --- | --- |
| Relay Ridge | `src/world/relay-ridge.js` builds the heightfield, stamps tracks and walls, calls `stampBuildings`, and excavates named trenches with `makePositions` and `digPositions`. `makeRelayRidge` returns a fresh playable copy. Map-specific dressing includes the mast and quarry. | Registry seed 37, fixed infantry forces. `FLAGS` include staging points. `SPAWNS` and `ZONES` describe the two starts. `tools/relay-ridge-test.mjs` covers the map and its control game. |
| Mill Crossing | `src/world/mill-crossing.js` / `makeMillCrossing` sets the river surface, stamps decks, road and crossing flags, and returns bank scenery, rail, bridges and ford. | Seed 52, fixed infantry and APCs. The map supplies `flank`, `transportStage` and `threats` for the east/west layout. `tools/mill-crossing-test.mjs` exercises routes and transport. |
| Market Ward | `src/world/market-ward.js` / `makeMarketWard` uses `fillBlocks`, stamped buildings, a separate visible props list, tramways, washlines and scenery. | Seed 73, fixed infantry and APCs. The same three-flag control mode consumes authored spawns, zones and staging. `tools/market-ward-test.mjs` exercises the ward. |

1. Each card is written in `index.html`. The `Hud` constructor in `src/ui/hud.js` binds the scenario buttons. A recognized URL parameter goes from `App.boot` to the same `App.startScenario` in `src/main.js`. That entry supplies role, Recruit tier, seed and sky. The general lobby builder follows a separate path through `Hud.initForce`, `drawForce`, `App.begin` and `App.start`.
2. `src/sim/scenarios.js` owns `SCENARIOS` and `makeScenarioMap`. All three entries use objective `control`, a camera rectangle, fixed force counts, guide and briefing. `Game` in `src/sim/game.js` invokes the factory without passing the match seed. The factory default controls map geometry. The match seed drives the game RNG. Each factory caches its built map and calls `src/world/battlefield.js` / `copyBattlefield` to isolate mutable terrain, buildings, positions and trees between matches. Copy any new mutable Wadi layers there as well.
3. `Game` forces Blue into attack and replaces supplied forces for every registered setup. It assigns roles, creates neutral flags for control games, chooses role-indexed spawn lists, calls `spawn` and settles infantry. `Game.zone`, `deployCheck` and `deploy` use rectangular zones and slot capacity. `App.start` bypasses deployment for registered games and enables Blue autoplay for registered control games. `App.openBattle` saves the opening, starts the simulation and constructs a remote commander only for a non-Recruit tier.
4. `ScriptedCommander.tick` in `src/sim/scripted.js` dispatches control games to `contestCrossings`. It assumes multiple flags, indexed squads and per-side staging points. Other existing branches use Crossroads landmarks. Give Wadi its own dispatch at construction and tick. `Game.stepFlags` maintains ownership, capture progress and counts of eligible occupants. `Game.checkEnd` handles the control deadline and broken-force ending.
5. `App.setViewRole` sets the sign used by `src/ui/camera.js` (`viewSignForRole`, `worldProjection`, `screenToWorld`). Defender sign is −1 on both axes. **Put the FOB at smaller world y than the entry lanes.** World east then appears on screen left. `src/ui/overlay.js` projects anchors and draws text upright. `src/ui/minimap.js` uses the signed projection for the terrain, compass, markers and clicks. The field overlay labels landmarks. The live minimap labels flags by ID, so named Wadi places there require a label change. Use `tools/camera-test.mjs` and a defender-view capture for verification.
6. `Hud.debrief` and `src/ui/debrief-map.js` / `showBattleReview` display the result and turning points. `App.retryDeployment` reconstructs with `startOpts`. `src/ui/battle-review.js` / `saveDeployment` and `restoreDeployment` copy units, mines and RNG state. Preserve the pre-wave snapshot and setup choices so retries reproduce the opening and leave prior wave history behind.

## Task touch list

Paths below are relative to the repository root. Keep new gameplay tuning in `src/sim/data.js`. Existing maps keep their authored geometry in world modules. The existing test command and win-rate band are in `package.json` and `tools/sim-test.mjs`.

| Task | Extension points and verification |
| --- | --- |
| T0.1 | This survey draws on `AGENTS.md`, `README.md`, `WHAT_GIVES_COVER.md`, `src/sim/data.js` and the paths listed here. Record findings under `nc-31e`. |
| T0.2 | Run `npm install` and `npm test` at the recorded revision. The main balance harness runs seeds 1–30 in both roles on Crossroads. The three named scenarios have focused tests rather than published win-rate bands. Use `node serve.mjs` and `dev/shot.mjs` for the dusk baseline. A named scenario URL takes its seed and sky from its registry entry. For a reproducible paused named scenario, set dusk via the capture harness's `--eval` using `window.nextCombat.gfx.setSky('dusk')` and invalidate the view before capture. Record URL, camera, seed, dimensions, DPR, elapsed game time and overrides. |
| T1.1 | Add a factory and registry entry. Extend `App.startScenario`, `App.start`, `Game`, `index.html` and `Hud` for role, side names, force source and manual deployment. One Blue-owned TOC flag fits the non-control initializer. Give the empty skeleton a valid camera and objective lifecycle. The generic winner check treats zero units as a broken side, and taking one flag would win immediately. |
| T1.2 | Use a proposed `src/world/fob-wadi.js` with `Terrain.ground`, `splat`, `stampLine`, landmarks and both role zones. Relay Ridge shows relief, Mill Crossing water. `F.WATER` means impassable deep water. Apply it only where those semantics fit the canal. `src/sim/nav.js` / `Nav.cost` gives infantry a slope cost and wheeled vehicles a cutoff. Ridges need explicit impassable cells for all required classes. Verify relief, path connectivity and the profile with `src/ui/viewshed.js` / `sightLine`. |
| T1.3 | `Terrain.veg` feeds `Terrain.los`, `Nav.build/cost`, `Game.stepUnit` and the sight overlay. Drawn trees and vegetation density are distinct. Dense vegetation can already block vehicles. Give cane an identifiable mutable footprint, test movement and concealment separately, and update it on vehicle passage or blast via `src/sim/vehicles.js`, `src/sim/combat.js`, `Terrain.markDirty` and the scene. Check the viewshed worker's terrain updates. |
| T1.4 | Use `stampBuildings`, `src/world/positions.js` / `makePositions` and `digPositions`, and `Game.positionPlan`, `deployCheck`, `settle`. Existing dug shapes are trench and foxholes. A visible prop has no collision. Ordinary walls are climbable and buildings are enterable. Model blocking wall segments and their damage transitions explicitly. `src/sim/sight.js` / `manObserver` uses a fixed window eye height. Check observer, target, combat and preview heights together for towers. Use `src/ui/deployment-preview.js`, `src/ui/fire-lanes.js` and positions tests. Empty `minePlan` clears scripted placements only. Gate `src/sim/mines.js` availability and `Hud.drawMineControls` for this scenario. |
| T1.5 | Extend `F` in `src/world/terrain.js` and `Nav.cost` for wire and the gate. Respect route smoothing, deployment, destination checks and movement of individual formation members in `Game.stepUnit`. Test traversal for infantry and both vehicle classes and verify that the gate remains usable. |
| T1.6 | Author lane and landmark data in the Wadi map. Use the existing camera sign, `Game.defaultThreat`, field overlay and minimap. Check signed positions, readable labels and spawn visibility with fog enabled. T1.6 precedes live waves, so use a headless fixture or captured test arrival for the orientation proof. |
| T2.1 | Add sim-owned light state and a pure spatial query, advanced by `Game.step` on `RULES.dt`. `SKIES` in `src/gpu/gfx.js` is visual only. Existing wreck fires have sim lifetime. Renderer flash particles have frame lifetime. Store any gameplay-relevant flash timing in the sim. On other maps return full daylight without consuming RNG. |
| T2.2 | `Game.eyes`, `spotChance`, `observeTarget` and `stepSpotting` are the perception path. Carry observer optics into the probability calculation, retain both sides' visibility rules, short-distance override and rough-contact confirmation semantics. Measure detection and confirmation separately over a stated observation time and seed set. A Sight ruler measures geometry and concealment, not a spotting roll. |
| T2.3 | `src/sim/smoke.js` / `smokeThrowPlan`, `Game.throwSmoke`, `src/sim/combat.js` / `callArtillery`, `stepArtillery`, `stepSmoke` and `src/sim/mortar.js` are precedents. Smoke and off-map support have separate entry points from `Game.order/plan`. Give each new action one sim validation path used by preview and execution, scripts and UI. Keep delay, drift, charge use and cooldown on the sim clock. Provide a refill operation for T5.1. |
| T2.4 | Add headless lighting, order rejection and repeatability cases to the `package.json` test chain. Model tests after `tools/smoke-planning-test.mjs` and `tools/order-integrity-test.mjs`. `Game.hash` samples only part of state. Compare wave and flare state, inventories and event timings explicitly. |
| T3.1 | Extend `src/gpu/gfx.js` / `Gfx.frame`, `SKIES` and terrain/sprite shading in `src/gpu/shaders.js`. Read ambient from the sim. Keep a scenario-only night preset out of the ordinary randomized sky selection. Capture all four specified ambient levels at fixed framing. |
| T3.2 | `src/gpu/scene.js` / `Scene.lights` already collects fires and visual flashes. `src/gpu/renderer.js` caps the existing shader list at six. Share source positions, strengths, radii and sim timestamps with the lighting pass. Test overlapping lights, camera-edge lights and overflow so dropping visual lights cannot obscure gameplay illumination. |
| T3.3 | Keep field grading below `Hud`, overlay and minimap. Extend `src/ui/terrain-perf.js` / `TerrainPerf` and the Wadi map's `scenery.perfViews`. Compare the new pass and its cheap tint fallback with identical view, light state, resolution and cap. Record frame p95 and GPU timings where available. |
| T4.1 | `src/sim/data.js` has `W`, `UNITS`, `VEHICLES`, `KINDS` and `forceUnits`. `Game.spawn` builds men from a fixed weapon array, chooses IDs externally and reads a finite name roster. Exercise all new kinds with an initialized game and ensure scenario-only kinds cannot appear in existing builders. |
| T4.2 | Reuse defender `mg`, sniper, and rifle data through scenario loadouts where possible. Use `Game.deploy`, `positionPlan`, `order` and the director's lull state for a timed re-site action. Cover reservation, interruption and repeated orders. Existing MGs can move by ordinary orders, so check those paths for consistency. |
| T4.3 | Audit `src/sim/combat.js` / `pickTarget`, `burst`, `damageVehicle`, `destroyVehicle`, `src/sim/vehicles.js` / `stepVehicle` and `src/sim/transport.js` / `loadCheck`, `releaseRifle`. Existing vehicle crews have a commander name and hull state. APC loading checks for an APC and rifle squad. New crew and passenger states need explicit handling in spotting, casualties, capture and wreck creation. Include `tools/transport-vehicles-test.mjs` and `tools/vehicle-cover-test.mjs` in regression checks. |
| T4.4 | `tools/render_sprites.py` provides `soldier_body`, `light_vehicle`, `scenery_props`, `expected_names` and atlas packing. Wire asset names through `src/gpu/scene.js` / `spriteNames`, `Scene.bindSprites` and `Scene.build`. Add the new vehicle to the renderer's kind-specific scale and sprite lookup. Use local procedural art. |
| T5.1 | Own the wave table and pacing in `data.js`, director state in the fixed sim loop. Extend roster allocation before delayed calls to `Game.spawn`. Preserve stable unit IDs and array indices used by selection and passengers. Track pending groups, live groups, withdrawals, resupply and wave stats. `src/sim/morale.js` / `flee` seeks local cover and allows rally. An actual exit needs a scenario lifecycle. Depend on T2.3 for refill, in addition to the listed map, light and unit tasks. |
| T5.2 | Read `f.n` and ownership after `Game.stepFlags`. `Game.checkEnd` for Church starts a one-shot deadline and inspects ownership at expiry. Implement the Wadi pause, reset, loss precedence and dawn transition as scenario rules. Test uncontested capture, contest, recapture, empty lulls, and simultaneous expiry and clearance. |
| T5.3 | Dispatch Wadi scripted Red from `ScriptedCommander.tick` before the existing meeting-engagement and Crossroads branches. Use authored game waypoints and `give` through validated orders. Test all waves for scheduler stalls, lawful movement and withdrawal, including missing groups and obstructed destinations. |
| T5.4 | Extend the commander constructor, `prepareDefence`, `tick` and `App.start` autoplay gating. Use `Game.deploy` only before battle. Preserve player-chosen deployment for comparisons and retries. Use the same flare/re-site commands available through the UI. Exercise with T5.1's real lull state. |
| T5.5 | `App.startScenario` already selects Recruit and `App.openBattle` constructs `RemoteCommander` only for other tiers. Preserve that at all Wadi launch/retry paths and in the builder's tier UI. `src/ai/orders.js` is an external answer schema, separate from the sim validator. Remote sitrep/schema/server changes are stretch work. |
| T6.1 | `Hud.newGame/update/feed`, `Game.say`, `Game.ev` and the top bar in `index.html` are the UI path. Store wave and countdown state in the sim so HUD refresh, pause and replay show the same values. Scope labels and messages to this scenario. |
| T6.2 | Extend `App.arm`, order dispatch, pointer aiming and `ORDER_KEYS` in `src/main.js`, `src/ui/action-menu.js`, the smoke preview in `src/ui/overlay.js`, and top-bar bindings in `Hud`. Review the complete keydown handler including tool toggles. Use the validated aim result for desktop and touch. |
| T6.3 | `Hud.initForce/drawForce/saveForce` currently use role-specific budgets and persistence. `checkForce` requires rifles or commandos. Add scenario-specific allowed kinds, costs/defaults and saved-force handling. `App.start` and the `Game` constructor must carry the selected force through to deployment. |
| T6.4 | Feed durable wave summaries into `Hud.debrief`. `BattleReview.record/turningPoints` samples prioritized log moments, so it cannot supply complete wave totals. Extend review selection for milestones. Test `App.retryDeployment` with custom units, placement, inventories and deterministic next arrivals. |
| T6.5 | Use `Hud.hint/feed` or the scenario guide with first-wave events. Show each hint once per opening and let aim/refusal feedback retain priority. Verify reset on retry. |
| T7.1 | Reuse sounds via `src/audio/audio.js` / `Sound.event/play/frame` and local manifest IDs. Check effects in `dev/audio.html` and in a running match. `tools/gen_sfx.mjs --derive-engines` derives wheeled loops from existing audio. Record any derivatives in `assets/sfx/CREDITS.md`. |
| T7.2 | `assets/tex/manifest.json`, `Renderer.setMap`, `src/gpu/ground-detail.js` and the material sampling in `shaders.js` control surface appearance. Use existing dirt/gravel and reference-informed color and relief for the blockout. Keep the banks visible at gameplay zoom. `tools/gen_textures.py` is the optional later generator. |
| T8.1 | Extend `tools/sim-test.mjs` / `play` with a Wadi mode. Current default constructs Crossroads and aggregates attacker wins across both roles. Keep that independent band. Run at least 30 matched seeds per candidate deployment after T5.3 **and T5.4**, report wave reached, session length, losses, TOC control and wins. Tune Wadi numbers in `data.js`. |
| T8.2 | `dev/shot.mjs` waits for `window.__ready`, accepts `--eval`, viewport and touch controls, prints console errors and saves PNGs. Capture actual sim states for start/end of each wave, with/without flare, plus orientation. Log seed, tick and viewport. Include both desktop and touch for lobby-to-debrief QA. Keep selected captures in `docs/screenshots/`. |
| T8.3 | Run Wadi `?perf=1` comparisons on its own named views at night with lit and unlit states. `TerrainPerf.begin` pauses a static sweep. Also exercise moving effects in real play at 30 FPS. The existing `?perf=firefight` fixture in `src/ui/firefight-replay.js` loads Mill Crossing. |
| T8.4 | Update the scenario, controls, light, debrief, URL and asset sections of `README.md`. Record actual asset provenance in `assets/CREDITS.md` and audio credits. |
| T8.5 | Run the complete `package.json` test chain and compare to T0.2 at fixed seed, sky, camera and viewport. Check `wrangler.jsonc` (static asset root and `worker/index.js`) and `.assetsignore` for bundled runtime dependencies. Exercise the Worker asset path locally or by dry run. Public deployment is a separate operation. |

## ASK items and baseline status

The remaining planned owner decisions are conditional. T7.1 requires approval before using ElevenLabs. T7.2 requires approval before paid texture generation with Cloudflare or Gemini. T8.1 requires an owner decision if balance testing suggests adding a Marine rocket team. The 20-minute target, timeout and TOC behavior, illumination stock, terrain references and deployment-sensitive balance criteria are settled.

On the pre-feature revision, the graphics test expects the rendered close-up tank hull to have gameplay dimensions. Commit `d2cf868` multiplied its rendered dimensions by 1.2 in `src/gpu/scene.js`. Running `node tools/battlefield-graphics-test.mjs` fails at the hull-length assertion on line 97. The owner approved committing this survey with that existing failure recorded. The formal baseline screenshot and measurement record belong to T0.2.

T0.1 verification on this checkout: `npm test` exited 1 at that graphics assertion. Crossroads completed all 60 default matches with 37 attacker wins (62%), mean duration 11.3 minutes, and matching determinism checks. The three named-scenario tests and the camera, battle-review, transport, replay and perf-report tests passed when run individually. This task adds documentation only.

## T0.2 pre-feature baseline

Measured at `9020be2fb5602b82cb1e6b58447643c04c8131eb` with Node 26.13.1 and npm 11.20.0. `npm install` found the dependencies up to date and audited nine packages with zero reported vulnerabilities.

### Headless results

`npm test` ran `node tools/sim-test.mjs --seeds 30`. With standard Crossroads forces, match seeds 1–30 each ran once with Blue attacking and once with Blue defending, on terrain seed 7.

| Measure | Baseline |
| --- | --- |
| Attacker wins | 37/60 (61.7%), inside the existing 35–65% band |
| Mean match duration | 11.3 game minutes |
| Mean infantry losses | Attacker 32.1 of 58, defender 17.3 of 28 |
| Repeatability and force checks | Same-seed determinism passed. All eight extra odd-force matches finished. |

The full command exited 1 at `tools/battlefield-graphics-test.mjs:97` on the known close-view tank hull-length assertion. All preceding test commands passed. The six commands after that assertion passed when run individually with `node tools/<name>-test.mjs` for `perf-report`, `firefight-replay`, `transport-vehicles`, `relay-ridge`, `mill-crossing` and `market-ward`.

The three named control-scenario fixtures each play one scripted match at their registry seed. Their repeatable comparison points are first contact and completion time. Only the Crossroads harness above measures a win rate.

| Scenario | Seed | First contact | Completion |
| --- | ---: | ---: | ---: |
| Relay Ridge | 37 | 131.0 s | 720 s |
| Mill Crossing | 52 | 111.5 s | 720 s |
| Market Ward | 73 | 123.0 s | 720 s |

### Dusk reference

[Relay Ridge at dusk, opening deployment](../screenshots/relay-ridge-dusk-baseline.png). The paused opening shows the objective flags, terrain, unit cards and minimap. Match and terrain seed are 37, simulation tick is 0, and the HUD reads 12:00. Camera centre is (505, 622) with zoom 2.1052631578947367. Viewport and render target are both 1600 × 1000 at DPR 1. The screenshot harness reported zero page warnings and errors.

From the repo root, run `PORT=18242 node serve.mjs`. In another shell, capture the opening with the command below. The scenario starts paused with its authored afternoon sky. The capture sets the renderer to dusk and draws at visual time zero.

```sh
node dev/shot.mjs 'http://127.0.0.1:18242/?scenario=relay-ridge' \
  /tmp/relay-ridge-dusk-comparison.png \
  --w 1600 --h 1000 --dpr 1 --wait 1500 --wait2 800 --port 19337 \
  --eval 'const app = window.nextCombat;
    if (app.game.scenario !== "relay-ridge" || app.game.seed !== 37 ||
        app.game.tickN !== 0 || !app.paused) throw Error("Unexpected opening state");
    app.gfx.setSky("dusk");
    app.time = 0;
    app.drawView(false, true, 0);
    return {sky: app.gfx.skyName, camera: app.cam, tick: app.game.tickN};'
```

This capture used macOS 15.7.9 and Chromium Headless Shell 149.0.7827.55 with SwiftShader. The session's regular Chrome startup and native Metal rendering failed. To reproduce the software backend, set `NODE_USE_ENV_PROXY=0` and point `CHROME` at a temporary launcher such as the following with `CHROMIUM_SHELL` set to the installed headless-shell binary. The launcher replaces the harness's Metal flag and uses its fresh temporary profile. Use matching browser and backend settings for pixel comparisons.

```bash
#!/bin/bash
args=()
for arg in "$@"; do
  [[ "$arg" == --use-angle=* ]] || args+=("$arg")
done
exec "$CHROMIUM_SHELL" --single-process --in-process-gpu --no-sandbox \
  --no-proxy-server --use-angle=swiftshader --enable-unsafe-swiftshader \
  --use-webgpu-adapter=swiftshader --disable-features=SkiaGraphite "${args[@]}"
```

### Wadi ambient grade

These four deployment captures use scenario seed 41, a 1200 × 900 viewport at DPR 1 and the same south-up camera at (500, 510), zoom 1.26. Only the elapsed simulation time changes. The night grade keeps enough exposure to read the ridges, canal and compound at minimum ambient light.

| Ambient | Time | Capture |
| ---: | ---: | --- |
| 0.55 | 0 s | [Dusk](../screenshots/fob-wadi-light-055.jpg) |
| 0.28 | 440 s | [Twilight](../screenshots/fob-wadi-light-028.jpg) |
| 0.10 | 880 s | [Night](../screenshots/fob-wadi-light-010.jpg) |
| 0.04 | 1140 s | [Minimum light](../screenshots/fob-wadi-light-004.jpg) |

To reproduce, open `?scenario=fob-wadi` with `dev/shot.mjs`, use `--w 1200 --h 900 --dpr 1`, and run this in `--eval` with the elapsed time from the table.

```js
const app = window.nextCombat;
app.game.t = 1140;
Object.assign(app.cam, { x: 500, y: 510, zoom: 1.26 });
app.time = 0;
app.drawView(false, true, 0);
return { ambient: app.game.ambientLight, errors: app.gfx.r.shaderErrors };
```

### Wadi local light

The renderer samples a 250 × 250 world-space texture on the 1 km map. Each texel records the strongest contribution above ambient from the same source positions, lifetimes and falloff used by spotting. The renderer uploads the texture once per illuminated simulation tick. Both terrain and sprites sample it.

The paired browser captures use the same south-up camera at (500, 418), zoom 3.6, on a 1100 × 850 viewport at DPR 1. Both are paused at 1140 s with a rifle flash at (532, 482) and a burning test vehicle at (572, 370). The second capture adds an illumination mission called at 1132 s and arriving over Cane Field West at (446, 408).

- [Rifle flash and wreck fire](../screenshots/fob-wadi-local-lights.jpg)
- [Illumination over the cane field](../screenshots/fob-wadi-illumination.jpg)

### Night readability and performance

`?scenario=fob-wadi&perf=1` opens a paused fixture at 1140 s with one illumination mission, one flash, one fire and a last-seen contact. The lighting comparison holds the camera path, terrain detail, render size and FPS cap fixed across both modes. Reports record the ambient level, active source counts and which passes used the light map. `&lightmap=0` selects the ambient fallback at startup.

The minimum-light captures show the selected rifle squad and its card, the TOC and clock, the south-up minimap and the red last-seen diamond by Cross Ditch. [Desktop capture](../screenshots/fob-wadi-night-hud.jpg) · [Emulated touch capture](../screenshots/fob-wadi-night-hud-touch.jpg)

Chromium Headless Shell with SwiftShader was software-limited to about 2.2–2.5 FPS at 680 × 520 in both modes. A follow-up kept the same viewport and reduced the render target to 109 × 83 to test the FPS scheduler. Uncapped draws averaged 39–53 FPS across the six passes. With the 30 FPS button enabled, the live fixture drew 195 frames and advanced 129 simulation ticks in 6.5 seconds.

| View at 30 FPS | Ambient frame p95 (ms) | Local light frame p95 (ms) | Ambient GPU p95 (ms) | Local light GPU p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Gully | 33.4 | 33.4 | 14.32 | 13.02 |
| Cane fields | 33.4 | 33.4 | 13.03 | 13.49 |
| Canal and cross ditch | 33.4 | 50.0 | 13.01 | 13.80 |

GPU p95 is total measured pass time. Native Metal Chromium did not start in this environment, so performance on the target desktop GPU and iPad remains unverified.

### Marine deployment and re-siting

The default force spends 640 points on three rifle squads, two sniper teams and two MG teams. The MG teams start in the west and east nests, with the gate nest free. The existing `force` URL parameter also accepts Wadi forces within the scenario budget. For example, `?scenario=fob-wadi&force=2,0,2,0,0,0,3` fills all three nests with a smaller rifle contingent. The scenario lobby builder is part of T6.3.

The T5.1 wave director opens a re-siting window with `game.setWadiLull(until)` and closes it with `game.setWadiLull()`. A Move or Defend order to a free nest reserves it for 15 simulation seconds. The team completes the reassignment in one placement at the end of setup. Stop, casualties or an early end to the lull release the reservation. The initial deployment stays available for a retry.
