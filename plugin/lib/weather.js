/**
 * Weather module for synthetic weather generation
 * Handles wind, current, and wave simulation
 */

/**
 * Initialize weather conditions
 */
function initialize(config) {
  return {
    windSpeed: (config.windSpeedMin + config.windSpeedMax) / 2,
    windDirection: config.windDirection * Math.PI / 180, // Convert to radians
    windSpeedMin: config.windSpeedMin,
    windSpeedMax: config.windSpeedMax,
    windDirectionBase: config.windDirection * Math.PI / 180,
    windVariation: config.windVariation * Math.PI / 180,
    currentSpeed: config.currentSpeed,
    currentDirection: config.currentDirection * Math.PI / 180,
    waveHeight: config.waveHeight,
    lastUpdate: Date.now()
  };
}

/**
 * Update weather conditions with gradual changes
 */
function update(weather, timeStep) {
  // Gradually vary wind speed (oscillates between min and max)
  const windPeriod = 300; // 5 minute cycle
  const t = (Date.now() / 1000) / windPeriod;
  const windRange = weather.windSpeedMax - weather.windSpeedMin;
  weather.windSpeed = weather.windSpeedMin + (windRange / 2) * (1 + Math.sin(t * 2 * Math.PI));

  // Add some random wind direction variation
  const directionNoise = (Math.random() - 0.5) * weather.windVariation * 0.1;
  weather.windDirection = weather.windDirectionBase + 
    Math.sin(t * 2 * Math.PI * 0.5) * weather.windVariation + directionNoise;

  // Normalize wind direction to 0-2π
  weather.windDirection = normalizeAngle(weather.windDirection);

  // Update wave height based on wind speed
  // Simplified relationship: higher wind = bigger waves
  const targetWaveHeight = weather.windSpeed * 0.15;
  weather.waveHeight += (targetWaveHeight - weather.waveHeight) * 0.01;

  weather.lastUpdate = Date.now();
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
 * Calculate apparent wind angle
 * @param {number} tws - True wind speed in m/s
 * @param {number} twa - True wind angle in radians
 * @param {number} boatSpeed - Boat speed in m/s
 * @returns {number} Apparent wind angle in radians
 */
function getApparentWindAngle(tws, twa, boatSpeed) {
  // Vector calculation
  const twsX = tws * Math.sin(twa);
  const twsY = tws * Math.cos(twa);
  
  const awsX = twsX;
  const awsY = twsY - boatSpeed;
  
  return Math.atan2(awsX, awsY);
}

/**
 * Calculate apparent wind speed
 * @param {number} tws - True wind speed in m/s
 * @param {number} twa - True wind angle in radians
 * @param {number} boatSpeed - Boat speed in m/s
 * @returns {number} Apparent wind speed in m/s
 */
function getApparentWindSpeed(tws, twa, boatSpeed) {
  // Vector calculation
  const twsX = tws * Math.sin(twa);
  const twsY = tws * Math.cos(twa);
  
  const awsX = twsX;
  const awsY = twsY - boatSpeed;
  
  return Math.sqrt(awsX * awsX + awsY * awsY);
}

/**
 * Normalize angle to 0 to 2π
 */
function normalizeAngle(angle) {
  while (angle < 0) angle += 2 * Math.PI;
  while (angle >= 2 * Math.PI) angle -= 2 * Math.PI;
  return angle;
}

/**
 * Normalize angle to -π to π
 */
function normalizeAngleSigned(angle) {
  while (angle < -Math.PI) angle += 2 * Math.PI;
  while (angle > Math.PI) angle -= 2 * Math.PI;
  return angle;
}

module.exports = {
  initialize,
  update,
  getTrueWindAngle,
  getApparentWindAngle,
  getApparentWindSpeed
};
