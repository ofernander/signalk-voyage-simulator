/**
 * Weather module for synthetic weather generation
 * Handles wind, current, and wave simulation.
 *
 * Wind and waves evolve on simulated time (elapsed), so time acceleration
 * speeds up the weather along with the boat. Settings (settings.js field
 * names, degrees and m/s) are passed in on every update, so edits from the
 * webapp take effect on the next tick. The returned state is in radians.
 */

const { normalizeAngle, normalizeAngleSigned } = require('./navigation');

const WIND_PERIOD_SECONDS = 300;
const WAVE_RESPONSE_SECONDS = 100;

const rad = (deg) => deg * Math.PI / 180;

/** Weather state at the start of a voyage. */
function initialize(settings) {
  return {
    elapsed: 0,
    windSpeed: (settings.windSpeedMin + settings.windSpeedMax) / 2,
    windDirection: rad(settings.windDirection),
    currentSpeed: settings.currentSpeed,
    currentDirection: rad(settings.currentDirection),
    waveHeight: settings.waveHeight
  };
}

/** Advance the weather by timeStep simulated seconds under the current settings. */
function update(weather, settings, timeStep) {
  weather.elapsed += timeStep;

  // Wind speed oscillates between min and max over WIND_PERIOD_SECONDS
  const t = weather.elapsed / WIND_PERIOD_SECONDS;
  const windRange = settings.windSpeedMax - settings.windSpeedMin;
  weather.windSpeed = settings.windSpeedMin + (windRange / 2) * (1 + Math.sin(t * 2 * Math.PI));

  // Wind direction swings ±windVariation around the base, plus a little noise
  const variation = rad(settings.windVariation);
  const directionNoise = (Math.random() - 0.5) * variation * 0.1;
  weather.windDirection = normalizeAngle(
    rad(settings.windDirection) + Math.sin(t * 2 * Math.PI * 0.5) * variation + directionNoise
  );

  weather.currentSpeed = settings.currentSpeed;
  weather.currentDirection = rad(settings.currentDirection);

  // Waves ease toward a height set by wind speed, independent of tick length
  const targetWaveHeight = weather.windSpeed * 0.15;
  const response = 1 - Math.exp(-timeStep / WAVE_RESPONSE_SECONDS);
  weather.waveHeight += (targetWaveHeight - weather.waveHeight) * response;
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
