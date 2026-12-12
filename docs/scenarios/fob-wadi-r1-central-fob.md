# Hold the Wadi — R1 central FOB

Date: 2026-12-08
Beads: `nc-fgu.2`
Status: complete. The full `npm test` chain passed with exit code 0.

## What changed

- The TOC moved from `(500,210)` to **`(500,500)`**.
- The defender deployment zone is now `[400,400,600,600]`, centred on the FOB.
- The FOB has a 150 × 150 m bastion perimeter with four gated sides, local wire belts, four MG nests, two towers, reserve positions, huts, TOC, helipad and logistics props.
- The terrain is now a central bowl with four open cardinal corridors, outer scree ridges, covered dips and screening crests. Cane fields, canal, Cross Ditch, Old Qalat and the Wadi landmarks remain in the map.
- Four `approachSectors` are authored with spawn, approach waypoints, gate, outward direction and legal route data. R2 will consume these for the radial wave director.
- `copyBattlefield` now clones the sector route data per match.

This task does not add fixed FOB lights (R3), switch the live wave director to four axes (R2), or add the new terrain materials (R4).

## Layout reference

| Feature | Position / extent |
| --- | --- |
| TOC | `(500,500)` |
| FOB perimeter | `x=425..575`, `y=425..575` |
| North / East / South / West gates | `(500,575)`, `(575,500)`, `(500,425)`, `(425,500)` |
| North sector | Spawn `(500,860)`, gate `(500,575)`, outward `[0,1]` |
| East sector | Spawn `(860,500)`, gate `(575,500)`, outward `[1,0]` |
| South sector | Spawn `(500,140)`, gate `(500,425)`, outward `[0,-1]` |
| West sector | Spawn `(140,500)`, gate `(425,500)`, outward `[-1,0]` |
| MG nests | West `(435,500)`, East `(565,500)`, Gate `(500,565)`, South `(500,435)` |
| Towers | Southwest `(435,435)`, Northeast `(565,565)` |
| Wire | Paired local belts on all four sides, with central gate gaps; north legacy belt data remains for the R1 wave director |
| Canal / cane | Canal at `x≈690`, `y=590..730`; west and east cane plots |

The three existing northern packets in `entryLanes` are deliberately retained until R2. They were moved onto valid northern terrain so the current director and its regression tests remain runnable while the central FOB is introduced.

## Validation

`tools/fob-wadi-test.mjs` now checks:

- Exact TOC and defender-zone centre.
- Infantry, tracked and wheeled approach routes for all four sectors.
- The same classes' withdrawal routes back to each sector spawn.
- Gate openings and wire crossings for both vehicle classes.
- Crest-blocked sightlines and defender-view projection for all four sectors.
- Deployment, fire lanes, tower elevation, wall breaches, cane movement and flattening.
- Deep-cloned per-match sector data.

Focused Wadi tests pass, including terrain/deployment, ambient lighting, wave director, TOC objective, scripted approaches, Marine defence and flare controls. Camera and battlefield-graphics tests also pass with the central layout.

### R1 timing and determinism

[Raw R1 measurements](fob-wadi-r1-central-baseline.json) were produced with `node tools/fob-wadi-baseline.mjs 41`.

- The first fighter reaches the northern outer wire in 89.6–93.8 s across the five isolated wave fixtures.
- These times are not directly comparable with R0 because the FOB and wire moved; R0 measured a much longer northern approach to the old southern FOB.
- Default two-commander autoplay at seed 41 ends in a Marine win at 1295.6 s, hash `1157612190`.
- A second baseline run produced byte-identical JSON.
- The full-wave script test's separate attacker-only fixture ends at 1344 s and repeats exactly on retry.

### Temporary R1 test adjustment

The full-wave script test now asserts technical arrivals rather than attacker technical HMG fire. With the enclosed central FOB, the current script gives the technical no valid visible target before withdrawal; direct mounted-gun combat remains covered in `fob-wadi-test.mjs`. R2 must add a radial vehicle-fire assertion alongside its new vehicle orders. Screened withdrawal coverage remains active and passes.

## Captures

| Capture | State |
| --- | --- |
| [Full layout](../screenshots/fob-wadi-r1-layout.png) | Dusk, seed 41, camera `(500,500)`, zoom 1.0, 1200×900; TOC and four sector spawns returned by the page |
| [Central FOB at dusk](../screenshots/fob-wadi-r1-fob-dusk.png) | `t=0`, ambient 0.55, camera `(500,500)`, zoom 2.4 |
| [Central FOB at night](../screenshots/fob-wadi-r1-fob-night.png) | `t=1140`, ambient 0.04, no fixed lights; light map absent as expected before R3 |

All three captures reported zero console/page/shader errors.

## Full test result

`npm test` completed with **exit code 0** on the R1 checkout. [Full test log](fob-wadi-r1-npm-test.log.txt).

- Crossroads balance: 60 matches in 362.2 s; attacker won 37/60 (61.7%), mean match length 11.3 minutes.
- Mean losses: attacker 32.1/58, defender 17.3/28; endings were Blue force broken 27 and Red force broken 33.
- Same-seed determinism and all eight odd-force matches passed.
- Every focused Wadi test passed, including the updated central-sector, gate and withdrawal checks.
- Camera, battlefield graphics, transport, Relay Ridge, Mill Crossing and Market Ward tests passed in the same chain.