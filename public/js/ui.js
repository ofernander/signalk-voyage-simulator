// UI Helper Functions
//
// All text from the server is written with textContent, never innerHTML.
const UI = {
    KNOTS_PER_MS: 1.943844,
    METERS_PER_NM: 1852,

    // Header status: the simulation on or off
    STATUS: {
        simulating: 'Simulating',
        'not-simulating': 'Not simulating'
    },

    // The boat's voyage phase, shown on the Boat controls card
    BOAT_PHASE: {
        idle: 'No voyage',
        sailing: 'Sailing',
        stopped: 'Stopped',
        arrived: 'Arrived'
    },

    // Update status indicator: simulating, not-simulating, or 'offline' with a reason
    updateStatus(kind, text) {
        const indicator = document.querySelector('.status-indicator');
        indicator.querySelector('.status-text').textContent = text || this.STATUS[kind] || kind;
        indicator.querySelector('.status-dot').className = `status-dot ${kind}`;
    },

    setText(id, text) {
        document.getElementById(id).textContent = text;
    },

    // Value with a smaller unit after it, as in the info tiles
    setValue(id, value, unit) {
        const el = document.getElementById(id);
        el.textContent = value;
        if (unit) {
            const span = document.createElement('span');
            span.className = 'info-unit';
            span.textContent = unit;
            el.appendChild(span);
        }
    },

    // Show a message under a form or control group; empty text hides it
    showMessage(id, text, kind) {
        const el = document.getElementById(id);
        el.hidden = !text;
        el.textContent = text || '';
        el.className = `message ${kind || ''}`;
    },

    toggle(id, visible) {
        document.getElementById(id).hidden = !visible;
    },

    knots(ms) {
        return (ms * this.KNOTS_PER_MS).toFixed(1);
    },

    nauticalMiles(meters) {
        const nm = meters / this.METERS_PER_NM;
        return nm < 10 ? nm.toFixed(2) : nm.toFixed(1);
    },

    // Radians to whole degrees, 0–359
    degrees(rad) {
        return ((Math.round(rad * 180 / Math.PI) % 360) + 360) % 360;
    },

    // Signed angle (negative to port) as "45° stbd" / "30° port"
    angleSide(rad) {
        const deg = Math.round(Math.abs(rad) * 180 / Math.PI);
        if (deg === 0 || deg === 180) return `${deg}°`;
        return `${deg}° ${rad < 0 ? 'port' : 'stbd'}`;
    },

    formatPosition(pos) {
        const lat = `${Math.abs(pos.latitude).toFixed(4)}° ${pos.latitude < 0 ? 'S' : 'N'}`;
        const lon = `${Math.abs(pos.longitude).toFixed(4)}° ${pos.longitude < 0 ? 'W' : 'E'}`;
        return `${lat}, ${lon}`;
    },

    // Seconds as "1d 3h", "2h 05m", "4m 10s" or "12s"
    formatDuration(seconds) {
        const s = Math.max(0, Math.round(seconds));
        const d = Math.floor(s / 86400);
        const h = Math.floor((s % 86400) / 3600);
        const m = Math.floor((s % 3600) / 60);
        const pad = (n) => String(n).padStart(2, '0');
        if (d > 0) return `${d}d ${h}h`;
        if (h > 0) return `${h}h ${pad(m)}m`;
        if (m > 0) return `${m}m ${pad(s % 60)}s`;
        return `${s}s`;
    },

    // Which weather is in use, for the Conditions card. feed is the state's
    // weatherFeed: whether real weather is on and, with it, the SignalK source
    // of the wind speed, wind direction, current and waves (null where SignalK
    // has none), and when the real wind was observed.
    weatherSource(feed) {
        if (!feed || !feed.enabled) return 'Weather: Built-in';
        const s = feed.sources || {};
        const hasWind = Boolean(s.windSpeed && s.windDirection);
        const real = [...new Set([s.windSpeed, s.windDirection, s.current, s.waves].filter(Boolean))];
        const missing = [!hasWind && 'wind', !s.current && 'current', !s.waves && 'waves'].filter(Boolean);
        const observed = hasWind && feed.observedAt ? `, wind observed ${this.formatTime(feed.observedAt)}` : '';
        let text = real.length
            ? `Weather: Real, from ${real.join(', ')}${observed}.`
            : 'Weather: Real, but SignalK has no wind, current or wave values yet.';
        if (real.length && missing.length) text += ` Not in SignalK: ${missing.join(', ')}.`;
        if (!hasWind) text += ' The boat waits at zero speed until SignalK has a real wind speed and direction.';
        return text;
    },

    // Tag under a Conditions tile: Built-in when real weather is off;
    // otherwise Real with its SignalK source, or Not in SignalK. A wind tile
    // passes speed and direction sources, which may differ.
    setSourceTag(id, realWeather, source, directionSource = source) {
        const el = document.getElementById(id);
        if (!realWeather) {
            el.textContent = 'Built-in';
            el.className = 'info-tag';
        } else if (source && directionSource) {
            el.textContent = source === directionSource
                ? `Real · ${source}`
                : `Real · speed ${source}, direction ${directionSource}`;
            el.className = 'info-tag real';
        } else {
            el.textContent = 'Not in SignalK';
            el.className = 'info-tag';
        }
    },

    // ISO time as local hours and minutes
    formatTime(iso) {
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    },

    // Point of sail from the true wind angle
    pointOfSail(twa) {
        const deg = Math.abs(twa) * 180 / Math.PI;
        if (deg < 60) return 'Beating';
        if (deg < 120) return 'Reaching';
        return 'Running';
    }
};
