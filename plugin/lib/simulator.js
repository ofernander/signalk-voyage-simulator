/**
 * Main simulation engine
 * Handles the core simulation loop and state management
 */

const polars = require('./polars');
const navigation = require('./navigation');
const weather = require('./weather');

class VoyageSimulator {
  constructor(app, options) {
    this.app = app;
    this.options = options;
    this.state = null;
    this.intervalHandle = null;
  }

  /**
   * Initialize and start the simulation
   */
  start() {
    this.app.debug('Starting voyage simulator');
    this.app.debug('Options: ' + JSON.stringify(this.options));

    // Parse position strings "lat, lon"
    const parsePosition = (posStr) => {
      if (!posStr || typeof posStr !== 'string') {
        this.app.error('Invalid position string: ' + posStr);
        return { latitude: 0, longitude: 0 };
      }
      const parts = posStr.split(',').map(s => parseFloat(s.trim()));
      if (parts.length !== 2 || isNaN(parts[0]) || isNaN(parts[1])) {
        this.app.error('Invalid position format: ' + posStr);
        return { latitude: 0, longitude: 0 };
      }
      return { latitude: parts[0], longitude: parts[1] };
    };

    const startPos = parsePosition(this.options.startPosition);
    const endPos = parsePosition(this.options.endPosition);

    // Initialize simulation state
    this.state = {
      position: {
        latitude: startPos.latitude,
        longitude: startPos.longitude
      },
      destination: {
        latitude: endPos.latitude,
        longitude: endPos.longitude
      },
      heading: 0, // magnetic heading in radians
      cog: 0, // course over ground in radians
      sog: 0, // speed over ground in m/s
      stw: 0, // speed through water in m/s
      drift: 0, // leeway in radians
      weather: weather.initialize(this.options.weatherConditions),
      polars: polars.initialize(this.options.boatCharacteristics),
      options: this.options,
      startTime: Date.now(),
      voyageComplete: false
    };

    // Calculate initial bearing to destination
    const initialBearing = navigation.calculateBearing(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.destination.latitude,
      this.state.destination.longitude
    );
    
    this.state.heading = initialBearing;
    this.state.cog = initialBearing;

    // Start simulation loop
    const intervalMs = this.options.updateInterval * 1000;
    this.app.debug('Starting simulation loop with interval: ' + intervalMs + 'ms');
    this.intervalHandle = setInterval(() => {
      this.update();
    }, intervalMs);

    this.app.setPluginStatus('Simulating voyage');
  }

  /**
   * Stop the simulation
   */
  stop() {
    this.app.debug('Stopping voyage simulator');
    
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    
    this.state = null;
    this.app.setPluginStatus('Stopped');
  }

  /**
   * Main simulation update loop
   */
  update() {
    if (!this.state || this.state.voyageComplete) {
      return;
    }

    // Time step in seconds (accounting for acceleration)
    const timeStep = this.options.updateInterval * this.options.timeAcceleration;

    // Update weather conditions (slight variations)
    weather.update(this.state.weather, timeStep);

    // Calculate true wind angle relative to boat heading
    const twa = weather.getTrueWindAngle(this.state.weather, this.state.heading);
    const tws = this.state.weather.windSpeed;

    // Get boat speed from polars
    this.state.stw = polars.getBoatSpeed(this.state.polars, tws, twa);

    // Calculate apparent wind
    const awa = weather.getApparentWindAngle(tws, twa, this.state.stw);
    const aws = weather.getApparentWindSpeed(tws, twa, this.state.stw);

    // Apply leeway based on heel and wind
    const leeway = this.calculateLeeway(tws, twa);
    this.state.drift = leeway;

    // Calculate course over ground (heading + leeway + current drift)
    const currentDrift = this.calculateCurrentDrift(this.state.weather, this.state.heading);
    this.state.cog = this.state.heading + leeway + currentDrift;

    // Calculate speed over ground
    this.state.sog = this.calculateSOG(this.state.stw, this.state.weather, this.state.heading);

    // Calculate new position
    const distance = this.state.sog * timeStep; // distance in meters
    const newPosition = navigation.calculateNewPosition(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.cog,
      distance
    );

    this.state.position = newPosition;

    // Check if we've reached destination (within 100m)
    const distanceToDestination = navigation.calculateDistance(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.destination.latitude,
      this.state.destination.longitude
    );

    if (distanceToDestination < 100) {
      this.state.voyageComplete = true;
      this.app.setPluginStatus('Voyage complete!');
      this.app.debug('Destination reached');
      if (this.intervalHandle) {
        clearInterval(this.intervalHandle);
        this.intervalHandle = null;
      }
      return;
    }

    // Calculate bearing to destination
    const bearingToDestination = navigation.calculateBearing(
      this.state.position.latitude,
      this.state.position.longitude,
      this.state.destination.latitude,
      this.state.destination.longitude
    );

    // Update heading (simple autopilot - maintain course to destination)
    if (this.options.routeOptions.targetVMG) {
      this.state.heading = this.calculateVMGHeading(
        bearingToDestination,
        this.state.weather.windDirection,
        this.options.routeOptions.autoTack
      );
    } else {
      this.state.heading = bearingToDestination;
    }

    // Send deltas to SignalK
    this.sendDeltas();
  }

  /**
   * Calculate leeway based on wind conditions
   */
  calculateLeeway(tws, twa) {
    // Simple leeway model: more leeway when close hauled
    const twaDeg = Math.abs(twa * 180 / Math.PI);
    let leewaydeg = 0;
    
    if (twaDeg < 45) {
      leewaydeg = 8; // Close hauled
    } else if (twaDeg < 90) {
      leewaydeg = 5;
    } else if (twaDeg < 135) {
      leewaydeg = 3;
    } else {
      leewaydeg = 2; // Running
    }

    // Leeway is on lee side (away from wind)
    const sign = twa >= 0 ? 1 : -1;
    return sign * leewaydeg * Math.PI / 180;
  }

  /**
   * Calculate current drift effect on heading
   */
  calculateCurrentDrift(weather, heading) {
    const currentDirection = weather.currentDirection;
    const currentSpeed = weather.currentSpeed;
    
    // Angle difference between heading and current
    const angleDiff = currentDirection - heading;
    
    // Cross-track component of current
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
    
    // If we're in the no-go zone (< 45 degrees to wind), tack
    const noGoZone = 45 * Math.PI / 180;
    
    if (normalizedAngle < noGoZone || normalizedAngle > (2 * Math.PI - noGoZone)) {
      if (autoTack) {
        // Tack at optimal VMG angle (typically 45 degrees)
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
   * Send SignalK deltas
   */
  sendDeltas() {
    const deltas = {
      updates: [
        {
          source: {
            label: 'voyage-simulator',
            type: 'simulator'
          },
          timestamp: new Date().toISOString(),
          values: [
            {
              path: 'navigation.position',
              value: {
                latitude: this.state.position.latitude,
                longitude: this.state.position.longitude
              }
            },
            {
              path: 'navigation.courseOverGroundTrue',
              value: this.state.cog
            },
            {
              path: 'navigation.speedOverGround',
              value: this.state.sog
            },
            {
              path: 'navigation.speedThroughWater',
              value: this.state.stw
            },
            {
              path: 'navigation.headingMagnetic',
              value: this.state.heading
            },
            {
              path: 'navigation.leewayAngle',
              value: this.state.drift
            },
            {
              path: 'environment.wind.speedTrue',
              value: this.state.weather.windSpeed
            },
            {
              path: 'environment.wind.directionTrue',
              value: this.state.weather.windDirection
            },
            {
              path: 'environment.wind.angleTrueWater',
              value: weather.getTrueWindAngle(this.state.weather, this.state.heading)
            },
            {
              path: 'environment.wind.speedApparent',
              value: weather.getApparentWindSpeed(
                this.state.weather.windSpeed,
                weather.getTrueWindAngle(this.state.weather, this.state.heading),
                this.state.stw
              )
            },
            {
              path: 'environment.wind.angleApparent',
              value: weather.getApparentWindAngle(
                this.state.weather.windSpeed,
                weather.getTrueWindAngle(this.state.weather, this.state.heading),
                this.state.stw
              )
            },
            {
              path: 'environment.current.drift',
              value: this.state.weather.currentSpeed
            },
            {
              path: 'environment.current.setTrue',
              value: this.state.weather.currentDirection
            },
            {
              path: 'environment.water.waves.significantHeight',
              value: this.state.weather.waveHeight
            },
            {
              path: 'navigation.destination.latitude',
              value: this.state.destination.latitude
            },
            {
              path: 'navigation.destination.longitude',
              value: this.state.destination.longitude
            }
          ]
        }
      ]
    };

    this.app.handleMessage('voyage-simulator', deltas);
    this.app.debug('Sent deltas: position=' + this.state.position.latitude + ',' + this.state.position.longitude + ' sog=' + this.state.sog);
  }
}

module.exports = VoyageSimulator;