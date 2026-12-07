const schema = require('./lib/schema');
const Settings = require('./lib/settings');
const VoyageSimulator = require('./lib/simulator');
const { registerRoutes } = require('./lib/routes');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function (app) {
  const plugin = {
    id: 'signalk-voyage-simulator',
    name: 'SignalK-Voyage-Simulator',
    description: 'Simulates a sailing voyage and publishes it to SignalK for plugin and app testing.',

    schema: schema,
    uiSchema: {},

    settings: null,
    simulator: null,

    // Webapp API under /plugins/signalk-voyage-simulator. Handlers resolve the
    // live simulator and settings per request, so they keep working across
    // plugin restarts.
    registerWithRouter: function (router) {
      registerRoutes(router, () => (
        plugin.simulator && plugin.settings ? { simulator: plugin.simulator, settings: plugin.settings } : null
      ));
    },

    start: function (options) {
      const config = options || {};
      app.debug('Starting voyage simulator plugin');

      // Removes the ID file left by the usage statistics in versions up to 0.4.1.
      try { fs.rmSync(path.join(app.getDataDirPath(), 'thoth-install-id'), { force: true }); } catch { /* never affects startup */ }

      try {
        // Before the webapp, voyage settings lived in the plugin config;
        // load() copies them across the first time.
        plugin.settings = new Settings(app);
        plugin.settings.load(config);

        plugin.simulator = new VoyageSimulator(app, {
          providerId: plugin.id,
          settings: plugin.settings,
          polarFile: config.polarFile || (config.boatCharacteristics && config.boatCharacteristics.polarFile)
        });
        plugin.simulator.start();
      } catch (error) {
        app.setPluginError(`Startup error: ${error.message}`);
        app.error('Voyage simulator startup error:', error);
      }
    },

    stop: function () {
      app.debug('Stopping voyage simulator plugin');

      // Saves the voyage so the next start picks it up.
      if (plugin.simulator) {
        plugin.simulator.stop();
        plugin.simulator = null;
      }
      plugin.settings = null;
    }
  };

  return plugin;
};
