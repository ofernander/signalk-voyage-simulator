/**
 * Settings tests — validation, the settings.json store and the one-time copy
 * from a pre-webapp plugin config, against a real temp directory.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Settings = require('../plugin/lib/settings');
const { defaults, validate, parsePosition, fromLegacyConfig } = Settings;

function fresh(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const errors = [];
  const app = { debug: () => {}, error: (m) => errors.push(m), getDataDirPath: () => dir };
  return { dir, errors, app, settings: new Settings(app), file: path.join(dir, 'settings.json') };
}

// --- validate ----------------------------------------------------------------

test('defaults pass their own validation', () => {
  assert.deepEqual(validate(defaults()), { ok: true });
});

test('autoStart is off by default', () => {
  assert.equal(defaults().autoStart, false);
});

test('the simulation is on by default', () => {
  assert.equal(defaults().simulating, true);
});

test('built-in weather is the default; real weather is a true/false toggle', () => {
  assert.equal(defaults().useRealWeather, false);
  assert.deepEqual(validate({ useRealWeather: true }), { ok: true });
  assert.equal(validate({ useRealWeather: 'yes' }).ok, false);
});

test('unknown keys are rejected', () => {
  const r = validate({ resetOnStart: true });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /unknown setting/);
});

test('wrong types and out-of-range numbers are rejected', () => {
  assert.equal(validate({ autoTack: 'yes' }).ok, false);
  assert.equal(validate({ timeAcceleration: '10' }).ok, false);
  assert.equal(validate({ timeAcceleration: 0 }).ok, false);
  assert.equal(validate({ windDirection: 361 }).ok, false);
});

test('positions must be "latitude, longitude" within range', () => {
  assert.equal(validate({ startPosition: '37.8, -122.4' }).ok, true);
  assert.equal(validate({ startPosition: '37.8' }).ok, false);
  assert.equal(validate({ startPosition: '91, 0' }).ok, false);
  assert.equal(validate({ endPosition: 'here' }).ok, false);
});

test('parsePosition accepts pasted text with spaces', () => {
  assert.deepEqual(parsePosition(' 37.8 ,  -122.4 '), { latitude: 37.8, longitude: -122.4 });
});

// --- store -------------------------------------------------------------------

test('missing file loads defaults and writes them', (t) => {
  const { settings, file } = fresh(t);
  assert.deepEqual(settings.load(), defaults());
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), defaults());
});

test('update persists and is all-or-nothing', (t) => {
  const { settings, file } = fresh(t);
  settings.load();
  assert.equal(settings.update({ timeAcceleration: 10 }).ok, true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).timeAcceleration, 10);

  const bad = settings.update({ timeAcceleration: 20, windDirection: 999 });
  assert.equal(bad.ok, false);
  assert.equal(settings.get().timeAcceleration, 10);
});

test('wind speed min may not exceed max', (t) => {
  const { settings } = fresh(t);
  settings.load();
  const r = settings.update({ windSpeedMin: 9 });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /windSpeedMin/);
  assert.equal(settings.update({ windSpeedMin: 9, windSpeedMax: 12 }).ok, true);
});

test('an invalid stored value falls back to its default and is logged', (t) => {
  const { settings, file, errors } = fresh(t);
  fs.writeFileSync(file, JSON.stringify({ timeAcceleration: -5, windDirection: 90 }));
  const values = settings.load();
  assert.equal(values.timeAcceleration, 1);
  assert.equal(values.windDirection, 90);
  assert.equal(errors.length, 1);
});

test('an unreadable file falls back to defaults', (t) => {
  const { settings, file, errors } = fresh(t);
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(settings.load(), defaults());
  assert.equal(errors.length, 1);
});

// --- legacy plugin config --------------------------------------------------------

test('fromLegacyConfig flattens the old nested config', () => {
  assert.deepEqual(fromLegacyConfig({
    resetOnStart: true,
    startPosition: '1, 2',
    updateInterval: 2,
    boatCharacteristics: { polarFile: '/x.pol', length: 12 },
    weatherConditions: { windSpeedMax: 12 },
    routeOptions: { targetVMG: false, routeType: 'rhumb' }
  }), { startPosition: '1, 2', updateInterval: 2, windSpeedMax: 12, targetVMG: false });
});

test('the legacy config seeds settings only when no settings file exists', (t) => {
  const { settings, file } = fresh(t);
  fs.writeFileSync(file, JSON.stringify({ timeAcceleration: 3 }));
  const values = settings.load({ timeAcceleration: 50 });
  assert.equal(values.timeAcceleration, 3);
});
