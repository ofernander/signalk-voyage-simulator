/**
 * GNSS — the date, time and fix data a GPS receiver publishes, so apps that
 * read them see a working GPS alongside the simulated position.
 *
 * Paths, as the SignalK specification (schemas/groups/navigation.json) and
 * SignalK's NMEA 0183 (GGA, RMC, GSV) and NMEA 2000 (PGN 129540) converters
 * publish them:
 *
 *   navigation.datetime                    system clock, UTC (RFC 3339)
 *   navigation.gnss.type                   'GPS'
 *   navigation.gnss.methodQuality          'GNSS Fix'
 *   navigation.gnss.integrity              'no Integrity checking'
 *   navigation.gnss.satellites             satellites used in the fix
 *   navigation.gnss.horizontalDilution     HDOP
 *   navigation.gnss.positionDilution       PDOP
 *   navigation.gnss.antennaAltitude        m
 *   navigation.gnss.satellitesInView       { count, satellites: [{ id, elevation, azimuth, SNR }] }
 *                                          (elevation and azimuth in radians, SNR in dB-Hz)
 *
 * Everything is a smooth function of the system clock (real time, whatever
 * the time acceleration), so values change slowly and never jump between
 * updates. CONSTELLATION satellites each rise and set once per
 * ORBIT_SECONDS and move across the sky at 360° of azimuth per orbit (about
 * 0.5° a minute); about half of them are above the horizon at any time, so
 * the count changes now and then as one sets and another rises.
 *
 * geoidalSeparation is not published: the real value depends on location and
 * needs a geoid model.
 */

const ORBIT_SECONDS = 43080; // GPS orbital period, about 11 h 58 min
const MIN_ELEVATION_DEG = 5; // below this a satellite is not in view
const FIX_ELEVATION_DEG = 10; // used in the fix above this elevation...
const FIX_SNR = 30; // ...and above this signal strength (dB-Hz)
const SNR_MIN = 25;
const SNR_MAX = 48;
const HDOP_MIN = 0.8;
const HDOP_MAX = 1.4;
const PDOP_PER_HDOP = 1.6;
const ANTENNA_ALTITUDE = 2; // m
const ANTENNA_WANDER = 0.5; // ± m
const ANTENNA_PERIOD_SECONDS = 600;

const rad = (deg) => deg * Math.PI / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const TWO_PI = 2 * Math.PI;

// 24 GPS PRNs, each with its place in the orbit, highest elevation and
// starting azimuth. Fixed, so the sky is the same on every start.
const PRNS = [2, 3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 29];
const CONSTELLATION = PRNS.map((prn, i) => ({
  prn,
  phase: i / PRNS.length,
  maxElevation: 30 + 55 * (((i * 7) % PRNS.length) / (PRNS.length - 1)),
  startAzimuth: (i * 137.5) % 360
}));

/** The satellites above MIN_ELEVATION_DEG at time t (seconds), angles in degrees. */
function skyAt(t) {
  const sky = [];
  CONSTELLATION.forEach((sat, i) => {
    const orbit = t / ORBIT_SECONDS + sat.phase;
    const elevation = sat.maxElevation * Math.sin(TWO_PI * orbit);
    if (elevation < MIN_ELEVATION_DEG) return;
    const azimuth = (((sat.startAzimuth + 360 * (t / ORBIT_SECONDS)) % 360) + 360) % 360;
    const wobble = 1.5 * Math.sin(t / 37 + i);
    const snr = clamp(SNR_MIN + (SNR_MAX - SNR_MIN) * (elevation / 90) + wobble, SNR_MIN, SNR_MAX);
    sky.push({ id: sat.prn, elevation, azimuth, snr });
  });
  return sky;
}

/** The GNSS deltas' values for the time now (ms since the epoch). */
function gnssValues(now) {
  const t = now / 1000;
  const sky = skyAt(t);
  const used = sky.filter((s) => s.elevation > FIX_ELEVATION_DEG && s.snr > FIX_SNR).length;
  const hdop = clamp(2.0 - 0.12 * used + 0.05 * Math.sin(t / 97), HDOP_MIN, HDOP_MAX);

  return [
    { path: 'navigation.datetime', value: new Date(now).toISOString() },
    { path: 'navigation.gnss.type', value: 'GPS' },
    { path: 'navigation.gnss.methodQuality', value: 'GNSS Fix' },
    { path: 'navigation.gnss.integrity', value: 'no Integrity checking' },
    { path: 'navigation.gnss.satellites', value: used },
    { path: 'navigation.gnss.horizontalDilution', value: hdop },
    { path: 'navigation.gnss.positionDilution', value: hdop * PDOP_PER_HDOP },
    {
      path: 'navigation.gnss.antennaAltitude',
      value: ANTENNA_ALTITUDE + ANTENNA_WANDER * Math.sin(TWO_PI * t / ANTENNA_PERIOD_SECONDS)
    },
    {
      path: 'navigation.gnss.satellitesInView',
      value: {
        count: sky.length,
        satellites: sky.map((s) => ({ id: s.id, elevation: rad(s.elevation), azimuth: rad(s.azimuth), SNR: s.snr }))
      }
    }
  ];
}

module.exports = {
  gnssValues,
  ORBIT_SECONDS,
  MIN_ELEVATION_DEG,
  FIX_ELEVATION_DEG,
  FIX_SNR,
  SNR_MIN,
  SNR_MAX,
  HDOP_MIN,
  HDOP_MAX,
  PDOP_PER_HDOP
};
