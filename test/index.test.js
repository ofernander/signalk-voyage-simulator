/**
 * Plugin shape and lifecycle test.
 *
 * Verifies the module exports a factory returning a valid SignalK plugin
 * object, that a pre-webapp plugin config is copied into settings.json, and
 * that an autoStart voyage publishes deltas and is saved on stop. Uses a
 * throwaway data directory and removes it afterwards.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const createPlugin = require('../plugin/index.js');

/** Minimal fake of the SignalK app object; records status, error and delta calls. */
function fakeApp(dataDir) {
  const calls = { status: [], error: [], pluginError: [], deltas: [], providers: [] };
  return {
    calls,
    debug: () => {},
    error: (msg) => calls.error.push(msg),
    setPluginError: (msg) => calls.pluginError.push(msg),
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
  assert.equal(typeof plugin.registerWithRouter, 'function');
});

test('plugin config holds only the polar file; voyage settings are in the webapp', () => {
  const { properties } = createPlugin(fakeApp(os.tmpdir())).schema;
  assert.deepEqual(Object.keys(properties), ['polarFile']);
});

test('a pre-webapp plugin config is copied into settings.json once', (t) => {
  const dir = tempDir(t);
  const app = fakeApp(dir);
  const plugin = createPlugin(app);
  plugin.start({
    startPosition: '10, 20',
    endPosition: 'nowhere',
    timeAcceleration: 5,
    weatherConditions: { windDirection: 90 },
    routeOptions: { autoTack: false }
  });
  plugin.stop();

  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(saved.startPosition, '10, 20');
  assert.equal(saved.endPosition, '38.0, -122.0', 'invalid value falls back to the default');
  assert.equal(saved.timeAcceleration, 5);
  assert.equal(saved.windDirection, 90);
  assert.equal(saved.autoTack, false);
  assert.match(app.calls.error[0], /endPosition/);
  assert.deepEqual(app.calls.pluginError, []);
  assert.equal(app.calls.status[0], 'Simulating, boat stopped', 'the simulation is on by default');
});

test('an autoStart voyage publishes deltas and is saved on stop', async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ autoStart: true, updateInterval: 0.1 }));

  const app = fakeApp(dir);
  const plugin = createPlugin(app);
  plugin.start({});
  await new Promise((resolve) => setTimeout(resolve, 250));
  plugin.stop();

  assert.deepEqual(app.calls.pluginError, []);
  assert.ok(app.calls.deltas.length > 0, 'no deltas published');
  const paths = app.calls.deltas[0].updates[0].values.map((v) => v.path);
  assert.ok(paths.includes('navigation.position'));
  assert.equal(app.calls.providers[0], plugin.id, 'deltas are published under the plugin id');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'voyage-simulator-state.json'), 'utf8'));
  assert.equal(saved.phase, 'sailing');
  assert.equal(app.calls.status.at(-1), 'Stopped');
});

test('start() deletes the install ID file left by old usage statistics, and a missing file is fine', (t) => {
  const dir = tempDir(t);
  const idFile = path.join(dir, 'thoth-install-id');
  fs.writeFileSync(idFile, 'old-id');
  const plugin = createPlugin(fakeApp(dir));
  plugin.start({});
  plugin.stop();
  assert.equal(fs.existsSync(idFile), false);
  assert.doesNotThrow(() => plugin.start({}));
  plugin.stop();
});
