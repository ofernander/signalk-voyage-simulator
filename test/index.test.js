/**
 * Plugin shape and lifecycle test.
 *
 * Verifies the module exports a factory returning a valid SignalK plugin
 * object, and that start() publishes deltas and stop() saves resumable state.
 * Uses a throwaway data directory and removes it afterwards.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const createPlugin = require('../plugin/index.js');

/** Minimal fake of the SignalK app object; records status, error and delta calls. */
function fakeApp(dataDir) {
  const calls = { status: [], error: [], deltas: [] };
  return {
    calls,
    debug: () => {},
    error: () => {},
    setPluginError: (msg) => calls.error.push(msg),
    setPluginStatus: (msg) => calls.status.push(msg),
    handleMessage: (id, delta) => calls.deltas.push(delta),
    getDataDirPath: () => dataDir
  };
}

test('module exports a factory function', () => {
  assert.equal(typeof createPlugin, 'function');
});

test('plugin constructor returns a valid SignalK plugin object', () => {
  const plugin = createPlugin(fakeApp(os.tmpdir()));

  assert.equal(plugin.id, 'signalk-voyage-simulator');
  assert.equal(typeof plugin.name, 'string');
  assert.equal(typeof plugin.description, 'string');
  assert.equal(typeof plugin.start, 'function');
  assert.equal(typeof plugin.stop, 'function');
  assert.equal(plugin.schema.type, 'object');
  assert.equal(typeof plugin.schema.properties, 'object');
});

test('an invalid position is reported as a plugin error', () => {
  const app = fakeApp(os.tmpdir());
  const plugin = createPlugin(app);
  plugin.start({ startPosition: 'nowhere', endPosition: '38.0, -122.0' });
  assert.match(app.calls.error[0], /Start position/);
  plugin.stop();
});

test('start publishes deltas and stop saves state for resume', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const app = fakeApp(dataDir);
  const plugin = createPlugin(app);
  plugin.start({
    startPosition: '37.8, -122.4',
    endPosition: '38.0, -122.0',
    updateInterval: 0.01,
    timeAcceleration: 1,
    routeOptions: { autoTack: true, targetVMG: true }
  });

  await new Promise((resolve) => setTimeout(resolve, 50));
  plugin.stop();

  assert.deepEqual(app.calls.error, []);
  assert.ok(app.calls.deltas.length > 0, 'no deltas published');
  const paths = app.calls.deltas[0].updates[0].values.map((v) => v.path);
  assert.ok(paths.includes('navigation.position'));
  assert.ok(fs.existsSync(path.join(dataDir, 'voyage-simulator-state.json')), 'state not saved on stop');
  assert.equal(app.calls.status.at(-1), 'Stopped');
});
