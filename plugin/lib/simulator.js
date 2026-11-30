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

    weather.update(this.state.weather, timeStep);

    const twa = weather.getTrueWindAngle(this.state.weather, this.state.heading);
    const tws = this.state.weather.windSpeed;

    this.state.stw = polars.getBoatSpeed(this.state.polars, tws, twa);

    const leeway = this.calculateLeeway(twa);
    this.state.drift = leeway;

    // Course over ground: heading + leeway + current drift
    const currentDrift = this.calculateCurrentDrift(this.state.weather, this.state.heading);
    this.state.cog = this.state.heading + leeway + currentDrift;
    this.state.sog = this.calculateSOG(this.state.stw, this.state.weather, this.state.heading);

    this.state.position = navigation.calculateNewPosition(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.cog,
      this.state.sog * timeStep
    );

    const distanceToDestination = navigation.calculateDistance(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.destination.latitude,
      this.state.destination.longitude
    );

    if (distanceToDestination < ARRIVAL_RADIUS_METERS) {
      this.state.voyageComplete = true;
      this.saveState();
      this.stopLoop();
      this.app.setPluginStatus('Voyage complete');
      this.app.debug('Destination reached');
      return;
    }

    const bearingToDestination = navigation.calculateBearing(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.destination.latitude,
      this.state.destination.longitude
    );

    // Simple autopilot: steer for the destination, tacking if it is upwind
    if (this.options.routeOptions.targetVMG) {
      this.state.heading = this.calculateVMGHeading(
        bearingToDestination,
        this.state.weather.windDirection,
        this.options.routeOptions.autoTack
      );
    } else {
      this.state.heading = bearingToDestination;
    }

    this.sendDeltas();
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
   * Calculate leeway based on wind conditions
   */
  calculateLeeway(twa) {
    const twaDeg = Math.abs(twa * 180 / Math.PI);
    let leewaydeg = 0;

    if (twaDeg < 45) {
      leewaydeg = 8;
    } else if (twaDeg < 90) {
      leewaydeg = 5;
    } else if (twaDeg < 135) {
      leewaydeg = 3;
    } else {
      leewaydeg = 2;
    }

    const sign = twa >= 0 ? 1 : -1;
    return sign * leewaydeg * Math.PI / 180;
  }

  /**
   * Calculate current drift effect on heading
   */
  calculateCurrentDrift(weather, heading) {
    const currentDirection = weather.currentDirection;
    const currentSpeed = weather.currentSpeed;
    const angleDiff = currentDirection - heading;
    return Math.sin(angleDiff) * currentSpeed * 0.1;
  }

  /**
   * Calculate speed over ground including current
   */
  calculateSOG(stw, weather, heading) {
    const currentDirection = weather.currentDirection;
    const currentSpeed = weather.currentSpeed;
    const angleDiff = currentDirection - heading;
    const currentComponent = currentSpeed * Math.cos(angleDiff);
    return Math.max(0, stw + currentComponent);
  }

  /**
   * Calculate heading for best VMG
   */
  calculateVMGHeading(bearingToDestination, windDirection, autoTack) {
    const angleToWind = Math.abs(bearingToDestination - windDirection);
    const normalizedAngle = angleToWind % (2 * Math.PI);
    const noGoZone = 45 * Math.PI / 180;

    if (normalizedAngle < noGoZone || normalizedAngle > (2 * Math.PI - noGoZone)) {
      if (autoTack) {
        const vmgAngle = 45 * Math.PI / 180;
        const port = windDirection - vmgAngle;
        const starboard = windDirection + vmgAngle;
        const portDiff = Math.abs(port - bearingToDestination);
        const starboardDiff = Math.abs(starboard - bearingToDestination);
        return portDiff < starboardDiff ? port : starboard;
      }
    }

    return bearingToDestination;
  }

  /**
   * Publish the current state to SignalK
   */
  sendDeltas() {
    const { position, destination, weather: wx, heading, stw } = this.state;
    const twa = weather.getTrueWindAngle(wx, heading);

    const values = [
      { path: 'navigation.position', value: { latitude: position.latitude, longitude: position.longitude } },
      { path: 'navigation.courseOverGroundTrue', value: this.state.cog },
      { path: 'navigation.speedOverGround', value: this.state.sog },
      { path: 'navigation.speedThroughWater', value: stw },
      { path: 'navigation.headingMagnetic', value: heading },
      { path: 'navigation.leewayAngle', value: this.state.drift },
      { path: 'environment.wind.speedTrue', value: wx.windSpeed },
      { path: 'environment.wind.directionTrue', value: wx.windDirection },
      { path: 'environment.wind.angleTrueWater', value: twa },
      { path: 'environment.wind.speedApparent', value: weather.getApparentWindSpeed(wx.windSpeed, twa, stw) },
      { path: 'environment.wind.angleApparent', value: weather.getApparentWindAngle(wx.windSpeed, twa, stw) },
      { path: 'environment.current.drift', value: wx.currentSpeed },
      { path: 'environment.current.setTrue', value: wx.currentDirection },
      { path: 'environment.water.waves.significantHeight', value: wx.waveHeight },
      { path: 'navigation.destination.latitude', value: destination.latitude },
      { path: 'navigation.destination.longitude', value: destination.longitude }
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
