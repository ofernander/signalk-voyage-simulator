/**
 * Real weather tests — reading a weather plugin's values back from SignalK's
 * data model, skipping the simulator's own, against a fake getSelfPath.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObservedWeather } = require('../plugin/lib/observations');

/** What read() gives when SignalK has nothing usable. */
const NOTHING = {
  date: null, windSpeed: undefined, windDirection: undefined, currentSpeed: undefined, currentDirection: undefined, waveHeight: undefined,
  sources: { windSpeed: null, windDirection: null, current: null, waves: null }
};

const rad = (d) => d * Math.PI / 180;
const OWN = 'signalk-voyage-simulator';
const NOW = Date.parse('2026-12-02T09:00:00.000Z');
const minutesAgo = (m) => new Date(NOW - m * 60000).toISOString();

/** A one-source leaf, as getSelfPath returns it. */
const leaf = (value, source, timestamp = minutesAgo(10)) => ({ value, $source: source, timestamp });

/** A leaf with several sources, keyed by source as the server keeps them. */
const multi = (bySource) => {
  const values = {};
  for (const [source, [value, timestamp]] of Object.entries(bySource)) values[source] = { value, timestamp };
  return { value: Object.values(values)[0].value, values };
};

/** The paths signalk-virtual-weather-sensors publishes: wind always, marine optional. */
function sensorData({ marine = false } = {}) {
  const data = {
    'environment.wind.speedOverGround': leaf(5.3, 'open-meteo'),
    'environment.wind.directionTrue': leaf(rad(293), 'open-meteo')
  };
  if (marine) {
    data['environment.current'] = leaf({ drift: 0.4, setTrue: rad(-90) }, 'open-meteo-marine');
    data['environment.water.waves.significantHeight'] = leaf(3.3, 'open-meteo-marine');
  }
  return data;
}

function reader(data) {
  return new ObservedWeather({ getSelfPath: (p) => data[p] }, { ownSource: OWN });
}

test('wind from a weather plugin is read, with current and waves built-in when it has none', () => {
  const real = reader(sensorData()).read();
  assert.equal(real.windSpeed, 5.3);
  assert.ok(Math.abs(real.windDirection - rad(293)) < 1e-12);
  assert.equal(real.date, minutesAgo(10));
  assert.equal(real.currentSpeed, undefined);
  assert.equal(real.waveHeight, undefined);
  assert.deepEqual(real.sources, { windSpeed: 'open-meteo', windDirection: 'open-meteo', current: null, waves: null });
});

test('current and waves are read too when the plugin publishes them', () => {
  const real = reader(sensorData({ marine: true })).read();
  assert.equal(real.currentSpeed, 0.4);
  assert.ok(Math.abs(real.currentDirection - rad(270)) < 1e-12, 'direction normalized to 0–2π');
  assert.equal(real.waveHeight, 3.3);
  assert.deepEqual(real.sources, { windSpeed: 'open-meteo', windDirection: 'open-meteo', current: 'open-meteo-marine', waves: 'open-meteo-marine' });
});

test('the simulator\'s own values are never read back', () => {
  const data = {
    'environment.wind.speedTrue': leaf(4, OWN),
    'environment.wind.directionTrue': leaf(rad(270), OWN),
    'environment.current': leaf({ drift: 0.2, setTrue: 0 }, OWN)
  };
  assert.deepEqual(reader(data).read(), NOTHING);
});

test('with several sources on a path, the freshest other source wins', () => {
  const data = sensorData();
  data['environment.wind.directionTrue'] = multi({
    [OWN]: [rad(10), minutesAgo(0)],
    'open-meteo': [rad(293), minutesAgo(20)],
    'old-sensor': [rad(180), minutesAgo(60)]
  });
  const real = reader(data).read();
  assert.ok(Math.abs(real.windDirection - rad(293)) < 1e-12);
});

test('speedTrue from another source is used when there is no speedOverGround', () => {
  const data = sensorData();
  delete data['environment.wind.speedOverGround'];
  data['environment.wind.speedTrue'] = multi({ [OWN]: [9, minutesAgo(0)], 'masthead': [6.1, minutesAgo(1)] });
  const real = reader(data).read();
  assert.equal(real.windSpeed, 6.1);
  assert.equal(real.sources.windSpeed, 'masthead');
});

test('real wind speed is used without a real direction, and the direction is reported missing', () => {
  const data = sensorData();
  delete data['environment.wind.directionTrue'];
  const real = reader(data).read();
  assert.equal(real.windSpeed, 5.3);
  assert.equal(real.windDirection, undefined);
  assert.deepEqual(real.sources, { windSpeed: 'open-meteo', windDirection: null, current: null, waves: null });
});

test('real wind direction is used without a real speed', () => {
  const data = sensorData();
  delete data['environment.wind.speedOverGround'];
  const real = reader(data).read();
  assert.equal(real.windSpeed, undefined);
  assert.ok(Math.abs(real.windDirection - rad(293)) < 1e-12);
  assert.equal(real.sources.windDirection, 'open-meteo');
});

test('old values are still used: the plugin keeps its observation time on every rebroadcast', () => {
  const data = sensorData();
  data['environment.wind.speedOverGround'] = leaf(5.3, 'open-meteo', minutesAgo(600));
  assert.equal(reader(data).read().windSpeed, 5.3);
});

test('invalid values are skipped', () => {
  const data = {
    'environment.wind.speedOverGround': leaf(-1, 'open-meteo'),
    'environment.wind.directionTrue': leaf('west', 'open-meteo'),
    'environment.current': leaf({ drift: 0.4 }, 'open-meteo-marine')
  };
  assert.deepEqual(reader(data).read(), NOTHING);
});

test('nothing in SignalK, or no getSelfPath, reads as nothing', () => {
  assert.deepEqual(reader({}).read(), NOTHING);
  assert.deepEqual(new ObservedWeather({}, { ownSource: OWN }).read(), NOTHING);
});
