/**
 * Plugin configuration schema (SignalK admin Plugin Config page).
 *
 * Only the polar file path (it names a file on the server) and the telemetry
 * switch live here.
 * The route, timing, weather and autopilot settings and the voyage controls
 * are in the plugin's webapp and stored by Settings in the data directory —
 * see settings.js for why they are kept apart.
 */
module.exports = {
  type: 'object',
  description: 'Voyages and their settings are controlled from the Voyage Simulator webapp (Webapps menu).',
  properties: {
    polarFile: {
      type: 'string',
      title: 'Polar File Path (advanced)',
      description: 'Path on the server to a polar file: a header row of true wind angles, then one row per true wind speed (knots) with a boat speed for each angle. Leave empty for the built-in 40 ft cruiser.'
    },

    telemetry: {
      type: 'boolean',
      title: 'Send anonymous usage statistics',
      description: 'Sends a small anonymous daily ping with the plugin version, environment and a summary of settings. No vessel name, position or personal data is sent, and your IP address is not stored with it. See "Usage statistics / Telemetry" in the README for the full list.',
      default: true
    }
  }
};
