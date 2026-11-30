# signalk-voyage-simulator
Test your SignalK plugins and apps without leaving the dock. SignalK-Voyage-Simulator sails a simulated boat from a start position to a destination and publishes its position, speeds, wind, current and waves to SignalK as live data, at real time or up to 1000× faster.

> **For test servers only.** The simulator publishes its position and boat data as your own vessel's. Don't enable it on a SignalK server that is navigating a real boat.

## Features
- **Start, pause, resume and reset voyages** from a webapp inside the SignalK admin, or full screen. Reset sails the same voyage again from its start.
- **Paste a start and destination** as latitude, longitude. The destination is set in SignalK's course, so navigation apps show bearing, distance and ETA to it.
- **Realistic sailing**: boat speed from a polar table, leeway, current, and automatic tacking when the destination is upwind.
- **Synthetic weather**: wind that builds, eases and shifts within ranges you set, plus current and waves.
- **Time acceleration** from slow motion to 1000×, changed live without restarting the voyage.
- **Survives restarts**: a voyage picks up where it left off after SignalK restarts, sailing or paused.
- **Optional auto start** when the plugin starts, for unattended test rigs.

## Requirements
- SignalK server with node 18 or newer.

## Getting started
1. Install **SignalK-Voyage-Simulator** from the SignalK App Store and restart SignalK.
2. In the SignalK admin, open **Plugin Config** and enable **SignalK-Voyage-Simulator**.
3. Open **SignalK-Voyage-Simulator** from the **Webapps** menu. On the **Settings** tab, paste a start position and destination, set the weather and time acceleration, and save.
4. On the **Voyage** tab, press **Start new voyage**.

Changing settings needs a SignalK admin login. Timing, weather and autopilot changes apply immediately; route changes apply to the next voyage.

### Custom polars
The simulator uses a built-in 40 ft cruiser by default. To use your own boat, set **Polar File Path** in the plugin config to a file on the server: a header row of true wind angles, then one row per true wind speed (knots) starting with the wind speed, followed by a boat speed (knots) for each angle.

## Published data
All values are in SignalK units (m/s, radians, meters), from source `voyage-simulator`, while a voyage is sailing.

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
| `environment.current` | `{ drift, setTrue }` current speed and the direction it flows toward |
| `environment.water.waves.significantHeight` | Wave height. **Not a SignalK specification path.** |

The destination is set through SignalK's Course API when a voyage starts, so the server's course data (bearing, distance and time to the destination, cross-track error) follows the simulated voyage. Turn **Set the destination in SignalK's course** off in Settings to leave the server's course alone. SignalK servers without a Course API for plugins skip this.

## Building locally
```bash
git clone https://github.com/ofernander/signalk-voyage-simulator.git
cd signalk-voyage-simulator
npm link
cd ~/.signalk
npm link signalk-voyage-simulator
```
Then restart SignalK and follow steps 2 to 4 above. Run the tests with `npm test`.
