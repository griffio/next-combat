# Sound effect credits

Written by `tools/gen_sfx.mjs` with `manifest.json`; run the tool again rather than editing this by hand.

## Generated with ElevenLabs

40 of the 43 sound clips in this folder were generated with the **ElevenLabs** Sound Effects API (text to sound effects, https://elevenlabs.io) on a **free-tier** account. The free tier requires attribution and allows **non-commercial use only**: credit "Sound effects generated with ElevenLabs (elevenlabs.io)" wherever the game is shown, and move to a paid plan (and generate again under it, or check its licence terms) before any commercial release. The prompts are in `tools/gen_sfx.mjs`.

| file | sound | seconds |
|---|---|---|
| rifle_burst_a.mp3 | rifle_burst | 0.62 |
| rifle_burst_b.mp3 | rifle_burst | 1.00 |
| rifle_burst_c.mp3 | rifle_burst | 0.87 |
| sniper_shot_a.mp3 | sniper_shot | 2.48 |
| sniper_shot_b.mp3 | sniper_shot | 2.48 |
| mg_burst_a.mp3 | mg_burst | 0.71 |
| mg_burst_b.mp3 | mg_burst | 1.04 |
| hmg_burst_a.mp3 | hmg_burst | 1.55 |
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
| ui_order_a.mp3 | ui_order | 0.16 |
| ui_deny_a.mp3 | ui_deny | 0.46 |
| ui_radio_a.mp3 | ui_radio | 0.60 |
| ui_flag_won_a.mp3 | ui_flag_won | 1.48 |
| ui_flag_lost_a.mp3 | ui_flag_lost | 1.48 |
| ui_win_a.mp3 | ui_win | 2.09 |
| ui_lose_a.mp3 | ui_lose | 3.00 |

The wheeled vehicle loops are filtered and pitch-shifted from the ElevenLabs recording `engine_tank_a.wav`.

- engine_apc_a.wav
- engine_humvee_a.wav

Hold the Wadi reuses the rifle burst, rocket launch and small explosion recordings with playback pitch adjustments. The technical uses the derived Humvee loop at a higher pitch, with the tank loop as a fallback. The flare pop and hiss use the built-in MK19 and flame effects.

## Spoken with ElevenLabs

28 radio clips were made with the **ElevenLabs** Text to Speech API on the same free-tier account, under the same terms, in its stock voice "Daniel - Steady Broadcaster" (model eleven_multilingual_v2). The lines are defined in `VOICE` in `src/audio/audio.js`.

| file | line | seconds |
|---|---|---|
| v_tank_spotted_a.mp3 | Enemy tank spotted! | 1.12 |
| v_under_fire_a.mp3 | We are taking fire! | 1.16 |
| v_wounded_a.mp3 | We have a wounded man! | 1.21 |
| v_man_down_a.mp3 | Man down! | 0.71 |
| v_mission_obs_a.mp3 | Fire mission. We have eyes on the target. Ranging, over. | 3.98 |
| v_mission_blind_a.mp3 | Fire mission. Nobody has eyes on the target. Firing blind, over. | 4.74 |
| v_mission_reg_a.mp3 | Fire mission, registered target. Fire for effect, over. | 3.96 |
| v_mission_smoke_a.mp3 | Smoke mission. Three rounds, over. | 2.56 |
| v_shot_a.mp3 | Shot, over. | 0.95 |
| v_shot_b.mp3 | Shot, over. | 0.99 |
| v_short_a.mp3 | Splash. Short. Correcting. | 2.25 |
| v_short_b.mp3 | Splash. Short. Correcting. | 2.00 |
| v_long_a.mp3 | Splash. Long. Correcting. | 1.94 |
| v_long_b.mp3 | Splash. Long. Correcting. | 2.31 |
| v_left_a.mp3 | Splash. Left. Correcting. | 2.09 |
| v_left_b.mp3 | Splash. Left. Correcting. | 1.83 |
| v_right_a.mp3 | Splash. Right. Correcting. | 1.87 |
| v_right_b.mp3 | Splash. Right. Correcting. | 1.95 |
| v_on_target_a.mp3 | Splash. On target. | 1.49 |
| v_on_target_b.mp3 | Splash. On target. | 1.48 |
| v_hit_a.mp3 | Splash. Hit! Enemy men down. | 2.28 |
| v_hit_b.mp3 | Splash. Hit! Enemy men down. | 2.51 |
| v_unobserved_a.mp3 | Splash, unobserved. Nobody saw it land. | 3.13 |
| v_ffe_a.mp3 | Ranged in. Fire for effect, over. | 2.76 |
| v_complete_a.mp3 | Rounds complete, out. | 1.20 |
| v_empty_he_a.mp3 | We are out of high explosive, over. | 2.16 |
| v_empty_smoke_a.mp3 | We are out of smoke rounds, over. | 2.00 |
| v_abandon_a.mp3 | Mortar team broken. Mission abandoned. | 2.41 |

## CC0 recordings carried over from Tarawa

Public-domain (CC0 1.0) recordings from the earlier game, mastered again by the same tool: used as an extra layer, or kept where every generation of a clip was rejected. No attribution is required; it is given with thanks.

| file | sound | Tarawa clip | source | licence | why |
|---|---|---|---|---|---|
| debris_a.mp3 | debris | debris.mp3 | "75 CC0 breaking / falling / hit sfx" (bfh1_rock_falling_01/03/05/08/09) by rubberduck, https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx | CC0 | layer used as recorded |

CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/

## Processing

Every clip: mono, 44.1 kHz, 30 Hz high-pass, cut to the onset and the end of the tail, short fades, then levelled per category with ffmpeg and measured again. One-shots are levelled to a peak-RMS (loudest 50 ms window) of -14 dBFS for guns, -8 for explosions, -22 for impacts and foley, -20 for UI sounds (sample peak held to about -1 dBFS by a look-ahead limiter where needed), MP3 128 kbit/s. Loops are generated as loops, the tail is crossfaded into the head, levelled to -24 dBFS mean RMS and stored as 16-bit WAV so that they repeat without a click. The spoken lines first pass a field radio's band (300 to 3400 Hz) and a compressor, and are levelled to -17 dBFS.

Sounds with no file (the engine synthesises a stand-in): none. The burning-wreck crackle and the sub-bass thump under explosions are always synthesised.
