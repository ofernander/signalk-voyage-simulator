/**
 * Weather module for synthetic weather generation
 * Handles wind, current, and wave simulation.
 *
 * Wind and waves evolve on simulated time (elapsed), so time acceleration
 * speeds up the weather along with the boat.
 */

const { normalizeAngle, normalizeAngleSigned } = require('./navigation');

const WIND_PERIOD_SECONDS = 300;
const WAVE_RESPONSE_SECONDS = 100;

/**
 * Initialize weather conditions
 */
function initialize(config) {
  const cfg = config || {};

  const windSpeedMin = cfg.windSpeedMin ?? 3;
  const windSpeedMax = cfg.windSpeedMax ?? 8;
  const windDirection = cfg.windDirection ?? 270;
  const windVariation = cfg.windVariation ?? 30;

  return {
    windSpeed: (windSpeedMin + windSpeedMax) / 2,
    windDirection: windDirection * Math.PI / 180, // Convert to radians
    windSpeedMin,
    windSpeedMax,
    windDirectionBase: windDirection * Math.PI / 180,
    windVariation: windVariation * Math.PI / 180,
    currentSpeed: cfg.currentSpeed ?? 0.2,
    currentDirection: (cfg.currentDirection ?? 180) * Math.PI / 180,
    waveHeight: cfg.waveHeight ?? 1.0,
    elapsed: 0
  };
}

/**
 * Update weather conditions with gradual changes
 */
function update(weather, timeStep) {
  weather.elapsed += timeStep;

  // Wind speed oscillates between min and max over WIND_PERIOD_SECONDS
  const t = weather.elapsed / WIND_PERIOD_SECONDS;
  const windRange = weather.windSpeedMax - weather.windSpeedMin;
  weather.windSpeed = weather.windSpeedMin + (windRange / 2) * (1 + Math.sin(t * 2 * Math.PI));

  // Add some random wind direction variation
  const directionNoise = (Math.random() - 0.5) * weather.windVariation * 0.1;
  weather.windDirection = weather.windDirectionBase + 
    Math.sin(t * 2 * Math.PI * 0.5) * weather.windVariation + directionNoise;

  // Normalize wind direction to 0-2π
  weather.windDirection = normalizeAngle(weather.windDirection);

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
