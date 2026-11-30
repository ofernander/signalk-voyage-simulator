const test = require('node:test');
const assert = require('node:assert/strict');
const { initialize, getBoatSpeed } = require('../plugin/lib/polars');

const KNOTS = 0.514444; // m/s per knot
const rad = (d) => d * Math.PI / 180;
const speedKnots = (polars, twsKnots, twaDeg) => getBoatSpeed(polars, twsKnots * KNOTS, rad(twaDeg)) / KNOTS;

const polars = initialize({});

test('initialize falls back to the built-in table with no config', () => {
  assert.ok(Array.isArray(polars.data.tws) && polars.data.tws.length > 0);
  assert.equal(polars.data.speeds.length, polars.data.tws.length);
});

test('a point on the table returns the table value', () => {
  // 10 kt TWS, 90° TWA
  assert.ok(Math.abs(speedKnots(polars, 10, 90) - 7.9) < 1e-3);
});

test('between two wind speeds interpolates linearly', () => {
  // halfway between 6 kt (6.4) and 8 kt (7.3) at 90°
  assert.ok(Math.abs(speedKnots(polars, 7, 90) - 6.85) < 1e-3);
});

test('port and starboard wind give the same speed', () => {
  const stbd = getBoatSpeed(polars, 5, rad(60));
  const port = getBoatSpeed(polars, 5, rad(-60));
  assert.equal(stbd, port);
});

test('head to wind gives no speed', () => {
  assert.equal(speedKnots(polars, 12, 0), 0);
});

test('missing polars fall back to the built-in table', () => {
  assert.equal(getBoatSpeed(null, 10 * KNOTS, rad(90)), getBoatSpeed(polars, 10 * KNOTS, rad(90)));
});
