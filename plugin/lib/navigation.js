/**
 * Great-circle navigation helpers. Pure functions; positions in degrees,
 * bearings in radians (0 to 2π, true), distances in meters.
 */

const EARTH_RADIUS_METERS = 6371000;

/**
 * Calculate bearing from one point to another (great circle)
 * @param {number} lat1 - Start latitude in degrees
 * @param {number} lon1 - Start longitude in degrees
 * @param {number} lat2 - End latitude in degrees
 * @param {number} lon2 - End longitude in degrees
 * @returns {number} Bearing in radians (0 to 2π)
 */
function calculateBearing(lat1, lon1, lat2, lon2) {
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;

  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) -
            Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  
  let bearing = Math.atan2(y, x);
  
  // Normalize to 0-2π
  if (bearing < 0) {
    bearing += 2 * Math.PI;
  }
  
  return bearing;
}

/**
 * Calculate distance between two points (great circle)
 * @param {number} lat1 - Start latitude in degrees
 * @param {number} lon1 - Start longitude in degrees
 * @param {number} lat2 - End latitude in degrees
 * @param {number} lon2 - End longitude in degrees
 * @returns {number} Distance in meters
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_METERS * c;
}

/**
 * Calculate new position given starting point, bearing, and distance
 * @param {number} lat - Start latitude in degrees
 * @param {number} lon - Start longitude in degrees
 * @param {number} bearing - Bearing in radians
 * @param {number} distance - Distance in meters
 * @returns {Object} New position {latitude, longitude}
 */
function calculateNewPosition(lat, lon, bearing, distance) {
  const φ1 = lat * Math.PI / 180;
  const λ1 = lon * Math.PI / 180;
  const δ = distance / EARTH_RADIUS_METERS; // Angular distance

  const φ2 = Math.asin(
    Math.sin(φ1) * Math.cos(δ) +
    Math.cos(φ1) * Math.sin(δ) * Math.cos(bearing)
  );

  const λ2 = λ1 + Math.atan2(
    Math.sin(bearing) * Math.sin(δ) * Math.cos(φ1),
    Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2)
  );

  return {
    latitude: φ2 * 180 / Math.PI,
    longitude: λ2 * 180 / Math.PI
  };
}

/** Normalize an angle in radians to 0 to 2π. */
function normalizeAngle(angle) {
  const full = 2 * Math.PI;
  return ((angle % full) + full) % full;
}

/** Normalize an angle in radians to -π to π. */
function normalizeAngleSigned(angle) {
  const a = normalizeAngle(angle);
  return a > Math.PI ? a - 2 * Math.PI : a;
}

module.exports = {
  calculateBearing,
  calculateDistance,
  calculateNewPosition,
  normalizeAngle,
  normalizeAngleSigned
};
