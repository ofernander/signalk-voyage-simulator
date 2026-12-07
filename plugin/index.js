const schema = require('./lib/schema');
const Settings = require('./lib/settings');
const VoyageSimulator = require('./lib/simulator');
const { registerRoutes } = require('./lib/routes');
const thoth = require('./lib/thoth-client.cjs');
const { version } = require('../package.json');

/** Time acceleration as a coarse bucket, so installs share values. */
function accelerationBucket(x) {
  if (x < 1) return '<1';
  if (x === 1) return '1';
  if (x <= 10) return '2-10';
  if (x <= 100) return '11-100';
  return '101-1000';
}

/**
 * Anonymous usage fields for Thoth (README "Usage statistics"). Called at
 * every ping, so it reports current settings. Settings are left out until the
 * plugin has loaded them.
 */
function telemetryFields({ options = {}, settings }, app) {
  const polarFile = options.polarFile || (options.boatCharacteristics && options.boatCharacteristics.polarFile);
  const fields = {
    customPolars: typeof polarFile === 'string' && polarFile.trim() !== '',
    courseApi: typeof app.setDestination === 'function'
  };
  if (settings) {
    const s = settings.get();
    fields.realWeather = s.useRealWeather;
    fields.autoStart = s.autoStart;
    fields.setCourse = s.setCourse;
    fields.targetVMG = s.targetVMG;
    fields.autoTack = s.autoTack;
    fields.timeAcceleration = accelerationBucket(s.timeAcceleration);
  }
  return fields;
}

module.exports = function (app) {
  const plugin = {
    id: 'signalk-voyage-simulator',
    name: 'SignalK-Voyage-Simulator',
    description: 'Simulates a sailing voyage and publishes it to SignalK for plugin and app testing.',

    schema: schema,
    uiSchema: {},

    options: {},
    settings: null,
    simulator: null,
    telemetry: null,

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
      plugin.options = config;
      app.debug('Starting voyage simulator plugin');

      // Before the simulator, so installs whose simulator fails to start are still counted
      startTelemetry();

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

      if (plugin.telemetry) {
        plugin.telemetry.stop();
        plugin.telemetry = null;
      }

      // Saves the voyage so the next start picks it up.
      if (plugin.simulator) {
        plugin.simulator.stop();
        plugin.simulator = null;
      }
      plugin.settings = null;
    }
  };

  /**
   * Anonymous daily usage ping (thoth-client.cjs, copied verbatim from the
   * Thoth repo). Never awaited and never allowed to affect the plugin.
   */
  function startTelemetry() {
    if (plugin.telemetry) plugin.telemetry.stop();
    plugin.telemetry = null;
    try {
      plugin.telemetry = thoth.start({
        app: 'signalk-voyage-simulator',
        version,
        dataDir: app.getDataDirPath(),
        enabled: plugin.options.telemetry !== false,
        // Not part of the typed plugin API; the client drops it unless it's a string.
        core: { skVersion: app.config && app.config.version },
        custom: () => telemetryFields(plugin, app),
        debug: (msg) => app.debug(msg)
      });
    } catch (error) {
      app.debug(`thoth: not started, ${error.message}`);
    }
  }

  return plugin;
};

module.exports.telemetryFields = telemetryFields;
module.exports.accelerationBucket = accelerationBucket;
