const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

// --- polar files -------------------------------------------------------------

function writePolar(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-polar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'boat.pol');
  fs.writeFileSync(file, content);
  return file;
}

test('a polar file loads into tws, twa and speed rows', (t) => {
  const file = writePolar(t, 'twa/tws 0 90 180\n6 0 5 4\n12 0 7 6\n');
  const { data } = initialize({ polarFile: file });
  assert.deepEqual(data.twa, [0, 90, 180]);
  assert.deepEqual(data.tws, [6, 12]);
  assert.deepEqual(data.speeds, [[0, 5, 4], [0, 7, 6]]);
});

test('a polar file with a short row is rejected', (t) => {
  const file = writePolar(t, '0 90 180\n6 0 5\n');
  assert.throws(() => initialize({ polarFile: file }), /expected a header row/);
});

test('a missing polar file throws for the caller to handle', () => {
  assert.throws(() => initialize({ polarFile: '/does/not/exist.pol' }));
});

// --- outside the table -------------------------------------------------------

test('below the lightest wind in the table, speed scales down toward zero', () => {
  // 6 kt row at 90° is 6.4 kt; at 4 kt of wind expect 6.4 × 4/6
  assert.ok(Math.abs(speedKnots(polars, 4, 90) - 6.4 * 4 / 6) < 1e-3);
  assert.equal(speedKnots(polars, 0, 90), 0);
});

test('above the strongest wind in the table, the top row is used', () => {
  assert.ok(Math.abs(speedKnots(polars, 30, 90) - 9.2) < 1e-3);
});
