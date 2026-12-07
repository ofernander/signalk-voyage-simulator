/**
 * VoyageSimulator — runs voyages and publishes them to SignalK.
 *
 * Two layers of control:
 *
 * The simulation (the simulating setting, saved, on by default) decides
 * whether anything is published. While it is on there is always a boat:
 * with no voyage yet, one is put at the settings start position, stopped.
 * The boat is published every tick, sailing or at rest (same position and
 * heading, zero speed, weather still changing). While it is off nothing is
 * published and the boat controls are refused. Turning it off while sailing
 * publishes zero speed once and keeps the boat's phase, so turning it back on
 * carries on sailing from where it was.
 *
 * The boat, while the simulation is on, is in one of four phases:
 *   idle     no voyage yet (only seen while the simulation is off)
 *   sailing  the boat moves toward the destination
 *   stopped  the boat is held where it is; start carries on from there
 *   arrived  reached the destination
 * with three controls:
 *   start  sails: carries on a stopped voyage on the settings route, or
 *          begins a new one from the settings start position when there is
 *          none (idle or arrived) or the settings route has changed
 *   stop   holds the boat where it is
 *   reset  puts the boat at the settings start position, stopped, with the
 *          clock at zero; it never sails on its own
 *
 * Whenever the boat stops one delta with zero speed is published at once, so
 * apps that dead-reckon from the last speed stop moving the boat.
 *
 * The plugin running and a voyage sailing are separate. Plugin start restores
 * the saved voyage; a voyage that was sailing comes back stopped unless
 * autoStart is on and the simulation is on. autoStart also starts a new
 * voyage when none is under way.
 *
 * Each tick advances simulated time by updateInterval × timeAcceleration
 * seconds: weather drifts (or, with useRealWeather on, follows the real
 * weather a weather plugin publishes to SignalK for the boat's position), the autopilot picks a heading, boat speed comes
 * from the polars, and the boat moves along its course over ground. Settings
 * are read every tick, so webapp edits to timing, weather and autopilot apply
 * at once; a voyage's start and destination are fixed when it is created.
 *
 * The voyage is saved to STATE_FILE in the plugin data directory every
 * SAVE_EVERY_TICKS ticks, on every phase change and on stop, so a SignalK
 * restart picks up where it left off.
 *
 * With the setCourse setting on, the destination is also set in SignalK's
 * Course API (app.setDestination) when a voyage is created or restored
 * sailing or stopped, so the server's own course calculations run on the
 * simulated voyage. The server needs the vessel's position to set one (it
 * starts the leg there), so the destination is set right after the next
 * publish rather than at once. It is never cleared, as on a real boat after
 * arrival; the next voyage replaces it.
 */
const fs = require('node:fs');
const path = require('node:path');
const polars = require('./polars');
const navigation = require('./navigation');
const weather = require('./weather');
const gnss = require('./gnss');
const { parsePosition } = require('./settings');
const { ObservedWeather } = require('./observations');

const STATE_FILE = 'voyage-simulator-state.json';
const SAVE_EVERY_TICKS = 60;
const ARRIVAL_RADIUS_METERS = 100;
const NO_GO_ANGLE = 45 * Math.PI / 180; // closest the boat sails to the wind
const TACK_MARGIN_ANGLE = 10 * Math.PI / 180; // how far past the wind the destination goes before tacking

const PHASES = ['idle', 'sailing', 'stopped', 'arrived'];
const LEGACY_PHASES = { paused: 'stopped' }; // saved by earlier builds
const BOAT_STATUS = {
  idle: 'no voyage',
  sailing: 'boat sailing',
  stopped: 'boat stopped',
  arrived: 'boat arrived'
};

function isPosition(p) {
  return Boolean(p) && Number.isFinite(p.latitude) && Number.isFinite(p.longitude);
}

class VoyageSimulator {
  /**
   * @param {object} app
   * @param {{ providerId: string, settings: import('./settings'), polarFile?: string }} deps
   *   providerId is the plugin id; SignalK shows it as the source of the deltas.
   */
  constructor(app, { providerId, settings, polarFile } = {}) {
    this.app = app;
    this.providerId = providerId;
    this.settings = settings;
    this.polarFile = polarFile;
    this.phase = 'idle';
    this.state = null;
    this.polars = null;
    this.intervalHandle = null;
    this.loopMs = null;
    this.tickCount = 0;
    this.courseDestinationDue = false; // set the destination after the next publish
    this.courseDestinationSent = false; // set at least once since the plugin started
    this.observed = new ObservedWeather(app, { ownSource: providerId });
    this.lastObserved = null;   // real weather read on the last tick
    this.statePath = path.join(app.getDataDirPath(), STATE_FILE);
  }

  /**
   * Plugin start: restore the saved voyage. Only autoStart makes the boat sail
   * on its own, and only while the simulation is on: it carries on a voyage
   * that was sailing, or starts a new one when none is under way. Otherwise a
   * voyage that was sailing comes back stopped, so a SignalK restart never
   * puts the boat under way unasked.
   */
  start() {
    this.polars = this.loadPolars();
    const { autoStart, simulating } = this.settings.get();

    const saved = this.loadState();
    if (saved) {
      this.phase = saved.phase;
      this.state = this.buildState(saved);
    }

    if (this.phase === 'sailing' && !(autoStart && simulating)) {
      this.phase = 'stopped';
      this.saveState();
    }
    if (simulating) {
      if ((this.phase === 'idle' || this.phase === 'arrived') && autoStart) {
        this.newVoyage('sailing');
        return;
      }
      if (this.placeBoatIfIdle()) return;
      if (this.phase === 'sailing' || this.phase === 'stopped') {
        this.courseDestinationDue = true;
      }
      if (this.phase !== 'sailing') {
        this.publishStopped();
      }
    }
    this.syncLoop();
    this.reportStatus();
  }

  isSimulating() {
    return this.settings.get().simulating;
  }

  /**
   * Simulation on: a boat that was sailing when the simulation stopped
   * carries on sailing; any other boat is published where it is; with no
   * voyage yet, one is put at the settings start position.
   */
  startSimulation() {
    if (this.isSimulating()) return { ok: false, error: 'already_simulating' };
    this.settings.update({ simulating: true });
    if (!this.placeBoatIfIdle()) {
      // A voyage restored while the simulation was off has had no destination set yet
      if (!this.courseDestinationSent && (this.phase === 'sailing' || this.phase === 'stopped')) {
        this.courseDestinationDue = true;
      }
      if (this.phase !== 'sailing') this.publishStopped();
      this.syncLoop();
      this.reportStatus();
    }
    return { ok: true };
  }

  /**
   * Simulation off: publish nothing more. A sailing boat publishes zero
   * speed once and keeps its phase, so startSimulation carries on sailing.
   */
  stopSimulation() {
    if (!this.isSimulating()) return { ok: false, error: 'not_simulating' };
    this.settings.update({ simulating: false });
    if (this.phase === 'sailing') {
      this.publishStopped();
      this.saveState();
    }
    this.syncLoop();
    this.reportStatus();
    return { ok: true };
  }

  /**
   * While simulating with no voyage, put the boat at the settings start
   * position, stopped, as reset does. Returns true if it did.
   */
  placeBoatIfIdle() {
    if (this.phase !== 'idle' || !this.isSimulating()) return false;
    this.newVoyage('stopped');
    return true;
  }

  /** Plugin stop: hold the boat and save the voyage so the next start picks it up. */
  stop() {
    this.app.debug('Stopping voyage simulator');
    if (this.phase === 'sailing' && this.isSimulating()) {
      this.publishStopped();
    }
    if (this.state) {
      this.saveState();
    }
    this.stopLoop();
    this.state = null;
    this.app.setPluginStatus('Stopped');
  }

  /**
   * Start control: carry on a stopped voyage if it is on the settings route;
   * otherwise (no voyage, arrived, or the route was changed) begin a new one
   * from the settings start position.
   */
  startVoyage() {
    if (!this.isSimulating()) return { ok: false, error: 'not_simulating' };
    if (this.phase === 'sailing') return { ok: false, error: 'already_sailing' };
    if (this.phase === 'stopped' && this.onSettingsRoute()) {
      this.setPhase('sailing');
    } else {
      this.newVoyage('sailing');
    }
    return { ok: true };
  }

  /** True when the current voyage's start and destination are the settings route. */
  onSettingsRoute() {
    const s = this.settings.get();
    const start = parsePosition(s.startPosition, 'Start position');
    const destination = parsePosition(s.endPosition, 'End position');
    const same = (a, b) => a.latitude === b.latitude && a.longitude === b.longitude;
    return same(start, this.state.start) && same(destination, this.state.destination);
  }

  /** Stop control: hold the boat where it is. */
  stopVoyage() {
    if (!this.isSimulating()) return { ok: false, error: 'not_simulating' };
    if (this.phase !== 'sailing') return { ok: false, error: 'not_sailing' };
    this.setPhase('stopped');
    return { ok: true };
  }

  /**
   * Reset control: put the boat at the start position of the settings route,
   * stopped, with the clock at zero. Start then sails it.
   */
  resetVoyage() {
    if (!this.isSimulating()) return { ok: false, error: 'not_simulating' };
    this.newVoyage('stopped');
    this.app.debug('Voyage reset to its start');
    return { ok: true };
  }

  /** A fresh voyage on the settings route, in the given phase. */
  newVoyage(phase) {
    const s = this.settings.get();
    const start = parsePosition(s.startPosition, 'Start position');
    const destination = parsePosition(s.endPosition, 'End position');
    this.state = this.buildState({
      start,
      destination,
      position: { ...start },
      heading: navigation.calculateBearing(start.latitude, start.longitude, destination.latitude, destination.longitude),
      elapsed: 0
    });
    // Before setPhase, so a stopped boat's publish in setPhase sets it at once
    this.courseDestinationDue = true;
    this.setPhase(phase);
    this.app.debug(`New voyage from ${s.startPosition} to ${s.endPosition}, ${phase}`);
  }

  /**
   * Set the voyage destination in SignalK's Course API, if the setCourse
   * setting is on and the server provides app.setDestination (older servers
   * do not). Called by sendDeltas once courseDestinationDue is set, so the
   * boat's position is already in SignalK. Failures are logged and do not
   * affect the voyage.
   */
  setCourseDestination() {
    if (!this.settings.get().setCourse) return;
    if (typeof this.app.setDestination !== 'function') {
      this.app.debug('This SignalK server has no Course API for plugins; destination not set');
      return;
    }
    const { latitude, longitude } = this.state.destination;
    const logFailure = (error) => this.app.error(`Failed to set the course destination: ${error.message}`);
    try {
      Promise.resolve(
        this.app.setDestination({ position: { latitude, longitude }, arrivalCircle: ARRIVAL_RADIUS_METERS })
      ).catch(logFailure);
    } catch (error) {
      logFailure(error);
    }
  }

  /**
   * Change phase: publish a zero-speed delta when the boat stops, start or
   * stop the loop to match, save, and update the plugin status.
   */
  setPhase(phase) {
    this.phase = phase;
    if (phase === 'stopped' || phase === 'arrived') this.publishStopped();
    this.syncLoop();
    this.saveState();
    this.reportStatus();
  }

  /** The loop runs whenever the simulation is on and there is a boat. */
  loopWanted() {
    return Boolean(this.state) && this.phase !== 'idle' && this.isSimulating();
  }

  /** Start or stop the loop to match loopWanted(). A running loop is left alone. */
  syncLoop() {
    if (!this.loopWanted()) {
      this.stopLoop();
    } else if (!this.intervalHandle) {
      this.startLoop();
    }
  }

  /** Publish the boat at rest where it is: zero speed and leeway, same position and heading. */
  publishStopped() {
    this.state.sog = 0;
    this.state.stw = 0;
    this.state.drift = 0;
    this.sendDeltas();
  }

  reportStatus() {
    this.app.setPluginStatus(this.isSimulating() ? `Simulating, ${BOAT_STATUS[this.phase]}` : 'Not simulating');
  }

  startLoop() {
    this.stopLoop();
    this.loopMs = this.settings.get().updateInterval * 1000;
    this.intervalHandle = setInterval(() => this.update(), this.loopMs);
  }

  stopLoop() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /** Runtime state for a voyage, from a new route or a saved voyage. */
  buildState({ start, destination, position, heading, elapsed }) {
    return {
      start,
      destination,
      position,
      heading,
      tack: null,
      cog: heading,
      sog: 0,
      stw: 0,
      drift: 0,
      elapsed,
      weather: this.startingWeather()
    };
  }

  /** Weather for a new or restored voyage: built-in, or the real weather SignalK has now. */
  startingWeather() {
    const s = this.settings.get();
    const wx = weather.initialize(s);
    if (s.useRealWeather) weather.update(wx, s, 0, this.observedWeather(s));
    return wx;
  }

  /** Built-in polars if no file is configured or the file fails to load. */
  loadPolars() {
    try {
      return polars.initialize({ polarFile: this.polarFile });
    } catch (error) {
      this.app.error(`Failed to load polar file, using built-in polars: ${error.message}`);
      return polars.initialize();
    }
  }

  /**
   * Snapshot for the webapp, in SignalK units (m/s, radians, meters).
   * elapsed and timeToGo are simulated seconds; timeToGo assumes the current
   * speed over ground and is null when stopped.
   */
  getState() {
    const v = this.state;
    const simulating = this.isSimulating();
    if (!v) return { simulating, phase: this.phase, voyage: null };

    const wx = v.weather;
    const hasWind = wx.windSpeed !== null;
    const twa = hasWind ? weather.getTrueWindAngle(wx, v.heading) : null;
    const distanceToGo = navigation.calculateDistance(
      v.position.latitude, v.position.longitude, v.destination.latitude, v.destination.longitude
    );
    return {
      simulating,
      phase: this.phase,
      voyage: {
        start: v.start,
        destination: v.destination,
        position: v.position,
        heading: v.heading,
        cog: v.cog,
        sog: v.sog,
        stw: v.stw,
        leeway: v.drift,
        tack: v.tack,
        elapsed: v.elapsed,
        distanceToGo,
        timeToGo: v.sog > 0 && this.phase === 'sailing' ? distanceToGo / v.sog : null
      },
      // null when there is no wind, current or wave height (real weather only)
      wind: hasWind
        ? {
          speedTrue: wx.windSpeed,
          directionTrue: wx.windDirection,
          angleTrue: twa,
          speedApparent: weather.getApparentWindSpeed(wx.windSpeed, twa, v.stw),
          angleApparent: weather.getApparentWindAngle(wx.windSpeed, twa, v.stw)
        }
        : null,
      current: wx.currentSpeed === null ? null : { drift: wx.currentSpeed, setTrue: wx.currentDirection },
      waveHeight: wx.waveHeight,
      weatherFeed: this.weatherFeed(wx)
    };
  }

  /**
   * One tick: sail while sailing, otherwise publish the boat at rest. Stops
   * the loop if the simulation was turned off.
   */
  update() {
    if (!this.loopWanted()) {
      this.stopLoop();
      return;
    }

    const s = this.settings.get();
    if (s.updateInterval * 1000 !== this.loopMs) {
      this.startLoop();
    }

    if (this.phase === 'sailing') {
      this.sailTick(s);
    } else {
      this.restTick(s);
    }
  }

  /** With useRealWeather on, the real weather SignalK has now; null (built-in) when off. */
  observedWeather(s) {
    this.lastObserved = s.useRealWeather ? this.observed.read() : null;
    return this.lastObserved;
  }

  /**
   * For the webapp: whether real weather is on, and with it, the SignalK
   * source of the wind speed, wind direction, current and waves in use on the
   * last tick (null where SignalK has none, so there is none).
   */
  weatherFeed(wx) {
    const enabled = this.settings.get().useRealWeather;
    const real = enabled ? this.lastObserved : null;
    const windReal = real && wx.windSource === 'observed';
    return {
      enabled,
      observedAt: windReal ? real.date : null,
      sources: {
        windSpeed: windReal ? real.sources.windSpeed : null,
        windDirection: windReal ? real.sources.windDirection : null,
        current: real && wx.currentSpeed !== null ? real.sources.current : null,
        waves: real && wx.waveSource === 'observed' ? real.sources.waves : null
      }
    };
  }

  /** At rest: the weather moves on, the boat stays put at zero speed. */
  restTick(s) {
    weather.update(this.state.weather, s, s.updateInterval * s.timeAcceleration, this.observedWeather(s));
    this.publishStopped();
  }

  /** Advance the voyage one tick and publish the result. */
  sailTick(s) {
    this.tickCount++;
    if (this.tickCount % SAVE_EVERY_TICKS === 0) {
      this.saveState();
    }

    // Simulated seconds this tick
    const timeStep = s.updateInterval * s.timeAcceleration;
    const { position, destination } = this.state;
    const wx = this.state.weather;

    this.state.elapsed += timeStep;
    weather.update(wx, s, timeStep, this.observedWeather(s));

    // Autopilot: steer for the destination, tacking if it is upwind
    const bearingToDestination = navigation.calculateBearing(
      position.latitude, position.longitude, destination.latitude, destination.longitude
    );
    const hasWind = wx.windSpeed !== null;
    if (s.targetVMG && hasWind) {
      const course = this.calculateVMGHeading(bearingToDestination, wx.windDirection, s.autoTack, this.state.tack);
      this.state.heading = course.heading;
      this.state.tack = course.tack;
    } else {
      this.state.heading = bearingToDestination;
      if (!hasWind) this.state.tack = null;
    }

    if (hasWind) {
      const twa = weather.getTrueWindAngle(wx, this.state.heading);
      this.state.stw = polars.getBoatSpeed(this.polars, wx.windSpeed, twa);
      this.state.drift = this.calculateLeeway(twa);

      // Over the ground: boat velocity through the water (along heading +
      // leeway) plus the current vector
      const ground = this.groundVelocity(this.state.stw, this.state.heading + this.state.drift, wx);
      this.state.cog = ground.cog;
      this.state.sog = ground.sog;
    } else {
      // No wind (real weather with no real wind): the boat waits at zero speed
      this.state.stw = 0;
      this.state.drift = 0;
      this.state.cog = this.state.heading;
      this.state.sog = 0;
    }

    // Arrive if this step reaches the destination, so long steps at high time
    // acceleration cannot jump past it
    const step = this.state.sog * timeStep;
    const distanceToDestination = navigation.calculateDistance(
      position.latitude, position.longitude, destination.latitude, destination.longitude
    );
    const arrived = distanceToDestination - step < ARRIVAL_RADIUS_METERS;

    this.state.position = arrived
      ? { latitude: destination.latitude, longitude: destination.longitude }
      : step > 0
        ? navigation.calculateNewPosition(position.latitude, position.longitude, this.state.cog, step)
        : position; // not moving: recalculating would drift by rounding error

    this.sendDeltas();

    if (arrived) {
      this.app.debug('Destination reached');
      this.setPhase('arrived');
    }
  }

  /**
   * Save the voyage to disk. Write-then-rename so a crash mid-write cannot
   * leave a truncated file.
   */
  saveState() {
    if (!this.state) return;
    try {
      const toSave = {
        phase: this.phase,
        start: this.state.start,
        destination: this.state.destination,
        position: this.state.position,
        heading: this.state.heading,
        elapsed: this.state.elapsed,
        savedAt: Date.now()
      };
      const tmp = `${this.statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(toSave, null, 2));
      fs.renameSync(tmp, this.statePath);
    } catch (error) {
      this.app.error(`Failed to save simulator state: ${error.message}`);
    }
  }

  /** Saved voyage, or null if there is none or it is unreadable or incomplete. */
  loadState() {
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.app.error(`Failed to load simulator state: ${error.message}`);
      }
      return null;
    }

    if (saved && Object.hasOwn(LEGACY_PHASES, saved.phase)) saved.phase = LEGACY_PHASES[saved.phase];
    const valid = saved && PHASES.includes(saved.phase) && saved.phase !== 'idle' &&
      isPosition(saved.start) && isPosition(saved.destination) && isPosition(saved.position) &&
      Number.isFinite(saved.heading);
    if (!valid) {
      this.app.debug('Saved voyage is from an older version or incomplete, ignoring it');
      return null;
    }
    return { ...saved, elapsed: Number.isFinite(saved.elapsed) ? saved.elapsed : 0 };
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
   * flows toward), as in SignalK environment.current.setTrue. No current
   * (null, real weather only) adds nothing.
   */
  groundVelocity(stw, waterTrack, wx) {
    const drift = wx.currentSpeed === null ? 0 : wx.currentSpeed;
    const set = wx.currentDirection === null ? 0 : wx.currentDirection;
    const east = stw * Math.sin(waterTrack) + drift * Math.sin(set);
    const north = stw * Math.cos(waterTrack) + drift * Math.cos(set);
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

    const values = [
      { path: 'navigation.position', value: { latitude: position.latitude, longitude: position.longitude } },
      { path: 'navigation.courseOverGroundTrue', value: this.state.cog },
      { path: 'navigation.speedOverGround', value: this.state.sog },
      { path: 'navigation.speedThroughWater', value: stw },
      { path: 'navigation.headingTrue', value: heading },
      { path: 'navigation.leewayAngle', value: this.state.drift },
      // Date, time and fix data from a simulated GPS receiver, on the system clock
      ...gnss.gnssValues(Date.now())
    ];
    // The boat's own wind instruments: true and apparent wind relative to
    // the boat, calculated from the wind (built-in or real) and the boat's
    // movement. None without wind (real weather with no real wind).
    const realWeather = this.settings.get().useRealWeather;
    if (wx.windSpeed !== null) {
      const twa = weather.getTrueWindAngle(wx, heading);
      values.push(
        { path: 'environment.wind.speedTrue', value: wx.windSpeed },
        { path: 'environment.wind.angleTrueWater', value: twa },
        { path: 'environment.wind.speedApparent', value: weather.getApparentWindSpeed(wx.windSpeed, twa, stw) },
        { path: 'environment.wind.angleApparent', value: weather.getApparentWindAngle(wx.windSpeed, twa, stw) }
      );
    }
    // The weather itself only when it is built-in. With real weather on, the
    // weather plugin already publishes it, so it is not published twice.
    if (!realWeather) {
      values.push(
        { path: 'environment.wind.directionTrue', value: wx.windDirection },
        { path: 'environment.current', value: { drift: wx.currentSpeed, setTrue: wx.currentDirection } },
        // Not in the SignalK spec; kept for apps that want sea state (see README)
        { path: 'environment.water.waves.significantHeight', value: wx.waveHeight }
      );
    }

    // No source object: SignalK then sets $source to the provider id as is. A
    // source object without a talker becomes "<label>.XX" (getSourceId in
    // signalk-server packages/server-api/src/sourceutil.ts).
    this.app.handleMessage(this.providerId, {
      updates: [{
        timestamp: new Date().toISOString(),
        values
      }]
    });
    this.app.debug(`Sent deltas: position=${position.latitude},${position.longitude} sog=${this.state.sog}`);

    // The boat's position is in SignalK now, which the Course API needs
    if (this.courseDestinationDue) {
      this.courseDestinationDue = false;
      this.courseDestinationSent = true;
      this.setCourseDestination();
    }
  }
}

module.exports = VoyageSimulator;
