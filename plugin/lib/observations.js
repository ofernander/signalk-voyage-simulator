/**
 * Real weather from SignalK's own data, for the useRealWeather setting.
 *
 * A weather plugin such as signalk-virtual-weather-sensors publishes its
 * readings for the vessel, at the vessel's position (here, the simulated
 * one), so the weather follows the voyage. This reads them back:
 *
 *   wind     environment.wind.speedOverGround (or speedTrue) and directionTrue
 *   current  environment.current { drift, setTrue }
 *   waves    environment.water.waves.significantHeight
 *
 * Each value is read on its own; a missing one is left undefined (the
 * simulator then has none of it: it never fills in from built-in weather).
 * The simulator publishes some of the same
 * paths itself, so only values from other sources count. When a path has
 * several sources the server keeps each under the leaf's values, keyed by
 * source (fullsignalk.ts in signalk-server); the freshest other source wins.
 *
 * (SignalK's Weather API is not used: in current servers its in-process
 * getObservations passes its arguments through the REST query parser, which
 * loses the position and fills the provider's custom parameters, and
 * providers reject the request.)
 *
 * Values are in SignalK units (m/s, radians, meters).
 */
const navigation = require('./navigation');

const PATHS = {
  windSpeed: ['environment.wind.speedOverGround', 'environment.wind.speedTrue'],
  windDirection: 'environment.wind.directionTrue',
  current: 'environment.current',
  waveHeight: 'environment.water.waves.significantHeight'
};

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

class ObservedWeather {
  /**
   * @param {object} app  SignalK app (getSelfPath)
   * @param {{ ownSource: string }} options
   *   ownSource is the simulator's own source id, whose values are skipped
   */
  constructor(app, { ownSource }) {
    this.app = app;
    this.ownSource = ownSource;
  }

  /**
   * The real weather SignalK has now. Wind speed, wind direction, current and
   * waves are each undefined when SignalK has no value for them; sources
   * names where each came from (null when missing). date is the wind's
   * timestamp.
   */
  read() {
    const speed = PATHS.windSpeed
      .map((p) => this.latest(p, (v) => isNumber(v) && v >= 0))
      .find(Boolean);
    const direction = this.latest(PATHS.windDirection, isNumber);
    const current = this.latest(PATHS.current, (v) => v && isNumber(v.drift) && v.drift >= 0 && isNumber(v.setTrue));
    const waves = this.latest(PATHS.waveHeight, (v) => isNumber(v) && v >= 0);

    const wind = speed || direction;
    return {
      date: (wind && wind.timestamp) || null,
      windSpeed: speed ? speed.value : undefined,
      windDirection: direction ? navigation.normalizeAngle(direction.value) : undefined,
      currentSpeed: current ? current.value.drift : undefined,
      currentDirection: current ? navigation.normalizeAngle(current.value.setTrue) : undefined,
      waveHeight: waves ? waves.value : undefined,
      sources: {
        windSpeed: speed ? speed.source : null,
        windDirection: direction ? direction.source : null,
        current: current ? current.source : null,
        waves: waves ? waves.source : null
      }
    };
  }

  /** The freshest valid value at path from another source: { value, source, timestamp }, or null. */
  latest(path, valid) {
    if (typeof this.app.getSelfPath !== 'function') return null;
    const leaf = this.app.getSelfPath(path);
    if (!leaf || typeof leaf !== 'object') return null;
    const entries = leaf.values && typeof leaf.values === 'object'
      ? Object.entries(leaf.values).map(([source, v]) => ({ source, value: v && v.value, timestamp: v && v.timestamp }))
      : [{ source: leaf.$source, value: leaf.value, timestamp: leaf.timestamp }];
    const time = (e) => Date.parse(e.timestamp) || 0;
    return entries
      .filter((e) => e.source !== this.ownSource && valid(e.value))
      .sort((a, b) => time(b) - time(a))[0] || null;
  }
}

module.exports = { ObservedWeather, PATHS };
