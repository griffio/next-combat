# Hold the Wadi — R6 central-map camera, HUD and briefing

Date: 2026-12-09
Beads: `nc-fgu.7`
Status: complete. The lobby, deployment label, opening hints, radio callouts and debrief now describe a central FOB with four approach sectors. Full `npm test` passes.

## What changed

- The authored camera remains centred on the FOB at `(500,500)` with a 900×900 view, showing the compound and all four approaches.
- The lobby briefing and field guide now name North Pass, East Terraces, South Pass and West Ditch. They explain that fixed work/perimeter lights cover the FOB and gates, while Illumination and hand flares expose the dark approaches.
- The Wadi force briefing now includes the four sectors and the same fixed-light/darkness guidance. Rifle, sniper and MG descriptions are unchanged.
- Opening hints now cover sector attacks, fixed lights, flare use and wire breaches instead of the old cane-field/north-only wording.
- The deployment overlay marks the zone as `YOUR DEPLOYMENT ZONE · ALL SECTORS`, avoiding a false single-direction threat edge. The existing defender-view projection, minimap orientation and click mapping are retained.
- Wave radio/log entries now carry sector metadata and readable text:
  - `Wave N inbound — <sector names>`
  - `Contact: <sector name>`
  - `Wire breached: <sector name>`
- `Game.say` accepts optional metadata so these sector ids travel with the log entry without changing other scenarios' entries.
- Wave summaries now record the sector ids used by each wave. The debrief wave table has a Sectors column, and the enemy-force summary lists the approaches actually used.
- `unit.entrySector` is already assigned on spawn, so debrief and timeline data can distinguish the four axes.

## Compatibility and scope

This task deliberately did not change combat-facing or `defaultThreat` behaviour. An initial outward-facing experiment changed the five-wave simulation, so it was reverted: R6 is a presentation/briefing pass and must not invalidate R5's tuning or R7's balance gate.

Other scenarios' briefing, guide, deployment, minimap and debrief paths are unchanged. Non-Wadi log entries and wave summaries retain their previous shape except for the optional sector fields.

## Tests

- `tools/fob-wadi-hud-test.mjs` (new): central camera, sector briefing/guide/hints, central deployment zone, sector minimap landmarks, wave-inbound/contact/wire callouts and debrief sector data.
- `tools/camera-test.mjs`: both orientations, click/touch projection, minimap, deployment overlay and facing arcs.
- `tools/fob-wadi-waves-test.mjs`: sector callouts, wave summaries and exact deployment retry.
- `tools/fob-wadi-script-test.mjs`: four-axis routing and exact retry (1248 s active match).
- `tools/fob-wadi-defence-test.mjs`: flare/re-site behaviour and deterministic retry.
- `tools/fob-wadi-darkness-test.mjs`, `fob-wadi-objective-test.mjs`, `fob-wadi-light-test.mjs`, `fob-wadi-test.mjs`, flare-control tests.
- Full `npm test`: **exit code 0**. [Full test log](fob-wadi-r6-npm-test.log.txt).
  - Crossroads: 60 matches in 301.4 s; attacker won 37/60 (61.7%), mean 11.3 minutes.
  - Same-seed determinism and all eight odd-force matches passed.
  - All Wadi, camera, graphics, transport and named-scenario tests passed.