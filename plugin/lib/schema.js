/**
 * Configuration schema for voyage simulator plugin
 */

module.exports = {
  type: 'object',
  required: ['startPosition', 'endPosition'],
  properties: {
    resetOnStart: {
      type: 'boolean',
      title: 'Reset Voyage on Next Start',
      default: false,
      description: 'When enabled, clears saved position and restarts voyage from beginning on next plugin start. Turn off after reset.'
    },
    startPosition: {
      type: 'string',
      title: 'Start Position',
      default: '37.8, -122.4',
      description: 'Starting position as "latitude, longitude"'
    },
    endPosition: {
      type: 'string',
      title: 'End Position',
      default: '38.0, -122.0',
      description: 'Destination position as "latitude, longitude"'
    },
    updateInterval: {
      type: 'number',
      title: 'Update Interval (seconds)',
      default: 1,
      description: 'How often to update position and data'
    },
    timeAcceleration: {
      type: 'number',
      title: 'Time Acceleration',
      default: 1,
      description: 'Simulation speed multiplier (1 = real-time, 10 = 10x faster)'
    },
    boatCharacteristics: {
      type: 'object',
      title: 'Boat Characteristics',
      properties: {
        length: {
          type: 'number',
          title: 'Length Overall (meters)',
          default: 12,
          description: 'Boat length in meters'
        },
        displacement: {
          type: 'number',
          title: 'Displacement (kg)',
          default: 5000,
          description: 'Boat displacement in kilograms'
        },
        polarFile: {
          type: 'string',
          title: 'Polar File Path',
          description: 'Path to .pol file (optional - uses default if not specified)'
        }
      }
    },
    weatherConditions: {
      type: 'object',
      title: 'Weather Conditions',
      properties: {
        windSpeedMin: {
          type: 'number',
          title: 'Min Wind Speed (m/s)',
          default: 3,
          description: 'Minimum true wind speed'
        },
        windSpeedMax: {
          type: 'number',
          title: 'Max Wind Speed (m/s)',
          default: 8,
          description: 'Maximum true wind speed'
        },
        windDirection: {
          type: 'number',
          title: 'Base Wind Direction (degrees)',
          default: 270,
          description: 'Base true wind direction (0-360, 0=North)'
        },
        windVariation: {
          type: 'number',
          title: 'Wind Direction Variation (degrees)',
          default: 30,
          description: 'Random variation in wind direction (+/-)'
        },
        currentSpeed: {
          type: 'number',
          title: 'Current Speed (m/s)',
          default: 0.2,
          description: 'Ocean current speed'
        },
        currentDirection: {
          type: 'number',
          title: 'Current Direction (degrees)',
          default: 180,
          description: 'Ocean current direction (0-360, 0=North)'
        },
        waveHeight: {
          type: 'number',
          title: 'Significant Wave Height (m)',
          default: 1.0,
          description: 'Average wave height'
        }
      }
    },
    routeOptions: {
      type: 'object',
      title: 'Route Options',
      properties: {
        routeType: {
          type: 'string',
          title: 'Route Type',
          enum: ['rhumb', 'greatcircle'],
          default: 'rhumb',
          description: 'Type of route to follow'
        },
        autoTack: {
          type: 'boolean',
          title: 'Auto Tack/Gybe',
          default: true,
          description: 'Automatically tack/gybe when needed'
        },
        targetVMG: {
          type: 'boolean',
          title: 'Target VMG',
          default: true,
          description: 'Sail at best VMG angles'
        }
      }
    }
  }
};