/**
 * Plugin shape and lifecycle test.
 *
 * Verifies the module exports a factory returning a valid SignalK plugin
 * object, that a pre-webapp plugin config is copied into settings.json, and
 * that an autoStart voyage publishes deltas and is saved on stop, and the
 * telemetry wiring. Uses a throwaway data directory and removes it afterwards.
 * Never touches the network: the Thoth client's start() is replaced for this
 * whole file, so no real telemetry timer is ever created.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const thoth = require('../plugin/lib/thoth-client.cjs');
const createPlugin = require('../plugin/index.js');
const { telemetryFields, accelerationBucket } = createPlugin;
const { version } = require('../package.json');
const { defaults } = require('../plugin/lib/settings');

/** Every thoth.start() call: { options, stopped }. */
const thothCalls = [];
thoth.start = (options) => {
  const call = { options, stopped: false };
  thothCalls.push(call);
  return { stop() { call.stopped = true; } };
};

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

test('plugin config holds only the polar file and the telemetry switch; voyage settings are in the webapp', () => {
  const { properties } = createPlugin(fakeApp(os.tmpdir())).schema;
  assert.deepEqual(Object.keys(properties), ['polarFile', 'telemetry']);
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

// --- Telemetry (Thoth) ----------------------------------------------------------

test('start() starts telemetry with the plugin ID, version and data dir', (t) => {
  thothCalls.length = 0;
  const dir = tempDir(t);
  const plugin = createPlugin(fakeApp(dir));
  plugin.start({});
  assert.equal(thothCalls.length, 1);
  const o = thothCalls[0].options;
  assert.equal(o.app, 'signalk-voyage-simulator');
  assert.equal(o.version, version);
  assert.equal(o.dataDir, dir);
  assert.equal(o.enabled, true);
  assert.equal(o.endpoint, undefined, 'no test endpoint shipped');
  assert.equal(o.initialDelayMs, undefined, 'no test delay shipped');
  plugin.stop();
  assert.equal(thothCalls[0].stopped, true);
});

test('the telemetry option turns it off; a config saved before the option existed stays on', (t) => {
  thothCalls.length = 0;
  const plugin = createPlugin(fakeApp(tempDir(t)));
  plugin.start({ telemetry: false });
  plugin.stop();
  plugin.start({});
  plugin.stop();
  assert.deepEqual(thothCalls.map((c) => c.options.enabled), [false, true]);
  assert.equal(createPlugin(fakeApp(os.tmpdir())).schema.properties.telemetry.default, true);
});

test('a second start() without stop() stops the previous telemetry handle', (t) => {
  thothCalls.length = 0;
  const plugin = createPlugin(fakeApp(tempDir(t)));
  plugin.start({});
  const firstSimulator = plugin.simulator;
  plugin.start({});
  firstSimulator.stop(); // the simulator itself expects stop() between starts
  assert.equal(thothCalls[0].stopped, true);
  assert.equal(thothCalls[1].stopped, false);
  plugin.stop();
  assert.equal(thothCalls[1].stopped, true);
});

test('skVersion is passed from app.config.version when the server has it', (t) => {
  thothCalls.length = 0;
  const app = { ...fakeApp(tempDir(t)), config: { version: '2.38.0' } };
  const plugin = createPlugin(app);
  plugin.start({});
  assert.equal(thothCalls[0].options.core.skVersion, '2.38.0');
  plugin.stop();
});

test('telemetry failing to start never stops the plugin starting', (t) => {
  const app = fakeApp(tempDir(t));
  const dataDir = app.getDataDirPath;
  let calls = 0;
  // Fails for telemetry (the first call), works for the simulator after it
  app.getDataDirPath = () => { calls++; if (calls === 1) throw new Error('no data dir'); return dataDir(); };
  const plugin = createPlugin(app);
  assert.doesNotThrow(() => plugin.start({}));
  assert.equal(plugin.telemetry, null);
  assert.ok(plugin.simulator, 'the simulator still started');
  plugin.stop();
});

test('telemetry fields before settings are loaded: only what the config and server say', () => {
  assert.deepEqual(telemetryFields({ options: {} }, {}), { customPolars: false, courseApi: false });
  assert.deepEqual(
    telemetryFields({ options: { polarFile: '/boats/my.pol' } }, { setDestination: () => {} }),
    { customPolars: true, courseApi: true },
    'whether a polar file is set, never its path'
  );
  assert.equal(telemetryFields({ options: { polarFile: '  ' } }, {}).customPolars, false);
  assert.equal(telemetryFields({ options: { boatCharacteristics: { polarFile: '/x.pol' } } }, {}).customPolars, true);
});

test('telemetry fields once running: the approved settings, bucketed time acceleration', () => {
  const settings = { get: () => ({ ...defaults(), useRealWeather: true, autoStart: true, timeAcceleration: 50 }) };
  assert.deepEqual(telemetryFields({ options: {}, settings }, {}), {
    customPolars: false,
    courseApi: false,
    realWeather: true,
    autoStart: true,
    setCourse: true,
    targetVMG: true,
    autoTack: true,
    timeAcceleration: '11-100'
  });
});

test('time acceleration buckets', () => {
  assert.deepEqual([0.1, 0.9, 1, 1.5, 10, 10.5, 100, 101, 1000].map(accelerationBucket),
    ['<1', '<1', '1', '2-10', '2-10', '11-100', '11-100', '101-1000', '101-1000']);
});
