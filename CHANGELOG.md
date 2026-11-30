# Changelog

## 0.1.0 - Unreleased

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
