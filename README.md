# signalk-voyage-simulator

A SignalK plugin that simulates realistic boat voyages for testing other plugins and applications.

## Features

- **Realistic boat performance** using polar diagrams
- **Synthetic weather generation** with configurable parameters
- **Full SignalK delta output** including position, wind, speed, and more
- **Configurable routes** from point A to point B
- **Time acceleration** for faster testing
- **Auto-tacking** when the destination is upwind
- **Ocean current simulation**
- **Wave height modeling**

## Published data
All values are SI units (m/s, radians, meters), from source `voyage-simulator`.

| Path | Value |
|---|---|
| `navigation.position` | Simulated position |
| `navigation.headingTrue` | Heading |
| `navigation.courseOverGroundTrue` | Course over ground |
| `navigation.speedOverGround` | Speed over ground |
| `navigation.speedThroughWater` | Boat speed from the polars |
| `navigation.leewayAngle` | Leeway, negative to port |
| `environment.wind.speedTrue` | True wind speed |
| `environment.wind.directionTrue` | True wind direction |
| `environment.wind.angleTrueWater` | True wind angle, negative to port |
| `environment.wind.speedApparent` | Apparent wind speed |
| `environment.wind.angleApparent` | Apparent wind angle, negative to port |
| `environment.current` | `{ drift, setTrue }` current speed and direction it flows toward |
| `environment.water.waves.significantHeight` | Wave height. **Not a SignalK specification path.** |

## Installation

### From npm (when published)
```bash
cd ~/.signalk
npm install signalk-voyage-simulator
```