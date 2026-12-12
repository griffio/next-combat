# Hold the Wadi — R5 darkness-aware attackers and wave tuning

Date: 2026-12-09
Beads: `nc-fgu.6`
Status: complete. Darkness-aware routing, bounded waits, lane-assignment and technical-fire tuning are covered by focused tests and the full `npm test` chain.

## Behaviour added

`WadiScript` now uses only authored map data, public `lightAt` samples and the normal order/path APIs. It does not read hidden defender positions or contact reports when choosing a route.

- `legExposure` samples the leg to each candidate point at 35%, 70% and 100%, including fixed FOB lights, flares and fires. `pathExposure` then samples the actual nav path at 12 m intervals before an order is committed.
- `orderedPoints` prefers dark legs and applies a small preference for authored cover points. A lane-change penalty keeps a unit on its own sector when light is equal, while a flare or fixed pool can still make another sector's route preferable.
- Cross-lane route variants are available at the route, cover, crossing, approach, breach and inside stages. This is a diversion, not a change to the unit's original withdrawal lane.
- `shouldHold` activates only when ambient light is below `darkAmbient` and the best available leg is still above `exposedLight`. Final-rush waves skip the wait.
- A unit waits at most `darkWait` seconds at a leg and `darkWaitTotal` seconds across the match. It resumes early if the light drops, advances when the budget expires, and is still subject to the wave timeout/forced-withdrawal path. No wait is open-ended.
- Technicals now have explicit firing windows at the approach, breach and inside stages. `fireAtFob` checks actual line of sight to a valid target, so a technical does not sit at a vehicle stage shooting into a wall/crest. Approach fire uses the breach; breach/inside fire uses the first visible authored objective point.

### New tuning values

| Setting | Value | Purpose |
| --- | ---: | --- |
| `darkAmbient` | 0.32 | Darkness discipline starts in the night waves, not at dusk |
| `exposedLight` | 0.30 | Above this, a leg is considered exposed |
| `darkWait` | 5 s | Maximum wait at one leg |
| `darkWaitTotal` | 12 s | Maximum wait per unit per match |
| `coverBonus` | 0.04 | Small preference for authored cover points |
| `laneChangePenalty` | 0.08 | Keeps equal-light routes on the assigned sector |
| `vehicleApproachWait` | 6 s | Technical firing window at the approach |
| `vehicleBreachWait` | 8 s | Technical firing window at breach/inside |
| `vehicleWait` | 20 s | Retained vehicle-stage wait after testing |

The existing `coverWait`, `crossDitchWait`, `emplacementWait` and forced-advance/timeout logic remain in place.

## Wave and lane tuning

- Lane assignment remains seeded, but now tracks `laneUses` across the match. Each wave shuffles with the wave RNG, then deals less-used sectors first. This keeps all four axes in circulation without multiplying force counts.
- The original total force per wave (3, 5, 7, 9, 11 groups) was retained. Seeded comparisons of RPG-heavy, rifle-heavy, front-loaded and reinforced variants did not improve attacker wins or losses enough to justify a count change.
- Technical firing positions were tuned so HMG fire is real fire with line of sight, not an order issued into a crest or wall.
- Defence flare/re-site variants were sampled (`flareInterval` 14/18/24, `resiteGain` 20/36); the existing values were retained because the variants did not improve the result. Final balance belongs to R7.

### Exploratory 20-seed tuning sample

Both scripted commanders, seeds 41–60. This is a tuning signal for R5, not the R7 balance gate.

| Variant | Attacker wins | Mean end time | Mean defender losses | Mean attacker losses | Mean flares | Mean withdrawals |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Final route/lane tuning, existing force mix | 1/20 | 1252.9 s | 7.5 | 109.2 | 19.8 | 5.8 |
| Front-loaded wave 1 (+1), final wave (-1) | 0/20 | 1228.2 s | 7.9 | 113.0 | 15.7 | 5.7 |
| Front-loaded with more early RPG | 0/20 | 1242.8 s | 8.5 | 109.4 | 13.9 | 6.0 |
| Opening and final wave each +1 group | 0/20 | 1242.2 s | 8.1 | 122.5 | 15.7 | 5.8 |

The attacker win rate remains low in this scripted sample. R7 must perform the formal matched-seed balance pass; R5 deliberately does not claim final balance or hide the result by multiplying force counts.

A second 10-seed sweep shifted one fighter or RPG between waves 2–5 while keeping total group counts constant. Every variant had 0 wins versus 1 for the existing mix, so the original force composition was retained.

## Tests

- `tools/fob-wadi-darkness-test.mjs` (new): dark-leg preference, flare diversion, public-light-only/hidden-position independence, bounded wait and forced advance, all five waves under flare/no-flare fixtures, and same-seed replay.
- `tools/fob-wadi-script-test.mjs`: four-axis approaches, blocked-route recovery, RPG and technical fire, screened withdrawal and exact retry.
- `tools/fob-wadi-waves-test.mjs`: five waves, seeded stagger, lane coverage, withdrawal, lulls, resupply and exact retry.
- `tools/fob-wadi-defence-test.mjs`: observed-contact flares, re-siting, deployment preservation and deterministic autoplay retry.
- `tools/fob-wadi-objective-test.mjs`, `fob-wadi-light-test.mjs`, `fob-wadi-test.mjs` and flare-control tests.
- Full `npm test`: **exit code 0**. [Full test log](fob-wadi-r5-npm-test.log.txt).
  - Crossroads: 60 matches in 337.3 s; attacker won 37/60 (61.7%), mean 11.3 minutes.
  - Same-seed determinism and all eight odd-force matches passed.
  - All Wadi, camera, graphics, transport and named-scenario tests passed.