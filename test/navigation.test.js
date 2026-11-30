const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateBearing,
  calculateDistance,
  calculateNewPosition
} = require('../plugin/lib/navigation');

const deg = (rad) => rad * 180 / Math.PI;
const rad = (d) => d * Math.PI / 180;
const METERS_PER_NM = 1852;

// --- calculateBearing --------------------------------------------------------

test('due north is 0', () => {
  assert.ok(Math.abs(calculateBearing(0, 0, 1, 0)) < 1e-9);
});

test('due east is 90° on the equator', () => {
  assert.ok(Math.abs(deg(calculateBearing(0, 0, 0, 1)) - 90) < 1e-9);
});

test('westerly bearings are returned as 0–360°, not negative', () => {
  assert.ok(Math.abs(deg(calculateBearing(0, 0, 0, -1)) - 270) < 1e-9);
});

// --- calculateDistance -------------------------------------------------------

test('same point is 0 m', () => {
  assert.equal(calculateDistance(10, 20, 10, 20), 0);
});

test('one minute of latitude is about one nautical mile', () => {
  const m = calculateDistance(0, 0, 1 / 60, 0);
  assert.ok(Math.abs(m - METERS_PER_NM) < 5, `got ${m}`);
});

// --- calculateNewPosition ----------------------------------------------------

test('moving one nautical mile north adds one minute of latitude', () => {
  const p = calculateNewPosition(0, 0, 0, METERS_PER_NM);
  assert.ok(Math.abs(p.latitude - 1 / 60) < 1e-4, `got ${p.latitude}`);
  assert.ok(Math.abs(p.longitude) < 1e-9);
});

test('new position lands at the requested distance and bearing', () => {
  const start = { latitude: 37.8, longitude: -122.4 };
  const p = calculateNewPosition(start.latitude, start.longitude, rad(45), 10000);
  const d = calculateDistance(start.latitude, start.longitude, p.latitude, p.longitude);
  const b = deg(calculateBearing(start.latitude, start.longitude, p.latitude, p.longitude));
  assert.ok(Math.abs(d - 10000) < 0.01, `distance ${d}`);
  assert.ok(Math.abs(b - 45) < 0.1, `bearing ${b}`);
});

// --- angle normalization -----------------------------------------------------

const { normalizeAngle, normalizeAngleSigned } = require('../plugin/lib/navigation');

test('normalizeAngle wraps into 0–2π', () => {
  assert.ok(Math.abs(normalizeAngle(rad(-35)) - rad(325)) < 1e-9);
  assert.ok(Math.abs(normalizeAngle(rad(395)) - rad(35)) < 1e-9);
  assert.equal(normalizeAngle(2 * Math.PI), 0);
});

test('normalizeAngleSigned wraps into ±π', () => {
  assert.ok(Math.abs(normalizeAngleSigned(rad(350)) - rad(-10)) < 1e-9);
  assert.ok(Math.abs(normalizeAngleSigned(rad(-190)) - rad(170)) < 1e-9);
});
