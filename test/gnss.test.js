/**
 * GNSS tests — the simulated GPS receiver's date, time and fix data, sampled
 * at fixed clock times.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  gnssValues, ORBIT_SECONDS, MIN_ELEVATION_DEG, FIX_ELEVATION_DEG, FIX_SNR,
  SNR_MIN, SNR_MAX, HDOP_MIN, HDOP_MAX, PDOP_PER_HDOP
} = require('../plugin/lib/gnss');

const deg = (r) => r * 180 / Math.PI;
const T0 = Date.parse('2026-12-02T08:15:00.000Z');
const at = (ms) => Object.fromEntries(gnssValues(ms).map((v) => [v.path, v.value]));

test('the date and time are the clock passed in, in UTC', () => {
  assert.equal(at(T0)['navigation.datetime'], '2026-12-02T08:15:00.000Z');
});

test('the fix reports a plain GPS receiver', () => {
  const v = at(T0);
  assert.equal(v['navigation.gnss.type'], 'GPS');
  assert.equal(v['navigation.gnss.methodQuality'], 'GNSS Fix');
  assert.equal(v['navigation.gnss.integrity'], 'no Integrity checking');
  assert.equal(v['navigation.gnss.geoidalSeparation'], undefined, 'not published');
});

test('satellites in view are above the horizon, in radians, with SNR in range and unique ids', () => {
  for (let h = 0; h < 24; h += 3) {
    const { count, satellites } = at(T0 + h * 3600000)['navigation.gnss.satellitesInView'];
    assert.equal(count, satellites.length);
    assert.ok(count >= 9 && count <= 13, `${count} in view`);
    assert.equal(new Set(satellites.map((s) => s.id)).size, count, 'unique ids');
    for (const s of satellites) {
      assert.ok(Number.isInteger(s.id) && s.id >= 1 && s.id <= 32);
      assert.ok(deg(s.elevation) >= MIN_ELEVATION_DEG && deg(s.elevation) <= 90);
      assert.ok(s.azimuth >= 0 && s.azimuth < 2 * Math.PI);
      assert.ok(s.SNR >= SNR_MIN && s.SNR <= SNR_MAX);
    }
  }
});

test('satellites in the fix are those high and strong enough, and set the dilution', () => {
  const v = at(T0);
  const used = v['navigation.gnss.satellitesInView'].satellites
    .filter((s) => deg(s.elevation) > FIX_ELEVATION_DEG && s.SNR > FIX_SNR).length;
  assert.equal(v['navigation.gnss.satellites'], used);
  const hdop = v['navigation.gnss.horizontalDilution'];
  assert.ok(hdop >= HDOP_MIN && hdop <= HDOP_MAX);
  assert.ok(Math.abs(v['navigation.gnss.positionDilution'] - hdop * PDOP_PER_HDOP) < 1e-12);
  const altitude = v['navigation.gnss.antennaAltitude'];
  assert.ok(altitude >= 1.5 && altitude <= 2.5);
});

test('values change slowly: a satellite moves about half a degree of azimuth a minute', () => {
  const before = at(T0)['navigation.gnss.satellitesInView'].satellites[0];
  const after = at(T0 + 60000)['navigation.gnss.satellitesInView'].satellites.find((s) => s.id === before.id);
  const step = deg(after.azimuth - before.azimuth);
  assert.ok(Math.abs(step - 360 * 60 / ORBIT_SECONDS) < 1e-9, `${step}° a minute`);
  assert.ok(Math.abs(deg(after.elevation - before.elevation)) < 1, 'elevation moves less than a degree');
});

test('the number in view changes now and then as satellites rise and set', () => {
  const counts = new Set();
  for (let m = 0; m < 6 * 60; m += 5) counts.add(at(T0 + m * 60000)['navigation.gnss.satellitesInView'].count);
  assert.ok(counts.size > 1, 'more than one count over six hours');
});
