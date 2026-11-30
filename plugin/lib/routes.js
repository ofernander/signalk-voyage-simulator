/**
 * Routes — the REST API the webapp calls, mounted by SignalK at
 * /plugins/signalk-voyage-simulator.
 *
 *   GET  /api/state          readonly   phase, voyage, wind, current, settings
 *   POST /api/voyage/start   readwrite  start a new voyage on the settings route
 *   POST /api/voyage/reset   readwrite  sail the current voyage again from its start
 *   POST /api/voyage/pause   readwrite  pause the sailing voyage
 *   POST /api/voyage/resume  readwrite  resume the paused voyage
 *   PUT  /api/settings       admin      partial settings object
 *
 * SignalK makes plugin routes admin-only unless they are registered through
 * router.access(level) (signalk-server docs/develop/plugins/README.md). Older
 * servers without router.access get every route admin-only — safe, just less
 * convenient for crew.
 *
 * The router is registered once, but the plugin can be stopped and restarted
 * (every config save does that), so handlers look up the live simulator and
 * settings at request time via getContext() and answer 503 while the plugin
 * is not running.
 */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * @param {object} router      SignalK plugin router (Express)
 * @param {Function} getContext  () => { simulator, settings } | null
 */
function registerRoutes(router, getContext) {
  const at = (level) => (typeof router.access === 'function' ? router.access(level) : router);

  at('readonly').get('/api/state', handler(getContext, async (ctx) => {
    return [200, snapshot(ctx)];
  }));

  at('readwrite').post('/api/voyage/start', handler(getContext, async (ctx) => {
    ctx.simulator.newVoyage();
    return [200, { ok: true, state: snapshot(ctx) }];
  }));

  at('readwrite').post('/api/voyage/reset', handler(getContext, async (ctx) => {
    const r = ctx.simulator.resetVoyage();
    if (!r.ok) return [409, { error: r.error, message: 'There is no voyage to reset.', state: snapshot(ctx) }];
    return [200, { ok: true, state: snapshot(ctx) }];
  }));

  at('readwrite').post('/api/voyage/pause', handler(getContext, async (ctx) => {
    const r = ctx.simulator.pause();
    if (!r.ok) return [409, { error: r.error, message: 'No voyage is sailing.', state: snapshot(ctx) }];
    return [200, { ok: true, state: snapshot(ctx) }];
  }));

  at('readwrite').post('/api/voyage/resume', handler(getContext, async (ctx) => {
    const r = ctx.simulator.resume();
    if (!r.ok) return [409, { error: r.error, message: 'No voyage is paused.', state: snapshot(ctx) }];
    return [200, { ok: true, state: snapshot(ctx) }];
  }));

  // Admin only: registered directly, without access().
  router.put('/api/settings', handler(getContext, async (ctx, body) => {
    const r = ctx.settings.update(body);
    if (!r.ok) return [400, { error: 'invalid_settings', errors: r.errors }];
    return [200, { ok: true, settings: r.settings, state: snapshot(ctx) }];
  }, { body: true }));
}

function snapshot({ simulator, settings }) {
  return { ...simulator.getState(), settings: settings.get() };
}

/**
 * Wrap a route: resolve the running plugin, parse the JSON body when asked,
 * and turn [status, json] (or a thrown error) into a response.
 */
function handler(getContext, fn, { body: wantsBody = false } = {}) {
  return async (req, res) => {
    try {
      const ctx = getContext();
      if (!ctx) {
        return send(res, 503, { error: 'not_running', message: 'The Voyage Simulator plugin is not running. Check that it is enabled.' });
      }
      let body = {};
      if (wantsBody) {
        try {
          body = await readJson(req);
        } catch (error) {
          return send(res, 400, { error: 'invalid_body', message: error.message });
        }
      }
      const [status, json] = await fn(ctx, body);
      return send(res, status, json);
    } catch (error) {
      return send(res, 500, { error: 'internal_error', message: error.message });
    }
  };
}

function send(res, status, json) {
  res.status(status).json(json);
}

/**
 * The request's JSON body as an object. Uses req.body when the server already
 * parsed it; otherwise reads the stream (whether SignalK parses JSON for plugin
 * routes is not documented, so both are handled).
 */
async function readJson(req) {
  let value = req.body;
  if (value === undefined || Buffer.isBuffer(value)) {
    const raw = Buffer.isBuffer(value) ? value : await readStream(req);
    const text = raw.toString('utf8').trim();
    if (text === '') return {};
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error('Body is not valid JSON');
    }
  } else if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('Body is not valid JSON');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Body must be a JSON object');
  }
  return value;
}

function readStream(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

module.exports = { registerRoutes, readJson };
