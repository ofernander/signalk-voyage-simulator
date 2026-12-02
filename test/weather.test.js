const test = require('node:test');
const assert = require('node:assert/strict');
const { initialize, getTrueWindAngle } = require('../plugin/lib/weather');
const { defaults } = require('../plugin/lib/settings');

const rad = (d) => d * Math.PI / 180;
const close = (a, b) => Math.abs(a - b) < 1e-9;

// --- initialize --------------------------------------------------------------

test('initialize starts from the settings defaults', () => {
  const w = initialize(defaults());
  assert.equal(w.elapsed, 0);
  assert.equal(w.windSpeed, (3 + 8) / 2);
  assert.ok(close(w.windDirection, rad(270)));
  assert.equal(w.currentSpeed, 0.2);
  assert.ok(close(w.currentDirection, rad(180)));
  assert.equal(w.waveHeight, 1.0);
});

test('initialize converts directions to radians', () => {
  const w = initialize({ ...defaults(), windDirection: 90, currentDirection: 45 });
  assert.ok(close(w.windDirection, rad(90)));
  assert.ok(close(w.currentDirection, rad(45)));
});

// --- getTrueWindAngle --------------------------------------------------------

test('wind on the starboard beam is +90°', () => {
  assert.ok(close(getTrueWindAngle({ windDirection: rad(90) }, 0), rad(90)));
});

test('wind on the port beam is -90°', () => {
  assert.ok(close(getTrueWindAngle({ windDirection: rad(270) }, 0), rad(-90)));
});

test('angle across north stays within ±180°', () => {
  // heading 350°, wind from 10° is 20° off the starboard bow
  assert.ok(close(getTrueWindAngle({ windDirection: rad(10) }, rad(350)), rad(20)));
});

// --- apparent wind -----------------------------------------------------------

const { getApparentWindSpeed, getApparentWindAngle, update } = require('../plugin/lib/weather');

test('head to wind, boat speed adds to the true wind', () => {
  assert.ok(close(getApparentWindSpeed(10, 0, 5), 15));
});

test('dead downwind, boat speed subtracts from the true wind', () => {
  assert.ok(close(getApparentWindSpeed(10, Math.PI, 5), 5));
});

test('apparent wind moves forward of the true wind and keeps its side', () => {
  const stbd = getApparentWindAngle(10, rad(90), 5);
  const port = getApparentWindAngle(10, rad(-90), 5);
  assert.ok(stbd > 0 && stbd < rad(90), `starboard ${stbd}`);
  assert.ok(close(port, -stbd));
});

// --- update ------------------------------------------------------------------

test('wind cycle follows simulated time, not the wall clock', () => {
  const settings = { ...defaults(), windSpeedMin: 2, windSpeedMax: 10 };
  const w = initialize(settings);
  update(w, settings, 75); // a quarter of the 300 s cycle: peak wind
  assert.ok(close(w.windSpeed, 10), `got ${w.windSpeed}`);
});

// --- real weather only -----------------------------------------------------------

const REAL = { windSpeed: 10, windDirection: rad(90), currentSpeed: 0.7, currentDirection: rad(45), waveHeight: 2.5 };

test('real wind is taken at once, then eased toward', () => {
  const s = defaults();
  const w = initialize(s);
  update(w, s, 1, REAL);
  assert.equal(w.windSource, 'observed');
  assert.equal(w.windSpeed, 10);
  assert.ok(close(w.windDirection, rad(90)));

  update(w, s, 60, { ...REAL, windSpeed: 4, windDirection: rad(60) });
  assert.ok(w.windSpeed < 10 && w.windSpeed > 4, `eased speed ${w.windSpeed}`);
  assert.ok(w.windDirection < rad(90) && w.windDirection > rad(60), 'eased direction');

  update(w, s, 3600, { ...REAL, windSpeed: 4, windDirection: rad(60) });
  assert.ok(Math.abs(w.windSpeed - 4) < 0.01, 'settles on the real value');
});

test('easing takes the short way across north', () => {
  const s = defaults();
  const w = initialize(s);
  update(w, s, 1, { ...REAL, windDirection: rad(350) });
  update(w, s, 60, { ...REAL, windDirection: rad(10) });
  const deg = w.windDirection * 180 / Math.PI;
  assert.ok(deg > 350 || deg < 10, `went the short way, got ${deg}`);
});

test('real current and waves are taken as they are, never mixed with the settings', () => {
  const s = defaults();
  const w = initialize(s);
  update(w, s, 1, REAL);
  assert.equal(w.currentSpeed, 0.7);
  assert.ok(close(w.currentDirection, rad(45)));
  assert.equal(w.waveHeight, 2.5, 'taken at once, not eased from the built-in height');
  assert.equal(w.waveSource, 'observed');
});

test('with real weather, whatever SignalK lacks is null, never built-in', () => {
  const s = defaults();
  const w = initialize(s);
  update(w, s, 1, { windSpeed: 10 });
  assert.equal(w.windSpeed, null, 'no wind without a real direction');
  assert.equal(w.windDirection, null);
  assert.equal(w.windSource, null);
  assert.equal(w.currentSpeed, null);
  assert.equal(w.currentDirection, null);
  assert.equal(w.waveHeight, null);
  assert.equal(w.waveSource, null);

  update(w, s, 1, {});
  assert.equal(w.windSpeed, null);
});

test('switching back to built-in weather fills every value from the settings again', () => {
  const s = defaults();
  const w = initialize(s);
  update(w, s, 1, {});
  update(w, s, 1, null);
  assert.equal(w.windSource, 'simulated');
  assert.ok(w.windSpeed >= s.windSpeedMin && w.windSpeed <= s.windSpeedMax);
  assert.equal(w.currentSpeed, s.currentSpeed);
  assert.equal(w.waveSource, 'simulated');
  assert.ok(Number.isFinite(w.waveHeight));
});
