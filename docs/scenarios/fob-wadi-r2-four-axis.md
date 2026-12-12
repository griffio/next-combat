# Hold the Wadi — R2 four-axis approaches and withdrawals

Date: 2026-12-08
Beads: `nc-fgu.3`
Status: complete. The full `npm test` chain passed with exit code 0.

## What changed

- The three temporary northern packets are replaced by four live `entryLanes`: North, East, South and West.
- Every lane now authors its own spawn, outward depth vector, facing, approach waypoints, vehicle stage, cover, crossing, breach, inside-FOB point, objective and withdrawal points.
- Wave arrivals use outward depth, not `y + depth`, and spawn with the lane's facing.
- Wave assignment shuffles the four lanes with the seeded wave RNG. Every wave uses at least two sectors; all four appear across the match without increasing force counts.
- `WadiScript` uses per-lane routes, with cross-lane fallback when an authored destination is blocked. Technicals now receive explicit HMG fire orders at their vehicle stage and during the later push.
- `wadi-waves` uses radial wire-breach detection and radial exit/withdrawal checks. A unit may leave through its sector spawn or a screened point near that spawn.
- `WadiDefence` uses a radial flare radius instead of a north-only `y` line.
- `copyBattlefield` deep-clones the nested route arrays for each match.

This task does not add fixed FOB lights (R3), darkness-aware route scoring (R5), or rebalance the four-front defence (R5/R7).

## Live lane data

| Lane | Spawn | Outward depth | Facing | Gate / breach | Withdrawal area |
| --- | --- | --- | --- | --- | --- |
| North | `(500,860)` | `[0,1]` | `-π/2` | `(500,575)` | Around `(500,860)` |
| East | `(860,500)` | `[1,0]` | `π` | `(575,500)` | Around `(860,500)` |
| South | `(500,140)` | `[0,-1]` | `π/2` | `(500,425)` | Around `(500,140)` |
| West | `(140,500)` | `[-1,0]` | `0` | `(425,500)` | Around `(140,500)` |

Each lane's route is independent of the old `gravel` / `crossDitch` globals. `map.waveWaypoints` now retains only the shared objective and a flattened withdrawal list for compatibility.

## Behaviour verified

- Wave 1 uses three sectors; Waves 2–5 use all four in the seed-41 fixture.
- Arrival `x/y` positions equal `spawn + outward * depth`.
- The same seed reproduces lane assignments and the full simulation; seed 8 changes the opening lane order.
- Isolated wave fixtures reach the outer wire from every sector that has an infantry/RPG group.
- A blocked lane destination falls back to another authored lane without stalling the remaining groups.
- Radial wire-breach reporting is exercised for all four sectors.
- The full-wave script test records screened withdrawals, RPG launches and attacker technical HMG fire, and repeats exactly on retry.
- Direct technical combat coverage remains in `fob-wadi-test.mjs`.

### Measurements

[Raw R2 measurements](fob-wadi-r2-baseline.json) for seed 41:

- Two-commander fixture: Marines hold until first light at 1200 s, hash `3232245344`; 6 RPG launches and 12 attacker technical HMG shots.
- Attacker-only route fixture: TOC overrun at 1220.2 s, hash `207694260`; 10 RPG launches and 3 attacker technical HMG shots. This fixture intentionally has no defender commander.
- Both fixtures use three sectors in Wave 1 and all four in Waves 2–5.

### Balance note

The attacker-only full-wave fixture can now overrun the TOC because one commander is intentionally absent. That fixture is for route/lifecycle coverage, not balance. The two-commander fixture still ends in a Marine win. R5 owns darkness-aware behaviour and the actual four-front wave tuning.

## Capture

[Four-axis Wave 2 arrival](../screenshots/fob-wadi-r2-four-axis.png) — seed 41, `t=230`, camera `(500,500)`, zoom 1.0, 1200×900. The page reported fighters/RPG/technical at North, South, East and West spawns with zero console or shader errors.

## Full test result

`npm test` completed with **exit code 0** on the R2 checkout. [Full test log](fob-wadi-r2-npm-test.log.txt).

- Crossroads balance: 60 matches in 375.8 s; attacker won 37/60 (61.7%), mean match length 11.3 minutes.
- Mean losses: attacker 32.1/58, defender 17.3/28; endings were Blue force broken 27 and Red force broken 33.
- Same-seed determinism and all eight odd-force matches passed.
- All Wadi tests passed, including four-sector routing, radial wire reporting, technical fire and exact retry.
- Camera, battlefield graphics, transport and all three older named scenarios passed in the same chain.