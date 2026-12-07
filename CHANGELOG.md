# Changelog

## Unreleased

- Anonymous usage statistics: once a day the plugin sends a random install ID, its version, the Signal K server and Node.js versions, OS, CPU architecture and a few settings (see "Usage statistics / Telemetry" in the README). Turn it off with **Send anonymous usage statistics** in the plugin config.
- Fixed: setting the voyage destination in SignalK's course failed with "Unable to retrieve vessel position!" when a saved voyage was restored at startup, or an auto-started voyage sailed straight away, because the server needs the boat's position first. The destination is now set right after the simulator publishes its position. A voyage restored while the simulation is off gets its destination when the simulation is started.

## 0.3.0

- Simulated GPS receiver data on every update while simulating: `navigation.datetime` from the system clock (UTC, not advanced by time acceleration), and `navigation.gnss` type, fix quality, integrity, satellites used, HDOP, PDOP, antenna altitude and satellites in view. The satellites move slowly across the sky, so the numbers change like a real receiver's.
- The App Store listing recommends [Virtual Weather Sensors](https://github.com/NearlCrews/signalk-virtual-weather-sensors) as a companion plugin for real weather.

## 0.2.0

- Simulation on/off switch in the webapp. While it is on (the default), the boat is always published, including at rest from the moment the plugin starts, so test servers have static data without sailing a voyage. Off publishes nothing. The switch is kept across SignalK restarts. Stopping the simulation while the boat is sailing and starting it again carries on sailing from where it was.
- A stopped or arrived boat is published every update interval at zero speed, with the weather still changing, instead of once.
- The boat controls are now Sail, Stop and Reset, and work only while the simulation is on. Sail uses the route in the boxes: a changed route starts a new voyage from its start position, without pressing Reset first, and asks before discarding progress on the current voyage, as Reset does. Auto start only sails while the simulation is on.
- The header shows Simulating or Not simulating. The boat's state, the route and the boat controls are together in one Boat card.
- New API routes `POST /api/simulation/start` and `POST /api/simulation/stop`.
- Real weather: a **Use real weather from SignalK** setting (off by default, built-in weather otherwise) sails the boat in the wind, current and waves a weather plugin such as Virtual Weather Sensors publishes to SignalK for the boat's position. Only real values are used, never mixed with built-in weather: without a real wind speed and direction the boat waits at zero speed. With real weather on the simulator does not republish the weather; it publishes navigation data and the boat's own wind instrument readings (true and apparent wind speed and angle), calculated from the real wind and the boat's movement. The built-in weather settings are greyed out while it is on. Wind changes are eased in. The Conditions card says which weather is in use and tags each value Real with its source, Not in SignalK, or Built-in.

## 0.1.2

- The webapp header and browser tab use the new app icon.
- Smaller App Store screenshot.

## 0.1.1

- New app icon.

## 0.1.0

First release.

- Simulates a sailing voyage from a start position to a destination and publishes it to SignalK as live data.
- Webapp inside the SignalK admin, or full screen at `/signalk-voyage-simulator/`: start, stop and reset voyages, watch live boat and weather data, and edit settings.
- Boat speed from a polar table, built in or loaded from a file, with leeway and current.
- Sets the voyage destination in SignalK's Course API, so navigation apps follow it (can be turned off).
- Automatic tacking when the destination is upwind.
- Synthetic wind, current and waves with configurable ranges.
- Time acceleration up to 1000×, changeable mid-voyage.
- Stopping publishes zero speed so charts stop moving the boat.
- Voyages keep their progress across SignalK restarts and wait stopped until started. Optional auto start sails on, or starts a new voyage, when the plugin starts.
- Settings from earlier test builds' plugin config are copied into the webapp settings on first start.
- App Store icon and screenshot.
