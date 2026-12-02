/**
 * SignalK Voyage Simulator - API client
 *
 * Talks only to the plugin's own REST API (plugin/lib/routes.js), mounted by
 * SignalK at /plugins/signalk-voyage-simulator. Requests use the browser's
 * SignalK login cookie (same origin). Every call resolves to
 * { ok, status, data }; it never throws.
 */
const Api = {
    BASE: '/plugins/signalk-voyage-simulator/api',

    async request(method, path, body) {
        let res;
        try {
            res = await fetch(this.BASE + path, {
                method,
                headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
                body: body === undefined ? undefined : JSON.stringify(body),
                credentials: 'same-origin'
            });
        } catch {
            return { ok: false, status: 0, data: {} };
        }
        let data = null;
        try { data = await res.json(); } catch { /* non-JSON, e.g. a login page */ }
        return { ok: res.ok, status: res.status, data: data || {} };
    },

    getState() {
        return this.request('GET', '/state');
    },

    startSimulation() {
        return this.request('POST', '/simulation/start');
    },

    stopSimulation() {
        return this.request('POST', '/simulation/stop');
    },

    startVoyage() {
        return this.request('POST', '/voyage/start');
    },

    stopVoyage() {
        return this.request('POST', '/voyage/stop');
    },

    resetVoyage() {
        return this.request('POST', '/voyage/reset');
    },

    saveSettings(partial) {
        return this.request('PUT', '/settings', partial);
    },

    /** Human message for a failed request. */
    errorMessage(r) {
        if (r.status === 0) return 'Cannot reach the SignalK server.';
        if (r.status === 401 || r.status === 403) return 'Your SignalK login does not allow this. Settings need an admin login.';
        if (Array.isArray(r.data.errors) && r.data.errors.length) return r.data.errors.join('. ');
        return r.data.message || `Request failed (${r.status}).`;
    }
};
