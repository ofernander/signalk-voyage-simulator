/**
 * Webapp formatting helpers (public/js/ui.js), run in a node:vm sandbox since
 * the file is a plain browser script.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/js/ui.js'), 'utf8');
const UI = vm.runInNewContext(`${SOURCE}\nUI;`, {});
const rad = (d) => d * Math.PI / 180;

test('durations pick the two largest units', () => {
  assert.equal(UI.formatDuration(12), '12s');
  assert.equal(UI.formatDuration(250), '4m 10s');
  assert.equal(UI.formatDuration(7500), '2h 05m');
  assert.equal(UI.formatDuration(97200), '1d 3h');
});

test('degrees wrap into 0–359', () => {
  assert.equal(UI.degrees(rad(-10)), 350);
  assert.equal(UI.degrees(rad(359.6)), 0);
});

test('signed angles read as port or starboard', () => {
  assert.equal(UI.angleSide(rad(45)), '45° stbd');
  assert.equal(UI.angleSide(rad(-30)), '30° port');
  assert.equal(UI.angleSide(0), '0°');
});

test('positions show hemispheres', () => {
  assert.equal(UI.formatPosition({ latitude: 37.8, longitude: -122.4 }), '37.8000° N, 122.4000° W');
});

test('speeds and distances convert to knots and nautical miles', () => {
  assert.equal(UI.knots(5), '9.7');
  assert.equal(UI.nauticalMiles(1852), '1.00');
  assert.equal(UI.nauticalMiles(18520 * 2), '20.0');
});

test('the Conditions card says which weather is in use', () => {
  assert.equal(UI.weatherSource(undefined), 'Weather: Built-in');
  assert.equal(UI.weatherSource({ enabled: false, sources: {} }), 'Weather: Built-in');
  const none = { windSpeed: null, windDirection: null, current: null, waves: null };
  assert.equal(
    UI.weatherSource({ enabled: true, observedAt: null, sources: none }),
    'Weather: Real, but SignalK has no wind, current or wave values yet. The boat waits at zero speed until SignalK has a real wind speed and direction.'
  );
  const windOnly = UI.weatherSource({
    enabled: true, observedAt: '2026-12-02T08:15:00.000Z',
    sources: { ...none, windSpeed: 'open-meteo', windDirection: 'open-meteo' }
  });
  assert.match(windOnly, /^Weather: Real, from open-meteo, wind observed .+\. Not in SignalK: current, waves\.$/);
  const currentOnly = UI.weatherSource({ enabled: true, observedAt: null, sources: { ...none, current: 'open-meteo-marine' } });
  assert.equal(currentOnly, 'Weather: Real, from open-meteo-marine. Not in SignalK: wind, waves. The boat waits at zero speed until SignalK has a real wind speed and direction.');
  const full = UI.weatherSource({
    enabled: true, observedAt: null,
    sources: { windSpeed: 'open-meteo', windDirection: 'open-meteo', current: 'open-meteo-marine', waves: 'open-meteo-marine' }
  });
  assert.equal(full, 'Weather: Real, from open-meteo, open-meteo-marine.');
});
