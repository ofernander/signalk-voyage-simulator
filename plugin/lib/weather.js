/**
 * Weather module: built-in synthetic weather, or real weather only.
 *
 * Built-in (no real weather given): wind, current and waves come from the
 * settings. Wind and waves evolve on simulated time (elapsed), so time
 * acceleration speeds up the weather along with the boat. Settings
 * (settings.js field names, degrees and m/s) are passed in on every update,
 * so edits from the webapp take effect on the next tick.
 *
 * Real (a reading from SignalK, observations.js): only real values are used,
 * never the settings. Wind needs both a real speed and direction, otherwise
 * windSpeed and windDirection are null (no wind). Current and wave height are
 * null when SignalK has none. Real wind and waves are taken at once when they
 * first appear, then eased toward over OBSERVED_EASE_SECONDS and
 * WAVE_RESPONSE_SECONDS so a new reading does not jump the wind and flip the
 * autopilot's tack.
 *
 * windSource and waveSource say where those came from: 'simulated',
 * 'observed', or null when there is none. The state is in radians.
 */

const { normalizeAngle, normalizeAngleSigned } = require('./navigation');

const WIND_PERIOD_SECONDS = 300;
const WAVE_RESPONSE_SECONDS = 100;
const OBSERVED_EASE_SECONDS = 300;

const rad = (deg) => deg * Math.PI / 180;

/** Built-in weather state at the start of a voyage. */
function initialize(settings) {
  return {
    windSource: 'simulated',
    waveSource: 'simulated',
    elapsed: 0,
    windSpeed: (settings.windSpeedMin + settings.windSpeedMax) / 2,
    windDirection: rad(settings.windDirection),
    currentSpeed: settings.currentSpeed,
    currentDirection: rad(settings.currentDirection),
    waveHeight: settings.waveHeight
  };
}

/**
 * Advance the weather by timeStep simulated seconds: built-in from the
 * settings when real is null, otherwise real values only.
 */
function update(weather, settings, timeStep, real = null) {
  weather.elapsed += timeStep;
  if (real) {
    followReal(weather, timeStep, real);
  } else {
    builtIn(weather, settings, timeStep);
  }
}

/** Built-in weather from the settings: synthetic wind, set current, waves that follow the wind. */
function builtIn(weather, settings, timeStep) {
  weather.windSource = 'simulated';
  weather.windSpeed = simulatedWindSpeed(weather, settings);
  weather.windDirection = simulatedWindDirection(weather, settings);

  weather.currentSpeed = settings.currentSpeed;
  weather.currentDirection = rad(settings.currentDirection);

  if (weather.waveSource !== 'simulated') {
    weather.waveSource = 'simulated';
    weather.waveHeight = settings.waveHeight;
  }
  easeWaves(weather, weather.windSpeed * 0.15, timeStep);
}

/** Real weather only: each value is real, or null when SignalK has none. */
function followReal(weather, timeStep, real) {
  if (real.windSpeed !== undefined && real.windDirection !== undefined) {
    if (weather.windSource === 'observed') {
      const ease = 1 - Math.exp(-timeStep / OBSERVED_EASE_SECONDS);
      weather.windSpeed += (real.windSpeed - weather.windSpeed) * ease;
      weather.windDirection = normalizeAngle(
        weather.windDirection + normalizeAngleSigned(real.windDirection - weather.windDirection) * ease
      );
    } else {
      weather.windSpeed = real.windSpeed;
      weather.windDirection = real.windDirection;
    }
    weather.windSource = 'observed';
  } else {
    weather.windSource = null;
    weather.windSpeed = null;
    weather.windDirection = null;
  }

  if (real.currentSpeed !== undefined) {
    weather.currentSpeed = real.currentSpeed;
    weather.currentDirection = real.currentDirection;
  } else {
    weather.currentSpeed = null;
    weather.currentDirection = null;
  }

  if (real.waveHeight !== undefined) {
    if (weather.waveSource === 'observed') {
      easeWaves(weather, real.waveHeight, timeStep);
    } else {
      weather.waveHeight = real.waveHeight;
    }
    weather.waveSource = 'observed';
  } else {
    weather.waveSource = null;
    weather.waveHeight = null;
  }
}

/** Waves ease toward target, independent of tick length. */
function easeWaves(weather, target, timeStep) {
  const response = 1 - Math.exp(-timeStep / WAVE_RESPONSE_SECONDS);
  weather.waveHeight += (target - weather.waveHeight) * response;
}

/** Built-in wind speed: oscillates between min and max over WIND_PERIOD_SECONDS. */
function simulatedWindSpeed(weather, settings) {
  const t = weather.elapsed / WIND_PERIOD_SECONDS;
  const windRange = settings.windSpeedMax - settings.windSpeedMin;
  return settings.windSpeedMin + (windRange / 2) * (1 + Math.sin(t * 2 * Math.PI));
}

/** Built-in wind direction: swings ±windVariation around the base, plus a little noise. */
function simulatedWindDirection(weather, settings) {
  const t = weather.elapsed / WIND_PERIOD_SECONDS;
  const variation = rad(settings.windVariation);
  const directionNoise = (Math.random() - 0.5) * variation * 0.1;
  return normalizeAngle(
    rad(settings.windDirection) + Math.sin(t * 2 * Math.PI * 0.5) * variation + directionNoise
  );
}

/**
 * Calculate true wind angle relative to boat heading
 * @param {Object} weather - Weather state
 * @param {number} heading - Boat heading in radians
 * @returns {number} True wind angle in radians (-π to π)
 */
function getTrueWindAngle(weather, heading) {
  const twa = weather.windDirection - heading;
  return normalizeAngleSigned(twa);
}

/**
 * Apparent wind in the boat frame (x to starboard, y to the bow), as the
 * direction it comes from. The boat moving forward adds a headwind equal to
 * its speed, so apparent wind = true wind + boatSpeed along the bow.
 */
function apparentWindVector(tws, twa, boatSpeed) {
  return { x: tws * Math.sin(twa), y: tws * Math.cos(twa) + boatSpeed };
}

/**
 * Calculate apparent wind angle
 * @param {number} tws - True wind speed in m/s
 * @param {number} twa - True wind angle in radians
 * @param {number} boatSpeed - Boat speed in m/s
 * @returns {number} Apparent wind angle in radians, negative to port
 */
function getApparentWindAngle(tws, twa, boatSpeed) {
  const { x, y } = apparentWindVector(tws, twa, boatSpeed);
  return Math.atan2(x, y);
}

/**
 * Calculate apparent wind speed
 * @param {number} tws - True wind speed in m/s
 * @param {number} twa - True wind angle in radians
 * @param {number} boatSpeed - Boat speed in m/s
 * @returns {number} Apparent wind speed in m/s
 */
function getApparentWindSpeed(tws, twa, boatSpeed) {
  const { x, y } = apparentWindVector(tws, twa, boatSpeed);
  return Math.hypot(x, y);
}

module.exports = {
  initialize,
  update,
  getTrueWindAngle,
  getApparentWindAngle,
  getApparentWindSpeed
};
