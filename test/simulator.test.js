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

test('changing the route does not move a voyage under way; Sail after Stop starts a new voyage on it', (t) => {
  const { sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 3);
  settings.update({ startPosition: '37.5, -122.5', endPosition: '38.5, -122.0' });
  assert.deepEqual(sim.getState().voyage.destination, DESTINATION, 'the voyage under way keeps its route');

  sim.stopVoyage();
  sim.startVoyage();
  const { voyage } = sim.getState();
  assert.equal(sim.phase, 'sailing');
  assert.deepEqual(voyage.start, { latitude: 37.5, longitude: -122.5 });
  assert.deepEqual(voyage.position, { latitude: 37.5, longitude: -122.5 }, 'from the new start position');
  assert.deepEqual(voyage.destination, { latitude: 38.5, longitude: -122.0 });
  assert.equal(voyage.elapsed, 0);
  sim.stop();
});

test('Sail after Stop carries on when the route is unchanged', (t) => {
  const { sim } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 3);
  const { position, elapsed } = sim.getState().voyage;
  sim.stopVoyage();
  sim.startVoyage();
  assert.deepEqual(sim.getState().voyage.position, position);
  assert.equal(sim.getState().voyage.elapsed, elapsed);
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

test('stopping the simulation while sailing publishes zero speed once, then nothing, and keeps the boat sailing', (t) => {
  const { app, sim, settings } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 3);
  const position = { ...sim.getState().voyage.position };

  assert.deepEqual(sim.stopSimulation(), { ok: true });
  assert.equal(settings.get().simulating, false, 'saved, so a restart stays off');
  assert.equal(sim.phase, 'sailing', 'kept, so starting the simulation carries on');
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
  assert.deepEqual(lastValues(app)['navigation.position'], position);
  assert.equal(sim.loopWanted(), false);
  assert.equal(tick(sim, app, 2).length, 0);
  assert.equal(app.calls.status.at(-1), 'Not simulating');
  assert.equal(sim.getState().simulating, false);

  const published = app.calls.deltas.length;
  sim.stop();
  assert.equal(app.calls.deltas.length, published, 'a plugin stop while not simulating publishes nothing');
});

test('starting the simulation places a boat if there is none, and carries on a boat that was sailing', (t) => {
  const { app, sim } = makeSim(tempDir(t), { simulating: false });
  sim.start();
  assert.equal(sim.phase, 'idle');

  assert.deepEqual(sim.startSimulation(), { ok: true });
  assert.equal(sim.phase, 'stopped');
  assert.deepEqual(lastValues(app)['navigation.position'], START);
  assert.equal(app.calls.status.at(-1), 'Simulating, boat stopped');

  sim.startVoyage();
  sail(sim, 3);
  const { position, elapsed } = sim.getState().voyage;
  sim.stopSimulation();
  sim.startSimulation();
  assert.equal(sim.phase, 'sailing', 'carries on sailing');
  assert.equal(app.calls.status.at(-1), 'Simulating, boat sailing');
  sim.update();
  const voyage = sim.getState().voyage;
  assert.ok(voyage.elapsed > elapsed, 'from where it left off');
  assert.notDeepEqual(voyage.position, position, 'and moves on');
  assert.ok(voyage.sog > 0);
  sim.stop();
});

test('starting the simulation publishes a stopped boat where it is, and it stays stopped', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  sim.start();
  sim.startVoyage();
  sail(sim, 3);
  sim.stopVoyage();
  const position = { ...sim.getState().voyage.position };
  sim.stopSimulation();
  const published = app.calls.deltas.length;
  sim.startSimulation();
  assert.equal(sim.phase, 'stopped');
  assert.equal(app.calls.deltas.length, published + 1, 'published at once');
  assert.deepEqual(lastValues(app)['navigation.position'], position);
  assert.equal(lastValues(app)['navigation.speedOverGround'], 0);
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

// --- real weather from SignalK ---------------------------------------------------

/** Give app a getSelfPath that holds a weather plugin's values (and nothing of ours). */
function withSensor(app, data) {
  app.getSelfPath = (p) => data[p];
}

/** The paths published on the last delta. */
function lastPaths(app) {
  return app.calls.deltas.at(-1).updates[0].values.map((v) => v.path);
}

test('with useRealWeather on the boat sails in the real wind and publishes only its own wind instruments', (t) => {
  const { app, sim } = makeSim(tempDir(t), { useRealWeather: true });
  const at = new Date().toISOString();
  withSensor(app, {
    'environment.wind.speedOverGround': { value: 9, $source: 'open-meteo', timestamp: at },
    'environment.wind.directionTrue': { value: 0, $source: 'open-meteo', timestamp: at }
  });
  sim.start();
  sim.update();

  const state = sim.getState();
  assert.equal(state.wind.speedTrue, 9);
  assert.ok(near(state.wind.directionTrue, 0));
  assert.deepEqual(state.weatherFeed, {
    enabled: true, observedAt: at, sources: { windSpeed: 'open-meteo', windDirection: 'open-meteo', current: null, waves: null }
  });
  assert.equal(state.current, null, 'no real current, so none');
  assert.equal(state.waveHeight, null, 'no real waves, so none');
  sim.update();
  const environment = lastPaths(app).filter((p) => p.startsWith('environment.')).sort();
  assert.deepEqual(environment, [
    'environment.wind.angleApparent', 'environment.wind.angleTrueWater',
    'environment.wind.speedApparent', 'environment.wind.speedTrue'
  ], 'boat wind instruments only: direction, current and waves are left to the weather plugin');
  const values = lastValues(app);
  const twa = sim.getState().wind.angleTrue;
  assert.equal(values['environment.wind.speedTrue'], 9);
  assert.ok(near(values['environment.wind.angleTrueWater'], twa));
  assert.ok(near(values['environment.wind.speedApparent'], sim.getState().wind.speedApparent));
  assert.ok(near(values['environment.wind.angleApparent'], sim.getState().wind.angleApparent));

  // Sailing in the real northerly stays outside the no-go zone, and the
  // apparent wind includes the boat's own speed
  sim.startVoyage();
  sim.update();
  assert.ok(Math.abs(deg(sim.getState().wind.angleTrue)) >= 44);
  assert.ok(sim.getState().voyage.stw > 0);
  assert.ok(lastValues(app)['environment.wind.speedApparent'] > 9, 'sailing toward the wind raises the apparent wind');
  sim.stop();
});

test('with useRealWeather on and no real wind, the boat waits at zero speed', (t) => {
  const { app, sim } = makeSim(tempDir(t), { useRealWeather: true });
  withSensor(app, {
    // Speed without a direction is not enough to sail on
    'environment.wind.speedOverGround': { value: 9, $source: 'open-meteo', timestamp: new Date().toISOString() },
    'environment.current': { value: { drift: 0.5, setTrue: 0 }, $source: 'open-meteo-marine', timestamp: new Date().toISOString() }
  });
  sim.start();
  sim.startVoyage();
  sim.update();
  sim.update();

  const state = sim.getState();
  assert.equal(state.phase, 'sailing');
  assert.equal(state.wind, null);
  assert.equal(state.voyage.sog, 0);
  assert.equal(state.voyage.stw, 0);
  assert.deepEqual(state.voyage.position, START, 'the boat has not moved');
  assert.deepEqual(state.weatherFeed.sources, { windSpeed: null, windDirection: null, current: 'open-meteo-marine', waves: null });
  assert.ok(!lastPaths(app).some((p) => p.startsWith('environment.')), 'no weather published');
  sim.stop();
});

test('with useRealWeather on and nothing real in SignalK, nothing built-in is used or published', (t) => {
  const { app, sim } = makeSim(tempDir(t), { useRealWeather: true });
  withSensor(app, {});
  sim.start();
  sim.update();
  const state = sim.getState();
  assert.deepEqual(state.weatherFeed, {
    enabled: true, observedAt: null, sources: { windSpeed: null, windDirection: null, current: null, waves: null }
  });
  assert.equal(state.wind, null);
  assert.equal(state.current, null);
  assert.equal(state.waveHeight, null);
  assert.ok(!lastPaths(app).some((p) => p.startsWith('environment.')), 'no environment paths published');
  sim.stop();
});

test('switching to real weather stops the simulator publishing weather', (t) => {
  const { app, sim, settings } = makeSim(tempDir(t));
  withSensor(app, {});
  sim.start();
  sim.update();
  assert.ok(lastPaths(app).includes('environment.wind.speedTrue'), 'built-in weather published');

  settings.update({ useRealWeather: true });
  sim.update();
  assert.ok(!lastPaths(app).some((p) => p.startsWith('environment.')));
  sim.stop();
});

test('with useRealWeather off (the default) SignalK is not read for weather', (t) => {
  const { app, sim } = makeSim(tempDir(t));
  const read = [];
  app.getSelfPath = (p) => { read.push(p); };
  sim.start();
  sim.update();
  assert.deepEqual(read, []);
  assert.equal(sim.getState().weatherFeed.enabled, false);
  sim.stop();
});

// --- GPS data ---------------------------------------------------------------------

test('every delta carries GPS date, time and fix data on the system clock, in both weather modes', (t) => {
  for (const useRealWeather of [false, true]) {
    const { app, sim } = makeSim(tempDir(t), { useRealWeather });
    withSensor(app, {});
    sim.start();
    const before = Date.now();
    sim.update();
    const values = lastValues(app);
    const time = Date.parse(values['navigation.datetime']);
    assert.ok(time >= before && time <= Date.now(), 'system clock');
    assert.equal(values['navigation.gnss.methodQuality'], 'GNSS Fix');
    assert.ok(values['navigation.gnss.satellites'] > 0);
    assert.ok(values['navigation.gnss.satellitesInView'].count > 0);
    sim.stop();
  }
});

test('GPS time stays on the system clock at high time acceleration', (t) => {
  const { app, sim } = makeSim(tempDir(t), { timeAcceleration: 1000 });
  sim.start();
  sim.startVoyage();
  sim.update();
  sim.update();
  const time = Date.parse(lastValues(app)['navigation.datetime']);
  assert.ok(Math.abs(time - Date.now()) < 5000, 'not advanced by simulated time');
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

/**
 * makeSim with app.setDestination recording its calls (or failing). Like the
 * real server's Course API, it refuses a destination until the vessel's
 * position has been published (signalk-server src/api/course/index.ts reads
 * navigation.position to start the leg).
 */
function withCourseApi(dir, overrides = {}, { fail = false } = {}) {
  const made = makeSim(dir, overrides);
  made.destinations = [];
  let positionPublished = false;
  const handleMessage = made.app.handleMessage;
  made.app.handleMessage = (id, delta) => {
    if (delta.updates[0].values.some((v) => v.path === 'navigation.position')) positionPublished = true;
    handleMessage(id, delta);
  };
  made.app.setDestination = async (dest) => {
    if (!positionPublished) throw new Error('Error: Unable to retrieve vessel position!');
    made.destinations.push(dest);
    if (fail) throw new Error('course rejected');
  };
  return made;
}

/** Errors the simulator logged about setting the destination. */
const courseErrors = (app) => app.calls.error.filter((e) => /course destination/.test(e));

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
  await settle();
  assert.equal(stopped.destinations.length, 1);
  assert.deepEqual(courseErrors(stopped.app), [], 'set after the position was published, so the server accepts it');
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

test('a voyage carried on by auto start sets its destination after the first update publishes the position', async (t) => {
  const dir = tempDir(t);
  sailThenStop(dir);
  const { app, sim, destinations } = withCourseApi(dir, { autoStart: true });
  sim.start();
  assert.equal(sim.phase, 'sailing');
  assert.equal(destinations.length, 0, 'nothing published yet, so not asked for yet');
  sim.update();
  await settle();
  assert.deepEqual(destinations, [{ position: DESTINATION, arrivalCircle: 100 }]);
  assert.deepEqual(courseErrors(app), []);
  sim.stop();
});

test('a voyage restored with the simulation off gets its destination when the simulation starts', async (t) => {
  const dir = tempDir(t);
  sailThenStop(dir);
  const { app, sim, destinations } = withCourseApi(dir, { simulating: false });
  sim.start();
  await settle();
  assert.equal(destinations.length, 0, 'nothing is published while off');
  sim.startSimulation();
  await settle();
  assert.equal(destinations.length, 1);
  sim.stopSimulation();
  sim.startSimulation();
  await settle();
  assert.equal(destinations.length, 1, 'only once per plugin start');
  assert.deepEqual(courseErrors(app), []);
  sim.stop();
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
