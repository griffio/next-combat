# Hold the Wadi — R3 sim-owned FOB illumination

Date: 2026-12-09
Beads: `nc-fgu.4`
Status: complete. Focused tests and the full `npm test` chain pass.

## What changed

- Added eight authored fixed light records to `WADI_FOB_LIGHTS` and the Wadi battlefield: four warm work lights around the TOC/compound and four cool perimeter lights at the cardinal gates.
- `Game` copies the battlefield records into `game.fixedLights`. `copyBattlefield` and the game both clone the records and their colour arrays, so lamp data belongs to one match and cannot leak into another.
- `fixedLightFactorAt` keeps the lamps fully on from dusk through the dark. They fade through the objective's actual dawn transition and are off at first light. If the final wave delays dawn, the lamps stay on during the delay.
- `lightAt` samples the same fixed records used by spotting, commander light queries and the renderer. Fixed source strength uses the existing radial falloff and max-light combination, so flares, fires and flashes still win when brighter.
- `LightMap.sample` paints fixed lights even when there are no transient sources. It now tracks source membership as well as simulation time, so a flare added on the same tick invalidates the cached map.
- `Scene` draws small warm/cool lamp glows from the same state. Terrain performance reports now include the active fixed-source count.

## Authored pools

| Source | Position | Radius | Strength | Colour |
| --- | --- | ---: | ---: | --- |
| TOC work | `(500,500)` | 30 m | 0.62 | warm `[1, 0.74, 0.46]` |
| West work | `(465,475)` | 24 m | 0.60 | warm `[1, 0.78, 0.50]` |
| East work | `(535,475)` | 24 m | 0.60 | warm `[1, 0.78, 0.50]` |
| Logistics work | `(545,535)` | 22 m | 0.58 | warm `[1, 0.70, 0.42]` |
| North gate | `(500,575)` | 24 m | 0.58 | cool `[0.82, 0.90, 1]` |
| East gate | `(575,500)` | 24 m | 0.58 | cool `[0.82, 0.90, 1]` |
| South gate | `(500,425)` | 24 m | 0.58 | cool `[0.82, 0.90, 1]` |
| West gate | `(425,500)` | 24 m | 0.58 | cool `[0.82, 0.90, 1]` |

All fixed strengths are below the `0.70` full-light spotting level, the `0.64` wreck-fire level and the `0.74` flare level. The pools stop before the approach waypoints: the sampled North approach at `(500,610)` and North staging at `(500,860)` remain at ambient.

## Measurements

Seed 41, no flares, fires or flashes. Raw values: [R3 fixed-light measurements](fob-wadi-r3-baseline.json).

| Time | Ambient | Fixed factor | TOC | North gate | North approach `(500,610)` | North staging `(500,860)` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 s (dusk) | 0.55 | 1 | 0.62 | 0.58 | 0.55 | 0.55 |
| 220 s | 0.40 | 1 | 0.62 | 0.58 | 0.40 | 0.40 |
| 660 s | 0.18 | 1 | 0.62 | 0.58 | 0.18 | 0.18 |
| 1140 s (darkest) | 0.04 | 1 | 0.62 | 0.58 | 0.04 | 0.04 |

Normal dawn transition, with `dawnUntil = 1200`:

| Time | Ambient | Fixed factor | TOC `lightAt` |
| --- | ---: | ---: | ---: |
| 1140 s (dawn starts) | 0.04 | 1 | 0.62 |
| 1170 s | 0.295 | 0.5 | 0.31 |
| 1200 s (first light) | 0.55 | 0 | 0.55 |

With no `dawnUntil` set, the same fixture at `t=1200` remains at ambient `0.04`, fixed factor `1`, TOC light `0.62`: a delayed final-wave dawn does not switch the FOB lights off.

## Coverage

- `fob-wadi-light-test.mjs`: fixed lights at dusk/night, dark approaches, no RNG use, actual and delayed dawn, flare overlap, fixed-light spotting, deterministic replay.
- `battlefield-graphics-test.mjs`: fixed-only light-map upload at dusk and night, `lightAt`/texel parity at FOB and approach samples, warm/cool source tints, same-tick flare overlap, dawn shutdown, no RNG use, performance-source metadata.
- `fob-wadi-test.mjs`: per-match cloning of fixed-light records, positions and colour arrays.
- `fob-wadi-objective-test.mjs`: fixed light fades into rising dawn ambient.
- `fob-wadi-defence-test.mjs`, `fob-wadi-waves-test.mjs`, `fob-wadi-script-test.mjs`, `fob-wadi-flare-controls-test.mjs`: existing flare, wave, script and control behavior remains green.

## Full test result

`npm test` completed with **exit code 0** on the R3 checkout. [Full test log](fob-wadi-r3-npm-test.log.txt).

- Crossroads balance: 60 matches in 354.4 s; attacker won 37/60 (61.7%), mean match length 11.3 minutes.
- Mean losses: attacker 32.1/58, defender 17.3/28.
- Same-seed determinism and all eight odd-force matches passed.
- All Wadi, camera, graphics, transport and named-scenario tests passed.
- Fixed-only rendering and flare overlap are covered without invoking a browser or GPU.