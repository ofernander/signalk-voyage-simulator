/**
 * VoyageSimulator tests — start/stop/reset controls, restarts, live settings and physics.
 *
 * Drives update() by hand instead of waiting on the timer, and stops the loop
 * a phase change starts. Each test gets its own throwaway data directory and a
 * real Settings store in it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Settings = require('../plugin/lib/settings');
const VoyageSimulator = require('../plugin/lib/simulator');

const START = { latitude: 37.8, longitude: -122.4 };
const DESTINATION = { latitude: 38.0, longitude: -122.0 };

const rad = (d) => d * Math.PI / 180;
const deg = (r) => r * 180 / Math.PI;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) < tol;

function fakeApp(dataDir) {
  const calls = { status: [], error: [], deltas: [], providers: [] };
  return {
    calls,
    debug: () => {},
    error: (msg) => calls.error.push(msg),
    setPluginStatus: (msg) => calls.status.push(msg),
    handleMessage: (id, delta) => { calls.providers.push(id); calls.deltas.push(delta); },
    getDataDirPath: () => dataDir
  };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * A simulator on a fresh or existing data dir, with settings overrides
 * applied. Its loop timer is stopped after every call so tests stay in control.
 * The simulation is on (the default) unless a test turns it off.
 */
function makeSim(dir, overrides = {}, { polarFile } = {}) {
  const app = fakeApp(dir);
  const settings = new Settings(app);
  settings.load();
  const r = settings.update(overrides);
  assert.ok(r.ok, JSON.stringify(r.errors));
  const sim = new VoyageSimulator(app, { providerId: 'signalk-voyage-simulator', settings, polarFile });
  const origStart = sim.startLoop.bind(sim);
  sim.startLoop = () => { origStart(); sim.stopLoop(); };
  return { app, settings, sim };
}

/** Tick until arrived or the limit. Returns the tick count. */
function sail(sim, limit) {
  let ticks = 0;
  while (sim.phase === 'sailing' && ticks < limit) { sim.update(); ticks++; }
  return ticks;
}

// --- controls: start, stop, reset ----------------------------------------------

/** The last delta's values as { path: value }. */
function lastValues(app) {
  const delta = app.calls.deltas.at(-1);
  return Object.fromEntries(delta.updates[0].values.map((v) => [v.path, v.value]));
}

test('with the simulation off, a fresh plugin start is idle and publishes nothing', (t) => {
  const { app, sim } = makeSim(tempDir(t), { simulating: false });
  sim.start();
  sim.update();
  assert.equal(sim.phase, 'idle');
  assert.equal(sim.getState().voyage, null);
  assert.equal(sim.getState().simulating, false);
  assert.equal(app.calls.deltas.length, 0);
  assert.equal(app.calls.status.at(-1), 'Not simulating');
  sim.stop();
});

test('autoStart sails a new voyage on plugin start', (t) => {
  const { sim } = makeSim(tempDir(t), { autoStart: true });
  sim.start();
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(sim.getState().voyage.position, START);
  sim.stop();
});

test('start sails the boat placed at plugin start along the settings route', (t) => {
  const { sim } = makeSim(tempDir(t));
  sim.start();
  assert.deepEqual(sim.startVoyage(), { ok: true });
  sim.update();
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(sim.getState().voyage.destination, DESTINATION);
  assert.notDeepEqual(sim.getState().voyage.position, START);
  sim.stop();
});

test('stop holds the boat, publishes zero speed at once and at rest, and start carries on from there', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 3);
  const elapsed = sim.getState().voyage.elapsed;

  assert.deepEqual(sim.stopVoyage(), { ok: true });
  const stoppedAt = { ...sim.getState().voyage.position };
  const values = lastValues(app);
  assert.equal(values['navigation.speedOverGround'], 0);
  assert.equal(values['navigation.speedThroughWater'], 0);
  assert.deepEqual(values['navigation.position'], stoppedAt);
  const published = app.calls.deltas.length;

  sim.update();
  assert.equal(app.calls.deltas.length, published + 1, 'published at rest');
  assert.deepEqual(lastValues(app)['navigation.position'], stoppedAt);
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
  assert.equal(sim.getState().voyage.timeToGo, null);

  assert.deepEqual(sim.startVoyage(), { ok: true });
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(sim.getState().voyage.position, stoppedAt);
  assert.equal(sim.getState().voyage.elapsed, elapsed);
  sim.stop();
});

test('start and stop refuse the wrong phase', (t) => {
  const { sim } = makeSim(tempDir(t));
  sim.start();
  assert.deepEqual(sim.stopVoyage(), { ok: false, error: 'not_sailing' });
  sim.startVoyage();
  assert.deepEqual(sim.startVoyage(), { ok: false, error: 'already_sailing' });
  sim.stop();
});

test('reset puts the boat at the settings start position, stopped, and never sails on its own', (t) => {
  const { app, sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 5);
  settings.update({ startPosition: '37.5, -122.5', endPosition: '40, -70' });

  assert.deepEqual(sim.resetVoyage(), { ok: true });
  const { voyage } = sim.getState();
  assert.equal(sim.phase, 'stopped');
  assert.equal(sim.intervalHandle, null);
  assert.deepEqual(voyage.position, { latitude: 37.5, longitude: -122.5 });
  assert.deepEqual(voyage.destination, { latitude: 40, longitude: -70 });
  assert.equal(voyage.elapsed, 0);
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
  assert.equal(app.calls.status.at(-1), 'Simulating, boat stopped');

  const published = app.calls.deltas.length;
  sim.update();
  assert.equal(app.calls.deltas.length, published + 1, 'published at rest after reset');
  assert.deepEqual(lastValues(app)['navigation.position'], { latitude: 37.5, longitude: -122.5 });

  sim.startVoyage();
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(sim.getState().voyage.position, { latitude: 37.5, longitude: -122.5 });
  sim.stop();
});

test('reset works with no voyage and after arriving', (t) => {
  const route = { startPosition: '37.8, -122.4', endPosition: '37.8001, -122.4' };
  const { sim } = makeSim(tempDir(t), route);
  sim.start();
  sim.resetVoyage();
  assert.equal(sim.phase, 'stopped');
  sim.startVoyage();
  sim.update();
  assert.equal(sim.phase, 'arrived');
  sim.resetVoyage();
  assert.equal(sim.phase, 'stopped');
  assert.deepEqual(sim.getState().voyage.position, START);
  sim.stop();
});

test('arriving publishes zero speed at the destination', (t) => {
  const route = { startPosition: '37.8, -122.4', endPosition: '37.8001, -122.4' };
  const { app, sim } = makeSim(tempDir(t), route);
  sim.start();
  sim.startVoyage();
  sim.update();
  assert.equal(sim.phase, 'arrived');
  const values = lastValues(app);
  assert.equal(values['navigation.speedOverGround'], 0);
  assert.deepEqual(values['navigation.position'], { latitude: 37.8001, longitude: -122.4 });
  sim.stop();
});

test('changing the route in settings does not move the voyage under way; reset applies it', (t) => {
  const { sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  settings.update({ endPosition: '38.5, -122.0' });
  assert.deepEqual(sim.getState().voyage.destination, DESTINATION);
  sim.stopVoyage();
  sim.startVoyage();
  assert.deepEqual(sim.getState().voyage.destination, DESTINATION, 'start carries on the same voyage');
  sim.resetVoyage();
  assert.deepEqual(sim.getState().voyage.destination, { latitude: 38.5, longitude: -122.0 });
  sim.stop();
});

// --- the simulation switch -------------------------------------------------------

/** Tick n times and return the deltas published by those ticks. */
function tick(sim, app, n) {
  const before = app.calls.deltas.length;
  for (let i = 0; i < n; i++) sim.update();
  return app.calls.deltas.slice(before);
}

test('a fresh plugin start puts the boat at the start position and publishes it at rest every tick', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  sim.start();
  assert.equal(sim.getState().simulating, true);
  assert.equal(sim.phase, 'stopped');
  assert.deepEqual(sim.getState().voyage.position, START);
  assert.equal(sim.getState().voyage.elapsed, 0);
  assert.equal(app.calls.status.at(-1), 'Simulating, boat stopped');

  const deltas = tick(sim, app, 3);
  assert.equal(deltas.length, 3);
  for (const delta of deltas) {
    const values = Object.fromEntries(delta.updates[0].values.map((v) => [v.path, v.value]));
    assert.deepEqual(values['navigation.position'], START);
    assert.equal(values['navigation.speedOverGround'], 0);
    assert.equal(values['navigation.speedThroughWater'], 0);
  }
  assert.equal(sim.getState().voyage.elapsed, 0, 'the voyage clock does not run at rest');
  sim.stop();
});

test('at rest the weather keeps changing', (t) => {
  const { sim } = makeSim(tempDir(t), { windSpeedMin: 2, windSpeedMax: 10, timeAcceleration: 50 });
  sim.start();
  const before = sim.getState().wind.speedTrue;
  sim.update();
  assert.notEqual(sim.getState().wind.speedTrue, before);
  sim.stop();
});

test('an arrived boat keeps publishing at the destination', (t) => {
  const route = { startPosition: '37.8, -122.4', endPosition: '37.8001, -122.4' };
  const { app, sim } = makeSim(tempDir(t), route);
  sim.start();
  sim.startVoyage();
  sim.update();
  assert.equal(sim.phase, 'arrived');
  assert.equal(tick(sim, app, 2).length, 2);
  assert.deepEqual(lastValues(app)['navigation.position'], { latitude: 37.8001, longitude: -122.4 });
  sim.stop();
});

test('stopping the simulation stops a sailing boat with one zero-speed delta, then publishes nothing', (t) => {
  const { app, sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 3);
  const position = { ...sim.getState().voyage.position };

  assert.deepEqual(sim.stopSimulation(), { ok: true });
  assert.equal(settings.get().simulating, false, 'saved, so a restart stays off');
  assert.equal(sim.phase, 'stopped');
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
  assert.deepEqual(lastValues(app)['navigation.position'], position);
  assert.equal(sim.loopWanted(), false);
  assert.equal(tick(sim, app, 2).length, 0);
  assert.equal(app.calls.status.at(-1), 'Not simulating');
  assert.equal(sim.getState().simulating, false);
  sim.stop();
});

test('starting the simulation publishes the boat where it was, or places one if there is none', (t) => {
  const { app, sim } = makeSim(tempDir(t), { simulating: false });
  sim.start();
  assert.equal(sim.phase, 'idle');

  assert.deepEqual(sim.startSimulation(), { ok: true });
  assert.equal(sim.phase, 'stopped');
  assert.deepEqual(lastValues(app)['navigation.position'], START);
  assert.equal(app.calls.status.at(-1), 'Simulating, boat stopped');

  sim.startVoyage();
  sail(sim, 3);
  const position = { ...sim.getState().voyage.position };
  sim.stopSimulation();
  const published = app.calls.deltas.length;
  sim.startSimulation();
  assert.equal(sim.phase, 'stopped', 'the boat does not sail on by itself');
  assert.equal(app.calls.deltas.length, published + 1, 'published at once');
  assert.deepEqual(lastValues(app)['navigation.position'], position);
  assert.equal(tick(sim, app, 2).length, 2);
  sim.stop();
});

test('the simulation controls refuse the state it is already in', (t) => {
  const { sim } = makeSim(tempDir(t));
  sim.start();
  assert.deepEqual(sim.startSimulation(), { ok: false, error: 'already_simulating' });
  sim.stopSimulation();
  assert.deepEqual(sim.stopSimulation(), { ok: false, error: 'not_simulating' });
  sim.stop();
});

test('the boat controls are refused while the simulation is off', (t) => {
  const { app, sim } = makeSim(tempDir(t), { simulating: false });
  sim.start();
  for (const control of ['startVoyage', 'stopVoyage', 'resetVoyage']) {
    assert.deepEqual(sim[control](), { ok: false, error: 'not_simulating' }, control);
  }
  assert.equal(sim.phase, 'idle');
  assert.equal(app.calls.deltas.length, 0);
  sim.stop();
});

test('autoStart only sails while the simulation is on', (t) => {
  const { app, sim } = makeSim(tempDir(t), { autoStart: true, simulating: false });
  sim.start();
  assert.equal(sim.phase, 'idle');
  assert.equal(app.calls.deltas.length, 0);
  sim.stop();
});

test('with the simulation off, a voyage that was sailing comes back stopped and silent, even with autoStart', (t) => {
  const dir = tempDir(t);
  const before = sailThenStop(dir);

  const { app, sim } = makeSim(dir, { autoStart: true, simulating: false });
  sim.start();
  assert.equal(sim.phase, 'stopped');
  assert.deepEqual(sim.getState().voyage.position, before.position);
  assert.equal(app.calls.deltas.length, 0);
  assert.equal(tick(sim, app, 2).length, 0);
  sim.stop();
});

// --- plugin restarts -------------------------------------------------------------

/** Sail a voyage a few ticks in dir and stop the plugin mid-voyage. */
function sailThenStop(dir) {
  const first = makeSim(dir).sim;
  first.start();
  first.startVoyage();
  sail(first, 5);
  const { position, elapsed } = first.getState().voyage;
  first.stop();
  return { position: { ...position }, elapsed };
}

test('stopping the plugin mid-voyage publishes zero speed', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 2);
  sim.stop();
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
});

test('without autoStart, a voyage that was sailing comes back stopped', (t) => {
  const dir = tempDir(t);
  const before = sailThenStop(dir);

  const { app, sim } = makeSim(dir);
  sim.start();
  assert.equal(sim.phase, 'stopped');
  assert.equal(sim.intervalHandle, null);
  assert.deepEqual(sim.getState().voyage.position, before.position);
  assert.equal(sim.getState().voyage.elapsed, before.elapsed);
  assert.equal(app.calls.status.at(-1), 'Simulating, boat stopped');
  assert.equal(app.calls.deltas.length, 1, 'one zero-speed delta at the restored position');
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
  sim.update();
  assert.equal(app.calls.deltas.length, 2, 'then published at rest');
  assert.deepEqual(lastValues(app)['navigation.position'], before.position);
  sim.stop();

  // Saved as stopped, so a second restart does not sail it either
  const again = makeSim(dir).sim;
  again.start();
  assert.equal(again.phase, 'stopped');
  again.stop();
});

test('with autoStart, a voyage that was sailing carries on where it was', (t) => {
  const dir = tempDir(t);
  const before = sailThenStop(dir);

  const { app, sim } = makeSim(dir, { autoStart: true });
  sim.start();
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(sim.getState().voyage.position, before.position);
  assert.equal(sim.getState().voyage.elapsed, before.elapsed);
  assert.equal(app.calls.status.at(-1), 'Simulating, boat sailing');
  sim.stop();
});

test('a voyage the user stopped stays stopped across a restart, even with autoStart', (t) => {
  const dir = tempDir(t);
  const first = makeSim(dir).sim;
  first.start();
  first.startVoyage();
  sail(first, 2);
  first.stopVoyage();
  first.stop();

  const { sim } = makeSim(dir, { autoStart: true });
  sim.start();
  assert.equal(sim.phase, 'stopped');
  sim.stop();
});

test('a voyage saved as paused by an earlier build is restored stopped', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'voyage-simulator-state.json'), JSON.stringify({
    phase: 'paused', start: START, destination: DESTINATION, position: START, heading: 0, elapsed: 30
  }));
  const { sim } = makeSim(dir);
  sim.start();
  assert.equal(sim.phase, 'stopped');
  assert.equal(sim.getState().voyage.elapsed, 30);
  sim.stop();
});

test('an arrived voyage stays arrived; autoStart begins a new one', (t) => {
  const dir = tempDir(t);
  // Destination ~11 m from start: the first tick arrives.
  const route = { startPosition: '37.8, -122.4', endPosition: '37.8001, -122.4' };
  const first = makeSim(dir, route).sim;
  first.start();
  first.startVoyage();
  first.update();
  assert.equal(first.phase, 'arrived');
  first.stop();

  const again = makeSim(dir, route);
  again.sim.start();
  assert.equal(again.sim.phase, 'arrived');
  assert.equal(again.app.calls.status.at(-1), 'Simulating, boat arrived');
  again.sim.stop();

  const auto = makeSim(dir, { ...route, autoStart: true });
  auto.sim.start();
  assert.equal(auto.sim.phase, 'sailing');
  auto.sim.stop();
});

test('a state file from an older version is ignored', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'voyage-simulator-state.json'), JSON.stringify({
    start: START, destination: DESTINATION, position: START, heading: 0, voyageComplete: false
  }));
  const { sim } = makeSim(dir, { simulating: false });
  sim.start();
  assert.equal(sim.phase, 'idle');
  sim.stop();
});

// --- live settings ---------------------------------------------------------------

test('time acceleration changes apply on the next tick', (t) => {
  const { sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sim.update();
  assert.equal(sim.getState().voyage.elapsed, 1);
  settings.update({ timeAcceleration: 10 });
  sim.update();
  assert.equal(sim.getState().voyage.elapsed, 11);
  sim.stop();
});

test('current changes apply on the next tick', (t) => {
  const { sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  settings.update({ currentSpeed: 2, currentDirection: 90 });
  sim.update();
  assert.deepEqual(sim.getState().current, { drift: 2, setTrue: rad(90) });
  sim.stop();
});

test('unreadable polar file logs an error and uses built-in polars', (t) => {
  const { app, sim } = makeSim(tempDir(t), {}, { polarFile: '/does/not/exist.pol' });
  sim.start();
  sim.startVoyage();
  sim.update();
  assert.notDeepEqual(sim.getState().voyage.position, START, 'sails on built-in polars');
  sim.stop();
  assert.match(app.calls.error[0], /Failed to load polar file/);
});

// --- physics -------------------------------------------------------------------

function physics(t) {
  return makeSim(tempDir(t)).sim;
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
  const { sim } = makeSim(tempDir(t), {
    startPosition: '37.8, -122.4',
    endPosition: '37.9, -122.4',
    timeAcceleration: 10,
    windDirection: 0,
    windVariation: 0,
    currentSpeed: 0
  });
  sim.start();
  sim.startVoyage();
  let ticks = 0;
  let tacks = 0;
  let tack = null;
  while (sim.phase === 'sailing' && ticks < 5000) {
    sim.update();
    ticks++;
    if (tack && sim.state.tack && sim.state.tack !== tack) tacks++;
    tack = sim.state.tack || tack;
  }
  sim.stop();
  assert.ok(tacks > 0 && tacks < 20, `${tacks} tacks in ${ticks} ticks`);
});

test('high time acceleration still arrives instead of circling the destination', (t) => {
  const { sim } = makeSim(tempDir(t), { timeAcceleration: 1000, windDirection: 180 });
  sim.start();
  sim.startVoyage();
  const ticks = sail(sim, 500);
  assert.equal(sim.phase, 'arrived', `not arrived after ${ticks} ticks`);
  assert.deepEqual(sim.getState().voyage.position, DESTINATION);
  sim.stop();
});

test('deltas use spec paths for true heading and current', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sim.update();
  sim.stop();
  const values = Object.fromEntries(app.calls.deltas[0].updates[0].values.map((v) => [v.path, v.value]));
  assert.ok(Number.isFinite(values['navigation.headingTrue']));
  assert.equal(values['navigation.headingMagnetic'], undefined);
  assert.deepEqual(Object.keys(values['environment.current']).sort(), ['drift', 'setTrue']);
  assert.ok(!Object.keys(values).some((p) => p.startsWith('navigation.destination')));
});

test('deltas carry no source object, so SignalK names the source by the plugin id without .XX', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sim.update();
  sim.stop();
  assert.ok(app.calls.providers.length > 0);
  assert.ok(app.calls.providers.every((id) => id === 'signalk-voyage-simulator'));
  assert.ok(app.calls.deltas.every((d) => d.updates[0].source === undefined));
});

// --- Course API destination ------------------------------------------------------

/** makeSim with app.setDestination recording its calls (or failing). */
function withCourseApi(dir, overrides = {}, { fail = false } = {}) {
  const made = makeSim(dir, overrides);
  made.destinations = [];
  made.app.setDestination = async (dest) => {
    made.destinations.push(dest);
    if (fail) throw new Error('course rejected');
  };
  return made;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('placing the boat sets its destination in the Course API with the arrival radius', async (t) => {
  const { sim, destinations } = withCourseApi(tempDir(t));
  sim.start();
  assert.deepEqual(destinations, [{ position: DESTINATION, arrivalCircle: 100 }]);
  sim.stop();
});

test('restoring a stopped voyage sets the destination again; arrived does not', async (t) => {
  const dir = tempDir(t);
  const first = makeSim(dir).sim;
  first.start();
  first.startVoyage();
  first.stopVoyage();
  first.stop();

  const stopped = withCourseApi(dir);
  stopped.sim.start();
  assert.equal(stopped.destinations.length, 1);
  stopped.sim.stop();

  const route = { startPosition: '37.8, -122.4', endPosition: '37.8001, -122.4' };
  const arrivedDir = tempDir(t);
  const arriving = makeSim(arrivedDir, route).sim;
  arriving.start();
  arriving.startVoyage();
  arriving.update();
  arriving.stop();

  const arrived = withCourseApi(arrivedDir, route);
  arrived.sim.start();
  assert.equal(arrived.sim.phase, 'arrived');
  assert.equal(arrived.destinations.length, 0);
  arrived.sim.stop();
});

test('reset sets the destination in the Course API again', (t) => {
  const { sim, destinations } = withCourseApi(tempDir(t));
  sim.start();
  sim.startVoyage();
  sim.resetVoyage();
  assert.equal(destinations.length, 2);
  sim.stop();
});

test('setCourse off leaves the Course API alone', (t) => {
  const { sim, destinations } = withCourseApi(tempDir(t), { setCourse: false });
  sim.start();
  sim.startVoyage();
  assert.deepEqual(destinations, []);
  sim.stop();
});

test('servers without a Course API for plugins still sail', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  assert.equal(app.setDestination, undefined);
  sim.start();
  sim.startVoyage();
  sim.update();
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(app.calls.error, []);
  sim.stop();
});

test('a rejected destination is logged and the voyage carries on', async (t) => {
  const { app, sim } = withCourseApi(tempDir(t), {}, { fail: true });
  sim.start();
  sim.startVoyage();
  await settle();
  assert.match(app.calls.error[0], /Failed to set the course destination: course rejected/);
  sim.update();
  assert.equal(sim.phase, 'sailing');
  sim.stop();
});
