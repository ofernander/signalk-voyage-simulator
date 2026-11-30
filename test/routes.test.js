/**
 * Routes tests — access levels, validation and responses, using a fake
 * router/request/response and a fake simulator. A real Settings store in a
 * temp dir is used so validation and persistence are the real thing.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { registerRoutes, readJson } = require('../plugin/lib/routes');
const Settings = require('../plugin/lib/settings');

/** Fake router recording each route's method, path and access level. */
function fakeRouter({ withAccess = true } = {}) {
  const routes = {};
  const scoped = (level) => {
    const add = (method) => (p, h) => { routes[`${method} ${p}`] = { level, handler: h }; };
    return { get: add('GET'), post: add('POST'), put: add('PUT'), delete: add('DELETE') };
  };
  const router = scoped('admin');
  if (withAccess) router.access = (level) => scoped(level);
  return { router, routes };
}

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(obj) { this.body = obj; return this; }
  };
}

function fakeSimulator(over = {}) {
  const calls = [];
  return {
    calls,
    getState: () => ({ phase: 'idle', voyage: null }),
    newVoyage: () => { calls.push('start'); return { ok: true }; },
    resetVoyage: () => { calls.push('reset'); return { ok: true }; },
    pause: () => { calls.push('pause'); return { ok: true }; },
    resume: () => { calls.push('resume'); return { ok: true }; },
    ...over
  };
}

function setup(t, { running = true, simulator = fakeSimulator(), withAccess = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-sim-routes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = new Settings({ debug: () => {}, error: () => {}, getDataDirPath: () => dir });
  settings.load();
  const { router, routes } = fakeRouter({ withAccess });
  registerRoutes(router, () => (running ? { simulator, settings } : null));
  const call = async (key, body) => {
    const res = fakeRes();
    await routes[key].handler({ body }, res);
    return res;
  };
  return { routes, call, simulator, settings };
}

// --- access levels -------------------------------------------------------------

test('access levels: state readonly, voyage controls readwrite, settings admin', (t) => {
  const { routes } = setup(t);
  assert.equal(routes['GET /api/state'].level, 'readonly');
  assert.equal(routes['POST /api/voyage/start'].level, 'readwrite');
  assert.equal(routes['POST /api/voyage/reset'].level, 'readwrite');
  assert.equal(routes['POST /api/voyage/pause'].level, 'readwrite');
  assert.equal(routes['POST /api/voyage/resume'].level, 'readwrite');
  assert.equal(routes['PUT /api/settings'].level, 'admin');
});

test('servers without router.access get every route admin-only', (t) => {
  const { routes } = setup(t, { withAccess: false });
  for (const r of Object.values(routes)) assert.equal(r.level, 'admin');
});

// --- responses -----------------------------------------------------------------

test('every route answers 503 while the plugin is not running', async (t) => {
  const { routes, call } = setup(t, { running: false });
  for (const key of Object.keys(routes)) {
    const res = await call(key, {});
    assert.equal(res.statusCode, 503, key);
    assert.equal(res.body.error, 'not_running');
  }
});

test('state includes the simulator snapshot and the settings', async (t) => {
  const { call } = setup(t);
  const res = await call('GET /api/state');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.phase, 'idle');
  assert.equal(res.body.settings.autoStart, false);
});

test('voyage controls call the simulator', async (t) => {
  const { call, simulator } = setup(t);
  for (const action of ['start', 'reset', 'pause', 'resume']) {
    const res = await call(`POST /api/voyage/${action}`);
    assert.equal(res.statusCode, 200, action);
    assert.equal(res.body.ok, true);
  }
  assert.deepEqual(simulator.calls, ['start', 'reset', 'pause', 'resume']);
});

test('pause and resume in the wrong phase answer 409', async (t) => {
  const simulator = fakeSimulator({
    pause: () => ({ ok: false, error: 'not_sailing' }),
    resume: () => ({ ok: false, error: 'not_paused' })
  });
  const { call } = setup(t, { simulator });
  assert.equal((await call('POST /api/voyage/pause')).body.error, 'not_sailing');
  assert.equal((await call('POST /api/voyage/resume')).statusCode, 409);
});

test('reset with no voyage answers 409', async (t) => {
  const { call } = setup(t, { simulator: fakeSimulator({ resetVoyage: () => ({ ok: false, error: 'no_voyage' }) }) });
  const res = await call('POST /api/voyage/reset');
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, 'no_voyage');
});

test('a simulator error answers 500 with its message', async (t) => {
  const simulator = fakeSimulator({ newVoyage: () => { throw new Error('boom'); } });
  const { call } = setup(t, { simulator });
  const res = await call('POST /api/voyage/start');
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.message, 'boom');
});

test('settings updates are validated and saved', async (t) => {
  const { call, settings } = setup(t);
  const ok = await call('PUT /api/settings', { timeAcceleration: 25, endPosition: '40, -70' });
  assert.equal(ok.statusCode, 200);
  assert.equal(settings.get().timeAcceleration, 25);
  assert.equal(ok.body.settings.endPosition, '40, -70');

  const bad = await call('PUT /api/settings', { startPosition: 'nowhere' });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.error, 'invalid_settings');
});

// --- readJson ------------------------------------------------------------------

test('readJson reads a raw request stream', async () => {
  const req = Readable.from([Buffer.from('{"a":1}')]);
  assert.deepEqual(await readJson(req), { a: 1 });
});

test('readJson rejects arrays and bad JSON', async () => {
  await assert.rejects(readJson({ body: [] }), /JSON object/);
  await assert.rejects(readJson({ body: '{nope' }), /not valid JSON/);
});
