/**
 * SignalK SignalK-Voyage-Simulator Plugin
 * Main entry point
 */

const schema = require('./lib/schema');
const VoyageSimulator = require('./lib/simulator');

module.exports = function (app) {
  let plugin = {};
  let simulator = null;

  plugin.id = 'signalk-voyage-simulator';
  plugin.name = 'SignalK-Voyage-Simulator';
  plugin.description = 'Simulates boat voyages for plugin testing';

  plugin.schema = schema;

  plugin.start = function (options) {
    app.debug('SignalK-Voyage-Simulator plugin starting');

    // Create and start simulator
    simulator = new VoyageSimulator(app, options);
    simulator.start();
  };

  plugin.stop = function () {
    app.debug('SignalK-Voyage-Simulator plugin stopping');
    
    if (simulator) {
      simulator.stop();
      simulator = null;
    }
  };

  return plugin;
};