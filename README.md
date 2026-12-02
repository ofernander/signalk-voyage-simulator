# signalk-voyage-simulator

> ## !!!FOR TESTING ENVIRONMENTS ONLY!!!
> **This plugin publishes false navigation and environment data that could interfere with marine navigation**

![Screenshot](./assets/screenshots/main.png)

## Features
- **Simulation on/off** from a webapp inside the SignalK admin, or full screen. While the simulation is on, the boat is always published: from the moment the plugin starts, a boat sits at the start position with live weather, so test servers have static data without sailing. Off publishes nothing.
- **Sail, Stop and Reset** for the boat. Stop holds the boat where it is and Sail carries on from there; Reset moves the boat back to the start position, stopped. A stopped boat is published with zero speed, so charts stop moving it.
- **Paste a start and destination** as latitude, longitude. The destination is set in SignalK's course, so navigation apps show bearing, distance and ETA to it.
- **Realistic sailing**: boat speed from a polar table, leeway, current, and automatic tacking when the destination is upwind.
- **Synthetic weather**: wind that builds, eases and shifts within ranges you set, plus current and waves.
- **Time acceleration** from slow motion to 1000×, changed live without restarting the voyage.
- **Survives restarts**: the simulation stays on or off, and a voyage keeps its progress and waits stopped until you press Sail.
- **Optional auto start** for unattended test rigs: sails on, or starts a new voyage, as soon as the plugin starts (while the simulation is on).

## Requirements
- SignalK server with node 18 or newer.

## Getting started
1. Install **SignalK-Voyage-Simulator** from the SignalK App Store and restart SignalK.
2. In the SignalK admin, open **Plugin Config** and enable **SignalK-Voyage-Simulator**.
3. The simulation is on from the start: the boat is published at rest at the default start position. Open **SignalK-Voyage-Simulator** from the **Webapps** menu. Optionally set the weather and time acceleration on the **Settings** tab.
4. On the **Voyage** tab, paste a start position and destination, press **Reset** to move the boat there, then **Sail**. Press **Stop simulation** to stop publishing.

Changing the route or settings needs a SignalK admin login; the simulation and boat buttons work with a read/write login. Timing, weather and autopilot changes apply immediately.

### Custom polars
The simulator uses a built-in 40 ft cruiser by default. To use your own boat, set **Polar File Path** in the plugin config to a file on the server: a header row of true wind angles, then one row per true wind speed (knots) starting with the wind speed, followed by a boat speed (knots) for each angle.

## Published data
All values are in SignalK units (m/s, radians, meters), from source `signalk-voyage-simulator`, every update interval while the simulation is on, sailing or at rest. Nothing is published while it is off.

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
