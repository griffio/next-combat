# Hold the Wadi: central FOB and night incursion plan

Date: 2026-12-08
Status: proposed; no gameplay implementation in this planning task
Beads epic: `nc-fgu`

This is the revision plan for the existing `fob-wadi` scenario. It supersedes the conflicting north-only layout and terrain-material parts of the original implementation notes while retaining those notes as the historical survey.

## Goals

1. Put the complete FOB, including the TOC, at the centre of the 1 km map.
2. Keep the established dusk-to-night-to-first-light battle clock and five-wave, roughly 20-minute defence.
3. Light the FOB at dusk and in darkness without turning the surrounding approaches into daylight.
4. Bring insurgents in from several directions, using darkness and covered routes rather than one predictable northern funnel.
5. Replace the current stand-in terrain appearance with dedicated, higher-quality Wadi materials.

## What exists now

| Area | Current implementation | Revision needed |
| --- | --- | --- |
| FOB position | TOC is `(500, 210)`, the defender zone is `y=170..280`, and the compound faces north. | Rebuild around `(500, 500)` with a central plateau, perimeter and deployment area. |
| Approaches | West Ditch, North Pass and East Terraces all spawn near `y=790`; all routes funnel through the north gate. | North, East, South and West sectors, each with staging, cover, breach and exit data. |
| Battle clock | Continuous ambient curve: `0.55` at dusk to `0.04` at 1140 s, then first light at 1200 s. | Keep this working system; tune it only if central-map play requires it. |
| Lighting | Simulation-owned flares, fires and flashes share `lightAt` and the local light map. There are no fixed FOB lights. | Add persistent, sim-owned FOB sources and include them in both spotting and rendering. |
| Attacker routing | Authored waypoints and waits; no general light-aware route choice. Several exit checks assume attackers start north and leave toward greater `y`. | Radial routing/exits and deterministic preference for dark, covered legs. |
| Terrain appearance | A Wadi-specific procedural shader blends shared dirt, ploughed earth, stone, rubble and vegetation materials. | Four dedicated Wadi material sets, better scale/detail breakup and no obvious repetition. |
| Texture capacity | `assets/tex/manifest.json` has 20 entries and `MAT_LAYERS` is 20. | Expand to 24 without reordering the existing material indices. |

Useful foundations already exist: seeded wave direction selection, delayed/staggered arrivals, local light queries, a simulation/render light map, splat-based terrain blending, a tileable albedo/normal generator, and focused Wadi tests. This is a rework of those systems, not a new scenario from scratch.

## Design decisions for this plan

- The FOB centre is world `(500, 500)`, and the TOC is the capture objective at that point.
- Keep seed 41, the Marine defender, Recruit enemy commander, five waves, and first light at 1200 seconds unless balance evidence supports a data-only change.
- Use four approach sectors: North, East, South and West. Exact spawn and waypoint coordinates are an implementation detail, but each sector needs real cover and enough travel time within the wave limits.
- Distribute attackers across axes without automatically increasing the total force. Later waves may use more axes and less predictable timing, but must remain readable and fair.
- **Confirmed 2026-12-08 (`nc-fgu.10`):** FOB lighting means low-level fixed work/perimeter lights plus the existing player-called illumination missions. This is a visual and gameplay light source: it improves spotting inside its pools while leaving the outer approaches dark.
- Fixed lights are not destructible and there is no generator, fuel or power-management mechanic in this revision.
- Do not use hidden defender positions to choose attacker routes. Red may use authored terrain knowledge and public world-light state only.
- Generation route confirmed 2026-12-08: use Cloudflare Workers AI KLEIN FLUX with available free credits for the new Wadi materials. Do not switch to paid Gemini or another provider without a new owner decision. Existing generated art and procedural fallbacks remain available.

## Texture answer: what we already have and what is missing

**We have the toolchain, references and credentials; we do not yet have the dedicated Wadi material set.**

Already available:

- `tools/gen_textures.py` produces 512 px seamless albedo and derived normal maps, performs de-lighting, palette grading, seam handling and tiling checks.
- The renderer already supports splat-weighted materials, per-material real-world tile sizes and texture mipmaps.
- The owner's terrain/scree references are under `/Users/macmini/projects/terrain`.
- Cloudflare and Gemini credentials are configured in this checkout. Their values must not be copied into source or documentation.
- Existing materials provide safe fallbacks and a visual baseline.

Still needed:

1. Four new material recipes and outputs: `wadi_alluvium`, `wadi_scree`, `wadi_gravel` and `wadi_track`, each with `_d.webp` and `_n.webp`.
2. Four free material-array layers. The array is currently full at 20, so raise `MAT_LAYERS` and its uniform packing to 24 while preserving indices 0–19.
3. Manifest entries, tuned tile scales, art-direction checks, credits and generated-file provenance.
4. Better blending/breakup so a high-quality close-up does not become an obvious repeated tile at tactical zoom.
5. **Approved 2026-12-08 (`nc-fgu.11`):** use Cloudflare Workers AI KLEIN FLUX (`@cf/black-forest-labs/flux-2-klein-4b`) for the four material sets, using available free Cloudflare credits. Do not use paid Gemini generation. Keep the generator cache and record provenance.

This does not require buying a texture library or introducing photographs/scans as runtime art. It does require creating and reviewing the new material assets rather than only changing shader colour constants.

## Work breakdown

Dependencies are recorded in Beads. R4 can proceed in parallel after the baseline and the texture-route decision, with final integration following the central terrain work.

### Owner decisions (resolved 2026-12-08)

- `nc-fgu.10` (D1, closed): use fixed low-level FOB lights plus flares.
- `nc-fgu.11` (D2, closed): use Cloudflare Workers AI KLEIN FLUX with available free credits for the Wadi textures; no paid Gemini generation.

### R0 — Baseline the existing scenario (`nc-fgu.1`)

Record the current commit, geometry, route timings, light values, test status and representative screenshots. Keep unrelated working-tree changes intact and distinguish existing failures from regressions.

Baseline report: [R0 baseline](fob-wadi-r0-baseline.md), with [raw measurements](fob-wadi-r0-baseline.json) and [performance data](fob-wadi-r0-perf.json).

### R1 — Rebuild the FOB at map centre (`nc-fgu.2`)

Rework `src/world/fob-wadi.js` and the `WADI_*` data so the TOC, compound, towers, nests, reserve positions, walls, wire and defender zones form a coherent central position. Preserve useful Wadi landmarks and concealment, but remove the assumption that the only approach is over the northern crest.

Key requirements:

- Central TOC at `(500, 500)` and a practical central FOB/deployment footprint.
- Terrain that remains readable as a wadi and provides covered approaches from every sector.
- Local wire/gate geometry for each sector, not two map-wide horizontal barriers.
- Valid infantry and intended vehicle routes through gates/breaches.
- Correct defender-view projection, minimap, sightlines and deployment positions.

Implementation report: [R1 central FOB](fob-wadi-r1-central-fob.md).

### R2 — Four-axis approaches and withdrawals (`nc-fgu.3`)

Generalise `entryLanes`, `waveWaypoints`, wave spawning, contact reporting and withdrawal logic. Each lane should carry a direction/facing, staging depth, waypoints, cover/crossing points, breach point and exit. Replace north-specific checks such as `y < innerWire`, `y >= crest`, `spawn.y + depth` and a single attack facing.

Key requirements:

- North, East, South and West staging areas and routes.
- At least two sectors represented per wave and all four over a normal match.
- Deterministic seeded rotation and packet assignment.
- Safe handling of blocked lanes, dead groups, vehicle routes and units left behind at withdrawal.
- Wave timing based on measured travel time, not an assumption that all approaches are the same length.

Implementation report: [R2 four-axis approaches and withdrawals](fob-wadi-r2-four-axis.md).

### R3 — Sim-owned FOB illumination (`nc-fgu.4`)

Add authored FOB light positions and data-driven intensity/radius/colour. The sources operate at dusk and night and fade or switch off at first light. Include them in `lightAt`, and update `LightMap.sample` so a frame is uploaded when fixed lights are the only active sources.

Key requirements:

- Light the interior and selected perimeter areas, not the whole map.
- Keep the fixed light below full daylight so flares and local fires remain useful.
- Use the same state for spotting, AI light queries and rendering; no frame-local visual-only lighting.
- Preserve deterministic replay and avoid consuming RNG.
- Add fixtures with fixed lights alone, fixed lights overlapping a flare, and the dawn transition.

Implementation report: [R3 sim-owned FOB illumination](fob-wadi-r3-fixed-lights.md).

### R4 — Dedicated high-quality Wadi textures (`nc-fgu.5`)

Create and integrate the four material sets described above. Update `MATERIALS`, manifest, material capacity, tile scales and `wadiGround` layer assignments. Preserve existing material indices and the appearance of other maps. Review the result at close, tactical and wide zoom, in both dusk and night.

The generated textures are not considered accepted just because files exist: they must be seamless, correctly scaled, readable under local light and free of dominant repetition. Record the exact source/model/prompt route and generated-file credits.

Implementation report: [R4 dedicated Wadi materials](fob-wadi-r4-materials.md).

### R5 — Darkness-aware attackers and wave tuning (`nc-fgu.6`)

Extend `WadiScript` and `wadi-defence.js`/data tuning so attackers use darkness and cover. Route selection may score authored alternatives by sampled light and cover, briefly wait at a covered point when a flare exposes the next leg, and resume when the light falls or a bounded wait expires. The final rush may intentionally accept more exposure.

Tune the five waves only after R1–R3 make the new geometry playable. Preserve deterministic behaviour and ensure a stalled or missing group cannot hold the director indefinitely.

Implementation report: [R5 darkness-aware attackers and wave tuning](fob-wadi-r5-darkness.md).

### R6 — Camera, HUD, briefing and debrief (`nc-fgu.7`)

Update `src/sim/scenarios.js`, index copy, minimap/overlay/HUD labels and any deployment or review fixtures that still describe a northern approach. Explain the new central defence, four sectors, fixed FOB lights and flare use in the lobby and first-wave hints.

The player must be able to tell where a contact came from, see which side of the FOB is threatened, and use the same controls on desktop and touch. Other scenario briefings and labels must not change.

Implementation report: [R6 central-map camera, HUD and briefing](fob-wadi-r6-hud.md).

### R7 — Balance, performance and regression verification (`nc-fgu.8`)

Run at least 30 matched seeds per candidate legal deployment, with fixed seeds and identical match/terrain configuration. Report Marine win rate, wave reached, first contact, duration, losses, TOC control and illumination use. Use the existing 50–70% default Marine victory guide as a tuning aid, not proof of good play.

Compare fixed-light rendering against the ambient fallback at fixed views, render sizes and FPS caps. Run all focused Wadi tests and the complete `npm test` chain. Any pre-existing failure must be named separately from new regressions.

Implementation report: [R7 balance, performance and regression verification](fob-wadi-r7-balance.md).

### R8 — Documentation and captures (`nc-fgu.9`)

Update `README.md`, this plan's status, the original notes' revision pointer, and asset credits. Add reproducible dusk/night captures showing the central FOB, all four approach sectors, fixed light, flare overlap and final-wave pressure. Include seed, tick, camera, viewport, DPR and test commands.

## Verification matrix

| Risk | Required check |
| --- | --- |
| FOB is visually central but not functionally central | Assert TOC `(500,500)`, central deployment bounds, valid approaches/exits from four sectors and correct objective ownership/capture. |
| Radial spawn depth or withdrawal leaves the map | Unit-test each lane's offsets, outward vectors, facing, staging and exit position, including the deepest packet. |
| Wire, wall or water blocks an entire sector | Run infantry and intended vehicle nav checks and full scripted approaches for every lane; include a blocked-route fixture. |
| Waves still favour one direction | Record lane use per wave and assert at least two sectors per wave and all four across a match. |
| Darkness logic stalls or uses hidden information | Fixture flares at authored route legs; check bounded waits, alternate routes, deterministic repeat and no reads of hidden defender state. |
| Fixed lights are visual-only or missing without flares | Compare `lightAt` and LightMap samples at FOB/approach points with no transient sources active. |
| Dawn leaves lights on | Sample fixed-source strength and rendered output on both sides of the first-light transition. |
| New material slots break existing maps | Check manifest count, layer indices, dimensions and representative renders/tests for Crossroads, Relay Ridge, Mill Crossing and Market Ward. |
| Tiling or mip shimmer makes the new art worse | Capture close/tactical/wide views at fixed cameras and lighting; review seam and repetition before accepting assets. |
| More always-on light work costs too much | Compare fixed-light and ambient-only p95 CPU/GPU frame times at identical views; record native-GPU limitations separately. |
| A four-front defence is unfair | Tune wave totals and timing from matched-seed results, not by multiplying force counts by lane count. |

The existing `tools/fob-wadi-test.mjs`, `fob-wadi-light-test.mjs`, `fob-wadi-waves-test.mjs`, `fob-wadi-script-test.mjs`, `fob-wadi-defence-test.mjs`, `fob-wadi-objective-test.mjs`, `fob-wadi-flare-controls-test.mjs`, `battlefield-graphics-test.mjs`, `terrain-perf.js` and camera/deployment fixtures contain north-specific coordinates or assumptions. Update those tests as part of the relevant task rather than leaving brittle coordinate overrides.

## Suggested commit sequence

1. R0 baseline only.
2. R1 central terrain/FOB and its updated geometry tests.
3. R2 radial lanes, wave director and script tests.
4. R3 fixed lighting and simulation/render parity tests.
5. R4 new texture assets and material-capacity integration.
6. R5 darkness-aware routing and wave tuning.
7. R6 camera/HUD/briefing/debrief.
8. R7 balance/performance/full regression.
9. R8 final docs and captures.

Keep one Beads task per commit where practical, record test results and deviations in the issue, and do not stage or overwrite the unrelated user changes already present in the checkout.

## Out of scope

- New factions, weapons, vehicles or multiplayer/remote-commander work.
- Destructible lights, power grids, fuel or a new inventory system.
- Changing day/night behaviour on non-Wadi scenarios.
- A full terrain-engine rewrite or third-party texture-library dependency.
- Rebalancing the other named scenarios except to fix a demonstrated material-array regression.

## Acceptance for the completed revision

- A player opens `fob-wadi` at dusk and sees a coherent FOB at the centre of the map with its own pools of illumination.
- Night approaches remain genuinely dark outside those pools, flares remain useful, and first light ends the fixed-light period cleanly.
- Attackers arrive from North, East, South and West, use covered/dark legs, and no longer all funnel through one northern gate.
- The new Wadi surfaces look materially better at gameplay zoom and remain stable while moving and zooming.
- The five-wave battle still lasts about 20 minutes, runs deterministically for a fixed seed, and meets the agreed balance and performance targets.
- All focused tests and `npm test` pass, and docs, credits and Beads contain the verification evidence.