# Changelog

## Unreleased

- Simulation on/off switch in the webapp. While it is on (the default), the boat is always published, including at rest from the moment the plugin starts, so test servers have static data without sailing a voyage. Off publishes nothing. The switch is kept across SignalK restarts.
- A stopped or arrived boat is published every update interval at zero speed, with the weather still changing, instead of once.
- The boat controls are now Sail, Stop and Reset, and work only while the simulation is on. Auto start only sails while the simulation is on.
- The header shows Simulating or Not simulating. The boat's state, the route and the boat controls are together in one Boat card.
- New API routes `POST /api/simulation/start` and `POST /api/simulation/stop`.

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
