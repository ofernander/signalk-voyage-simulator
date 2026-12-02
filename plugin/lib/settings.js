/**
 * Settings — voyage settings owned by the webapp, stored as settings.json in
 * the plugin's data directory.
 *
 * Kept apart from SignalK's plugin config on purpose: the admin Plugin Config
 * form and the webapp would otherwise both write the same object and could
 * overwrite each other, and changes here apply live (the simulator reads them
 * every tick) without restarting the plugin mid-voyage. The plugin config
 * keeps only the polar file path, which names a file on the server.
 *
 * Before the webapp existed these settings lived in the plugin config. The
 * first load with no settings.json copies them across (see fromLegacyConfig).
 */
const fs = require('node:fs');
const path = require('node:path');

/** Every setting: default value and validation rule. */
const FIELDS = {
  autoStart:        { type: 'boolean', default: false },
  simulating:       { type: 'boolean', default: true },     // master switch: publish anything at all
  startPosition:    { type: 'position', default: '37.8, -122.4' },
  endPosition:      { type: 'position', default: '38.0, -122.0' },
  updateInterval:   { type: 'number', default: 1, min: 0.1, max: 60 },      // seconds
  timeAcceleration: { type: 'number', default: 1, min: 0.1, max: 1000 },    // × real time
  useRealWeather:   { type: 'boolean', default: false },   // real weather from SignalK instead of built-in weather
  windSpeedMin:     { type: 'number', default: 3, min: 0, max: 50 },        // m/s
  windSpeedMax:     { type: 'number', default: 8, min: 0, max: 50 },        // m/s
  windDirection:    { type: 'number', default: 270, min: 0, max: 360 },     // degrees true, from
  windVariation:    { type: 'number', default: 30, min: 0, max: 180 },      // ± degrees
  currentSpeed:     { type: 'number', default: 0.2, min: 0, max: 10 },      // m/s
  currentDirection: { type: 'number', default: 180, min: 0, max: 360 },     // degrees true, toward
  waveHeight:       { type: 'number', default: 1, min: 0, max: 20 },        // meters
  autoTack:         { type: 'boolean', default: true },
  targetVMG:        { type: 'boolean', default: true },
  setCourse:        { type: 'boolean', default: true }     // set the destination in SignalK's Course API
};

function defaults() {
  const out = {};
  for (const [key, rule] of Object.entries(FIELDS)) out[key] = rule.default;
  return out;
}

/** Parse "lat, lon" into { latitude, longitude }. Throws on anything else. */
function parsePosition(text, label = 'Position') {
  const parts = typeof text === 'string' ? text.split(',').map((s) => Number.parseFloat(s)) : [];
  const [latitude, longitude] = parts;
  if (parts.length !== 2 || !(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) {
    throw new Error(`${label} must be "latitude, longitude", got "${text}"`);
  }
  return { latitude, longitude };
}

/** Validate one value against its rule. Returns an error string or null. */
function checkField(key, value) {
  const rule = FIELDS[key];
  if (!rule) return `unknown setting "${key}"`;
  switch (rule.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : `${key} must be true or false`;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${key} must be a number`;
      if (value < rule.min || value > rule.max) return `${key} must be between ${rule.min} and ${rule.max}`;
      return null;
    case 'position':
      try {
        parsePosition(value, key);
        return null;
      } catch (error) {
        return error.message;
      }
    default:
      return `${key} has no rule`;
  }
}

/** Rules that span fields, checked on the merged result. */
function checkCombined(values) {
  return values.windSpeedMin > values.windSpeedMax
    ? ['windSpeedMin must not be greater than windSpeedMax']
    : [];
}

/**
 * Validate a partial update. Every key must be known and valid; nothing is
 * applied unless all are.
 * @returns {{ ok: true } | { ok: false, errors: string[] }}
 */
function validate(partial) {
  if (!partial || typeof partial !== 'object' || Array.isArray(partial)) {
    return { ok: false, errors: ['settings must be an object'] };
  }
  const errors = Object.entries(partial)
    .map(([key, value]) => checkField(key, value))
    .filter(Boolean);
  return errors.length ? { ok: false, errors } : { ok: true };
}

/**
 * Voyage settings from a pre-webapp plugin config (flat route and timing
 * options, nested weatherConditions and routeOptions). Only keys present in
 * the old config are returned.
 */
function fromLegacyConfig(options) {
  const o = options || {};
  const candidates = {
    startPosition: o.startPosition,
    endPosition: o.endPosition,
    updateInterval: o.updateInterval,
    timeAcceleration: o.timeAcceleration,
    ...(o.weatherConditions || {}),
    ...(o.routeOptions || {})
  };
  const out = {};
  for (const [key, value] of Object.entries(candidates)) {
    if (key in FIELDS && value !== undefined) out[key] = value;
  }
  return out;
}

class Settings {
  constructor(app) {
    this.app = app;
    this.filePath = path.join(app.getDataDirPath(), 'settings.json');
    this.values = defaults();
  }

  /**
   * Load from disk. A missing file means defaults, seeded from legacyOptions
   * (the plugin config) if given and saved so the copy happens once. An
   * unreadable file or an invalid individual value falls back to the default
   * for that value, logged, so a hand-edited typo never stops the plugin.
   */
  load(legacyOptions) {
    let stored;
    try {
      stored = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.app.error(`[Settings] could not read ${this.filePath} (${error.message}) — using defaults`);
        this.values = defaults();
        return this.values;
      }
      stored = fromLegacyConfig(legacyOptions);
      if (Object.keys(stored).length > 0) {
        this.app.debug('[Settings] copying voyage settings from the plugin config');
      }
      this.values = this.merge(stored);
      this.write(this.values);
      return this.values;
    }

    this.values = this.merge(stored);
    return this.values;
  }

  /** Defaults overlaid with each valid stored value; invalid ones are logged and skipped. */
  merge(stored) {
    const values = defaults();
    for (const [key, value] of Object.entries(stored || {})) {
      const problem = checkField(key, value);
      if (problem) {
        this.app.error(`[Settings] ignoring stored value: ${problem}`);
        continue;
      }
      values[key] = value;
    }
    if (checkCombined(values).length) {
      this.app.error('[Settings] ignoring stored wind speed range: min is greater than max');
      values.windSpeedMin = FIELDS.windSpeedMin.default;
      values.windSpeedMax = FIELDS.windSpeedMax.default;
    }
    return values;
  }

  /** Current settings (a copy). */
  get() {
    return { ...this.values };
  }

  /**
   * Validate and apply a partial update, then persist. All-or-nothing.
   * @returns {{ ok: true, settings: object } | { ok: false, errors: string[] }}
   */
  update(partial) {
    const result = validate(partial);
    if (!result.ok) return result;

    const next = { ...this.values, ...partial };
    const combined = checkCombined(next);
    if (combined.length) return { ok: false, errors: combined };

    const error = this.write(next);
    if (error) return { ok: false, errors: [`could not save settings: ${error}`] };
    this.values = next;
    return { ok: true, settings: this.get() };
  }

  /** Write-then-rename so a crash mid-write cannot leave a truncated file. Returns an error message or null. */
  write(values) {
    try {
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(values, null, 2));
      fs.renameSync(tmp, this.filePath);
      return null;
    } catch (error) {
      this.app.error(`[Settings] could not save: ${error.message}`);
      return error.message;
    }
  }
}

module.exports = Settings;
module.exports.FIELDS = FIELDS;
module.exports.defaults = defaults;
module.exports.validate = validate;
module.exports.parsePosition = parsePosition;
module.exports.fromLegacyConfig = fromLegacyConfig;
