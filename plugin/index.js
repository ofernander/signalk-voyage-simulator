const schema = require('./lib/schema');
const VoyageSimulator = require('./lib/simulator');

module.exports = function (app) {
  const plugin = {
    id: 'signalk-voyage-simulator',
    name: 'SignalK-Voyage-Simulator',
    description: 'Simulates a sailing voyage and publishes it to SignalK for plugin and app testing.',

    schema: schema,
    uiSchema: {},

    simulator: null,

    start: function (options) {
      app.debug('Starting voyage simulator plugin');

      try {
        plugin.simulator = new VoyageSimulator(app, options || {});
        plugin.simulator.start();
      } catch (error) {
        app.setPluginError(`Startup error: ${error.message}`);
        app.error('Voyage simulator startup error:', error);
      }
    },

    stop: function () {
      app.debug('Stopping voyage simulator plugin');

      // Saves voyage state so the next start resumes where it left off.
      if (plugin.simulator) {
        plugin.simulator.stop();
        plugin.simulator = null;
      }
    }
  };

  return plugin;
};
