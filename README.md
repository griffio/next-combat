# Next Combat

Close-quarters tactics on one square kilometre, in the browser: Blue against Red, 2D top-down, drawn with WebGPU.
You command Blue with a mouse or by touch; Red is commanded by an LLM (Claude) or, as the Recruit, by a script.

![The whole battlefield four minutes into an attack](docs/screenshots/battle-wide.jpg)

*Zoomed out, under four minutes into an attack from the south. Blue's units and their cards; two Red contacts, in the
Farm and the village; the dashed circles on the Farm are a mortar ranging (±69 m) and an unobserved artillery mission
on its way (±55 m, 25 s); Blue's tank is burning at Mid Hedge.*

| | |
|---|---|
| ![The Farm under assault](docs/screenshots/battle-farm.jpg) | ![A squad pinned at a hedge at dusk](docs/screenshots/battle-close-pinned.jpg) |
| *The Farm under assault: smoke screening the approach to the gap in the wall, shell craters, a burst in the yard, two teams shaken. Orange tracers are Red's, pale blue ones Blue's.* | *Dusk. Rifle Sq 1 has gone to ground in shell craters at a hedge; the rocket team beside it is pinned by incoming fire; Rifle Sq 3 lies abreast.* |

![Commandos firing from the edge of a wood](docs/screenshots/battle-close-commandos.jpg)

*Close up: commandos firing their machine guns from the edge of West Wood across a stubble field.*

**Contents:** [The battle](#the-battle) · [Forces](#forces-and-points) · [Deployment](#deployment) ·
[Orders](#orders) · [Formations](#formations) · [Seeing the enemy](#seeing-the-enemy) · [Fire](#fire) ·
[Suppression](#suppression) · [Morale](#morale) · [Cover and buildings](#cover-and-buildings) ·
[The tank](#the-tank-and-what-kills-it) · [Grenades and smoke](#grenades-and-smoke) ·
[Mortar and artillery](#mortar-and-artillery) · [The men](#the-men) · [The enemy commander](#the-enemy-commander) ·
[Controls](#controls) · [Run it](#run-it) · [Check it](#check-it) · [Deploy](#deploy-optional)

Every number below is in one table in the code, `src/sim/data.js`.

## Tactical polish

The defender’s battlefield and minimap rotate 180°: your rear is below you and the enemy approach is
above. Labels stay upright, the minimap compass shows south-up, and orders, panning, zooming and sound
follow the view. The attacker keeps the north-up view.

Tap the map with a unit selected to open quick orders. **All orders** includes formations and orders that need
aim or facing. Recruit is the default opponent.

**Terrain (T)** highlights surviving hedges in green, walls in ivory, and field entrances in gold.
Long hedgerows now have clear 12 m entrances, including at intersecting hedges: use them for a fast
crossing, or climb elsewhere to avoid a predictable approach. Trees are cleared from the entrances.
Move previews label the destination as building cover, nearby cover, concealment only, or open ground.
These describe local terrain; firing direction, stance and line of sight still determine protection.

Try a simple attack: establish a firing line at Mid Hedge, use the gully to move a second team up,
then smoke the final crossing into the village. Hill 112 supports the Farm approach; the Knoll supports
the Church and the eastern fields. Pin the defenders before exposing the assault team. Pause with Space
to coordinate orders, and use 2× speed during quiet approaches.

The approaches now offer deliberate crossfire and flanking choices:

| Objective | Positions for overlapping fire | Alternative approach |
|---|---|---|
| Farm | Gate Shed and Barn cover the southern gate approach | Farm Ditch follows the western wood edge and ends outside the west wall |
| Church / village | West Lodge and East Lodge cover the southern road crossings | Garden Walk runs below the western gardens, screened by offset hedges |
| Orchard Hill | The relocated Cottage and Mill cover the southern track approach | East Draw masks a slower route along the eastern shoulder |

These are opportunities to deploy supporting teams, not automatic defensive bonuses. The hollows are
physical terrain: a low posture helps, while standing or cresting the bank can expose a team. Each ends
outside the objective so the final assault still needs suppression, a short rush, or smoke. The three routes
are named on the map and available to the computer commander. Six optional prepared positions are marked on the battlefield and minimap: three short trenches
(Farm, Village and Orchard, seven men each) and three two-man foxholes (West, Garden and East).
During deployment, drag infantry onto a position to occupy its fixed places. Labels show your men / capacity;
a whole team must fit. Teams may share spare places. Tanks and mortar teams set up outside.
The Village trench watches the eastern approach, while East foxholes watch the exit of East Draw;
hedges still block shots toward other approaches, so inspect the sightlines before deploying.

The earthworks lower the ground by up to 0.65 m and have a low forward bank. Crouching and going prone
reduce exposure; firing may require rising above the lip. Fire along a trench or from higher ground can
expose its occupants. Grenades and direct shell bursts inside remain dangerous. Protection comes from the
live terrain, so craters reshape it. Defend or move onto an empty position during battle to reuse it;
either side may occupy it. Leaving releases its places immediately.

## The battle

**The Church** is a short scenario with five Blue teams. Take the Church within eight minutes to start a
three-minute countdown. Control it when the countdown ends to win. If Red takes it back, you can recapture
it before the original deadline. The Farm and Orchard Hill are optional. Taking them first keeps their
defenders out of the counterattack.

**The Farm with specialists** gives Blue two rifle squads, combat engineers and a flamethrower team. Select
**Try with specialists** under The Farm. Set up at the west wall, open a crossing, and use the flame team to
give the rifles time to reach the yard.

**Relay Ridge** is a 1,000 × 1,000 m meeting engagement with four rifle squads and one commando team on each
side. Quarry Cut, Relay Hut and East Saddle start neutral. Follow the draws to stage below the crest, then cross
the last stretch to capture each point. The low tracks behind the shoulders connect the approaches. Control more
crossings than Red when the twelve-minute clock ends. Equal control is a draw. Launch it from the lobby or with
`?scenario=relay-ridge`. Add `&autoplay=1` to watch both sides on the script.

**Mill Crossing** is a 1,000 × 1,000 m meeting engagement along a winding river. Blue starts west of the
Old Mill, and Red starts behind the railway embankment. Each side has five infantry teams and one APC.
Mill Bridge takes vehicles. Gravel Ford and Rail Footbridge are infantry routes. Follow the bank tracks
to stage in cover or switch crossings, and get infantry into the rings to capture them. Hold more crossings
at the twelve-minute deadline. Launch it from the lobby or with `?scenario=mill-crossing`.

**Market Ward** is a 1,000 × 1,000 m urban meeting engagement. Blue starts by the tram depot and Red by the
freight warehouse. Follow the tram street with the APC or use the back alleys on foot. Tram Gate, Market Court
and Laundry Yard start neutral. Both sides have five infantry teams and one APC, and the side that holds more
passages at the twelve-minute deadline wins. Launch it from the lobby or with `?scenario=market-ward`.

**Hold the Wadi** begins at night. Deploy the Marines on crenellated wall walks or in watchtowers and
sandbag nests around a lit forward operating base. Hold the command post through three waves of infantry
and technicals until the eleven-minute dawn deadline. If the post falls, you have 45 seconds to retake it. Select **Flare** or press
**U** and aim past the wire to light a dark approach. The base restocks flares during lulls. Launch it from
the lobby or with `?scenario=fob-wadi`.

- **The map** is "Crossroads", 1000 × 1000 m: a village round a crossroads with its church, a walled farm to the
  west, an orchard on a hill to the east, three woods, hedged fields, Hill 112 and a knoll looking over the southern
  approach, and a ridge in the north. Twenty places have names, and messages use them.
- **Three flags:** the Farm, the Church and Orchard Hill. The defender holds all three at the start and sets up on
  them; the attacker comes in from the south edge.
- **Taking a flag:** men of one side alone, within 25 m of it, for 10 seconds. Men of pinned or broken teams do not
  count, for either side, so a defence that is pinned loses its flag to whoever walks in. If the takers leave or are
  contested, what they had gained drains away over 20 seconds. Only infantry on foot can take or hold a flag.
- **Winning:** the attacker wins at once with all three flags, or with two when the 20-minute clock runs out;
  otherwise the defence has held. Either side loses at once when two thirds of its units are broken or destroyed.
- **Pace:** a man walks 1.7 m a second, runs 3.9 and crawls 0.6, so the map is ten minutes across on foot and a
  firefight at 200 m lasts minutes. The battle can be paused and run at 1×, 2× or 4×.

## Forces and points

![The lobby: mission, enemy commander, light and the force builder](docs/screenshots/lobby.jpg)

The attacker has 1500 points and up to 14 units. The defender has 1050 points and up to 12 units. The defender has
prepared positions and mines. The attacker has more troops and artillery (5 fire missions against 3).

| Unit | Men | Points | Most | |
|---|---|---|---|---|
| Rifle squad (R) | 7 | 100 | 8 | assault rifles, 8 frag and 3 smoke grenades. Holds buildings, takes flags |
| Commandos (C) | 4 | 150 | 4 | machine guns, 8 frag and 2 smoke grenades; 30% faster, take 40% less suppression and morale loss, see better |
| Snipers (S) | 2 | 70 | 3 | two sniper rifles and the best eyes on the field; a hit shakes the whole team it lands in |
| Rocket team (K) | 2 | 70 | 4 | a launcher and its loader, 6 rockets; with one man left it fires half as often |
| Mortar team (M) | 2 | 110 | 2 | 18 HE and 6 smoke rounds, 60 to 650 m, without needing to see the target |
| Tank (T) | – | 250 | 1 | cannon and coaxial machine gun |
| Machine-gun team (G) | 2 | 100 | 2 | defenders only. Gunner and assistant, with a heavy machine gun that fires from a halt |
| Combat engineers (E) | 3 | 120 | 2 | two breach charges. Detect mines while halted or sneaking, then clear them at close range |
| Flamethrower team (F) | 2 | 110 | 2 | three short bursts that suppress infantry in one building, trench or patch of ground |
| Armoured personnel carrier (P) | – | 95 | 2 | wheeled transport for one rifle squad |
| MK19 Humvee (H) | – | 135 | 2 | light armour, 18 HE and 4 smoke rounds |

In the Crossroads force builder, **APC + Humvee** equips one of each for the selected role. You can also set their counts individually.

- **APC.** Stop beside a friendly rifle squad, select the APC and choose **Load squad**, then tap the highlighted squad or its card. Choose **Unload** when stopped. Boarding and dismounting also work during deployment. While aboard, troops travel with the carrier and contest flags once they dismount.
- **Humvee.** Select **Fire HE** for a three-round burst or **Smoke** for one smoke round. Tap the target, or drag to aim on touch. The launcher needs a clear shot at 30–360 m and stops to fire. The unit card shows the ammunition remaining.
- **Wheeled vehicles.** Route through gaps in walls and hedges. Their hulls provide cover and can be immobilised by anti-tank mines.

A force needs at least one rifle squad or commandos. The standard attack is 6 rifle squads, 2 commando teams,
snipers, 2 rocket teams, a mortar and a tank (1470 points, 58 infantry). The standard defence includes 2 rifle squads,
commandos, snipers, 2 rocket teams, a mortar, a tank and a machine-gun team (1020 points). The lobby keeps your force for each mission between
visits. The enemy brings one of the computer's forces for its role, and you learn what is in it when your men see it.
A force with no tank may start, but in scripted matches it lost to a force with one nearly every time.

| Weapon | Effective / maximum | Fires | |
|---|---|---|---|
| Assault rifle | 200 / 400 m | 3 rounds about every 2.4 s | half its hits kill, the rest wound |
| Machine gun (commandos) | 220 / 450 m | 6 rounds every 2 s | less accurate round for round, half as much suppression again |
| Heavy machine gun | 340 / 620 m | 11 rounds about every 1.8 s | strong suppression from a stationary position. Fires more slowly with one crew member left |
| Sniper rifle | 500 / 800 m | 1 round every 5 s | over twice as accurate; three hits in four kill; 2.2 s to lay on a new target |
| Rocket launcher | 120 / 220 m (not under 12) | 1 every 8 s | 5 m blast; defeats about 120 mm of armour; breaches buildings |
| Tank gun | 600 / 1000 m (not under 20) | 1 every 6 s | 8 m blast; defeats about 110 mm |
| Coaxial machine gun | 400 / 700 m | 8 rounds every 1.7 s | the tank's weapon against infantry |
| Mortar | 60 to 650 m | 6 HE or 3 smoke rounds a mission | 8 m blast |
| Artillery (off the map) | anywhere | 6 shells a mission | 14 m blast |
| Frag grenade | 7 to 32 m | thrown without orders | 4.5 m blast; nothing to armour or buildings |

## Deployment

![Deploying: dragging a rifle squad forward inside the deployment zone](docs/screenshots/deployment.jpg)

The battle opens with you placing your force: nothing moves and the clock is stopped.

- Drag a unit to where it should start, or tap a unit and then the place. Several selected units are placed together
  in their formation. Rings show where each man would stand.
- You may use the ground inside the marked zone: the south edge of the map to attack; the village, the Farm and
  Orchard Hill with the ground behind them to defend.
- A unit dropped on a building mans its windows. A tank may not start in a wood, and two units may not stand on one
  spot.
- Formations can be set, and selecting one unit shades what it cannot see from where it stands.
- While dragging a team, sight shading comes from its proposed post. A blue dot marks the prospective lead
  observer: fixed places in a trench or foxholes, a window in a building, or the team's chosen nearby cover.
  The preview uses the same placement rules as the drop without moving anyone or reserving places. It is
  labelled **Deployment preview**; an invalid drop clears it. The field shading remains approximate.
- To test overlapping fire before committing, enable **Fire lanes (J)**, select several teams with Shift-click,
  then drag one of those teams. Only that team is moved in the preview; the others keep their posts. Cancelling
  the drag restores the current field. Hold fire teams remain silent and do not add firing lanes.
- The defender's machine-gun team fits in two-slot foxholes and can take building windows. The standard team
  starts in the Garden foxholes.
- The defender can place six **Anti-personnel** and three **Anti-tank** mines on clear ground in the marked zone.
  Choose a mine type and tap the map. **Remove mine** returns a placed mine to your supply. Armed mines are hidden
  from attackers and trigger once when the corresponding enemy unit crosses them. Anti-tank mines damage and
  immobilise tanks.
- **Standard positions** restores the unit positions and mine supply. **Start the battle** (or Enter) locks deployment.

## Orders

**Breach** opens a crossing through a nearby hedge or low wall. **Clear mine** removes one detected
enemy mine. Pinned engineers stop working. **Flame burst** suppresses and ignites a nearby position.
It burns for 16 seconds. Infantry on either side are suppressed while inside and risk being wounded
if they stay in the fire for several seconds.

Tap a unit or its card, then tap the ground (or an enemy) and pick an order. The player, the scripted commander and
the LLM share the movement and combat orders.

| Order | Key | What the team does |
|---|---|---|
| Move | M | Goes there cautiously at a walk, returning fire as it goes (a moving man shoots about a third as well). Routes weigh recent contacts; the attacker also accounts for likely defensive ground |
| Sneak | N | Crawls there, flat all the way: a third of walking speed, hard to see and to hit, no firing on the way, and it keeps harder still to the covered route. It stays low and holds fire when it arrives until released |
| Rush | R | Runs there by the shortest way. No firing on the run, and a running man is easy to see |
| Defend | D | Goes there, takes cover and faces a direction (press and drag to choose it). On a building: mans its windows |
| Ambush | A | Defend with persistent Ambush discipline: wait for a visible target in the forward sector and trigger range. A still, silent ambush is half as easy to spot |
| Fire | F | Fires on an enemy, or on a place: with nothing in sight there the rounds land about the point and keep heads down. For the mortar it is a fire mission; a rocket team puts a rocket into it |
| Smoke | S | Rifle squads and commandos throw smoke grenades (to 35 m); the mortar fires a smoke mission |
| Hold | H | Stops where it is |

A team does not always obey, and says why: a **broken** team takes no orders until it rallies; a **pinned** team
will not advance on an enemy it can see (it may still crawl away or sideways); an immobilised tank cannot move;
and some places cannot be reached.

A refused order leaves the team's current movement, formation, cover placement and fire discipline intact.
Trying an order preview also leaves the live route and its movement cache unchanged.

![The order preview: routes, where each man would stand and how long it would take](docs/screenshots/order-preview.jpg)

**Before an order is given the map shows what it would do:** each unit's route, a ring where each man would stand
(or the outline of the building they would man), the way they would face and about how long it would take, or, for
a unit that would refuse, why. Above, three units sent to the Mid Hedge: four minutes for two of them, seven for the
third.

## Reading the battle

Unit cards separate urgent status, the current task, and actual cover occupancy. Pinned and broken states
take priority, while a silent team still shows its Hold fire or Ambush discipline. A moving team is not labelled
as settled in a trench merely because it has reserved places there. Cover nearby and concealment are distinct.
Hover the bars for morale and suppression percentages, or select a team for a compact explanation and next steps.
Recent refusals stay visible briefly on the card and in the selected-team guide. Group selections show how many
teams are pinned, broken, silent or lost. A selection containing only lost units cannot receive movement orders.

Selected teams show short arcs and inward chevrons for the approximate compass directions of recent incoming
small-arms fire. Red cues warn of fire from the flank/rear or widely separated bearings (**Crossfire**).
The card and team guide explain the warning; pinned and broken states still take priority, and silence remains
visible. Group summaries count crossfire warnings. Use supporting fire or smoke to screen an approach before
moving. These are coarse directions from rounds that actually suppressed the team, not enemy markers: no
attacker identity, position or distance is revealed. Blasts alone give no shooter bearing. Cues fade and expire
within eight game seconds after the last fire in that direction; pausing holds them while you plan.

## Recruit tactics

The scripted commander now uses prepared positions during its initial deployment: the second launcher
covers the western foxholes, while spare infantry can occupy available trenches. It keeps the three main
objective garrisons and respects custom starting placements. Mid-battle stand-ins move units normally;
they cannot redeploy them instantly. Reserves leave their quiet posts when an objective needs help.

Attacking snipers approach under Hold fire, crawl the final 25 m, then take up their firing positions and
release their weapons. A scout under fire stops to take cover and engage. Defensive snipers and launchers
wait in ambush; recapture teams and assault support use Fire at will. Orders stay stable between reviews,
while changes in facing and interruptions after a rally are handled explicitly. Decisions use public terrain
and the side's contact reports.

## Sightlines and masked movement

Select a team to shade the field from its lead observer's actual position and posture. A prone observer
has a low eye line; window observers look out at window height. This is one observer's view, not the union
of every man in the squad. Grey indicates blocked or partial sight, amber indicates concealment through
foliage or smoke. The field shading is approximate; the Sight ruler uses the same ray test as combat.

Turn on **Sight (L)** and choose a standing, crouching or prone target to compare exposure. The ruler shows
distance, geometry, exposed body fraction, and both postures. Seeing a place does not guarantee spotting
an enemy there: distance, concealment, movement and firing still affect detection. Cover can block your own
observation too; use a gap, window, or higher position when the view is blocked.

A distant glimpse marks an amber **Unconfirmed** area on the field and minimap. Beyond 180 m for infantry
and 300 m for tanks, the side needs a second glimpse of the same target within three seconds to confirm it.
Confirmed contacts can trigger automatic fire from teams with a clear shot.

**Fire lanes (J)** helps plan overlapping fire during deployment or battle. Select rifle, commando or sniper
teams (Shift-click cards to select several), then turn it on. Blue shows a potential lane from one team;
gold shows two or more. Dotted grey means heavy foliage or smoke conceals the lane. Walls, buildings and
terrain cut the field; waiting ambushes also respect their facing and trigger range. The dashed ambush wedge
marks the trigger limit, while the coloured field tests the terrain inside it. Change the target posture
to see where a crawling approach is masked.

This is an 8 m planning estimate from each team's lead observer, at the highest firing posture suppression
allows. Teams may rise from cover to shoot, exposing themselves. Moving, broken and Hold fire teams are
excluded; tanks, launchers and mortars are outside this small-arms tool. Free-fire lanes extend to effective
weapon range, and sprung ambushes engage normally. The view uses your own troops and public terrain; actual
targets still have to be spotted. It updates with facing, casualties, suppression, smoke and terrain damage.
Continuous smoke growth and drift refresh up to four times a second; other changes update immediately.
Use the Sight ruler to check a narrow gap before relying on a lane.

Move and Sneak for either side consider recent contact reports, using the last reported location once a
contact is lost. Attackers also account for likely defensive ground around the objectives. Sneak uses a
prone body profile and prefers concealed ground more strongly; Rush keeps its direct route. Amber stretches
in a movement preview indicate likely exposure. These are estimates from known threats and public terrain.
Unseen enemy movement cannot steer the route. New orders and previews update after breaches, craters and
smoke changes; an existing order keeps its route until you issue another.

Route smoothing obeys the same blocked-corner rule as path search, so a shortcut cannot clip a wreck or
a tank-blocking building/wood corner. These routes describe the team's centre line. A wide formation can
still put men outside a narrow ditch or screen: Sneak previews show the chosen formation's spread, based
on surviving men, and flag wide formations. Use **Single file (I)** for a narrow covered approach; Arrow
and Abreast remain useful when you need more weapons facing forward. The team keeps the formation you choose.

## Fire discipline and contact reports

The three fire-discipline buttons change infantry behaviour without stopping its movement:
**Fire at will**, **Ambush**, and **Hold fire**. Hold (H) still means stop; it preserves fire discipline.
Defending infantry starts in Ambush. A Sneak order sets Hold fire, which persists through arrival and
later movement. Use Fire at will or an explicit Fire order to release it. Silent teams still observe and report.

Ambush waits for a visible target in the displayed 120° sector. By default, rifles wait at 100 m, commandos at 80 m,
snipers at 180 m, rocket teams at 90 m, and machine-gun teams at 220 m. The Trigger selector changes the range. A visible threat within
15 m, a casualty, heavy suppression, or a close blast can spring it; light suppression does not. Once sprung,
the team engages normally until Ambush is selected again. The bank of a trench stays in its built direction
when the team changes facing. Hold fire stays silent even under attack.

New infantry and tank sightings produce grouped, clickable reports and amber pulses on both maps. Clicking a
report centres on the sighting location. Short radio cues are rate limited, and repeated sightings are reported
only after the enemy has spent 20 game seconds out of sight. Pulses and reports retain the last reported
position; they do not follow an enemy hidden by terrain.

Friendly teams radio when they come under sustained fire or take a casualty. These calls share a nine-second cooldown
and give way to existing radio traffic.

Your teams report once when an armed ambush springs. Blue pulses mean the team opened fire on a visible
target; red pulses mean casualties, heavy incoming fire or a close blast disrupted the ambush. The report
states the reason, and clicking it selects the surviving team and centres on its position when it reported.
Both maps mark your team's position; they never reveal an unseen attacker. Reports share the contact radio
cue's rate limit. The reason remains in the selected-team guide until fire discipline is changed or the
ambush is rearmed. Your own ambush reports also appear in the debrief timeline.

## Formations

A formation shapes how the men of a team stand and move together in the open. Choose Arrow, Abreast or File in
**All orders** during battle or **Unit setup** during deployment. The keyboard shortcuts are V, B and I. The mark
beside a unit's id on its card shows its formation.

- **Arrow** (the default): one man at the point, the others back on either side, 2.6 m apart.
- **Abreast:** every weapon bears to the front, and it is the widest, 18 m for seven men: the one for a firing line
  along a hedge.
- **File:** every man on the route, round its corners too, with the least fire to the front.

A halted man takes the best cover within 4 m of his place; in a building the men take the windows whatever the
formation. The foremost man, not the middle of the team, stops at the place ordered. Several units sent to one place
take the same shape among themselves.

## Seeing the enemy

The whole map is always drawn; enemy units appear only while your men can see them. A unit that drops out of sight
leaves a marker where it was last seen for a minute (hollow on the minimap).

- **Line of sight** is real geometry: the ground is a heightfield, so a crest hides what is behind it, and hedges,
  walls, buildings and wrecks block the line. Trees and smoke do not block it but conceal what is beyond them, the
  more of them the line crosses.
- **Spotting:** twice a second every man rolls against the best enemy observer who has a line to him. The chance
  falls with distance (to nothing at 800 m), with how little of him shows, and with the concealment between.
- **What gives a man away:** firing (three times as easy to see for 1.5 s), walking or running (1.6 times; a crawl
  only 1.15), standing (a kneeling man is seen 0.7 as easily, a prone one 0.45). A still, silent man is hard to pick
  out beyond 60 m. Within 25 m he is seen, unless smoke lies between.
- **In a building** a garrison is very hard to see (about an eighth) until it fires.
- **An enemy tank** coming into sight, or back into sight after 20 s, is called in the feed and over the radio.
- **Observers differ:** snipers see half as well again as riflemen, commandos a fifth better, the tank about half as
  well and only to 600 m. A pinned man sees little; a broken team reports nothing.
- **Sight aids:** selecting one unit shades the field from its lead observer; the Sight ruler (L) checks any line; Relief (C)
  shows the hills.

## Fire

Men choose their own targets among the enemy in sight and in range, preferring the near ones, the man already
engaged, and men with special weapons. Each round's chance of a hit is

```
weapon accuracy × 0.22 × range × shooter × exposure
```

- **Range:** full at the muzzle, down to 55% at the weapon's effective range, then away to nothing at its maximum.
  Standard rifles have an additional falloff in accuracy and suppression beyond their 200 m effective range.
- **Shooter:** steadier the lower he is (standing 0.85, kneeling 1, prone 1.15); worse the more suppressed he is; a
  third as good on the move; 15% worse in a shaken team, 30% in a pinned one. A halted man fires from as low as
  still gives him a line.
- **Exposure:** the share of the target's body the ground and obstacles leave in view, times his stance (standing
  1, kneeling 0.68, prone 0.34; at a window 0.35), less for a moving target and for concealment on the line.
- The later rounds of a burst are about half as likely to hit, and a burst hits one man at most.

By that sum a prone rifleman hits a man standing in the open at 150 m with about one burst in six, and a man lying
half behind a bank with about one in thirty-five. Most rounds miss; what they do is suppress.

**A hit is a casualty.** Men have no hit points: a man who is hit is killed or wounded and out of the fight (half
and half for most weapons). If he carried the launcher or a scoped rifle, a team-mate picks it up.

**Blast.** Shells, rockets, mortar bombs and grenades hurt by distance: the chance is highest at the burst and gone
at the edge of the blast radius, halved for a prone man, far lower behind cover or inside a building the burst is
not in. Blast suppresses out to three times that radius. Anything bigger than a grenade digs a crater, which is
cover from then on, tears down trees and scorches the ground.

## Suppression

Each man has suppression from 0 to 100. Every round aimed at him adds to it (a hit adds more, and a man mostly behind
cover takes less), and men within 4 m of him take nearly half as much.

| | |
|---|---|
| **32: suppressed** | he kneels at most, and aims worse |
| **62: pinned** | he lies flat, fires less than half as often, sees little and will not go forward |

- Fire from the flank or behind counts half as much again.
- A garrison takes 40% of it; commandos 60%.
- It wears off at 7 a second, 10 for a man who is prone or in a building.
- The whistle of an incoming shell sends everyone in the open within 40 m flat (22 m for a mortar bomb).
- A team counts as pinned while half its fit men are pinned, and stays so until fewer than a third are.

## Morale

Suppression is a man's seconds; morale is a team's minutes. Each team has morale from 0 to 100 and one of four
states. It must fall below the first number to enter a state and climb back to the second to leave it, so a team
does not flicker between them.

| State | Enters below | Leaves at | |
|---|---|---|---|
| Steady | | | |
| Shaken | 60 | 70 | aims 15% worse |
| Pinned | 35 | 45 | flat; aims 30% worse; will not advance on an enemy it can see; cannot take or hold a flag |
| Broken | 15 | 30 | drops its orders and runs some 60 m to a place the enemy cannot see; takes no orders until it rallies; counts towards its side giving up |

**What takes it away**

- A man killed (15) or wounded (10), 5 more if he led the team; in a squad of more than four a man is a smaller
  share, so each loss counts for less. A sniper's hit takes 5 more.
- A casualty in a friendly team within 40 m (3).
- Sustained fire: up to 1.2 a second while the team is heavily suppressed.
- Each shell bursting close (up to 4).
- Enemy armour within 80 m of a team with no rockets (1 a second).
- A friendly team breaking within 60 m (6); the building it is in coming down (15); its side's tank destroyed
  within 150 m (8; the enemy gains 5).
- Fire and enemy armour wear down a team that has lost men faster, and a team in a building slower; commandos
  take 60% of every loss.

**What brings it back:** calm (little suppression, no one hit for 5 seconds, no one shooting): 1.2 a second, twice
that in a building and half as much again with friends within 60 m. It never climbs above what the team's strength
allows: a team at half strength tops out at 70, so a mauled squad stays brittle for the rest of the battle.

## Cover and buildings

- **Cover is the ground itself:** hedges, stone walls, craters, rubble, wrecks and the crests of hills. On arriving,
  and again when fired on, each man picks the best spot near his place in the formation.
- **Covered firing positions:** Defend and Ambush also favour useful sightlines in the chosen facing. Teams
  prefer clearer windows, low cover they can fire over, or concealed wood edges over similarly protected blind
  places. They search within the usual 4 m, using the posture suppression allows. Sneak and Hold fire continue
  to favour concealment. Fixed trench and foxhole places stay fixed. Inspect Sight or Fire lanes when a tall
  wall or dense vegetation blocks your chosen post; the team cannot create an opening where none exists.
- **Garrisons:** a team ordered onto a building mans its windows (a seven-man squad puts a second rank behind
  them). Inside, a man shows about a third of himself, takes 40% of the suppression, is very hard to see until he
  fires, and the team's morale recovers twice as fast.
- **Buildings come down.** Each has 3 to 9 points by its size. A rocket takes 1, a tank shell 1.5, an artillery
  shell 2 and a mortar bomb 0.6 (half for a near miss). Every hit shakes the garrison and may hit a man. At half its
  points a building is **damaged** and covers less well; at nothing it **collapses**: six in ten of the men inside
  are casualties, the rest are pinned and the team loses 15 morale. The rubble that is left gives low cover, no
  longer blocks sight, and can be walked over, so a collapse opens new lines of sight and new routes.
- **The tank** flattens hedges, walls and small trees as it goes, leaving gaps.

## The tank, and what kills it

- **Moving cover:** the hull can screen infantry from sight and small-arms fire. The protection follows the
  tank as it moves and depends on the angle and height of the shot. Use **Sight** to check a line past a visible tank.
- **Guns:** the cannon fires high explosive (8 m blast) at men and buildings and armour-piercing effect at the
  other tank, to 1000 m; the coaxial machine gun suppresses out to 700 m. It shoots less than half as well on the
  move. It goes for the enemy tank first, then a place it was ordered to fire on, then men: rocket teams and
  garrisons before others.
- **Eyes:** poor. It spots about half as well as a rifleman and only to 600 m, so infantry close in on its flank
  are often not seen.
- **Movement:** 7 m a second on a road, 4.5 across country (full speed on Rush, three quarters on Move). It cannot
  enter woods or buildings.
- **Facing:** halted, the tank turns its hull toward an enemy tank its side can see, and otherwise the way its
  order faces (a Defend order's facing, or the place a Fire order shells), so that its thick front is where it is
  needed. A tank that has lost a track cannot turn. On its way somewhere on Move, Sneak or Defend it also halts to
  fight an enemy tank it has in its sights, front toward him, and drives on when he is destroyed or out of its sight
  for a few seconds; on Rush it presses on.
- **Armour:** front 110 mm, side 45, rear 25; a shell landing on it meets the thin top. A round defeats its own
  figure give or take a fifth:

  | | Defeats | Front | Side, rear |
  |---|---|---|---|
  | Rocket | 96 to 144 mm | about seven in ten | always |
  | Tank gun | 88 to 132 mm | one in two | always |
  | Artillery shell (within 3 m) | 32 to 48 mm | | always (the top) |
  | Mortar bomb, grenades, small arms | | never | never |

- **Damage:** the hull has 300 points. A rocket that gets through takes about 130, a tank shell 120, an artillery
  shell 90, so it usually takes three; one penetration in four also immobilises it, and a near miss from a shell
  can break a track. A hit of any kind shakes the crew for 5 seconds.
- **Rocket teams** carry 6 rockets, effective to 120 m. They fire at the enemy tank whenever they can see it, at a
  place they are ordered to fire on, or at a garrison in sight (keeping the last two rockets for the tank). A moving tank is harder to hit. With the loader
  gone the launcher fires half as often; with the rockets gone the man fights with a rifle. A defender's rocket
  teams start the battle in ambush. Hold preserves that discipline; use Fire at will to release it.
- **The wreck** burns for the rest of the battle and stays as an obstacle.

## Grenades and smoke

- **Frag grenades** (rifle squads and commandos, 8 a team) are thrown without orders at an enemy 7 to 32 m away who
  is worth one: in a building, flat on the ground, bunched up, or very close.
- **Smoke grenades** (3 a rifle squad, 2 for commandos) are thrown on the Smoke order, up to 35 m. The cloud grows to
  a radius of 9 m in 5 seconds, lasts about 50, thins over its last 10 and drifts on the wind. Neither side
  sees or shoots well through it: ten metres of smoke is as good as a wall.
- **Mortar smoke** is three rounds, each a 13 m cloud that lasts 75 seconds.

Arm **Smoke (S)** and point at the map, or press and drag on a touchscreen to inspect the throw before
releasing. The inner dotted ring estimates landing scatter; the outer dashed circle shows the eventual
cloud footprint, including its initial wind drift. A **SHORT** label means the intended point is beyond
the nearest fit man's 35 m reach. The preview marks where the grenade can actually land instead.
The label gives the time from throwing to full cloud size, including flight and five seconds of growth.
Scatter can move the landing point; the circle is an estimate, not a guaranteed screen. Smoke conceals
both sides, so check your supporting teams' fire lanes before covering a retreat or crossing.
Throwing a grenade preserves movement and fire discipline; a mortar smoke mission still stops the tube
to fire. Mortars retain their separate range and scatter reticle. There is no smoke ammunition cost for
aiming, dragging, cancelling or pinching to zoom.

## Mortar and artillery

Both are indirect fire, and both are modelled the same way: **accuracy comes from observation**. The first round is
off by an aiming error that depends on who can see the target; every round that one of your units sees land is
corrected, bringing the error down to under half of what it was; once the error is small the rest of the mission
fires for effect and the spot is **registered**, so a later mission on or near it is accurate from the first round,
seen or not. Rounds nobody sees correct nothing. The circle on the map shows how far off the rounds are likely to
fall.

| | Mortar team | Off-map artillery |
|---|---|---|
| Ammunition | 18 HE and 6 smoke rounds | 5 missions attacking, 3 defending |
| A mission | 6 HE rounds, or 3 smoke | 6 shells |
| Reach | 60 to 650 m from the tube | any point on the map |
| First round lands | 7 s plus 1 s for every 70 m | 25 s after the call (15 s on a registered spot) |
| First-round error, target seen by the crew | 6 m + 3% of the range (15 m at 300 m) | |
| … seen by another of your units | 10 m + 5.5% of the range (27 m at 300 m) | 22 m |
| … seen by nobody | 22 m + 11% of the range (55 m at 300 m) | 55 m, and the whole mission falls at once, uncorrected |
| Ranged in when the error is under | 7 m | 12 m |
| On a registered spot | 3 m + a tenth of the shift, within 50 m | 6 m + a tenth of the shift, within 60 m |
| Each round also scatters by | 2.5 m + 1.2% of the range | 11 m |
| Blast radius | 8 m | 14 m |
| Limits | must stand still (8 s to set up after moving), not from inside a building; moving loses its registered spots | 45 s between missions |

Shells whistle on the way down, and men in the open near where one will land go flat before it does.

**The mortar team reports.** When a mission is called the feed says what it is on, how many rounds, whether anyone
sees the target and when the first round lands, and the team's card counts the rounds ("ranging 2/6 ±21 m → Church").
Each ranging round is reported as it lands: how far off and which way, on target, or that nobody saw it fall; so is
being ranged in, every round seen to hit, and the end of the mission with its score. Enemy mortar fire is reported
once a mission as it falls near your men. The team also speaks each report over the radio (its short, long, left and
right are along the line from the tube to the target); the words are `VOICE` in `src/audio/audio.js`.

## The men

![A unit's roster: each man's rank, name, job and state](docs/screenshots/roster.jpg)

- Every man has a rank and a name, and messages use them: "Pvt Smith (Rifle Sq 1) wounded by fire from the N",
  "Rifle Sq 2 (Sgt Novak) is pinned". Ranks come from the man's place: a side's first squad is led by its captain,
  other rifle squads by a sergeant with a corporal, commandos by a lieutenant.
- The names are asked of Claude Haiku 5.5 while the lobby is up (about 4 s and a fraction of a cent, whichever
  commander you pick): a fresh mix of English, American and European names for every battle. Start waits up to 6 s
  for them; with no server, or no answer, the game uses its own list.
- **The roster** rises above a unit's card when the mouse is over it, or at a tap on the card: a portrait of each
  man with his rank, job and weapon, what he is doing, how hard he is being shot at, and whether he is wounded or
  killed; and for the unit its morale, order, where it is, what it has left and how many of the enemy it has hit. A
  tank shows its commander, hull, tracks, gun and armour.
- The debrief lists your casualties by name.

## The enemy commander

| Tier | | |
|---|---|---|
| Recruit | the scripted commander | no model; works offline |
| Regular | Claude Haiku 5.5 | thinks about 3 s; a few cents a battle |
| Veteran | Claude Sonnet 5.5 | about 4 s; about 30 cents a battle |
| Elite | Claude Opus 5.5 | about 11 s; about $1.50 a battle |

- About every 20 seconds of the battle, and at once on first contact, a flag changing hands, a team breaking or
  being wiped out, a building coming down or a tank being destroyed, the game sends the model a situation report:
  the clock, the flags, its own units (men, morale, suppression, position, order, anything they refused and why),
  the enemy units **its own men can see or saw in the last minute** and nothing else (with how long each has stood
  still and, for the enemy's tank, whether its own tank has a line to it and which landmarks have one), its
  artillery, the latest events, its last few plans and its own notes. Its standing briefing gives the rules with their numbers, among
  them what can and cannot hurt a tank, that a tank kept out of sight does nothing, and that fire missions are few.
- It answers with its intent, an order for each unit it wants to move (the same orders and formations the player
  has), at most one fire mission, a radio line to its troops, notes to itself, and when it wants to be asked again
  (10 to 45 s). The orders are checked before they are carried out: units that do not exist are dropped, places are
  brought onto passable ground, and what a pinned or broken team will not do comes back to the model as a refusal.
  So does an order for its tank to fire at a place the tank cannot see, since the shells would only hit whatever
  stands in the way.
- Told to defend or ambush "at" a flag it holds, or at a part of the village, a unit takes that to mean the buildings
  there, not the spot the name stands on: a garrison already there stays in its building and turns to face, any
  other unit mans a building with windows free. (Taken at its word, the order used to walk a garrison out to lie
  beside the flag.) A flag the enemy holds or is taking is different: the men go onto the flag itself.
- The battle never waits for it. Whenever there is no fresh plan (a slow answer, a failed call, no server) the
  scripted commander plays instead, and after two failures the page says "Enemy HQ: no answer".
- **Signals intercept:** the enemy's radio line reaches you 40 seconds late with about a third of its words missing.
  What the commander was actually thinking, plan by plan, is shown in the debrief.
- The keys stay on the server; the browser only ever talks to `/commander` and `/names`.

## Controls

- **Select:** tap a unit or its card; long-press (or Shift) to add to the selection; Tab for the next unit;
  double-tap a card to go to it.
- Tap the ground or an enemy for **quick orders**. **All orders** shows the names of the commands available to the
  selection, including fire discipline and formation. On a keyboard, press O to open the menu at the pointer
  or the center of the view, Tab to preview an action, and Enter to give the order. Escape closes the menu.
  Use **Aim on map** to drag out a facing or aim a shot or smoke throw. **Artillery** appears
  in the top bar when a mission is available. Right-click is Move, or Fire on an enemy.
  Keys for direct orders are M move, N sneak, R rush, D defend, A set ambush, F fire, S smoke, H stop,
  G artillery, and V B I formation.
- **Facing:** select a stopped unit, drag the circled tip of its arrow, and release. A garrison takes available
  windows facing the new direction. For a unit waiting in ambush, drag the tip in or out to change the trigger
  range in 10 m steps. The wedge previews the range and direction as you drag. This also works during deployment.
  A sprung or disrupted ambush shows its configured range in a muted outline when selected.
- **View:** drag to pan, scroll or pinch to zoom; tap a flag's name at the top to go to it. The minimap (bottom
  right; the Map button or Z hides it) shows the flags in their owners' colours, your units, the enemy units your
  men see or saw lately, fire missions and the outline of the main view; press or drag on it to move the view.
- **Clock:** Space pauses; 1, 2, 3 set the speed. C relief, L sight ruler, J fire lanes.
- **Run until contact** advances at 4×. A new sighting or a friendly team coming under fire returns play to 1×.
  Tap the report beside the minimap to jump to the sighting or see the affected team and its current destination.
  Choose a speed or pause to cancel the run early.
- **Power use:** The **30 FPS** button caps drawing during play while the simulation keeps its normal tick rate.
- **Light:** dawn (a low sun and mist in the low ground), midday, afternoon, dusk or overcast, or leave it to the
  battle. Cloud shadows drift over the map. It changes how the battle looks, not how it is fought.

## Debrief

Choose a turning point and switch between **Your view** and **Red’s view** to compare the teams each side
could see or had seen recently. An intercept appears beside its original plan and orders once it was heard
in the match. **Retry this deployment** starts the same lineup, positions, and mines again.

## Run it

```
npm install          # once: the Anthropic SDK, used only by the commander server
node serve.mjs       # http://localhost:8080
```

Open it in Chrome or Edge on a desktop. For an iPad (Safari 26 or later), WebGPU needs HTTPS:

```
node serve.mjs --https     # prints https://<this machine's address>:8443; accept the self-signed certificate on the iPad
```

Open `/?perf=1` on that server for the terrain comparison. **Run comparison** sweeps wide, tactical
and close views with baseline and enhanced terrain at the same render resolution. **Send report**
saves the frame timings, render size and available GPU timings on the local server in
`.perf-reports/<receipt>.json`. **Copy report** is available for sharing the same metrics by hand.
The **Terrain detail** button switches between the two versions at the current camera position.
Use `/?scenario=mill-crossing&perf=1` for a sweep over the river, ford and both bridges.
Use `/?scenario=market-ward&perf=1` for the whole ward, Tram Gate, Market Court and the depot siding.
Use `/?scenario=fob-wadi&perf=1` for a paused night sweep over the compound, irrigation canal and South Drain.
**Run lighting comparison** holds terrain detail fixed and compares the local light map with the ambient grade alone. Select **30 FPS** before starting to measure the capped mode. Use `?scenario=fob-wadi&lightmap=0` to play with the cheaper ambient grade. Spotting uses the simulation’s light sources in either mode.
Open `/?perf=firefight` and tap **Run firefight** to compare the same 15 seconds at Mill Bridge
with moving units, smoke and terrain impacts. Each pass starts with a short warmup and uses
the same camera path and render resolution. **Send report** uploads the results as usual.

The enemy commander's keys are read from `.env` by the server and never reach the browser: `CF_AIG_TOKEN` and
`CLOUDFLARE_API_ACCOUNT` (Claude is called through the `pixel-ops` Cloudflare AI Gateway, which holds the Anthropic
key). Without the server, or with the Recruit commander, the game plays against its scripted commander.

## Layout

| | |
|---|---|
| `src/sim`, `src/world` | the simulation; no browser imports, runs headless in Node. Fixed 20 Hz step, seeded: the same seed plays the same battle |
| `src/sim/data.js` | every tuning number of the game |
| `src/ai` | the sitrep sent to the LLM, the order schema and validator, the remote commander |
| `server/commander.js` | `POST /commander` (the enemy commander) and `POST /names` (the men's names): the Claude calls, shared by `serve.mjs` and the optional Worker |
| `src/gpu` | WebGPU renderer (terrain pass, sprite atlas, effects) behind `gfx.js` |
| `src/ui`, `src/main.js` | input, HUD, the unit roster, the minimap, overlay, lobby, debrief, the frame loop |
| `src/audio` | WebAudio engine and the radio net |
| `tools` | tests and the asset generators |
| `dev` | renderer and audio harness pages, and `shot.mjs` (headless Chrome screenshots) |
| `docs/screenshots` | the pictures on this page |

## Check it

```
npm test                        # 60 scripted matches (determinism, win-rate band, odd forces) + the rules, sitrep and validator tests
node tools/sim-test.mjs --forces --seeds 12    # the attacker's win rate for every pairing of the computer's forces
node tools/commander-test.mjs   # one live call per Claude tier (a few cents)
node tools/commander-test.mjs names    # two live rosters of names (a fraction of a cent)
node tools/sim-test.mjs --probe --seed 3    # one match, per-minute morale table
node dev/shot.mjs "http://localhost:8080/?autoplay=1&speed=30&reveal=1" out.png --wait 12000    # a screenshot
```

URL parameters: `autoplay=1` (both sides scripted), `role=attack|defend`, `tier=recruit|regular|veteran|elite`,
`seed=N`, `speed=N`, `reveal=1`, `sky=dawn|midday|afternoon|dusk|overcast`, `deploy=0` (with `role`: skip the
deployment phase), `force=2,1,1,2,1,1,1` (rifle squads, commandos, snipers, rocket teams, mortars, tanks, machine-gun
teams, engineers, flamethrower teams, APCs, Humvees. Trailing counts are optional. Machine-gun teams are for defenders). `force` requires `role` or `autoplay`. `names=0` uses the
built-in names with `role`.

The battle pictures on this page were taken with `dev/shot.mjs` from scripted matches
(`?autoplay=1&role=attack&seed=N&sky=…`), with the view set through the `window.nextCombat` handle.

## Regenerate the assets

All successful generations are cached under `tools/.cache/`; re-running them makes no new requests. The Wadi recipes use the same cache and fall back to deterministic local procedural sources when Cloudflare is unavailable (see `assets/CREDITS.md`).

```
python3 tools/gen_textures.py --model @cf/black-forest-labs/flux-2-klein-4b meadow dirt cobble roof_thatch stone_wall
python3 tools/gen_textures.py --model @cf/black-forest-labs/flux-2-klein-4b wadi_alluvium wadi_scree wadi_gravel wadi_track
python3 tools/gen_textures.py --farm-wood   # Cloudflare wood grain for the farm props
python3 tools/gen_textures.py --tank-materials   # Cloudflare steel and track wear
python3 tools/render_sprites.py     # sprite atlas (procedural)
python3 tools/repaint_sprites.py    # painted detail on trees and soldiers (Gemini)
python3 tools/repaint_sprites.py --klein   # constrained edits of the APC and Humvee hulls (Cloudflare)
python3 tools/gen_title.py          # title art (Gemini)
node tools/gen_sfx.mjs              # sound effects and friendly radio lines (ElevenLabs)
node tools/gen_sfx.mjs --only engine_apc engine_humvee --force engine_apc engine_humvee   # dedicated diesel loops (ElevenLabs)
node tools/gen_sfx.mjs --derive-engines   # fill missing vehicle loops from the existing ElevenLabs tank recording
```

Credits and licences: `assets/CREDITS.md`, `assets/sfx/CREDITS.md`. The sound effects and the spoken radio lines were made on
the ElevenLabs free tier, which requires attribution and allows non-commercial use only.

## Deploy (optional)

`wrangler.jsonc` and `worker/index.js` publish the game, `/commander` and `/names` as a Cloudflare Worker
(https://next-combat.griffio-work.workers.dev). The Worker needs the `CF_AIG_TOKEN` secret
(`npx wrangler secret put CF_AIG_TOKEN`) for the Claude commanders and the names; without it only the Recruit and
the built-in names work there. A public `/commander` or `/names` spends model tokens for anyone who finds it: the
Worker has a small per-address rate limit (10 calls a minute), and a limit set on the gateway is the backstop.
