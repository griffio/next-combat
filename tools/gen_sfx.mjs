#!/usr/bin/env node
// Generates Next Combat's sound clips with ElevenLabs (text to sound effects) and its spoken radio lines
// (text to speech; the lines are VOICE in src/audio/audio.js), masters every one with ffmpeg, then
// writes assets/sfx/manifest.json (what src/audio/audio.js loads) and assets/sfx/CREDITS.md.
// Node 22, no dependencies; ffmpeg on the PATH. The key is read from ELEVEN_LABS_API in the project's .env (or
// the environment) and is never printed.
//
//   node tools/gen_sfx.mjs                  generate what is missing, master it, write manifest + credits, print the table
//   node tools/gen_sfx.mjs --dry            plan and budget only (reads the credits; generates nothing)
//   node tools/gen_sfx.mjs --force a b      generate these again (a sound id = all its takes, or one take: rifle_burst_b)
//   node tools/gen_sfx.mjs --only a b       generate only these sounds, keeping the full manifest
//   node tools/gen_sfx.mjs --derive-engines  fill missing wheeled diesel loops from the existing ElevenLabs engine
//   node tools/gen_sfx.mjs --tries 3        generations allowed per clip in this run (default 2: a reject is made once more)
//   node tools/gen_sfx.mjs --reprocess [a]  master again from the cached downloads (free: no network)
//   node tools/gen_sfx.mjs --check          measure the files on disk and print the table (free); exit 1 on a bad file
//   node tools/gen_sfx.mjs --credits        read the account's credits and this tool's ledger, then the table
//   node tools/gen_sfx.mjs --prune          also delete files in assets/sfx that the manifest does not name
//   node tools/gen_sfx.mjs --cc0 <dir>      where the Tarawa recordings are, if the cache has lost them (its assets/sfx)
//
// Budget. Credits are read before (GET /v1/user/subscription); the cheapest clip goes first and its cost is
// measured (the count runs behind: the tool waits for it to move); the rest is projected from that and the set is
// trimmed (last takes first) rather than take the account past SHARE of its limit or this tool past TOOL_CAP
// credits over all its runs (ledger in tools/.cache/gen_sfx). A clip whose file exists is skipped, so a second
// run costs nothing.
//
// Mastering (why: raw generations range from -47 dBFS to clipping). One-shots: mono 44.1 kHz, 30 Hz high-pass,
// cut to the onset and to the end of the tail, short fades, then gain (a look-ahead limiter only if the peak
// would pass CEIL) to a fixed level per category, measured as peak-RMS = the loudest 50 ms window: guns -14 dBFS,
// explosions -8, impacts/foley -22, UI -20; MP3 128k. Loops: generated with loop:true, the MP3 padding cut off,
// the tail crossfaded into the head (equal power) so the wrap is continuous whatever came back, levelled to
// -24 dBFS mean RMS, stored as WAV (MP3 padding would click at every repeat). A clip that comes back silent, far
// too short or long, clipped, or with the wrong number of shots in a burst is generated once more; if that fails too the CC0 recording carried over from
// Tarawa is mastered in its place (and said so in the table and the credits). Voice lines pass a field radio's band
// (300 to 3400 Hz) and a compressor before the cut, and are levelled to -17 dBFS; a line costs its characters, known
// before it is made, so the budget needs no price measured for them.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VOICE } from '../src/audio/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'assets', 'sfx');
const CACHE = path.join(ROOT, 'tools', '.cache', 'gen_sfx');          // git-ignored: raw downloads, CC0 originals, ledger
const RAW = path.join(CACHE, 'raw'), CC0 = path.join(CACHE, 'cc0'), TMP = path.join(CACHE, 'tmp');
const LEDGER = path.join(CACHE, 'ledger.json');
const API = 'https://api.elevenlabs.io/v1';
const SR = 44100;
const SHARE = 0.6;        // never take the account past this share of its credit limit
const TOOL_CAP = 6000;    // nor spend more than this through this tool, all runs together
const RESERVE = 1.1;      // the projection keeps a tenth back for retries
const CEIL = -1.5;        // sample-peak ceiling of a mastered one-shot, dBFS (MP3 overshoot stays under 0)
const TTS_MODEL = 'eleven_multilingual_v2', TTS_PRICE = 1;      // text to speech: the model, and its credits per character
const TTS_VOICES = ['Daniel', 'Adam', 'Brian', 'George', 'Harry', 'Charlie'];     // the stock voice that speaks: the first of these the account has (by the name before the " - description")
const TTS_SETTINGS = { stability: 0.5, similarity_boost: 0.8, style: 0.3, use_speaker_boost: true };
const TWICE = new Set(['v_shot', 'v_hit', 'v_short', 'v_long', 'v_left', 'v_right', 'v_on_target']);     // the lines said most often get two takes

// level: peak-RMS target (loops: mean RMS), dBFS; onset / tail: where the clip is cut, dB below its peak; fades in seconds
const CAT = {
  gun:       { level: -14, onset: -22, tail: -48, fadeIn: 0.001, fadeOut: 0.12 },
  explosion: { level: -8,  onset: -24, tail: -50, fadeIn: 0.002, fadeOut: 0.35 },
  impact:    { level: -22, onset: -32, tail: -46, fadeIn: 0.002, fadeOut: 0.08 },
  ui:        { level: -20, onset: -40, tail: -46, fadeIn: 0.003, fadeOut: 0.05 },
  voice:     { level: -17, onset: -40, tail: -50, fadeIn: 0.004, fadeOut: 0.06 },
  loop:      { level: -24 },
};

const NO = ' No music, no voices.';
// id, category, seconds asked for, one prompt per take; cc0: Tarawa recordings to fall back on, take by take;
// keep: a CC0 recording used as it is (mastered, not generated); xfade: loop crossfade in seconds; hits: the number
// of shots that must be heard in it; tonal: a whistle, whose wave looks clipped to the flatness test and is not;
// level: its own level (dBFS) instead of its category's; lp: a low-pass (Hz) applied in mastering, for a duller sound;
// rush: the take must be a steady rush of noise (shape(): not a tone, not a rumble, its level even) and mastering
// raises it over its whole length (amplitude as time to the power 1.5), so it swells from nothing and stops
const SOUNDS = [
  { id: 'rifle_burst', cat: 'gun', dur: 1.0, inf: 0.7, hits: [3, 3], cc0: ['smg', 'smg_2', 'smg_3'], texts: [
    'A three-round burst from a modern 5.56 mm assault rifle, recorded outdoors from 5 metres in open farmland: exactly three sharp, loud, dry cracks in very quick succession, then a short natural echo off a distant treeline. Realistic field recording, starts immediately.' + NO,
    'Assault rifle three-round burst, three separate gunshots in quick succession, fired outdoors in open countryside, close perspective, hard and punchy with a brief slap-back echo off farm buildings. Realistic field recording, starts immediately.' + NO,
    'A three-round burst from a 5.56 mm assault rifle, recorded outdoors from 15 metres in open farmland: exactly three sharp dry cracks in very quick succession, then a short natural echo off a distant treeline. Clean realistic field recording, starts immediately.' + NO] },
  { id: 'sniper_shot', cat: 'gun', dur: 2.5, inf: 0.7, cc0: ['rifle_us', 'rifle_us_2'], texts: [
    'A single shot from a bolt-action sniper rifle fired outdoors, heard from 25 metres: one hard, sharp crack with a deep thump, followed by a long reverberating echo rolling across open hills that slowly fades. Exactly one shot, starts immediately. Clean field recording, not distorted.' + NO,
    'A single high-powered .338 rifle shot fired outdoors from 10 metres: one hard crack with a heavy thump, followed by a long reverberating echo off distant hills and woods that slowly fades. Exactly one shot, starts immediately.' + NO] },
  { id: 'mg_burst', cat: 'gun', dur: 1.5, inf: 0.7, hits: [5, 14], cc0: ['mg_us', 'mg_us_2'], texts: [
    'A short burst of about eight rounds from a tank\'s 7.62 mm coaxial machine gun, recorded outdoors from 10 metres: fast, steady, mechanical rate of fire, heavy metallic punch, then a short echo. The burst starts immediately and lasts under one second.' + NO,
    'A short burst of about eight rounds from a tank\'s 7.62 mm coaxial machine gun, recorded outdoors from 15 metres: fast, steady, mechanical rate of fire, heavy metallic punch, then a short echo. The burst starts immediately and lasts under one second.' + NO] },
  { id: 'hmg_burst', cat: 'gun', dur: 2, inf: 0.8, hits: [6, 18], texts: [
    'A heavy belt-fed machine gun firing one sustained burst of about twelve rounds in the open countryside. A rapid series of distinct dry, hard cracks and a low mechanical clatter for just over one second, then a short quiet echo. Close perspective. Start immediately.' + NO] },
  { id: 'rocket_launch', cat: 'gun', dur: 1.8, inf: 0.65, onset: -30, cc0: ['bazooka', 'bazooka_2'], texts: [
    'A shoulder-fired anti-tank rocket launcher being fired outdoors: a sharp ignition thump and bang, then a fast hissing whoosh as the rocket streaks away and fades into the distance. Realistic, starts immediately, no explosion at the end.' + NO,
    'A shoulder-fired anti-tank rocket being launched outdoors, heard from 15 metres: a short sharp ignition bang, then the hissing rush of the rocket streaking away and fading into the distance. Realistic, clean recording, starts immediately, no explosion at the end.' + NO] },
  { id: 'tank_cannon', cat: 'gun', dur: 2.5, inf: 0.7, cc0: ['cannon_tank', 'cannon_field_2'], texts: [
    'A tank firing its main gun, heard from 150 metres across open fields: one deep, heavy boom with a sharp crack at the front, then a long rolling echo. A single shot, starts immediately. Clean field recording, not distorted.' + NO,
    'One shot from a tank cannon heard from 100 metres away outdoors: a hard crack and a deep bass thump, followed by a long rumbling echo across the countryside. Exactly one shot, starts immediately. Clean recording, not distorted.' + NO] },
  { id: 'mortar_fire', cat: 'gun', dur: 1.2, inf: 0.7, texts: [
    'A 60 mm infantry mortar firing one round, heard from 20 metres away in open country: a short hollow metallic thump from the tube with a sharp pop, then a brief soft echo. Exactly one shot, starts immediately. Clean field recording, not distorted.' + NO,
    'One shot from a light mortar heard from close by outdoors: a dull, hollow thud with a metallic ring from the tube and a short puff of gas, nothing after it but a faint echo. A single shot, starts immediately.' + NO] },
  { id: 'explosion_small', cat: 'explosion', dur: 1.8, inf: 0.65, cc0: ['grenade'], texts: [
    'A small explosion outdoors, like a rocket warhead bursting on the ground 40 metres away: a tight, dry, punchy bang with a quick thump, then a little dirt and a few fragments falling. One explosion, starts immediately. Clean recording.' + NO,
    'A small explosion outdoors, like a rocket-propelled grenade bursting against a wall: a tight punchy bang with a quick mid-range thump and a sprinkle of falling fragments. One explosion, starts immediately.' + NO] },
  { id: 'explosion_medium', cat: 'explosion', dur: 2.5, inf: 0.65, cc0: ['explosion_small_2', 'explosion_small'], texts: [
    'A tank high-explosive shell exploding on impact in a village 50 metres away: a hard punchy boom with deep bass, flying debris and a short echo off the buildings. Realistic field recording, a single explosion, starts immediately.' + NO,
    'A tank high-explosive shell exploding on impact in a field 60 metres away: a hard punchy boom with deep bass, clods of earth and debris falling afterwards, a short echo. Realistic field recording, a single explosion, starts immediately.' + NO] },
  { id: 'explosion_large', cat: 'explosion', dur: 3.5, inf: 0.65, cc0: ['explosion_huge', 'explosion_large'], texts: [
    'A heavy 155 mm artillery shell exploding in an open field: a massive deep boom with a powerful low-frequency thump, earth and debris raining down, then a long rolling rumble of echo. A single huge explosion, starts immediately. Realistic.' + NO,
    'A heavy artillery shell exploding in open country, heard from 300 metres away: one deep, massive boom with a powerful low thump, then a long rolling rumble of echo across the fields. A single huge explosion, starts immediately. Clean field recording, not distorted.' + NO] },
  // Not the slide-whistle of the films: a shell arriving is a rush of torn air that swells in a second and stops.
  // Asked for as an arriving shell, the model adds the burst, so a steady roar is asked for instead (rush) and
  // mastering gives it the swell; the engine bends its pitch down as it plays.
  { id: 'shell_incoming', cat: 'impact', dur: 1.6, inf: 0.75, rush: true, lp: 5000, fadeOut: 0.03, cc0: ['shell_incoming', 'shell_incoming_2'], texts: [
    'A steady, continuous, harsh rushing roar of air, as heard right beside a large jet of compressed air or a heavy object tearing through the air at high speed: broadband, breathy hiss and roar with a slight flutter in it, the same loudness from the first instant to the last. No whistle or tone, no wind gusts, no beginning or ending sound, no explosion, no impact, no rumble.' + NO,
    'A continuous loud tearing, ripping rush of air, like thick canvas being ripped without end or a rocket passing close overhead: dense, rough broadband noise with a fast shuddering flutter, constant from start to finish. No whistle, no tone, no thunder, no explosion, no impact.' + NO] },
  { id: 'collapse', cat: 'impact', dur: 3.5, inf: 0.65, onset: -36, fadeOut: 0.3, cc0: ['debris'], texts: [
    'A two-storey brick and timber house collapsing: walls crumbling, heavy masonry and bricks crashing down, wooden beams cracking and splintering, a cascade of rubble and settling dust. Outdoors, realistic, starts immediately, no explosion.' + NO,
    'A stone farmhouse falling in: roof timbers snapping, roof tiles sliding and smashing, a heavy rumble of stone blocks and bricks tumbling into a heap, then small debris trickling. Starts immediately, no explosion.' + NO] },
  { id: 'bullet_crack', cat: 'impact', dur: 0.5, inf: 0.75, onset: -30, cc0: ['bullet_crack'], texts: [
    'A single supersonic rifle bullet snapping past very close overhead: one sharp dry whip-crack with a brief hiss. Very short, no gunshot.' + NO,
    'A bullet whizzing past the ear: one fast zip and whizz of a passing round going by, very short, no gunshot.' + NO] },
  { id: 'ricochet', cat: 'impact', dur: 0.9, inf: 0.75, cc0: ['ricochet'], texts: [
    'A bullet ricocheting off steel armour plate: a sharp metallic ping, then a whining ricochet spinning away and falling in pitch. Short, one ricochet, no gunshot.' + NO] },
  { id: 'metal_clang', cat: 'impact', dur: 1.5, inf: 0.7, fadeOut: 0.2, cc0: ['metal_hit'], texts: [
    'An armour-piercing shell striking thick tank armour: one huge heavy metallic clang, a deep resonant steel impact with a short ringing decay. One hit, starts immediately, no explosion.' + NO] },
  { id: 'crunch', cat: 'impact', dur: 1.2, inf: 0.7, onset: -20, texts: [
    'Something heavy crushing through a hedge and a wooden fence: branches snapping, dry wood splintering and cracking, leaves and brush being crushed. Short, starts immediately, no engine.' + NO] },
  { id: 'debris', cat: 'impact', keep: ['debris'] },
  { id: 'engine_tank', cat: 'loop', dur: 5, inf: 0.6, xfade: 0.5, texts: [
    'Seamless loop: the steady diesel engine of a main battle tank driving at a constant speed, a deep rumbling engine drone with the rhythmic clatter and squeak of steel tracks. Constant and even, no gear changes, no acceleration.' + NO] },
  { id: 'engine_apc', cat: 'loop', dur: 5, inf: 0.7, xfade: 0.5, dieselEQ: 'lowpass=f=690,lowpass=f=950,equalizer=f=105:t=q:w=0.75:g=4,asetrate=39690', texts: [
    'Seamless close exterior loop of a heavy six-wheel armoured truck at steady low revs. Deep textured turbo-diesel chug and a soft rubber rolling rumble. Constant load and pitch, no gear changes, no track clatter, no passing-by, no start or stop.' + NO] },
  { id: 'engine_humvee', cat: 'loop', dur: 5, inf: 0.7, xfade: 0.5, dieselEQ: 'highpass=f=65,lowpass=f=1180,equalizer=f=245:t=q:w=0.8:g=4,asetrate=54684', texts: [
    'Seamless close exterior loop of a light four-wheel utility truck with an older diesel V8. Steady rattling diesel combustion, mid-low exhaust pulses and a subtle mechanical fan. Constant speed and pitch, no gear changes, no passing-by, no start or stop.' + NO] },
  { id: 'ambience', cat: 'loop', dur: 10, inf: 0.5, xfade: 1.0, cc0: ['wind'], texts: [
    'Seamless loop: quiet open countryside on a calm day, a soft steady wind through grass and trees, a few distant songbirds chirping now and then. Gentle and even, no traffic, no insects close by.' + NO] },
  { id: 'battle', cat: 'loop', dur: 8, inf: 0.5, xfade: 0.8, cc0: ['battle_distant'], texts: [
    'Seamless loop: the rumble of a battle several kilometres away, muffled low thuds of distant artillery and explosions and the faint far-off crackle of small-arms fire, all heavily muffled by distance. Low and continuous, nothing close.' + NO] },
  { id: 'ui_select', cat: 'ui', dur: 0.5, inf: 0.7, level: -30, lp: 1500, cc0: ['ui_select'], texts: [      // heard on every tap: kept low and dull
    'A tiny soft click blip for selecting a unit in the interface of a military tactics game: one short clean high tick. Very short, dry, no reverb.' + NO] },
  { id: 'ui_order', cat: 'ui', dur: 0.5, inf: 0.8, level: -24, lp: 4500, cc0: ['ui_click'], texts: [      // a click, not a beep: heard at every order (the take was all top: the low-pass gives it body)
    'A single short mechanical click: a sturdy metal toggle switch flicked once. One crisp, dry, solid click with a little body. No beep, no tone, no chime, no ringing, no electronic sound, no reverb.' + NO] },
  { id: 'ui_deny', cat: 'ui', dur: 0.5, inf: 0.7, texts: [
    'A short low error buzz, a dull negative denied tone from a military field computer. Very short, dry, no reverb.' + NO] },
  { id: 'ui_radio', cat: 'ui', dur: 0.6, inf: 0.7, cc0: ['radio_squelch'], texts: [
    'A military field radio squelch: a short burst of radio static with a click as the transmit key is pressed and a click as it is released. Very short, no speech.' + NO] },
  { id: 'ui_flag_won', cat: 'ui', dur: 1.5, inf: 0.6, texts: [
    'A short positive notification sting for capturing an objective in a military strategy game: two rising notes on muted brass with one snare drum hit, brief and understated, ending cleanly. No voices.'] },
  { id: 'ui_flag_lost', cat: 'ui', dur: 1.5, inf: 0.6, texts: [
    'A short negative notification sting for losing an objective in a military strategy game: two falling low notes on muted brass with one dull drum thud, brief and sombre, ending cleanly. No voices.'] },
  { id: 'ui_win', cat: 'ui', dur: 3.0, inf: 0.6, fadeOut: 0.25, texts: [
    'A short triumphant victory sting for a military strategy game: a brief brass fanfare over a snare drum roll, ending on a bright major chord. Three seconds, ends cleanly. No voices.'] },
  { id: 'ui_lose', cat: 'ui', dur: 3.0, inf: 0.6, fadeOut: 0.25, texts: [
    'A short sombre defeat sting for a military strategy game: slow low brass and one deep drum, descending to a dark minor chord that fades out. Three seconds. No voices.'] },
  // friendly radio lines (tts: the words): one take each, two for the commonest
  ...Object.entries(VOICE).map(([id, text]) => ({ id, cat: 'voice', tts: text, takes: TWICE.has(id) ? 2 : 1 })),
];

// the CC0 recordings carried over from Tarawa that this tool may use (attributions from Tarawa's CREDITS.md)
const ATTR = {
  smg: 'Freesound #675603 "S31-16 Tommy gun bursts; machine gun" by craigsmith, https://freesound.org/s/675603/',
  rifle_us: 'Freesound #385785 "Rifle Shot (M1 Garand)" by Rijam and #386842 "M1 Garand Rifle" by nioczkus, https://freesound.org/s/385785/ https://freesound.org/s/386842/',
  mg_us: 'Freesound #486042 "R12-04 Browning Machine Gun" by craigsmith, https://freesound.org/s/486042/',
  bazooka: 'Freesound #438531 "G33-25 Bazooka" by craigsmith, https://freesound.org/s/438531/',
  cannon_tank: 'Freesound #127845 "Tank fire Mixed" and #702455 "6 Pdr gun (Tankfest)", by AdamHarvester and GaryQ, https://freesound.org/s/127845/ https://freesound.org/s/702455/',
  cannon_field: 'Freesound #127845 "Tank fire Mixed" and #702245 "69th Field Artillery gun", by GaryQ and InMotionAudio, https://freesound.org/s/127845/ https://freesound.org/s/702245/',
  grenade: 'Freesound #609587 "Grenade Explosion SFX (medium-sized, meaty, realistic)" by unfa, https://freesound.org/s/609587/',
  explosion_small: 'Freesound #516914 "Explosion, Medium Blast" by Kinoton and #609587 "Grenade Explosion SFX" by unfa, https://freesound.org/s/516914/ https://freesound.org/s/609587/',
  explosion_large: 'Freesound #530163 "Heavy explosion in forest, debris, tree falling" by wyskoj, https://freesound.org/s/530163/',
  explosion_huge: 'Freesound #251401 "Dynamite explosion in the mountain" by felix.blume, https://freesound.org/s/251401/',
  shell_incoming: 'Freesound #483296 "R30-12 Large Gun Shells Fly By and Explode" by craigsmith, https://freesound.org/s/483296/',
  debris: '"75 CC0 breaking / falling / hit sfx" (bfh1_rock_falling_01/03/05/08/09) by rubberduck, https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx',
  bullet_crack: 'Freesound #855248 "Real Bullet Flyby Sound" by qubodup, https://freesound.org/s/855248/',
  ricochet: 'Freesound #675953 "S25-16 Machine gun ricochets" by craigsmith, https://freesound.org/s/675953/',
  metal_hit: '"Metal Impact Sounds" (bing1.wav) by Brian MacIntosh and "100 CC0 metal and wood SFX" (metal_hit_04.ogg) by rubberduck, https://opengameart.org/content/metal-impact-sounds https://opengameart.org/content/100-cc0-metal-and-wood-sfx',
  wind: '"wind1" by Luke.RUSTLTD and "Mild Wind Background Noise" by Bashar3A, https://opengameart.org/content/wind1 https://opengameart.org/content/mild-wind-background-noise',
  battle_distant: 'Freesound #675609 "S16-31 Bombardment with distant explosions" and #675604 "S20-26 Various groups of machine guns, medium distance" by craigsmith, https://freesound.org/s/675609/ https://freesound.org/s/675604/',
  ui_select: 'Kenney "Interface Sounds" (confirmation_003.ogg), https://opengameart.org/content/interface-sounds',
  ui_click: 'Kenney "Interface Sounds" (click_001.ogg), https://opengameart.org/content/interface-sounds',
  radio_squelch: '"Radio Noise 1" by Kresiek The Furry and Kenney "UI SFX Set" (switch3.wav), https://opengameart.org/content/radio-noise-1 https://opengameart.org/content/51-ui-sound-effects-buttons-switches-and-clicks',
};
const attr = (name) => ATTR[name] || ATTR[name.replace(/_\d+$/, '')] || name;

// ---- small helpers ---------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const listAfter = (f) => { const out = []; for (let i = argv.indexOf(f) + 1; i > 0 && i < argv.length && !argv[i].startsWith('--'); i++) out.push(...argv[i].split(',').filter(Boolean)); return out; };
const FORCE = new Set(listAfter('--force')), ONLY = new Set(listAfter('--only')), REPROCESS = has('--reprocess') ? new Set(listAfter('--reprocess')) : null;
const TRIES = Math.max(1, Math.min(6, +listAfter('--tries')[0] || 2));     // generations of one clip in a run: a reject is made once more
const dB = (v) => 20 * Math.log10(Math.max(v, 1e-9)), lin = (d) => Math.pow(10, d / 20);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const f1 = (v) => (v >= 0 ? ' ' : '') + v.toFixed(1);
for (const d of [OUT, RAW, CC0, TMP]) fs.mkdirSync(d, { recursive: true });

function takes() {
  const out = [];
  for (const s of SOUNDS) {
    const n = s.keep ? s.keep.length : s.tts ? s.takes || 1 : s.texts.length, ext = s.cat === 'loop' ? 'wav' : 'mp3';
    for (let i = 0; i < n; i++) { const name = `${s.id}_${'abcdef'[i]}`; out.push({ name, s, i, file: `${name}.${ext}`, out: path.join(OUT, `${name}.${ext}`), raw: path.join(RAW, `${name}.mp3`), dur: s.dur || 0, text: s.texts ? s.texts[i] : s.tts || null }); }
  }
  return out;
}
const wanted = (t) => FORCE.has(t.name) || FORCE.has(t.s.id);

// ---- ffmpeg ----------------------------------------------------------------------------------------------------
function ff(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { maxBuffer: 1 << 28 });
  if (r.error) throw new Error('ffmpeg not found on the PATH');
  return { ok: r.status === 0, out: r.stdout, err: r.stderr.toString() };
}
const HEAD = `aresample=${SR},aformat=sample_fmts=flt:channel_layouts=mono`;
const RADIO = ',highpass=f=300,lowpass=f=3400,acompressor=threshold=-24dB:ratio=4:attack=4:release=90';     // a field radio: its band, its squashed level
// the file as mono 44.1 kHz float samples
function decode(file) {
  const r = ff(['-v', 'error', '-i', file, '-af', HEAD, '-f', 'f32le', '-']);
  if (!r.ok || !r.out.length) return null;
  return new Float32Array(r.out.buffer, r.out.byteOffset, r.out.length >> 2);
}
// peak, RMS and peak-RMS (loudest 50 ms window), dBFS; flat: the share of that window's samples within 3 dB of its
// own top (99.5th percentile): about 5% for clean noise, 50% for a pure tone, more for a squared-off (clipped) wave
function analyse(x) {
  const n = x.length, pre = new Float64Array(n + 1);
  let peak = 0;
  for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; pre[i + 1] = pre[i] + x[i] * x[i]; }
  const w = Math.min(n, Math.round(0.05 * SR)), hop = 110;
  let best = 0, at = 0;
  for (let i = 0; i + w <= n; i += hop) { const e = pre[i + w] - pre[i]; if (e > best) { best = e; at = i; } }
  const seg = Float32Array.from(x.subarray(at, at + w), Math.abs).sort(), lim = (seg[Math.floor(seg.length * 0.995)] || 0) * lin(-3);
  let near = 0; for (let i = 0; i < seg.length; i++) if (seg[i] >= lim) near++;
  return { n, dur: n / SR, peakLin: peak, peak: dB(peak), rms: dB(Math.sqrt(pre[n] / Math.max(1, n))), prms: dB(Math.sqrt(best / Math.max(1, w))), flat: near / Math.max(1, w) };
}
// For a take that must be a steady rush of noise: thirds = the level of each third of it (dB); tone = how regular
// its zero crossings are (the spread of their spacing over its mean: about 1 for noise, near 0 for a whistle);
// low = the share of its energy under about 150 Hz (a boom or a rumble).
function shape(x) {
  const n = x.length, t = Math.floor(n / 3);
  const rms = (a, b) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return dB(Math.sqrt(e / Math.max(1, b - a))); };
  const iv = []; let last = -1;
  for (let i = Math.floor(n * 0.2) + 1; i < n * 0.8; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) { if (last >= 0) iv.push(i - last); last = i; }
  const mean = iv.reduce((s, v) => s + v, 0) / Math.max(1, iv.length), sd = Math.sqrt(iv.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, iv.length));
  const a = 1 - Math.exp(-2 * Math.PI * 150 / SR); let lp = 0, el = 0, et = 0;
  for (let i = 0; i < n; i++) { lp += (x[i] - lp) * a; el += lp * lp; et += x[i] * x[i]; }
  return { thirds: [rms(0, t), rms(t, 2 * t), rms(2 * t, n)], tone: sd / Math.max(1e-9, mean), low: el / Math.max(1e-12, et) };
}
// Distinct shots in a burst: peaks of the energy of the differenced (high-passed) signal in 5 ms windows that come
// within 8 dB of the loudest, stand 6 dB clear of the dips beside them (prominence) and are 40 ms apart. Checked
// by eye against generated rifle and machine-gun bursts; a noisy tail (debris) can count too, so it is only held
// against those two.
function hits(x) {
  const win = 220, hop = 110, n = Math.ceil((x.length - win) / hop);
  if (n < 3) return 0;
  const d2 = new Float64Array(x.length + 1);
  for (let i = 0, p = 0; i < x.length; i++) { const d = x[i] - p; p = x[i]; d2[i + 1] = d2[i] + d * d; }
  const e = new Float64Array(n + 2).fill(-200);      // dB, with a floor at both ends so that a shot at the very start is a peak
  let top = -200;
  for (let k = 0; k < n; k++) { e[k + 1] = 10 * Math.log10((d2[k * hop + win] - d2[k * hop]) / win + 1e-12); if (e[k + 1] > top) top = e[k + 1]; }
  const found = [];
  for (let k = 1; k <= n; k++) {
    if (e[k] < top - 8 || e[k] < e[k - 1] || e[k] <= e[k + 1]) continue;
    let lo = e[k], ro = e[k];
    for (let l = k; l > 0 && e[l - 1] <= e[k]; l--) if (e[l - 1] < lo) lo = e[l - 1];
    for (let r = k; r <= n && e[r + 1] <= e[k]; r++) if (e[r + 1] < ro) ro = e[r + 1];
    if (e[k] - Math.max(lo, ro) >= 6) found.push(k);
  }
  found.sort((p, q) => e[q] - e[p]);
  const keep = [];
  for (const k of found) if (keep.every(j => Math.abs(j - k) >= 16)) keep.push(k);
  return keep.length;
}
// where the sound starts (first sample within onDb of the peak, less a 3 ms pre-roll) and ends (last 10 ms block over offDb)
function trimPoints(x, peak, onDb, offDb) {
  const on = peak * lin(onDb), off = peak * lin(offDb), blk = 441;
  let s = 0; while (s < x.length && Math.abs(x[s]) < on) s++;
  s = Math.max(0, s - Math.round(0.003 * SR));
  let e = x.length;
  for (let k = Math.floor(x.length / blk) - 1; k >= 0; k--) {
    let m = 0; for (let j = k * blk; j < (k + 1) * blk; j++) { const a = Math.abs(x[j]); if (a > m) m = a; }
    if (m >= off) { e = Math.min(x.length, (k + 1) * blk + Math.round(0.03 * SR)); break; }
  }
  return [s, Math.max(e, s + 1)];
}
function volumedetect(file) {
  const e = ff(['-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']).err;
  const g = (re) => { const m = e.match(re); return m ? +m[1] : NaN; };
  return { mean: g(/mean_volume:\s*(-?[\d.]+) dB/), max: g(/max_volume:\s*(-?[\d.]+) dB/) };
}

// One-shot: cut, fade, level to the category's peak-RMS, MP3. Returns { ok, why } or the measurements.
function masterShot(src, out, s, asked) {
  const C = CAT[s.cat], LEVEL = s.level ?? C.level, x = decode(src);
  if (!x) return { ok: false, why: 'does not decode' };
  const a = analyse(x);
  if (a.peak < -40 || a.prms < -52) return { ok: false, why: `silent (peak ${a.peak.toFixed(1)} dBFS)` };
  if (asked && a.dur > asked * 1.5 + 0.5) return { ok: false, why: `far too long (${a.dur.toFixed(2)} s for ${asked} s)` };
  if (s.cat !== 'ui' && s.cat !== 'voice' && !s.tonal && a.flat > 0.4) return { ok: false, why: `clipped (${Math.round(a.flat * 100)}% of the loudest 50 ms squared off at its top)` };
  if (s.rush) {
    const q = shape(x), spread = Math.max(...q.thirds) - Math.min(...q.thirds);
    if (q.tone < 0.45) return { ok: false, why: `a tone, not a rush of air (crossing spread ${q.tone.toFixed(2)})` };
    if (q.low > 0.45) return { ok: false, why: `mostly rumble (${Math.round(q.low * 100)}% of it under 150 Hz)` };
    if (spread > 9) return { ok: false, why: `not steady (${spread.toFixed(0)} dB between its thirds)` };
  }
  if (s.hits && asked) { const h = hits(x); if (h < s.hits[0] || h > s.hits[1]) return { ok: false, why: `${h} shot${h === 1 ? '' : 's'} heard where ${s.hits[0] === s.hits[1] ? s.hits[0] : s.hits.join(' to ')} were asked for` }; }
  // a rush is cut where the roar itself stops (it must end on the burst), not at the end of whatever trails after it
  const [st, en] = trimPoints(x, a.peakLin, s.onset ?? C.onset, s.rush ? -18 : C.tail), len = (en - st) / SR;
  if (len < Math.max(0.06, asked * 0.25)) return { ok: false, why: `far too short (${len.toFixed(2)} s of sound for ${asked} s)` };
  const fo = Math.min(s.fadeOut ?? C.fadeOut, len * 0.4);
  const base = `${HEAD},highpass=f=30${s.lp ? `,lowpass=f=${s.lp}` : ''}${s.cat === 'voice' ? RADIO : ''},atrim=start_sample=${st}:end_sample=${en},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${C.fadeIn}${s.rush ? `,volume=volume='pow(t/${len.toFixed(4)}\\,1.5)':eval=frame` : ''},afade=t=out:st=${(len - fo).toFixed(4)}:d=${fo.toFixed(4)}`;
  const tmp = path.join(TMP, 'shot.wav');
  const pass = (chain) => { const r = ff(['-v', 'error', '-i', src, '-af', chain, '-c:a', 'pcm_f32le', tmp]); if (!r.ok) throw new Error('ffmpeg: ' + r.err.slice(0, 300)); return analyse(decode(tmp)); };
  const u = pass(base);
  // plain gain if the peak stays under the ceiling; otherwise drive a look-ahead limiter (at most 8 dB into it)
  let gain = LEVEL - u.prms, m = u, limited = false;
  const top = CEIL - u.peak;
  for (let i = 0; i < 6; i++) {
    limited = gain > top;
    if (limited) gain = Math.min(gain, top + 8);
    m = pass(`${base},volume=${gain.toFixed(2)}dB` + (limited ? `,alimiter=limit=${lin(CEIL).toFixed(4)}:attack=1:release=60:level=false:latency=true` : ''));
    const err = LEVEL - m.prms;
    if (!limited || Math.abs(err) < 0.25 || gain >= top + 8) break;
    gain += err * 1.3;
  }
  const encode = (trim) => { const r = ff(['-v', 'error', '-i', tmp, ...(trim ? ['-af', `volume=${trim.toFixed(2)}dB`] : []), '-ac', '1', '-ar', String(SR), '-c:a', 'libmp3lame', '-b:a', '128k', out]); if (!r.ok) throw new Error('ffmpeg: ' + r.err.slice(0, 300)); };
  encode(0);
  // the encoder's low-pass takes a little off a bright sound: measure the MP3 and make it up
  const fin = analyse(decode(out)), err = LEVEL - fin.prms;
  if (Math.abs(err) > 0.25 && fin.peak + err < -0.8) { encode(err); gain += err; }
  return { ok: true, limited, gain, rawPeak: a.peak, rawPrms: a.prms };
}

// Loop: cut the MP3 padding, crossfade the tail into the head, level to the mean RMS target, WAV.
function masterLoop(src, out, s, asked) {
  const x = decode(src);
  if (!x) return { ok: false, why: 'does not decode' };
  const a = analyse(x);
  if (a.peak < -40 || a.rms < -60) return { ok: false, why: `silent (peak ${a.peak.toFixed(1)} dBFS)` };
  if (asked && a.dur < asked * 0.6) return { ok: false, why: `far too short (${a.dur.toFixed(2)} s for ${asked} s)` };
  if (asked && a.dur > asked * 1.5 + 0.5) return { ok: false, why: `far too long (${a.dur.toFixed(2)} s for ${asked} s)` };
  const edge = Math.round(0.045 * SR), n = x.length - 2 * edge, X = Math.round(Math.min(s.xfade ?? 0.5, n / SR * 0.25) * SR);
  const graph = (gain) => `[0:a]${HEAD},highpass=f=30,atrim=start_sample=${edge}:end_sample=${edge + n},asetpts=PTS-STARTPTS,asplit=3[h][b][t];` +
    `[h]atrim=end_sample=${X},asetpts=PTS-STARTPTS[head];[b]atrim=start_sample=${X}:end_sample=${n - X},asetpts=PTS-STARTPTS[body];[t]atrim=start_sample=${n - X},asetpts=PTS-STARTPTS[tail];` +
    `[tail][head]acrossfade=ns=${X}:c1=qsin:c2=qsin[xf];[xf][body]concat=n=2:v=0:a=1,volume=${gain.toFixed(2)}dB[o]`;
  const tmp = path.join(TMP, 'loop.wav');
  const pass = (gain, file, codec) => { const r = ff(['-v', 'error', '-i', src, '-filter_complex', graph(gain), '-map', '[o]', '-ac', '1', '-ar', String(SR), '-c:a', codec, file]); if (!r.ok) throw new Error('ffmpeg: ' + r.err.slice(0, 300)); };
  pass(0, tmp, 'pcm_f32le');
  const u = analyse(decode(tmp));
  const gain = Math.min(CAT.loop.level - u.rms, -3 - u.peak);     // never past -3 dBFS peak
  pass(gain, out, 'pcm_s16le');
  return { ok: true, gain, rawPeak: a.peak, rawPrms: a.prms };
}
const master = (src, t) => (t.s.cat === 'loop' ? masterLoop : masterShot)(src, t.out, t.s, t.dur);

// what is on disk, measured: the row of the table
function measure(t) {
  if (!fs.existsSync(t.out)) return null;
  const x = decode(t.out);
  if (!x || !x.length) return { bad: 'does not decode' };
  const a = analyse(x), v = volumedetect(t.out), row = { dur: a.dur, mean: v.mean, max: v.max, prms: a.prms, rms: a.rms, peak: a.peak };
  if (t.s.cat === 'loop') {
    // the wrap: the jump from the last sample to the first against the ordinary sample-to-sample step around it
    let d2 = 0, k = Math.min(2000, x.length >> 1);
    for (let i = 1; i < k; i++) d2 += (x[i] - x[i - 1]) ** 2 + (x[x.length - i] - x[x.length - i - 1]) ** 2;
    row.seam = Math.abs(x[0] - x[x.length - 1]) / (Math.sqrt(d2 / (2 * k)) + 1e-9);
    // how even it is: loudest against quietest half second
    const w = SR >> 1; let lo = Infinity, hi = 0;
    for (let i = 0; i + w <= x.length; i += w >> 1) { let e = 0; for (let j = i; j < i + w; j++) e += x[j] * x[j]; lo = Math.min(lo, e); hi = Math.max(hi, e); }
    row.swing = 10 * Math.log10(hi / Math.max(lo, 1e-12));
  } else row.hits = hits(x);
  return row;
}

// ---- ElevenLabs ------------------------------------------------------------------------------------------------
function readKey() {
  for (const k of ['ELEVEN_LABS_API', 'ELEVENLABS_API_KEY']) if (process.env[k]) return process.env[k];
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return null;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?ELEVEN_LABS_API\s*=\s*(.*?)\s*$/);
    if (m) return m[1].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '') || null;
  }
  return null;
}
let KEY = null;
const scrub = (s) => KEY ? String(s).split(KEY).join('***') : String(s);
async function subscription() {
  let r;
  for (let tries = 0; ; tries++) {
    r = await fetch(API + '/user/subscription', { headers: { 'xi-api-key': KEY }, signal: AbortSignal.timeout(30000) });
    if (r.status !== 429 || tries >= 4) break;
    await sleep(6000 * (tries + 1));        // asked too often: back off
  }
  if (!r.ok) throw new Error(`subscription: HTTP ${r.status} ${scrub((await r.text()).slice(0, 200))}`);
  const j = await r.json();
  if (typeof j.character_count !== 'number' || typeof j.character_limit !== 'number') throw new Error('subscription: no character_count / character_limit in the reply');
  return { used: j.character_count, limit: j.character_limit };
}
// a request that answers with audio; a rate limit is waited out (nothing was charged)
async function post(url, body) {
  for (let tries = 0; ; tries++) {
    const r = await fetch(url, { method: 'POST', headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    const msg = scrub((await r.text()).slice(0, 240));
    if (r.status === 429 && tries < 3) { await sleep(4000 * (tries + 1)); continue; }
    const e = new Error(`HTTP ${r.status} ${msg}`); e.fatal = r.status === 401 || r.status === 402 || r.status === 403; throw e;
  }
}
// the stock voice the lines are spoken with: looked up by name among the account's voices, once
let SPEAKER = null;
async function speaker() {
  if (SPEAKER) return SPEAKER;
  const r = await fetch(API + '/voices', { headers: { 'xi-api-key': KEY }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`voices: HTTP ${r.status} ${scrub((await r.text()).slice(0, 200))}`);
  const vs = (await r.json()).voices || [];
  const first = (name) => String(name).split(/\s+-\s+/)[0].trim();      // "Daniel - Steady Broadcaster" -> Daniel
  const v = TTS_VOICES.map(n => vs.find(x => first(x.name) === n)).find(Boolean) || vs.find(x => x.category === 'premade') || vs[0];
  if (!v) throw new Error('voices: the account lists no voice to speak with');
  console.log(`speaking with the stock voice "${v.name}" (${TTS_MODEL})`);
  return SPEAKER = { id: v.voice_id, name: v.name };
}
const isVoice = (t) => t.s.cat === 'voice';
async function generate(t) {
  if (isVoice(t)) return post(`${API}/text-to-speech/${(await speaker()).id}?output_format=mp3_44100_128`, { text: t.text, model_id: TTS_MODEL, voice_settings: TTS_SETTINGS });
  const body = { text: t.text, duration_seconds: Math.max(0.5, t.dur), prompt_influence: t.s.inf ?? 0.6 };
  if (t.s.cat === 'loop') body.loop = true;
  return post(API + '/sound-generation?output_format=mp3_44100_128', body);
}
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// ---- the run ---------------------------------------------------------------------------------------------------
const all = takes();
const prev = readJson(path.join(OUT, 'manifest.json'), {});
const src = {};       // file -> 'elevenlabs' | 'cc0:<name>' | 'derived:<name>'
const why = {};       // file -> why a CC0 recording stands in for it (kept in the manifest)
for (const s of Object.values(prev.sounds || {})) for (const k of s.takes || []) if (k && k.file && k.src) { src[k.file] = k.src; if (k.note) why[k.file] = k.note; }
const notes = {};     // take -> what went wrong in this run, for the table and the report
const ledger = readJson(LEDGER, { spent: 0, seconds: 0, chars: 0, base: null, clips: {} });
ledger.chars ||= 0;      // (a ledger from before the voice lines)
const saveLedger = () => fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 1));

// keep the Tarawa originals this tool may need before anything is pruned (from this folder, or --cc0 <Tarawa's assets/sfx>)
for (const s of SOUNDS) for (const name of [...(s.cc0 || []), ...(s.keep || [])]) {
  const to = path.join(CC0, name + '.mp3'), from = [OUT, ...listAfter('--cc0')].map(d => path.join(d, name + '.mp3')).find(f => fs.existsSync(f));
  if (!fs.existsSync(to) && from) fs.copyFileSync(from, to);
}
// a CC0 recording mastered in place of (or as) a take
function fromCc0(t, reason) {
  const name = (t.s.keep || t.s.cc0 || [])[t.i], file = name && path.join(CC0, name + '.mp3');
  if (!name || !fs.existsSync(file)) { if (reason) notes[t.name] = `${reason}; no CC0 recording to fall back on` + (t.i ? '' : ': the engine synthesises it'); return false; }
  const m = master(file, { ...t, dur: 0 });
  if (!m.ok) { notes[t.name] = `${reason ? reason + '; ' : ''}CC0 ${name}: ${m.why}`; return false; }
  src[t.file] = 'cc0:' + name;
  if (reason) { why[t.file] = reason; notes[t.name] = `${reason}: CC0 ${name} kept in its place`; }
  return true;
}

function deriveEngine(t) {
  const original = path.join(OUT, 'engine_tank_a.wav'), filtered = path.join(TMP, 'diesel.wav');
  const r = ff(['-v', 'error', '-i', original, '-af', `${HEAD},${t.s.dieselEQ},aresample=${SR}`, '-c:a', 'pcm_f32le', filtered]);
  if (!r.ok) throw new Error('ffmpeg: ' + r.err.slice(0, 300));
  const m = master(filtered, { ...t, dur: 0 });
  if (!m.ok) throw new Error(`${t.name}: ${m.why}`);
  src[t.file] = 'derived:engine_tank';
  why[t.file] = 'Filtered and pitched from the ElevenLabs tank engine loop';
}

async function run() {
  if (has('--derive-engines')) {
    for (const t of all.filter(t => t.s.dieselEQ && !fs.existsSync(t.out))) deriveEngine(t);
    return;
  }
  if (has('--credits')) {
    KEY = readKey();
    if (!KEY) { console.error('no ELEVEN_LABS_API in .env or the environment'); process.exitCode = 1; return; }
    const sub = await subscription();
    if (ledger.base !== null) { ledger.spent = Math.max(ledger.spent, sub.used - ledger.base); saveLedger(); }
    console.log(`credits: ${sub.used} used of ${sub.limit} (${sub.limit - sub.used} left); spent by this tool in all: ${ledger.spent} for ${ledger.seconds.toFixed(1)} s and ${ledger.chars} characters asked in ${Object.values(ledger.clips).reduce((n, c) => n + c.length, 0)} generations`);
    return;
  }
  if (has('--check')) return;
  // free work first: CC0 clips used as they are, and re-mastering from the cache
  for (const t of all) {
    if (t.s.keep && (!fs.existsSync(t.out) || wanted(t) || REPROCESS)) { fromCc0(t); continue; }
    if (REPROCESS && (!REPROCESS.size || REPROCESS.has(t.name) || REPROCESS.has(t.s.id))) {
      // the cached download if it passes the checks, else the CC0 recording that stood in for it, else nothing
      const m = fs.existsSync(t.raw) ? master(t.raw, t) : { ok: false, why: 'no cached download' };
      if (m.ok) { src[t.file] = 'elevenlabs'; delete why[t.file]; }
      else if (t.s.dieselEQ && src[t.file] === 'derived:engine_tank') deriveEngine(t);
      else if ((src[t.file] || '').startsWith('cc0:') && fromCc0(t)) console.log(`  ${t.name}: ${m.why}: CC0 recording kept`);
      else { fs.rmSync(t.out, { force: true }); console.log(`  ${t.name}: ${m.why}: removed, the next run makes it again`); }
    }
  }
  if (REPROCESS) return;
  let todo = all.filter(t => !t.s.keep && (!ONLY.size || ONLY.has(t.s.id) || ONLY.has(t.name)) && (wanted(t) || !fs.existsSync(t.out)))
    .sort((a, b) => a.dur - b.dur || a.i - b.i);
  if (!todo.length) { console.log('nothing to generate: every clip is on disk (use --force name to make one again)'); return; }
  KEY = readKey();
  if (!KEY) { console.error('no ELEVEN_LABS_API in .env or the environment: nothing generated'); process.exitCode = 1; return; }
  let sub = await subscription();
  if (ledger.base === null) ledger.base = sub.used;
  const before = sub.used, ceiling = Math.floor(sub.limit * SHARE);
  // The account's count runs some seconds behind a generation, so the spend is followed two ways: measured (the
  // count against the count at this tool's first run) and expected (seconds asked for x the price). The price is
  // the highest measured / seconds seen, and the budget is checked against the larger of the two.
  let rate = null;      // credits per second asked for; unknown until a cost was seen
  let reads = 0;
  const read = async (must) => {
    // the endpoint is rate-limited: once the price is known, look every fourth time only, and carry on if a look fails
    if (!must && rate !== null && ++reads % 4) return;
    try { sub = await subscription(); } catch (e) { if (must) throw e; console.log('  (credits not read: ' + scrub(e.message).slice(0, 60) + ')'); return; }
    ledger.spent = Math.max(ledger.spent, sub.used - ledger.base);
    const sfxSpent = ledger.spent - ledger.chars * TTS_PRICE;      // (the lines cost their characters: the rest is the sound effects)
    if (sfxSpent > 0 && ledger.seconds > 0) rate = Math.max(rate || 0, sfxSpent / ledger.seconds);
    saveLedger();
  };
  await read(true);
  const expected = () => Math.max(ledger.spent, (rate ? Math.ceil(ledger.seconds * rate) : 0) + Math.ceil(ledger.chars * TTS_PRICE));
  const room = () => Math.min(ceiling - Math.max(sub.used, ledger.base + expected()), TOOL_CAP - expected());
  console.log(`credits before: ${sub.used} used of ${sub.limit} (${sub.limit - sub.used} left); spent by this tool so far: ${ledger.spent}`);
  console.log(`ceiling: ${ceiling} used (${SHARE * 100}% of the limit) and ${TOOL_CAP} through this tool -> room for ${room()}`);
  const secs = (l) => l.reduce((n, t) => n + (isVoice(t) ? 0 : Math.max(0.5, t.dur)), 0), chars = (l) => l.reduce((n, t) => n + (isVoice(t) ? t.text.length : 0), 0);
  const project = (l) => Math.ceil((secs(l) * (rate || 0) + chars(l) * TTS_PRICE) * RESERVE);

  // one clip: generate, master; a reject is generated once more
  const make = async (t) => {
    const had = fs.existsSync(t.out), fresh = t.raw + '.new';
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      const est = isVoice(t) ? Math.ceil(t.text.length * TTS_PRICE) : rate === null ? 400 : Math.ceil(Math.max(0.5, t.dur) * rate);
      if (est > room()) { notes[t.name] = `not generated: ${est} credits would pass the budget`; return false; }
      let buf;
      try { buf = await generate(t); } catch (e) { notes[t.name] = `generation failed: ${e.message}`; if (e.fatal) throw e; return false; }
      fs.writeFileSync(fresh, buf);
      if (isVoice(t)) ledger.chars += t.text.length; else ledger.seconds += Math.max(0.5, t.dur);
      (ledger.clips[t.name] ||= []).push({ ...(isVoice(t) ? { chars: t.text.length } : { dur: t.dur }), at: new Date().toISOString() });
      saveLedger();
      // with no price yet, wait for the count to move (up to a minute); afterwards one look is enough
      await read();
      for (let k = 0; k < 15 && rate === null && !isVoice(t); k++) { await sleep(4000); await read(); }
      const keepOld = had && path.join(TMP, 'old-' + t.file);
      if (keepOld) fs.copyFileSync(t.out, keepOld);
      const m = master(fresh, t);
      if (m.ok) fs.renameSync(fresh, t.raw); else { fs.renameSync(fresh, t.raw.replace(/\.mp3$/, `.rej${attempt}.mp3`)); if (keepOld) fs.copyFileSync(keepOld, t.out); }
      console.log(`  ${t.name.padEnd(20)} ${isVoice(t) ? `${String(t.text.length).padStart(3)} ch` : `${String(t.dur).padStart(4)} s `}  ~${String(isVoice(t) || rate ? est : '?').padStart(3)} cr (account: ${sub.used})  ` + (m.ok ? `ok (raw peak ${f1(m.rawPeak)} dBFS, gain ${f1(m.gain)} dB${m.limited ? ', limited' : ''})` : `REJECTED: ${m.why}` + (attempt < TRIES ? ' -> once more' : '')));
      if (m.ok) { src[t.file] = 'elevenlabs'; delete why[t.file]; delete notes[t.name]; return true; }
      notes[t.name] = `rejected ${TRIES === 2 ? 'twice' : TRIES + ' times'} (${m.why})`;
    }
    if (had) { notes[t.name] += ': the clip that was there is kept'; return true; }
    return false;
  };

  const sfx = todo.filter(t => !isVoice(t));      // (a voice line costs its characters: no price to measure for those)
  if (has('--dry') && rate === null && sfx.length) { console.log(`no price measured yet: the first run generates the cheapest clip (${sfx[0].name}, ${sfx[0].dur} s) to find it`); return; }
  if (rate === null && sfx.length) {
    const first = todo.splice(todo.indexOf(sfx[0]), 1)[0];
    console.log(`cheapest first, to measure the price: ${first.name}`);
    if (!await make(first)) fromCc0(first, notes[first.name]);
    if (!(rate > 0)) { console.error('could not measure what a clip costs: stopping before the rest'); process.exitCode = 1; return; }
  }
  if (rate) console.log(`price: ${rate.toFixed(1)} credits per second asked for (${ledger.spent} credits for ${ledger.seconds} s and ${ledger.chars} characters so far)`);
  // the whole set against the budget: the last takes go first, longest first
  const dropped = [];
  while (todo.length && project(todo) > room()) {
    let k = 0; for (let i = 1; i < todo.length; i++) if (todo[i].i > todo[k].i || (todo[i].i === todo[k].i && todo[i].dur > todo[k].dur)) k = i;
    dropped.push(todo.splice(k, 1)[0]);
  }
  console.log(`to generate: ${todo.length} clips, ${secs(todo).toFixed(1)} s and ${chars(todo)} characters, projected ${project(todo)} credits with the retry reserve -> ${sub.used + project(todo)} used of ${sub.limit}`);
  if (dropped.length) {
    console.log(`TRIMMED to stay inside the budget (${dropped.length}): ${dropped.map(t => t.name).join(', ')}`);
    for (const t of dropped) { notes[t.name] = 'trimmed from the set: over the budget'; if (t.i === 0) fromCc0(t, notes[t.name]); }
  }
  if (has('--dry')) return;
  for (const t of todo) if (!await make(t)) fromCc0(t, notes[t.name]);
  // let the count catch up with the last clips before reporting it
  for (let k = 0, same = 0, was = -1; k < 8 && same < 2; k++) { await sleep(6000); await read(true); same = sub.used === was ? same + 1 : 0; was = sub.used; }
  console.log(`credits used this run: ${sub.used - before}; used now ${sub.used} of ${sub.limit} (${sub.limit - sub.used} left); spent by this tool in all: ${ledger.spent} for ${ledger.seconds.toFixed(1)} s and ${ledger.chars} characters asked`);
}

function writeOut() {
  const manifest = {
    _note: 'Written by tools/gen_sfx.mjs. sounds.<id>.takes are files in this folder (elevenlabs = generated, derived:<name> = remastered from the named sound, cc0:<name> = CC0 recording carried over from Tarawa). cat records the mastering target (peak-RMS over 50 ms for one-shots, mean RMS for loops). Loops are WAV and wrap seamlessly. Voice clips pass through a radio band.',
    levels: Object.fromEntries(Object.entries(CAT).map(([k, c]) => [k, c.level])),
    sounds: {},
  };
  if (SPEAKER || prev.speech) manifest.speech = SPEAKER ? { voice: SPEAKER.name, model: TTS_MODEL } : prev.speech;      // who speaks the lines
  const rows = [];
  let bad = 0, missing = 0;
  for (const s of SOUNDS) {
    const e = manifest.sounds[s.id] = { cat: s.cat, ...(s.cat === 'loop' ? { loop: true } : {}), takes: [] };
    for (const t of all.filter(t => t.s === s)) {
      const m = measure(t);
      if (!m) { rows.push([t.name, '-', '', '', '', '', notes[t.name] || 'missing']); if (!notes[t.name]) notes[t.name] = 'missing'; if (t.i === 0) missing++; continue; }
      if (m.bad) { bad++; rows.push([t.name, '?', '', '', '', '', m.bad]); continue; }
      const from = src[t.file] || (fs.existsSync(t.raw) ? 'elevenlabs' : 'unknown');
      e.takes.push({ file: t.file, dur: +m.dur.toFixed(2), src: from, ...(from !== 'elevenlabs' && why[t.file] ? { note: why[t.file] } : {}) });
      const lvl = s.cat === 'loop' ? m.rms : m.prms, off = Math.abs(lvl - (s.level ?? CAT[s.cat].level)) > 1.5;
      const extra = s.cat === 'loop' ? `seam ${m.seam.toFixed(1)}x, swing ${m.swing.toFixed(1)} dB` : s.hits ? `${m.hits} shots` : '';
      if (m.max > -0.1) bad++;
      rows.push([t.name, from === 'elevenlabs' ? 'ElevenLabs' : from.replace('cc0:', 'CC0 '), m.dur.toFixed(2), f1(m.mean), f1(m.max), f1(lvl) + (off ? ' !' : ''), [extra, m.max > -0.1 ? 'CLIPS' : '', notes[t.name] || ''].filter(Boolean).join('; ')]);
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');

  const head = ['clip', 'source', 'dur s', 'mean dB', 'max dB', 'level dB', 'notes'];
  const wd = head.map((h, i) => Math.max(h.length, ...rows.map(r => r[i].length)));
  const line = (r) => r.map((c, i) => i === 0 || i === 1 || i === 6 ? c.padEnd(wd[i]) : c.padStart(wd[i])).join('  ').trimEnd();
  console.log('\n' + line(head) + '\n' + wd.map(n => '-'.repeat(n)).join('  '));
  let cat = null;
  for (const r of rows) { const c = all.find(t => t.name === r[0]).s.cat; if (c !== cat) { cat = c; console.log(`[${c}: target ${CAT[c].level} dBFS ${c === 'loop' ? 'mean RMS' : 'peak-RMS'}]`); } console.log(line(r)); }
  console.log('mean / max: ffmpeg volumedetect on the file as stored; level: the measure the clip was mastered to (! = more than 1.5 dB off)');

  // credits
  const voiced = (r) => isVoice(all.find(t => t.name === r[0]));
  const made = rows.filter(r => r[1] === 'ElevenLabs' && !voiced(r)), spoken = rows.filter(r => r[1] === 'ElevenLabs' && voiced(r)), kept = rows.filter(r => r[1].startsWith('CC0'));
  const derived = rows.filter(r => r[1] === 'derived:engine_tank');
  const md = [];
  md.push('# Sound effect credits', '', 'Written by `tools/gen_sfx.mjs` with `manifest.json`; run the tool again rather than editing this by hand.', '');
  md.push('## Generated with ElevenLabs', '');
  md.push(`${made.length} of the ${rows.filter(r => r[2] && !voiced(r)).length} sound clips in this folder were generated with the **ElevenLabs** Sound Effects API (text to sound effects, https://elevenlabs.io) on a **free-tier** account. The free tier requires attribution and allows **non-commercial use only**: credit "Sound effects generated with ElevenLabs (elevenlabs.io)" wherever the game is shown, and move to a paid plan (and generate again under it, or check its licence terms) before any commercial release. The prompts are in \`tools/gen_sfx.mjs\`.`, '');
  md.push('| file | sound | seconds |', '|---|---|---|');
  for (const r of made) { const t = all.find(t => t.name === r[0]); md.push(`| ${t.file} | ${t.s.id} | ${r[2]} |`); }
  if (derived.length) {
    md.push('', 'The wheeled vehicle loops are filtered and pitch-shifted from the ElevenLabs recording `engine_tank_a.wav`.', '');
    for (const r of derived) md.push(`- ${r[0]}.wav`);
  }
  md.push('', 'Hold the Wadi reuses the rifle burst, rocket launch and small explosion recordings with playback pitch adjustments. The technical uses the derived Humvee loop at a higher pitch, with the tank loop as a fallback. The flare pop and hiss use the built-in MK19 and flame effects.');
  if (spoken.length) {
    md.push('', '## Spoken with ElevenLabs', '');
    md.push(`${spoken.length} radio clips were made with the **ElevenLabs** Text to Speech API on the same free-tier account, under the same terms, in its stock voice${manifest.speech ? ` "${manifest.speech.voice}" (model ${manifest.speech.model})` : ''}. The lines are defined in \`VOICE\` in \`src/audio/audio.js\`.`, '');
    md.push('| file | line | seconds |', '|---|---|---|');
    for (const r of spoken) { const t = all.find(t => t.name === r[0]); md.push(`| ${t.file} | ${t.text.replace(/\|/g, '/')} | ${r[2]} |`); }
  }
  md.push('', '## CC0 recordings carried over from Tarawa', '');
  md.push(kept.length ? 'Public-domain (CC0 1.0) recordings from the earlier game, mastered again by the same tool: used as an extra layer, or kept where every generation of a clip was rejected. No attribution is required; it is given with thanks.' : 'None in use.', '');
  if (kept.length) {
    md.push('| file | sound | Tarawa clip | source | licence | why |', '|---|---|---|---|---|---|');
    for (const r of kept) { const t = all.find(t => t.name === r[0]), name = r[1].slice(4); md.push(`| ${t.file} | ${t.s.id} | ${name}.mp3 | ${attr(name)} | CC0 | ${t.s.keep ? 'layer used as recorded' : (why[t.file] || 'generation rejected').replace(/\|/g, '/')} |`); }
    md.push('', 'CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/', '');
  }
  md.push('## Processing', '');
  md.push('Every clip: mono, 44.1 kHz, 30 Hz high-pass, cut to the onset and the end of the tail, short fades, then levelled per category with ffmpeg and measured again. One-shots are levelled to a peak-RMS (loudest 50 ms window) of ' +
    `${CAT.gun.level} dBFS for guns, ${CAT.explosion.level} for explosions, ${CAT.impact.level} for impacts and foley, ${CAT.ui.level} for UI sounds (sample peak held to about -1 dBFS by a look-ahead limiter where needed), MP3 128 kbit/s. ` +
    `Loops are generated as loops, the tail is crossfaded into the head, levelled to ${CAT.loop.level} dBFS mean RMS and stored as 16-bit WAV so that they repeat without a click. ` +
    `The spoken lines first pass a field radio's band (300 to 3400 Hz) and a compressor, and are levelled to ${CAT.voice.level} dBFS.`, '');
  md.push('Sounds with no file (the engine synthesises a stand-in): ' + (SOUNDS.filter(s => !manifest.sounds[s.id].takes.length).map(s => s.id).join(', ') || 'none') + '. The burning-wreck crackle and the sub-bass thump under explosions are always synthesised.', '');
  fs.writeFileSync(path.join(OUT, 'CREDITS.md'), md.join('\n'));

  // what the manifest no longer names
  const keepFiles = new Set(['manifest.json', 'CREDITS.md', ...Object.values(manifest.sounds).flatMap(s => s.takes.map(k => k.file))]);
  const stray = fs.readdirSync(OUT).filter(f => !keepFiles.has(f) && !f.startsWith('.'));
  if (stray.length && has('--prune')) { for (const f of stray) fs.rmSync(path.join(OUT, f)); console.log(`pruned ${stray.length} file(s) the manifest does not name`); }
  else if (stray.length) console.log(`${stray.length} file(s) in assets/sfx are not in the manifest (--prune deletes them)`);
  const none = Object.entries(notes);
  if (none.length) { console.log('\nnotes:'); for (const [k, v] of none) console.log(`  ${k}: ${v}`); }
  const n = Object.values(manifest.sounds).reduce((a, s) => a + s.takes.length, 0);
  console.log(`\nmanifest: ${Object.keys(manifest.sounds).length} sounds, ${n} files` + (bad ? `; ${bad} BAD` : '') + (missing ? `; ${missing} sound(s) with no file` : ''));
  if (bad || (missing && has('--check'))) process.exitCode = 1;
}

try { await run(); } catch (e) { console.error('stopped: ' + scrub(e.message)); process.exitCode = 1; }
writeOut();
