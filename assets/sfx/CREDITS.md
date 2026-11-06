# Sound effect credits

Written by `tools/gen_sfx.mjs` with `manifest.json`; run the tool again rather than editing this by hand.

## Generated with ElevenLabs

39 of the 40 clips in this folder were generated with the **ElevenLabs** Sound Effects API (text to sound effects, https://elevenlabs.io) on a **free-tier** account. The free tier requires attribution and allows **non-commercial use only**: credit "Sound effects generated with ElevenLabs (elevenlabs.io)" wherever the game is shown, and move to a paid plan (and generate again under it, or check its licence terms) before any commercial release. The prompts are in `tools/gen_sfx.mjs`.

| file | sound | seconds |
|---|---|---|
| rifle_burst_a.mp3 | rifle_burst | 0.62 |
| rifle_burst_b.mp3 | rifle_burst | 1.00 |
| rifle_burst_c.mp3 | rifle_burst | 0.87 |
| sniper_shot_a.mp3 | sniper_shot | 2.48 |
| sniper_shot_b.mp3 | sniper_shot | 2.48 |
| mg_burst_a.mp3 | mg_burst | 0.71 |
| mg_burst_b.mp3 | mg_burst | 1.04 |
| rocket_launch_a.mp3 | rocket_launch | 1.49 |
| rocket_launch_b.mp3 | rocket_launch | 1.76 |
| tank_cannon_a.mp3 | tank_cannon | 1.79 |
| tank_cannon_b.mp3 | tank_cannon | 2.48 |
| mortar_fire_a.mp3 | mortar_fire | 1.20 |
| mortar_fire_b.mp3 | mortar_fire | 1.20 |
| explosion_small_a.mp3 | explosion_small | 1.76 |
| explosion_small_b.mp3 | explosion_small | 1.76 |
| explosion_medium_a.mp3 | explosion_medium | 2.48 |
| explosion_medium_b.mp3 | explosion_medium | 2.48 |
| explosion_large_a.mp3 | explosion_large | 3.48 |
| explosion_large_b.mp3 | explosion_large | 3.48 |
| shell_incoming_a.mp3 | shell_incoming | 1.52 |
| shell_incoming_b.mp3 | shell_incoming | 1.31 |
| collapse_a.mp3 | collapse | 3.48 |
| collapse_b.mp3 | collapse | 2.72 |
| bullet_crack_a.mp3 | bullet_crack | 0.30 |
| bullet_crack_b.mp3 | bullet_crack | 0.38 |
| ricochet_a.mp3 | ricochet | 0.88 |
| metal_clang_a.mp3 | metal_clang | 1.48 |
| crunch_a.mp3 | crunch | 0.86 |
| engine_tank_a.wav | engine_tank | 4.41 |
| ambience_a.wav | ambience | 8.91 |
| battle_a.wav | battle | 7.11 |
| ui_select_a.mp3 | ui_select | 0.14 |
| ui_order_a.mp3 | ui_order | 0.48 |
| ui_deny_a.mp3 | ui_deny | 0.46 |
| ui_radio_a.mp3 | ui_radio | 0.60 |
| ui_flag_won_a.mp3 | ui_flag_won | 1.48 |
| ui_flag_lost_a.mp3 | ui_flag_lost | 1.48 |
| ui_win_a.mp3 | ui_win | 2.09 |
| ui_lose_a.mp3 | ui_lose | 3.00 |

## CC0 recordings carried over from Tarawa

Public-domain (CC0 1.0) recordings from the earlier game, mastered again by the same tool: used as an extra layer, or kept where every generation of a clip was rejected. No attribution is required; it is given with thanks.

| file | sound | Tarawa clip | source | licence | why |
|---|---|---|---|---|---|
| debris_a.mp3 | debris | debris.mp3 | "75 CC0 breaking / falling / hit sfx" (bfh1_rock_falling_01/03/05/08/09) by rubberduck, https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx | CC0 | layer used as recorded |

CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/

## Processing

Every clip: mono, 44.1 kHz, 30 Hz high-pass, cut to the onset and the end of the tail, short fades, then levelled per category with ffmpeg and measured again. One-shots are levelled to a peak-RMS (loudest 50 ms window) of -14 dBFS for guns, -8 for explosions, -22 for impacts and foley, -20 for UI sounds (sample peak held to about -1 dBFS by a look-ahead limiter where needed), MP3 128 kbit/s. Loops are generated as loops, the tail is crossfaded into the head, levelled to -24 dBFS mean RMS and stored as 16-bit WAV so that they repeat without a click.

Sounds with no file (the engine synthesises a stand-in): none. The burning-wreck crackle and the sub-bass thump under explosions are always synthesised.
