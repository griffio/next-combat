# What gives cover

Snipers get no cover rules of their own: they use the same cover as every other infantryman. What differs is where
they start and how much being still and far away hides them.

## What gives cover

| Prop | Effect |
|---|---|
| Buildings (26: houses, church, barns, sheds, mill) | Men at the windows show 0.35 of themselves (0.55 once the building is damaged), take 40% of the suppression and are about an eighth as easy to see until they fire. A building also blocks sight completely for anyone behind it. |
| Hedgerows (1.35 m) | Block the line to whatever is lower than the hedge, plus a little concealment. |
| Stone walls (1.15 m; farmyard and churchyard) | Same as a hedge, slightly lower, no concealment. |
| Woods (five) and the orchard | Never block the line, only conceal. About 10 m of thick wood roughly halves both the chance of being hit and of being seen; the orchard is much thinner. |
| Rubble (collapsed building) | A heap 0.4–1.4 m high: low cover, no longer blocks sight. |
| Tank wreck (1.7 m) | Cover for men behind it; nobody can stand in it. |
| Prepared trenches and foxholes | Up to 0.65 m of excavated ground and a low forward bank. Fixed capacity: seven in a trench, two in foxholes. Low stances hide more of the body; fire along the excavation and direct bursts inside remain dangerous. Either side can occupy empty places. |
| Shell craters | A hole 0.5–0.7 m deep, dug by anything bigger than a grenade. |
| Hill crests and the gully | The ground itself blocks the line. |

For comparison, a man in the open shows 1.0 standing, 0.68 kneeling and 0.34 prone.

Not cover: the individual trees drawn in gardens and along hedges are scenery only, as are roads and fields. Smoke
conceals like a wood, but it is not a prop.

When a team halts, each man takes the best spot within 4 m of his place, scored mostly by what stands between him
and the threat (`settle()` in `src/sim/game.js`).

On Defend or Ambush, the team also checks potential firing lanes in its ordered or known threat direction.
A modest preference for clearer lanes applies to places with nearby physical cover or vegetation, so a low
wall it can shoot over or a concealed wood edge can beat a taller blind wall or a deeper place in the wood.
Garrisons prefer clearer windows among those facing the threat. The checks use the firing posture suppression
allows, and account for terrain and smoke. They do not inspect unseen enemies or grant an accuracy bonus.
Sneak, Hold fire and low teams keep the cover-first placement; prepared positions keep their fixed places.

Sight tools now use the selected team's lead observer at the same eye height as spotting: standing 1.6 m,
crouching 0.95 m, prone 0.36 m, or 1.5 m at a window. The Sight ruler compares target postures with the
same terrain ray as combat. Approximate field shading separates geometry from concealment.

## Snipers specifically

- **Where they start:** defending snipers begin in windows: the Mill on Orchard Hill, a house in the north-west of
  the village, and the farm shed. Attacking snipers begin on the open south edge; the scripted attacker then posts
  them in the clump on Hill 112 or at the hedge on the Knoll.
- **Distance is their best concealment:** a still, silent man gets harder to pick out beyond 60 m, falling to a
  tenth as visible from 300 m. Their rifle is effective to 500 m, so they can sit where they are nearly invisible.
- **Firing gives them away:** each shot makes the man three times as easy to see for 1.5 s and cancels the
  stillness bonus. From a window the penalty is smaller (about 1.8 times instead of 3).
- **Hedges and walls:** a sniper usually has to stand to shoot over one, then drops back after 1.2 s. While down he
  is normally hidden from level ground; while up only his top shows.
- **Woods cut both ways:** the same metres of wood thin the sniper's own sight and shots, so the edge works and the
  middle does not.
- **Buildings give no height:** a man at a window looks out from 1.5 m above the ground whatever the building, so
  the church and mill are not perches. Height comes only from the hills.
- **Buildings draw fire:** a small house collapses after two tank shells or three rockets, and six in ten of the men
  inside become casualties.

## Where the rules live

- `src/world/terrain.js`: the terrain grid, line of sight (`los`), and the cover scores (`coverToward`, `coverAny`).
- `src/world/crossroads.js`: the map's buildings, walls, hedges, woods and where each kind of unit starts.
- `src/sim/combat.js`: how much of a target a bullet can find (`exposure`), blasts, craters, collapses and wrecks.
- `src/sim/game.js`: taking cover (`settle`) and spotting (`stepSpotting`).
- `src/sim/firing-position.js`: terrain checks used to choose covered firing places and clearer windows.
- `src/sim/data.js`: the numbers (stances, `RULES.building`, `RULES.spot`).
