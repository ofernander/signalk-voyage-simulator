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
