const test = require('node:test');
const assert = require('node:assert/strict');
const { initialize, getTrueWindAngle } = require('../plugin/lib/weather');

const rad = (d) => d * Math.PI / 180;
const close = (a, b) => Math.abs(a - b) < 1e-9;

// --- initialize --------------------------------------------------------------

test('initialize uses schema defaults with no config', () => {
  const w = initialize();
  assert.equal(w.windSpeed, (3 + 8) / 2);
  assert.ok(close(w.windDirection, rad(270)));
  assert.equal(w.currentSpeed, 0.2);
  assert.ok(close(w.currentDirection, rad(180)));
  assert.equal(w.waveHeight, 1.0);
});

test('initialize converts configured directions to radians', () => {
  const w = initialize({ windDirection: 90, currentDirection: 45, windVariation: 10 });
  assert.ok(close(w.windDirection, rad(90)));
  assert.ok(close(w.windDirectionBase, rad(90)));
  assert.ok(close(w.currentDirection, rad(45)));
  assert.ok(close(w.windVariation, rad(10)));
});

test('initialize keeps a configured zero instead of the default', () => {
  const w = initialize({ currentSpeed: 0, windDirection: 0 });
  assert.equal(w.currentSpeed, 0);
  assert.equal(w.windDirection, 0);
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
  const w = initialize({ windSpeedMin: 2, windSpeedMax: 10 });
  update(w, 75); // a quarter of the 300 s cycle: peak wind
  assert.ok(close(w.windSpeed, 10), `got ${w.windSpeed}`);
});
