import assert from 'node:assert/strict';
import { Game } from '../src/sim/game.js';
import { RULES } from '../src/sim/data.js';
import { stepMorale } from '../src/sim/morale.js';
import { frameContact, worldProjection } from '../src/ui/camera.js';
import { contactStopReport } from '../src/ui/contact-alerts.js';

const g = new Game();
const rifle = g.unit(0, 'R1');
const tank = g.unit(0, 'T1');
const sighting = { type: 'spotted', side: 0, x: 250, y: 424, kind: 'rifle', at: 'Farm' };
g.events.push({ ...sighting, side: 1 }, { type: 'penetration', side: 1 });
assert.equal(contactStopReport(g, 0), null);
g.events.push(sighting);
assert.deepEqual(contactStopReport(g, 0), { x: 250, y: 424, text: 'Enemy infantry spotted near Farm' });

for (const man of rifle.men) man.supp = RULES.supp.pinned;
stepMorale(g, RULES.dt);
const report = contactStopReport(g, 0);
assert.equal(report.uid, rifle.uid, 'a friendly team under fire takes priority over a sighting in the same tick');
assert.match(report.text, /pinned near/);
g.events.length = 0;
stepMorale(g, RULES.dt);
assert.equal(contactStopReport(g, 0), null, 'sustained fire does not report a new onset every tick');
g.events.push({ type: 'ricochet', side: 0, x: tank.x, y: tank.y });
assert.equal(contactStopReport(g, 0).uid, tank.uid);

const cam = { x: 400, y: 700, zoom: 4 };
const target = { x: 250, y: 424 };
const unit = { x: 410, y: 950, order: { type: 'move' }, path: [[410, 950], [target.x, target.y]] };
for (const [width, height] of [[1280, 800], [390, 610]]) {
  for (const sign of [-1, 1]) {
    for (const engaged of [unit, { ...unit, path: null, order: { type: 'fire', fx: target.x, fy: target.y } }]) {
      const frame = frameContact(cam, width, height, engaged);
      assert.ok(frame.zoom < cam.zoom);
      const { X, Y } = worldProjection(frame, width, height, sign);
      for (const { x, y } of [engaged, target]) {
        assert.ok(X(x) > 0 && X(x) < width && Y(y) > 0 && Y(y) < height);
      }
    }
  }
}
assert.deepEqual(frameContact(cam, 1280, 800, { ...unit, path: null, order: { type: 'hold' } }),
  { x: unit.x, y: unit.y, zoom: cam.zoom });
console.log('Run until contact: private sighting and incoming fire reports, ongoing fire, tank hits, and destination framing passed.');
