// Capture the same staged East Gate route at two zoom levels in the game's WebGPU renderer.
// node dev/wadi-art-replay.mjs http://127.0.0.1:8080 /tmp/wadi-art-replay.mp4
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launch } from '../.agents/skills/pixelcore/scripts/harness.mjs';

const [base = 'http://127.0.0.1:8080', output = join(tmpdir(), 'wadi-art-replay.mp4')] = process.argv.slice(2);
const fps = 12, seconds = 9;

async function stage() {
  const { Game } = await import('/src/sim/game.js');
  const { RULES } = await import('/src/sim/data.js');
  const { wadiPowerPhase } = await import('/src/sim/wadi-power.js');
  const app = window.nextCombat;
  app.runFrame = () => {};
  app.paused = true;
  document.body.style.visibility = 'hidden';
  document.getElementById('gl').style.visibility = 'visible';
  document.getElementById('wadi-art-caption')?.remove();
  const caption = document.createElement('div');
  caption.id = 'wadi-art-caption';
  caption.style.cssText = 'visibility:visible;position:fixed;z-index:99;left:18px;top:18px;padding:9px 12px;background:#151817;color:#eee7d9;font:500 16px system-ui;border-radius:4px';
  document.body.append(caption);

  // A legal one-squad roster and a staged opposing pickup let the art be seen together.
  const game = new Game({ scenario: 'fob-wadi', seed: 41, marineForce: { rifle: 1 } });
  const squad = game.units.find(u => u.kind === 'rifle');
  const pickup = game.spawn(game.attacker, 'T0', 'technical', 604, 499, Math.PI);
  game.t = 270;
  game.placeUnit(squad, 569, 504, 0);
  game.startBattle();
  game.setFireMode(squad.side, squad.id, 'hold');
  pickup.cdMain = pickup.cdCoax = 999;
  app.gfx.setGame(game, 41);
  app.gfx.setSky('dawn');
  const order = (side, id, command) => {
    const result = game.order(side, id, command);
    if (!result.ok) throw new Error(result.why);
  };
  order(squad.side, squad.id, { type: 'move', x: 585, y: 503 });
  order(pickup.side, pickup.id, { type: 'move', x: 580, y: 499 });
  let prior = 0;
  const stances = new Set();
  window.drawWadiArtFrame = async (elapsed, zoom, viewName) => {
    while (game.tickN < Math.floor(elapsed / RULES.dt + 1e-6)) {
      if (game.tickN === 44) order(squad.side, squad.id, { type: 'hold' });
      if (game.tickN === 68) {
        game.wadiPower.warningAt = game.t - game.wadiPower.rules.flickerTime - 0.1;
        game.wadiPower.outageAt = game.t;
        order(game.defender, null, { type: 'illumination', x: 590, y: 506 });
      }
      if (game.tickN === 99) order(squad.side, squad.id, { type: 'sneak', x: 584, y: 506 });
      if (game.tickN === 148) order(pickup.side, pickup.id, { type: 'move', x: 570, y: 497 });
      game.step(RULES.dt);
      for (const event of game.events.splice(0)) app.gfx.event(event);
    }
    for (const man of squad.men) stances.add(man.stance);
    const flare = game.flares.some(f => f.start <= game.t && game.t < f.until);
    const light = flare ? 'Flare' : wadiPowerPhase(game.wadiPower, game.t) === 'off' ? 'Blackout' : 'Floodlight';
    caption.textContent = `${viewName} · ${light}`;
    const phase = elapsed / RULES.dt - Math.floor(elapsed / RULES.dt);
    app.gfx.frame({ cam: { x: 585, y: 501, zoom }, side: game.defender, dt: elapsed - prior,
      time: elapsed, k: game.tickN === 0 ? 1 : phase, reveal: true, fixedCamera: true });
    prior = elapsed;
    await app.gfx.r.device.queue.onSubmittedWorkDone();
    return { light, stances: [...stances].sort(), squadX: squad.x, pickupX: pickup.x, pickupHP: pickup.hp };
  };
  if (!app.gfx.r.materials.includes('wadi_gate_grit')) throw new Error('East Gate material did not load');
  return game.units.length;
}

const page = await launch({ base, autoServe: false, width: 1024, height: 576, gpu: 'hardware',
  rafCheck: false, quiet: true, print: console.log, args: ['--enable-unsafe-webgpu'] });
const video = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps),
  '-c:v', 'png', '-i', 'pipe:0', '-c:v', 'libx264', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', resolve(output)],
{ stdio: ['pipe', 'inherit', 'inherit'] });
const finished = new Promise((ok, fail) => {
  video.on('error', fail);
  video.on('close', code => code === 0 ? ok() : fail(new Error(`ffmpeg exited ${code}`)));
});
finished.catch(() => {});
try {
  await page.goto(new URL('/?scenario=fob-wadi&seed=41', base).href);
  await page.waitFor('window.__ready || document.querySelector("#fatal:not(.hidden) #fatal-msg")?.textContent', { timeout: 20000 });
  const ready = await page.eval('({ ready: window.__ready, fatal: document.querySelector("#fatal:not(.hidden) #fatal-msg")?.textContent, errors: window.nextCombat?.gfx?.r.shaderErrors })');
  if (!ready.ready || ready.errors?.length) throw new Error(`WebGPU startup failed: ${JSON.stringify(ready)}`);
  for (const [zoom, label] of [[6, 'Tactical view'], [21, 'Close view']]) {
    const units = await page.eval(`(${stage})()`);
    if (units !== 2) throw new Error(`Expected two staged units, found ${units}`);
    const lighting = new Set();
    let data;
    for (let frame = 0; frame < seconds * fps; frame++) {
      data = await page.eval(`window.drawWadiArtFrame(${frame / fps}, ${zoom}, ${JSON.stringify(label)})`);
      lighting.add(data.light);
      const image = await page.shot();
      await new Promise((ok, fail) => video.stdin.write(image, error => error ? fail(error) : ok()));
    }
    if (lighting.size !== 3 || data.stances.length !== 3 || data.pickupHP <= 0) throw new Error(`Incomplete replay: ${JSON.stringify(data)}`);
    console.log(label, [...lighting].join(' / '), JSON.stringify(data));
  }
  if (page.errors.length) throw new Error(page.errors.join('\n'));
  video.stdin.end();
  await finished;
  console.log(resolve(output));
} finally {
  video.stdin.end();
  await page.close();
}
