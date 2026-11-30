/**
 * VoyageSimulator — runs the simulation loop and publishes it to SignalK.
 *
 * Each tick advances simulated time by updateInterval × timeAcceleration
 * seconds: weather drifts, boat speed comes from the polars, the boat moves
 * along its course over ground, and heading is re-aimed at the destination.
 *
 * Progress is saved to STATE_FILE in the plugin data directory every
 * SAVE_EVERY_TICKS ticks and on stop, so a SignalK restart resumes the voyage
 * instead of starting over. Only the voyage itself is saved; weather, polars
 * and timing always come from the current config. Saved state is ignored when
 * the configured start or end position no longer matches it.
 */
const fs = require('node:fs');
const path = require('node:path');
const polars = require('./polars');
const navigation = require('./navigation');
const weather = require('./weather');

const STATE_FILE = 'voyage-simulator-state.json';
const SAVE_EVERY_TICKS = 60;
const ARRIVAL_RADIUS_METERS = 100;
const SOURCE_LABEL = 'voyage-simulator';
const NO_GO_ANGLE = 45 * Math.PI / 180; // closest the boat sails to the wind
const TACK_MARGIN_ANGLE = 10 * Math.PI / 180; // how far past the wind the destination goes before tacking

/** Fill in defaults for options the simulator reads directly (see schema.js). */
function resolveOptions(options) {
  const route = options.routeOptions || {};
  return {
    ...options,
    updateInterval: options.updateInterval > 0 ? options.updateInterval : 1,
    timeAcceleration: options.timeAcceleration > 0 ? options.timeAcceleration : 1,
    routeOptions: {
      autoTack: route.autoTack ?? true,
      targetVMG: route.targetVMG ?? true
    }
  };
}

/** Parse "lat, lon" into { latitude, longitude }. Throws on anything else. */
function parsePosition(text, label) {
  const parts = typeof text === 'string' ? text.split(',').map((s) => Number.parseFloat(s)) : [];
  const [latitude, longitude] = parts;
  if (parts.length !== 2 || !(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) {
    throw new Error(`${label} must be "latitude, longitude", got "${text}"`);
  }
  return { latitude, longitude };
}

function isPosition(p) {
  return Boolean(p) && Number.isFinite(p.latitude) && Number.isFinite(p.longitude);
}

function samePosition(a, b) {
  return isPosition(a) && isPosition(b) && a.latitude === b.latitude && a.longitude === b.longitude;
}

class VoyageSimulator {
  constructor(app, options) {
    this.app = app;
    this.options = resolveOptions(options || {});
    this.state = null;
    this.intervalHandle = null;
    this.tickCount = 0;
    this.statePath = path.join(app.getDataDirPath(), STATE_FILE);
  }

  /**
   * Resume the saved voyage if it matches the configured route, otherwise
   * start a new one. Throws on an invalid start or end position.
   */
  start() {
    this.app.debug(`Starting voyage simulator with options ${JSON.stringify(this.options)}`);
    this.stopLoop();

    const start = parsePosition(this.options.startPosition, 'Start position');
    const destination = parsePosition(this.options.endPosition, 'End position');

    if (this.options.resetOnStart) {
      this.clearState();
    }

    const saved = this.loadState();
    const resume = saved &&
      samePosition(saved.start, start) &&
      samePosition(saved.destination, destination) &&
      isPosition(saved.position) &&
      Number.isFinite(saved.heading);

    this.state = {
      start,
      destination,
      position: resume ? saved.position : { ...start },
      heading: resume ? saved.heading : navigation.calculateBearing(
        start.latitude, start.longitude, destination.latitude, destination.longitude
      ),
      tack: null,
      cog: 0,
      sog: 0,
      stw: 0,
      drift: 0,
      voyageComplete: resume ? Boolean(saved.voyageComplete) : false,
      weather: weather.initialize(this.options.weatherConditions),
      polars: this.loadPolars()
    };
    this.state.cog = this.state.heading;

    if (saved && !resume) {
      this.app.debug('Saved voyage does not match the configured route, starting a new voyage');
    }

    if (this.state.voyageComplete) {
      this.app.setPluginStatus('Voyage complete');
      return;
    }

    const intervalMs = this.options.updateInterval * 1000;
    this.intervalHandle = setInterval(() => this.update(), intervalMs);
    this.app.debug(`Simulation loop running every ${intervalMs} ms`);
    this.app.setPluginStatus(resume ? 'Resumed simulated voyage' : 'Simulating voyage');
  }

  /**
   * Stop the simulation — saves state for resume on next start
   */
  stop() {
    this.app.debug('Stopping voyage simulator');
    if (this.state) {
      this.saveState();
    }
    this.stopLoop();
    this.state = null;
    this.app.setPluginStatus('Stopped');
  }

  stopLoop() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /** Built-in polars if no file is configured or the file fails to load. */
  loadPolars() {
    try {
      return polars.initialize(this.options.boatCharacteristics);
    } catch (error) {
      this.app.error(`Failed to load polar file, using built-in polars: ${error.message}`);
      return polars.initialize();
    }
  }

  /**
   * Advance the simulation one tick and publish the result
   */
  update() {
    if (!this.state || this.state.voyageComplete) {
      return;
    }

    this.tickCount++;
    if (this.tickCount % SAVE_EVERY_TICKS === 0) {
      this.saveState();
    }

    // Simulated seconds this tick
    const timeStep = this.options.updateInterval * this.options.timeAcceleration;
    const { position, destination } = this.state;
    const wx = this.state.weather;

    weather.update(wx, timeStep);

    // Autopilot: steer for the destination, tacking if it is upwind
    const bearingToDestination = navigation.calculateBearing(
      position.latitude, position.longitude, destination.latitude, destination.longitude
    );
    if (this.options.routeOptions.targetVMG) {
      const course = this.calculateVMGHeading(
        bearingToDestination, wx.windDirection, this.options.routeOptions.autoTack, this.state.tack
      );
      this.state.heading = course.heading;
      this.state.tack = course.tack;
    } else {
      this.state.heading = bearingToDestination;
    }

    const twa = weather.getTrueWindAngle(wx, this.state.heading);
    this.state.stw = polars.getBoatSpeed(this.state.polars, wx.windSpeed, twa);
    this.state.drift = this.calculateLeeway(twa);

    // Over the ground: boat velocity through the water (along heading +
    // leeway) plus the current vector
    const ground = this.groundVelocity(this.state.stw, this.state.heading + this.state.drift, wx);
    this.state.cog = ground.cog;
    this.state.sog = ground.sog;

    // Arrive if this step reaches the destination, so long steps at high time
    // acceleration cannot jump past it
    const step = this.state.sog * timeStep;
    const distanceToDestination = navigation.calculateDistance(
      position.latitude, position.longitude, destination.latitude, destination.longitude
    );
    const arrived = distanceToDestination - step < ARRIVAL_RADIUS_METERS;

    this.state.position = arrived
      ? { latitude: destination.latitude, longitude: destination.longitude }
      : navigation.calculateNewPosition(position.latitude, position.longitude, this.state.cog, step);

    this.sendDeltas();

    if (arrived) {
      this.state.voyageComplete = true;
      this.saveState();
      this.stopLoop();
      this.app.setPluginStatus('Voyage complete');
      this.app.debug('Destination reached');
    }
  }

  /**
   * Save the voyage to disk. Write-then-rename so a crash mid-write cannot
   * leave a truncated file.
   */
  saveState() {
    try {
      const toSave = {
        start: this.state.start,
        destination: this.state.destination,
        position: this.state.position,
        heading: this.state.heading,
        voyageComplete: this.state.voyageComplete,
        savedAt: Date.now()
      };
      const tmp = `${this.statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(toSave, null, 2));
      fs.renameSync(tmp, this.statePath);
    } catch (error) {
      this.app.error(`Failed to save simulator state: ${error.message}`);
    }
  }

  /** Saved voyage, or null if there is none or it cannot be read. */
  loadState() {
    try {
      if (!fs.existsSync(this.statePath)) return null;
      const state = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
      this.app.debug(`Loaded saved voyage from ${new Date(state.savedAt).toISOString()}`);
      return state;
    } catch (error) {
      this.app.error(`Failed to load simulator state: ${error.message}`);
      return null;
    }
  }

  /** Delete the saved voyage so the next start begins fresh. */
  clearState() {
    try {
      fs.rmSync(this.statePath, { force: true });
      this.app.debug('Saved voyage cleared');
    } catch (error) {
      this.app.error(`Failed to clear simulator state: ${error.message}`);
    }
  }

  /**
   * Leeway angle from true wind angle: more when close-hauled, less when
   * running. The boat slips away from the wind, so wind on starboard (twa > 0)
   * gives negative leeway (to port), matching SignalK's negative-to-port angles.
   */
  calculateLeeway(twa) {
    const twaDeg = Math.abs(twa * 180 / Math.PI);
    let leewayDeg;

    if (twaDeg < 45) {
      leewayDeg = 8;
    } else if (twaDeg < 90) {
      leewayDeg = 5;
    } else if (twaDeg < 135) {
      leewayDeg = 3;
    } else {
      leewayDeg = 2;
    }

    const awayFromWind = twa >= 0 ? -1 : 1;
    return awayFromWind * leewayDeg * Math.PI / 180;
  }

  /**
   * Course and speed over ground: the boat's velocity through the water
   * plus the current. currentDirection is the set (direction the current
   * flows toward), as in SignalK environment.current.setTrue.
   */
  groundVelocity(stw, waterTrack, wx) {
    const east = stw * Math.sin(waterTrack) + wx.currentSpeed * Math.sin(wx.currentDirection);
    const north = stw * Math.cos(waterTrack) + wx.currentSpeed * Math.cos(wx.currentDirection);
    return {
      cog: navigation.normalizeAngle(Math.atan2(east, north)),
      sog: Math.hypot(east, north)
    };
  }

  /**
   * Heading toward the destination, and the tack in use ('port', 'starboard'
   * or null when not beating). If the destination lies inside the no-go zone
   * and autoTack is on, sail close-hauled. The boat holds its current tack
   * until the destination is TACK_MARGIN_ANGLE past the wind on the other
   * side; without that margin, wind noise flips the tack every tick.
   */
  calculateVMGHeading(bearingToDestination, windDirection, autoTack, currentTack = null) {
    // Positive when the destination is clockwise (to the right) of the wind
    const offWind = navigation.normalizeAngleSigned(bearingToDestination - windDirection);
    if (!autoTack || Math.abs(offWind) >= NO_GO_ANGLE) {
      return { heading: bearingToDestination, tack: null };
    }

    let tack;
    if (currentTack === 'starboard') {
      tack = offWind > TACK_MARGIN_ANGLE ? 'port' : 'starboard';
    } else if (currentTack === 'port') {
      tack = offWind < -TACK_MARGIN_ANGLE ? 'starboard' : 'port';
    } else {
      // Not yet beating: take the tack that points closer to the destination
      tack = offWind < 0 ? 'starboard' : 'port';
    }

    // Starboard tack has the wind on the starboard bow, so it heads left of the wind
    const heading = tack === 'starboard' ? windDirection - NO_GO_ANGLE : windDirection + NO_GO_ANGLE;
    return { heading: navigation.normalizeAngle(heading), tack };
  }

  /**
   * Publish the current state to SignalK
   */
  sendDeltas() {
    const { position, weather: wx, heading, stw } = this.state;
    const twa = weather.getTrueWindAngle(wx, heading);

    const values = [
      { path: 'navigation.position', value: { latitude: position.latitude, longitude: position.longitude } },
      { path: 'navigation.courseOverGroundTrue', value: this.state.cog },
      { path: 'navigation.speedOverGround', value: this.state.sog },
      { path: 'navigation.speedThroughWater', value: stw },
      { path: 'navigation.headingTrue', value: heading },
      { path: 'navigation.leewayAngle', value: this.state.drift },
      { path: 'environment.wind.speedTrue', value: wx.windSpeed },
      { path: 'environment.wind.directionTrue', value: wx.windDirection },
      { path: 'environment.wind.angleTrueWater', value: twa },
      { path: 'environment.wind.speedApparent', value: weather.getApparentWindSpeed(wx.windSpeed, twa, stw) },
      { path: 'environment.wind.angleApparent', value: weather.getApparentWindAngle(wx.windSpeed, twa, stw) },
      { path: 'environment.current', value: { drift: wx.currentSpeed, setTrue: wx.currentDirection } },
      // Not in the SignalK spec; kept for apps that want sea state (see README)
      { path: 'environment.water.waves.significantHeight', value: wx.waveHeight }
    ];

    this.app.handleMessage(SOURCE_LABEL, {
      updates: [{
        source: { label: SOURCE_LABEL, type: 'simulator' },
        timestamp: new Date().toISOString(),
        values
      }]
    });
    this.app.debug(`Sent deltas: position=${position.latitude},${position.longitude} sog=${this.state.sog}`);
  }
}

module.exports = VoyageSimulator;
