# Hold the Wadi — R0 baseline

Date: 2026-12-08
Beads: `nc-fgu.1`
Status: complete. All baseline measurements, captures and test stages are recorded below.

This is the pre-rework baseline for the central-FOB/night-incursion plan. It changes no gameplay code. The purpose is to compare R1–R7 against the existing north-facing FOB rather than rely on the older T0.2 survey alone.

## Checkout and environment

- Git commit: `a78776525f2b0381f58f7dbc3fdb8749caa993f5` (`a787765`, T7.1 Add Hold the Wadi audio variants).
- Node `v26.13.1`, npm `11.20.0`, macOS 15.7.9.
- Browser captures: Chrome Headless Shell / Chromium 149.0.7827.55, SwiftShader software WebGPU, DPR 1. Native Metal was not used.
- Match seed: **41**. Wadi map geometry is also built at its fixed default seed 41; match RNG is separate.
- The working tree already contained unrelated transport/loading changes in `src/main.js`, `src/sim/game.js`, `src/sim/transport.js`, `src/ui/action-menu.js`, `src/ui/overlay.js` and `tools/transport-vehicles-test.mjs`. Those edits were present before R0 and are included in this checkout's test result, but were not modified by this task.
- Planning files added during this work are the revision plan, this baseline report, the baseline JSON/performance JSON, and `tools/fob-wadi-baseline.mjs`.

## Commands and artifacts

```sh
# Geometry, light probes, isolated approach timing and full Recruit-vs-Recruit autoplay.
node tools/fob-wadi-baseline.mjs 41 > /tmp/fob-wadi-r0-baseline.json

# Complete project test chain.
npm test

# Browser capture harness (using the SwiftShader launcher described in fob-wadi-notes.md).
CHROME=/path/to/chromium-swiftshader-launcher \
  node dev/shot.mjs 'http://127.0.0.1:18243/?scenario=fob-wadi' OUTPUT.png \
  --w 1200 --h 900 --dpr 1 --wait 1500 --wait2 800 --port 19341 --eval 'EVAL'
```

Committed baseline data:

- [Geometry, light and wave measurements](fob-wadi-r0-baseline.json).
- [Night local-lighting performance report](fob-wadi-r0-perf.json).
- [Full npm test log](fob-wadi-r0-npm-test.log.txt).

## Existing map and lighting

### Geometry

| Feature | Baseline value |
| --- | --- |
| Map / terrain size | 1000 × 1000 m |
| TOC | **(500, 210)** — 290 m south of map centre |
| Defence zone | `[400, 170, 600, 280]` |
| Attack zone | `[300, 760, 700, 820]` |
| Authored camera | Centre `(500, 505)`, view 720 × 840 m |
| Wire | Horizontal belts at `y=292` and `y=308`, each with a central opening; limits `x=350..650` |
| West Ditch lane | Spawn `(342,790)`; waypoints `(366,752)`, `(396,710)`, `(425,665)` |
| North Pass lane | Spawn `(500,791)`; waypoints `(496,753)`, `(515,710)`, `(529,680)` |
| East Terraces lane | Spawn `(660,792)`; waypoints `(646,750)`, `(621,708)`, `(591,670)` |

All three nominal lanes are on the north edge and approach the FOB from the same side. Packet depth currently adds positive `y` to the spawn, which is only valid for this northern layout.

### Ambient and local light

| Time (s) | 0 | 220 | 440 | 660 | 880 | 1140 | 1200 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ambient | 0.55 | 0.40 | 0.28 | 0.18 | 0.10 | 0.04 | 0.55 |

At 1140 s with no transient source, every sampled point — TOC, gate, cane, cross ditch, North Pass and both ridges — returned **0.04**. The renderer's light map was absent in this state.

The illumination fixture started at 1140 s at `(446,408)`, with `until=1185`. It returned approximately **0.719** at Cane West and Cross Ditch at ignition (the 0.74 nominal strength modified by deterministic flicker). TOC, gate, North Pass and both ridges stayed at 0.04. The renderer light map was present with the flare active.

This confirms the R3 gap: the FOB itself is not lit at dusk/night unless a transient source is called onto it.

## Wave and route baseline

### Isolated approach timing

The defender holds fire and only the Recruit attacker runs. The measured event is the first surviving fighter reaching the outer wire at `y≈308`, using the wave's scheduled ambient level. This reproduces the approach isolation used by `tools/fob-wadi-script-test.mjs`.

| Wave | Scheduled start (s) | First fighter at outer wire (s) | Travel time (s) |
| ---: | ---: | ---: | ---: |
| 1 | 0 | 137.50 | 137.50 |
| 2 | 220 | 356.70 | 136.70 |
| 3 | 440 | 576.65 | 136.65 |
| 4 | 660 | 799.15 | 139.15 |
| 5 | 880 | 1013.95 | 133.95 |

### Default Recruit-vs-Recruit autoplay

Both sides use `ScriptedCommander`, seed 41. The opening deployment is the standard Marine force. Contact is the director's first reported contact, not proof of a confirmed visual identification. Clear time includes the wave's withdrawal/cleanup.

| Wave | Actual start (s) | Contact delta (s) | Clear delta (s) | Timeout | Blue losses | Red losses | Flares | Withdrawn |
| ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 1 | 0 | 11.00 | 182.00 | yes | 0 | 7 | 3 | 1 |
| 2 | 227.00 | 10.00 | 182.00 | yes | 0 | 1 | 4 | 5 |
| 3 | 454.00 | 12.50 | 190.00 | yes | 0 | 9 | 2 | 6 |
| 4 | 689.00 | 21.00 | 219.85 | yes | 0 | 7 | 4 | 7 |
| 5 | 953.85 | 29.15 | 210.65 | no | 0 | 37 | 7 | 1 |

All five waves use all three northern lane IDs; there is no southern, eastern-depth or western-depth approach. `Losses` and `casualties` are separate director metrics; the full values, including both casualty counts, are in the JSON.

- Result: **Blue / US Marines win**, “the Marines held until first light”.
- End time: **1224.5 s** (20.41 minutes).
- Final game hash: **2883752495**.
- Waves 1–4 time out and require withdrawal; Wave 5 is cleared before its timeout.

Full arrival IDs, times and positions are in the [baseline JSON](fob-wadi-r0-baseline.json). A second run of `node tools/fob-wadi-baseline.mjs 41` produced byte-identical JSON, including the final hash.

## Texture/material baseline

- `assets/tex/manifest.json`: 20 entries, all 512 px. The renderer's `MAT_LAYERS` is 20, so all material-array slots are occupied.
- There are no `wadi_*` terrain entries. The Wadi atlas files are sprite art, not terrain materials.
- The Wadi procedural ground path reuses shared materials: ploughed earth (2), dirt (3), forest floor (5), rubble (6) and ford gravel (13).
- The Wadi shader adds procedural sand/scree/bedding/furrow/track detail, but there is no dedicated authored Wadi albedo+normal set.

The close terrain capture below is therefore the visual comparison point for R4, not evidence that the underlying pipeline is missing.

## Captures

All captures used the scenario URL and seed 41. The evaluation sets the stated time, camera and paused render state before drawing. No page or shader errors occurred in the four normal captures.

| Capture | Time / camera / viewport | Contents |
| --- | --- | --- |
| [Dusk, wide](../screenshots/fob-wadi-r0-dusk.png) | `t=0`, centre `(500,510)`, zoom 1.26, 1200×900 | North-facing FOB, approaches, ambient 0.55 |
| [Night, wide](../screenshots/fob-wadi-r0-night.png) | `t=1140`, centre `(500,510)`, zoom 1.26, 1200×900 | Ambient 0.04, no transient light, no light map |
| [Night + illumination](../screenshots/fob-wadi-r0-local-light.png) | `t=1140`, centre `(500,418)`, zoom 3.6, 1100×850 | Illumination at `(446,408)`, active light map |
| [Terrain close-up](../screenshots/fob-wadi-r0-terrain-close.png) | `t=0`, centre `(500,380)`, zoom 6, 1200×900 | Canal/cross-ditch area and current procedural/shared materials |
| [Performance fixture](../screenshots/fob-wadi-r0-perf.png) | `t=1140`, 680×520 | End state of the lighting comparison |

The night capture sets `tickN=11400`; the local-light capture first starts the battle at `t=1132`, calls the valid illumination order, then renders at `t=1140`.

## Performance baseline

Command: open `?scenario=fob-wadi&perf=1`, run the built-in lighting comparison at **680×520, DPR 1, render scale 1**, display-rate cap, terrain detail on. The fixture is at `t=1140`, ambient 0.04, with one flare, one flash and one fire.

The [JSON report](fob-wadi-r0-perf.json) records `gpu_timestamps: true` but **zero GPU samples**, so it contains CPU/frame measurements only.

| View (zoom) | Mode | Frames | FPS | Frame p95 (ms) | World CPU p95 (ms) | Overlay CPU p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Gully (0.68) | ambient | 6 | 2.24 | 483.4 | 0.5 | 0.4 |
| Gully (0.68) | local light | 6 | 2.11 | 533.4 | 0.6 | 0.5 |
| Cane fields (2.00) | ambient | 6 | 2.14 | 516.7 | 0.3 | 0.3 |
| Cane fields (2.00) | local light | 6 | 2.29 | 450.0 | 0.3 | 0.2 |
| Canal and cross ditch (8.97) | ambient | 5 | 1.67 | 666.7 | 0.8 | 0.3 |
| Canal and cross ditch (8.97) | local light | 4 | 1.45 | 716.6 | 0.6 | 0.5 |

This is a **software-renderer regression reference only**. Four to six frames per pass make the p95 values coarse; they are not target desktop/iPad performance claims. The capture harness exited nonzero because its console monitor counted two AudioContext autoplay warnings during the unattended perf run; the report and screenshot were still produced. The ordinary captures had zero console warnings/errors.

## Test results

### Focused Wadi suite

The seven existing Wadi test commands all passed when run directly against this checkout:

- `fob-wadi-test.mjs` — terrain, deployment, entry/gate movement, fog, MG re-siting, technical combat and audio.
- `fob-wadi-light-test.mjs` — ambient curve, night spotting, flare lifecycle and deterministic replay.
- `fob-wadi-waves-test.mjs` — five waves in 20 minutes, stagger, withdrawal, lulls, resupply and retry.
- `fob-wadi-objective-test.mjs` — capture/contest/recapture, force break, dawn and same-tick loss precedence.
- `fob-wadi-script-test.mjs` — five approaches, blocked-route recovery, support fire, withdrawal and exact retry; 1247 s active match in that fixture.
- `fob-wadi-defence-test.mjs` — contact flares, re-siting, deployment preservation and autoplay retry.
- `fob-wadi-flare-controls-test.mjs` — aim, range/coverage preview, keyboard, mouse and touch.

### Full project chain

The complete `npm test` `&&` chain reached its final command and every stage passed, including the full Wadi suite. The main Crossroads balance stage passed as follows:

- 60 matches in 360.2 s; attacker won 37/60 (61.7%), inside the existing 35–65% band.
- Mean match length 11.3 minutes; mean losses attacker 32.1/58 and defender 17.3/28.
- Endings: Blue force broken 27, Red force broken 33.
- Same-seed determinism passed; all eight additional odd-force matches completed.
- Battlefield graphics, performance reports, transport and all three older named scenarios passed before the Wadi stages.

**Harness caveat:** the background wrapper attempted `status=$?` after `npm test`. In zsh, `status` is a read-only special parameter, so the wrapper exited 1 and did not write its status file. This happened after the test chain had completed, and is not a test failure. The log ends with the final `fob-wadi-flare-controls-test.mjs` PASS, which is only reachable when every preceding `&&` command succeeded. A separate direct exit-code capture was therefore not available; the complete log was retained for this baseline.