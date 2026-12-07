# signalk-voyage-simulator

> ## !!!FOR TESTING ENVIRONMENTS ONLY!!!
> **This plugin publishes false navigation and environment data that could interfere with marine navigation**

![Screenshot](./assets/screenshots/main.png)

## Features
- **Simulation on/off** from a webapp inside the SignalK admin, or full screen. While the simulation is on, the boat is always published: from the moment the plugin starts, a boat sits at the start position with live weather, so test servers have static data without sailing. Off publishes nothing.
- **Sail, Stop and Reset** for the boat. Sail sails the route in the start and destination boxes: if the route has changed it starts a new voyage from the start position, otherwise it carries on from where Stop held the boat. Reset moves the boat back to the start position, stopped. A stopped boat is published with zero speed, so charts stop moving it.
- **Paste a start and destination** as latitude, longitude. The destination is set in SignalK's course, so navigation apps show bearing, distance and ETA to it.
- **Realistic sailing**: boat speed from a polar table, leeway, current, and automatic tacking when the destination is upwind.
- **Synthetic weather**: wind that builds, eases and shifts within ranges you set, plus current and waves.
- **Real weather**: optionally sail in the real wind, current and waves a weather plugin such as [Virtual Weather Sensors](https://github.com/NearlCrews/signalk-virtual-weather-sensors) publishes to SignalK for the boat's position.
- **Time acceleration** from slow motion to 1000×, changed live without restarting the voyage.
- **Simulated GPS receiver**: GPS date and time from the system clock, fix quality, dilution, and satellites in view that move slowly across the sky, so apps that check for a GPS fix work.
- **Survives restarts**: the simulation stays on or off, and a voyage keeps its progress and waits stopped until you press Sail.
- **Optional auto start** for unattended test rigs: sails on, or starts a new voyage, as soon as the plugin starts (while the simulation is on).

## Requirements
- SignalK server with node 18 or newer.

## Getting started
1. Install **SignalK-Voyage-Simulator** from the SignalK App Store and restart SignalK.
2. In the SignalK admin, open **Plugin Config** and enable **SignalK-Voyage-Simulator**.
3. The simulation is on from the start: the boat is published at rest at the default start position. Open **SignalK-Voyage-Simulator** from the **Webapps** menu. Optionally set the weather and time acceleration on the **Settings** tab.
4. On the **Voyage** tab, paste a start position and destination and press **Sail**. Press **Stop simulation** to stop publishing.

Changing the route or settings needs a SignalK admin login; the simulation and boat buttons work with a read/write login. Timing, weather and autopilot changes apply immediately.

### Real weather
Built-in weather is the default. Tick **Use real weather from SignalK** on the **Settings** tab to sail in real weather instead; the choice is saved with the settings and kept across restarts.

The simulator then reads the weather another plugin publishes for the vessel, such as [Virtual Weather Sensors](https://github.com/NearlCrews/signalk-virtual-weather-sensors). That plugin fetches weather at the vessel's position, which is the simulated boat's, so the weather follows the voyage and updates as often as it fetches.

| Weather | Read from (any source but the simulator's own) |
|---|---|
| Wind | `environment.wind.speedOverGround` (or `speedTrue`) and `environment.wind.directionTrue` |
| Current | `environment.current` |
| Waves | `environment.water.waves.significantHeight` |

With real weather on, only real values are used; the built-in weather settings are not used at all (they are greyed out). With Virtual Weather Sensors, current and waves need its sea-state option on.

- **Wind** needs both a real speed and a real direction. Without them the boat waits at zero speed.
- **Current**: without a real current the boat sails with none.

With real weather on, the simulator does not republish the weather itself (`environment.wind.directionTrue`, `environment.current`, waves): the weather plugin's values are the only ones, so those paths have no source conflict. It does publish what the boat's own wind instruments would read, calculated from the real wind and the boat's speed and heading, because weather plugins don't publish these standard paths and chart plotters need them: `environment.wind.speedTrue`, `angleTrueWater`, `speedApparent` and `angleApparent`. Without real wind they are not published. The simulator also publishes the boat's navigation data.

A new wind reading is eased in over a few simulated minutes rather than jumping. The **Conditions** card says which weather is in use and tags each value **Real** with its source, **Not in SignalK**, or **Built-in** when real weather is off.

### Custom polars
The simulator uses a built-in 40 ft cruiser by default. To use your own boat, set **Polar File Path** in the plugin config to a file on the server: a header row of true wind angles, then one row per true wind speed (knots) starting with the wind speed, followed by a boat speed (knots) for each angle.

## Published data
All values are in SignalK units (m/s, radians, meters), from source `signalk-voyage-simulator`, every update interval while the simulation is on, sailing or at rest. Nothing is published while it is off. With real weather on, the `navigation` paths and the four wind instrument paths are published (see Real weather).

| Path | Value |
|---|---|
| `navigation.position` | Simulated position |
| `navigation.headingTrue` | Heading |
| `navigation.courseOverGroundTrue` | Course over ground |
| `navigation.speedOverGround` | Speed over ground |
| `navigation.speedThroughWater` | Boat speed from the polars |
| `navigation.leewayAngle` | Leeway, negative to port |
| `navigation.datetime` | GPS date and time: the system clock in UTC, not advanced by time acceleration |
| `navigation.gnss.type`, `methodQuality`, `integrity` | `GPS`, `GNSS Fix`, `no Integrity checking` |
| `navigation.gnss.satellites` | Satellites used in the fix (those above 10° with SNR over 30) |
| `navigation.gnss.horizontalDilution`, `positionDilution` | HDOP 0.8–1.4, PDOP 1.6 × HDOP |
| `navigation.gnss.antennaAltitude` | About 2 m |
| `navigation.gnss.satellitesInView` | `{ count, satellites: [{ id, elevation, azimuth, SNR }] }`: about 11 GPS satellites that move slowly across the sky on the system clock. As SignalK's NMEA 0183 and 2000 converters publish it; not in the SignalK specification document. |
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

## Usage statistics / Telemetry
Out of simple curiosity and to help further development this app collects and sends anonymous usage statistics which includes the following.

What is sent:
- A random ID generated on first run (not derived from your device, account or anything about you)
- The plugin version, and the Signal K server version
- Node.js major version, operating system and CPU architecture
- App specific settings:
  - which options are switched on: real weather, auto start, setting the destination in SignalK's course, sailing upwind angles and tacking
  - whether a custom polar file is set (never the path itself), and whether the SignalK server offers the Course API to plugins
  - the time acceleration as a range, such as 11-100, not the exact value
- Your IP address is **not** stored with the statistics, so nothing collected can be linked back to you. The server sees it only while handling a request, to detect floods, and keeps an address only if it is blocked for abuse.

What is **not** sent: names, location data/position (including the simulated route and positions), vessel name, MMSI, or ANY other personal data.

Data collected is never given to a 3rd party in any form.

The server that receives this is open source, and its totals are public: [Thoth source](https://github.com/ofernander/thoth) · [live dashboard](https://telemetry.fernander.net/).

>**To turn telemetry off: in the SignalK admin, open **Plugin Config** → **SignalK-Voyage-Simulator** and untick **Send anonymous usage statistics**.**
