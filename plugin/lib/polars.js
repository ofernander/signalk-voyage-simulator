/**
 * Polar diagram: boat speed for a given true wind speed and angle, from a
 * built-in 40ft cruiser table or a .pol file.
 */

const fs = require('node:fs');

/**
 * Default polar data for a typical 40ft cruising sailboat
 * Format: [TWS][TWA] = boat speed in knots
 * TWS: True Wind Speed in knots
 * TWA: True Wind Angle in degrees (0-180)
 */
const DEFAULT_POLARS = {
  // Wind speeds: 6, 8, 10, 12, 14, 16, 20 knots
  // Wind angles: 0, 45, 52, 60, 75, 90, 110, 120, 135, 150, 180
  tws: [6, 8, 10, 12, 14, 16, 20],
  twa: [0, 45, 52, 60, 75, 90, 110, 120, 135, 150, 180],
  speeds: [
    [0, 4.5, 5.2, 5.8, 6.2, 6.4, 6.5, 6.4, 6.0, 5.5, 5.0], // 6 knots TWS
    [0, 5.0, 5.8, 6.5, 7.0, 7.3, 7.4, 7.3, 6.8, 6.2, 5.5], // 8 knots
    [0, 5.5, 6.3, 7.0, 7.6, 7.9, 8.0, 7.9, 7.4, 6.8, 6.0], // 10 knots
    [0, 6.0, 6.8, 7.5, 8.1, 8.4, 8.5, 8.4, 7.9, 7.3, 6.5], // 12 knots
    [0, 6.3, 7.1, 7.8, 8.4, 8.7, 8.8, 8.7, 8.2, 7.6, 6.8], // 14 knots
    [0, 6.5, 7.3, 8.0, 8.6, 8.9, 9.0, 8.9, 8.4, 7.8, 7.0], // 16 knots
    [0, 6.8, 7.6, 8.3, 8.9, 9.2, 9.3, 9.2, 8.7, 8.1, 7.3]  // 20 knots
  ]
};

/**
 * Build polars from the boatCharacteristics config. Throws if a configured
 * polar file cannot be read or parsed; the caller decides whether to fall
 * back to the built-in table.
 */
function initialize(boatConfig) {
  const polarFile = boatConfig && boatConfig.polarFile;
  return { data: polarFile ? loadPolarFile(polarFile) : DEFAULT_POLARS };
}

/**
 * Load and parse a .pol file
 * Simple parser for ORC/VPP polar format
 */
function loadPolarFile(filepath) {
  const content = fs.readFileSync(filepath, 'utf8');
  const lines = content.split('\n').filter(line => line.trim() && !line.startsWith('#'));
  
  const polars = {
    tws: [],
    twa: [],
    speeds: []
  };

  // First line typically contains TWA values
  const twaLine = (lines[0] || '').trim().split(/\s+/).map(Number);
  polars.twa = twaLine.filter(v => !isNaN(v));

  // Subsequent lines contain TWS and boat speeds
  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].trim().split(/\s+/).map(Number);
    if (values.length > 0) {
      polars.tws.push(values[0]); // First value is TWS
      polars.speeds.push(values.slice(1)); // Rest are boat speeds
    }
  }

  if (polars.twa.length === 0 || polars.tws.length === 0 ||
      polars.speeds.some((row) => row.length !== polars.twa.length || row.some((v) => !Number.isFinite(v)))) {
    throw new Error(`${filepath}: expected a header row of TWA values and one row per TWS with a speed for each TWA`);
  }

  return polars;
}

/**
 * Get boat speed from polars given wind conditions
 * @param {Object} polars - Polar data
 * @param {number} tws - True wind speed in m/s
 * @param {number} twa - True wind angle in radians
 * @returns {number} Boat speed in m/s
 */
function getBoatSpeed(polars, tws, twa) {
  const data = (polars && polars.data) || DEFAULT_POLARS;

  // Convert tws from m/s to knots
  const twsKnots = tws * 1.94384;
  
  // Convert twa from radians to degrees and make absolute
  const twaDeg = Math.abs(twa * 180 / Math.PI);

  // Bilinear interpolation
  const speed = interpolateSpeed(data, twsKnots, twaDeg);
  
  // Convert back to m/s
  return speed * 0.514444;
}

/**
 * Interpolate boat speed from polar table
 */
function interpolateSpeed(data, tws, twa) {
  // Find bounding TWS values
  let twsLow = 0, twsHigh = 0;
  for (let i = 0; i < data.tws.length; i++) {
    if (data.tws[i] <= tws) {
      twsLow = i;
    }
    if (data.tws[i] >= tws && twsHigh === 0) {
      twsHigh = i;
      break;
    }
  }
  
  if (twsHigh === 0) twsHigh = data.tws.length - 1;

  // Find bounding TWA values
  let twaLow = 0, twaHigh = 0;
  for (let i = 0; i < data.twa.length; i++) {
    if (data.twa[i] <= twa) {
      twaLow = i;
    }
    if (data.twa[i] >= twa && twaHigh === 0) {
      twaHigh = i;
      break;
    }
  }
  
  if (twaHigh === 0) twaHigh = data.twa.length - 1;

  // Get four corner speeds
  const s00 = data.speeds[twsLow][twaLow];
  const s01 = data.speeds[twsLow][twaHigh];
  const s10 = data.speeds[twsHigh][twaLow];
  const s11 = data.speeds[twsHigh][twaHigh];

  // Calculate interpolation factors
  let factorTWS = 0;
  if (data.tws[twsHigh] !== data.tws[twsLow]) {
    factorTWS = (tws - data.tws[twsLow]) / (data.tws[twsHigh] - data.tws[twsLow]);
  }

  let factorTWA = 0;
  if (data.twa[twaHigh] !== data.twa[twaLow]) {
    factorTWA = (twa - data.twa[twaLow]) / (data.twa[twaHigh] - data.twa[twaLow]);
  }

  // Bilinear interpolation
  const s0 = s00 * (1 - factorTWA) + s01 * factorTWA;
  const s1 = s10 * (1 - factorTWA) + s11 * factorTWA;
  const speed = s0 * (1 - factorTWS) + s1 * factorTWS;

  return speed;
}

module.exports = {
  initialize,
  getBoatSpeed,
  loadPolarFile
};
