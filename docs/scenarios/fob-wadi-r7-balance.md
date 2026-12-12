# Hold the Wadi — R7 balance, performance and regression verification

Date: 2026-12-09
Beads: `nc-fgu.8`
Status: complete. Two legal deployments were run over 30 matched seeds each (41–70), both landing inside the 50–70% Marine design guide. Fixed-light CPU cost is within the adopted budget, the full `npm test` chain passes, and the browser/GPU limitation is recorded.

## Tuning summary

The pre-R7 baseline was **29/30 Marine wins (96.7%)**, with only 1.9 mean seconds of attacker TOC control. The attack rarely reached the objective, so tuning focused on making wave pressure sustainable rather than changing UI, routing code or win conditions.

[Pre-tuning baseline JSON](fob-wadi-r7-baseline-standard.json).

Final data-only configuration in `src/sim/data.js`:

- `WADI_MARINES.force`: `{ rifle: 3, sniper: 1, mg: 2 }` (down from `{ rifle: 3, sniper: 2, mg: 2 }`). The force builder limits and budget are unchanged, so this remains a legal standard deployment.
- Wave fighter counts: **4, 5, 7, 9, 11** (up from 2, 3, 4, 5, 6). RPG and technical counts are unchanged.
- Total wave groups: **5, 7, 10, 13, 16** (51 across the match).
- `WADI_WAVES` timing, `WADI_SCRIPT`, `WADI_DEFENCE`, fixed-light data and objective rules are otherwise unchanged.

Exploratory sweeps covered shorter/longer lulls, wave time limits, flare interval/threshold, overrun time, RPG/technical counts, fighter scaling and several Marine force mixes. The final pair was selected because it put both the standard and alternate deployments inside the guide without making either side a near-certain winner.

## Matched-seed balance results

Seeds **41–70 inclusive** were run for both deployments with the same fixed 0.05 s simulation step. Full configuration and per-match results:

- [Standard deployment JSON](fob-wadi-r7-balance-standard.json)
- [Gate-nest deployment JSON](fob-wadi-r7-balance-gate-nest.json)

| Deployment | Marine wins | Attacker wins | Marine win rate | Mean time | Mean wave reached | Mean attacker TOC control | Mean flares | Mean losses (Marines / Insurgents) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Standard | 17/30 | 13/30 | **56.7%** | 1209.9 s | 5.0 | 19.1 s | 14.3 | 13.9 / 166.8 |
| G1 moved to Gate nest | 18/30 | 12/30 | **60.0%** | 1229.1 s | 5.0 | 18.5 s | 15.3 | 13.5 / 169.6 |

Both are within the 50–70% Marine design guide. The Gate-nest deployment is a legal alternative created through the normal `deploy` API before battle; it does not alter the wave or force data.

### Interpretation

- The standard and alternate deployments differ by only 3.3 percentage points, so the result is not dependent on one specific MG placement.
- The attacker now reaches the TOC and contests it in both deployments, while the Marines still win more often than not.
- No draws occurred. Every match reached the fifth wave on average; the JSON records the exact per-seed distribution and final hashes.

## Performance

`tools/fob-wadi-perf.mjs` measures the fixed-light CPU paths and deterministic replay. Results are in `docs/scenarios/fob-wadi-r7-perf.json`.

| Measurement | Fixed lights | Ambient only / baseline | Budget |
| --- | ---: | ---: | --- |
| Light-map sample mean | 0.0709 ms | 0.0016 ms | — |
| Light-map sample p95 | **0.1108 ms** | 0.0035 ms | 0.25 ms |
| Light-map sample max | **0.8143 ms** | 0.0979 ms | 1.0 ms |
| `lightAt` query | 0.327 µs | 0.0619 µs | — |
| FOB / approach light | 0.62 / 0.04 | 0.04 / 0.04 | — |

The fixed-light map remains below 1% of a 60 fps frame at p95 on this host, and the approach stays at ambient. No cheaper path was needed.

**GPU limitation:** the tool sandbox cannot launch a WebGPU browser, so actual GPU frame timings could not be captured here. Browser performance must be measured with `?scenario=fob-wadi&perf=1` using the existing TerrainPerf comparison at the fixed views, render sizes and FPS caps. The report does not claim a GPU timing that was not measured.

## Determinism

- The balance runner uses a fixed 0.05 s simulation step and records each match hash.
- `tools/fob-wadi-perf.mjs` reruns seed 41 and confirms identical hash and match time.
- Existing exact-retry tests cover deployment, wave history, route choices, waits and event streams.
- No balance or test code uses wall-clock/frame-rate RNG.

## Full regression

`npm test` completed with **exit code 0**. [Full test log](fob-wadi-r7-npm-test.log.txt).

- Crossroads: 60 matches in 347.8 s; attacker won 37/60 (61.7%), mean 11.3 minutes.
- Same-seed determinism and all eight odd-force matches passed.
- All Wadi, camera, graphics, transport, material, HUD and named-scenario tests passed.

## Data-derived test updates

The tuning changed the default force and wave group counts, so the tests now derive their expectations from `WADI_MARINES.force` and `WADI_WAVES.schedule` rather than hard-coded 7 defenders, 29 men, 35 attacker groups or `[3,5,7,9,11]` withdrawals. The wave test also waits for the full arrival stagger instead of assuming three opening groups.