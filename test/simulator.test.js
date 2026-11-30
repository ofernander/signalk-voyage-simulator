/**
 * VoyageSimulator start, resume and option-default tests.
 *
 * Drives update() by hand instead of waiting on the timer. Each test gets its
 * own throwaway data directory.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const VoyageSimulator = require('../plugin/lib/simulator');

const ROUTE = { startPosition: '37.8, -122.4', endPosition: '38.0, -122.0' };

function fakeApp(dataDir) {
  const calls = { status: [], error: [], deltas: [] };
  return {
    calls,
    debug: () => {},
    error: (msg) => calls.error.push(msg),
    setPluginStatus: (msg) => calls.status.push(msg),
    handleMessage: (id, delta) => calls.deltas.push(delta),
    getDataDirPath: () => dataDir
  };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Start, advance n ticks, stop. Returns the position reached. */
function run(app, options, ticks) {
  const sim = new VoyageSimulator(app, options);
  sim.start();
  for (let i = 0; i < ticks; i++) sim.update();
  const position = { ...sim.state.position };
  sim.stop();
  return position;
}

test('invalid start position throws instead of sailing from 0,0', (t) => {
  const sim = new VoyageSimulator(fakeApp(tempDir(t)), { ...ROUTE, startPosition: 'nowhere' });
  assert.throws(() => sim.start(), /Start position/);
  assert.equal(sim.intervalHandle, null);
});

test('missing route and timing options fall back to defaults', (t) => {
  const app = fakeApp(tempDir(t));
  const sim = new VoyageSimulator(app, ROUTE);
  sim.start();
  sim.update();
  sim.stop();
  assert.equal(app.calls.deltas.length, 1);
  const pos = app.calls.deltas[0].updates[0].values[0].value;
  assert.ok(Number.isFinite(pos.latitude) && Number.isFinite(pos.longitude));
});

test('restart on the same route resumes from the saved position', (t) => {
  const dir = tempDir(t);
  const reached = run(fakeApp(dir), ROUTE, 5);

  const app = fakeApp(dir);
  const sim = new VoyageSimulator(app, ROUTE);
  sim.start();
  assert.deepEqual(sim.state.position, reached);
  assert.equal(app.calls.status.at(-1), 'Resumed simulated voyage');
  sim.stop();
});

test('changing the destination starts a new voyage', (t) => {
  const dir = tempDir(t);
  run(fakeApp(dir), ROUTE, 5);

  const sim = new VoyageSimulator(fakeApp(dir), { ...ROUTE, endPosition: '38.5, -122.0' });
  sim.start();
  assert.deepEqual(sim.state.position, { latitude: 37.8, longitude: -122.4 });
  sim.stop();
});

test('resetOnStart starts a new voyage on the same route', (t) => {
  const dir = tempDir(t);
  run(fakeApp(dir), ROUTE, 5);

  const sim = new VoyageSimulator(fakeApp(dir), { ...ROUTE, resetOnStart: true });
  sim.start();
  assert.deepEqual(sim.state.position, { latitude: 37.8, longitude: -122.4 });
  sim.stop();
});

test('a completed voyage stays complete without running the loop', (t) => {
  const dir = tempDir(t);
  // Destination ~11 m from start: first tick arrives.
  const route = { startPosition: '37.8, -122.4', endPosition: '37.8001, -122.4' };
  const first = fakeApp(dir);
  const sim = new VoyageSimulator(first, route);
  sim.start();
  sim.update();
  assert.equal(sim.state.voyageComplete, true);
  sim.stop();

  const app = fakeApp(dir);
  const again = new VoyageSimulator(app, route);
  again.start();
  assert.equal(again.intervalHandle, null);
  assert.equal(app.calls.status.at(-1), 'Voyage complete');
  again.stop();
});

test('unreadable polar file logs an error and uses built-in polars', (t) => {
  const app = fakeApp(tempDir(t));
  const sim = new VoyageSimulator(app, { ...ROUTE, boatCharacteristics: { polarFile: '/does/not/exist.pol' } });
  sim.start();
  sim.update();
  sim.stop();
  assert.match(app.calls.error[0], /Failed to load polar file/);
  assert.ok(app.calls.deltas.length === 1);
});

// --- physics -----------------------------------------------------------------

const rad = (d) => d * Math.PI / 180;
const deg = (r) => r * 180 / Math.PI;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) < tol;

function physics(t) {
  return new VoyageSimulator(fakeApp(tempDir(t)), ROUTE);
}

test('leeway pushes the boat away from the wind', (t) => {
  const sim = physics(t);
  assert.ok(sim.calculateLeeway(rad(40)) < 0, 'wind on starboard should slip to port');
  assert.ok(sim.calculateLeeway(rad(-40)) > 0, 'wind on port should slip to starboard');
});

test('current adds to the boat velocity as a vector', (t) => {
  const sim = physics(t);
  const still = { currentSpeed: 0, currentDirection: 0 };
  assert.deepEqual(sim.groundVelocity(3, 0, still), { cog: 0, sog: 3 });

  // 3 m/s north plus 3 m/s current setting east: 45°, 3√2 m/s
  const cross = sim.groundVelocity(3, 0, { currentSpeed: 3, currentDirection: rad(90) });
  assert.ok(near(deg(cross.cog), 45));
  assert.ok(near(cross.sog, 3 * Math.SQRT2));

  // Foul current slows the boat without turning it
  const foul = sim.groundVelocity(3, 0, { currentSpeed: 1, currentDirection: rad(180) });
  assert.ok(near(foul.sog, 2) && near(foul.cog, 0));
});

test('course over ground stays within 0–360° when heading west of north', (t) => {
  const sim = physics(t);
  const { cog } = sim.groundVelocity(3, rad(-10), { currentSpeed: 0, currentDirection: 0 });
  assert.ok(near(deg(cog), 350));
});

test('a destination off the wind is steered for directly', (t) => {
  const sim = physics(t);
  assert.deepEqual(sim.calculateVMGHeading(rad(90), 0, true), { heading: rad(90), tack: null });
});

test('tack headings stay within 0–360° across north', (t) => {
  // Wind from 10°, destination due north: starboard tack at 325°
  const { heading, tack } = physics(t).calculateVMGHeading(0, rad(10), true);
  assert.ok(near(deg(heading), 325), `got ${deg(heading)}`);
  assert.equal(tack, 'starboard');
});

test('the tack pointing closer to the destination is chosen across north', (t) => {
  // Wind from 350°, destination 10°: port tack at 35° is 25° off, starboard at 305° is 65° off
  const { heading, tack } = physics(t).calculateVMGHeading(rad(10), rad(350), true);
  assert.ok(near(deg(heading), 35), `got ${deg(heading)}`);
  assert.equal(tack, 'port');
});

test('the boat holds its tack until the destination is well past the wind', (t) => {
  const sim = physics(t);
  // Wind from north; destination 5° to the right would favor port, but stay on starboard
  assert.equal(sim.calculateVMGHeading(rad(5), 0, true, 'starboard').tack, 'starboard');
  // 15° to the right: past the 10° margin, tack
  const tacked = sim.calculateVMGHeading(rad(15), 0, true, 'starboard');
  assert.equal(tacked.tack, 'port');
  assert.ok(near(deg(tacked.heading), 45));
  // And the same the other way
  assert.equal(sim.calculateVMGHeading(rad(-5), 0, true, 'port').tack, 'port');
  assert.equal(sim.calculateVMGHeading(rad(-15), 0, true, 'port').tack, 'starboard');
});

test('a dead-upwind voyage in steady wind tacks a handful of times, not every tick', (t) => {
  const sim = new VoyageSimulator(fakeApp(tempDir(t)), {
    startPosition: '37.8, -122.4',
    endPosition: '37.9, -122.4',
    timeAcceleration: 10,
    weatherConditions: { windDirection: 0, windVariation: 0, currentSpeed: 0 }
  });
  sim.start();
  let ticks = 0;
  let tacks = 0;
  let tack = null;
  while (!sim.state.voyageComplete && ticks < 5000) {
    sim.update();
    ticks++;
    if (tack && sim.state.tack && sim.state.tack !== tack) tacks++;
    tack = sim.state.tack || tack;
  }
  sim.stop();
  assert.ok(tacks > 0 && tacks < 20, `${tacks} tacks in ${ticks} ticks`);
});

test('high time acceleration still arrives instead of circling the destination', (t) => {
  const app = fakeApp(tempDir(t));
  const sim = new VoyageSimulator(app, {
    ...ROUTE, timeAcceleration: 1000, weatherConditions: { windDirection: 180 }
  });
  sim.start();
  let ticks = 0;
  while (!sim.state.voyageComplete && ticks < 500) { sim.update(); ticks++; }
  assert.ok(sim.state.voyageComplete, `not arrived after ${ticks} ticks`);
  assert.deepEqual(sim.state.position, { latitude: 38.0, longitude: -122.0 });
  sim.stop();
});

test('deltas use spec paths for true heading and current', (t) => {
  const app = fakeApp(tempDir(t));
  const sim = new VoyageSimulator(app, ROUTE);
  sim.start();
  sim.update();
  sim.stop();
  const values = Object.fromEntries(app.calls.deltas[0].updates[0].values.map((v) => [v.path, v.value]));
  assert.ok(Number.isFinite(values['navigation.headingTrue']));
  assert.equal(values['navigation.headingMagnetic'], undefined);
  assert.deepEqual(Object.keys(values['environment.current']).sort(), ['drift', 'setTrue']);
  assert.ok(!Object.keys(values).some((p) => p.startsWith('navigation.destination')));
});
