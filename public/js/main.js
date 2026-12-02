/**
 * SignalK Voyage Simulator - Main Application
 *
 * Polls GET /api/state every POLL_MS and renders the simulation status, the
 * voyage, conditions and settings. The Simulation button turns publishing on
 * or off; the boat buttons (Sail, Stop, Reset) call the voyage routes and are
 * disabled while the simulation is off. Two forms edit settings: the route
 * form on the Voyage tab (saved when Sail or Reset is pressed) and the
 * Settings tab. Both send only the fields that changed, and while a form has
 * unsaved edits, polling does not overwrite it.
 */
const POLL_MS = 1000;

class VoyageApp {
    constructor() {
        this.state = null;
        this.settings = null;     // last settings from the server
        this.busy = false;        // a button request is in flight
        this.settingsForm = document.getElementById('settingsForm');
        this.routeForm = document.getElementById('routeForm');
        this.dirty = new Set();   // forms with unsaved edits; polling leaves them alone
        this.init();
    }

    init() {
        this.setupTabs();
        this.setupControls();
        this.setupSettingsForm();
        this.setupRouteForm();
        this.refresh();
        setInterval(() => this.refresh(), POLL_MS);
    }

    setupTabs() {
        const tabs = document.querySelectorAll('.tab');
        const tabContents = document.querySelectorAll('.tab-content');

        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                tabs.forEach(t => t.classList.remove('active'));
                tabContents.forEach(c => c.classList.remove('active'));
                tab.classList.add('active');
                document.getElementById(tab.dataset.tab).classList.add('active');
            });
        });
    }

    // --- state -----------------------------------------------------------------

    async refresh() {
        const r = await Api.getState();
        if (!r.ok) {
            this.state = null;
            const text = r.status === 503 ? 'Plugin not running' : 'Disconnected';
            UI.updateStatus('offline', text);
            this.renderControls();
            return;
        }
        this.state = r.data;
        this.render();
    }

    render() {
        const { simulating, voyage } = this.state;
        UI.updateStatus(simulating ? 'simulating' : 'not-simulating');
        this.renderControls();
        this.renderVoyage(voyage);
        this.renderConditions(voyage ? this.state : null);

        this.settings = this.state.settings;
        for (const form of [this.routeForm, this.settingsForm]) {
            if (!this.dirty.has(form)) this.fillForm(form, this.settings);
        }
    }

    renderControls() {
        const known = Boolean(this.state);
        const simulating = known && this.state.simulating;
        const phase = known ? this.state.phase : null;

        const toggle = document.getElementById('btnSimulation');
        toggle.disabled = this.busy || !known;
        toggle.textContent = simulating ? 'Stop simulation' : 'Start simulation';
        toggle.className = `btn ${simulating ? 'btn-secondary' : 'btn-primary'}`;
        UI.setText('simulationSummary', !known
            ? 'Waiting for the plugin.'
            : simulating
                ? 'Publishing the boat and conditions to SignalK every update interval.'
                : 'Nothing is published. Start the simulation to send data to SignalK.');

        document.getElementById('btnStart').disabled = this.busy || !simulating || phase === 'sailing';
        document.getElementById('btnStop').disabled = this.busy || !simulating || phase !== 'sailing';
        document.getElementById('btnReset').disabled = this.busy || !simulating;
        UI.setText('boatPhase', !known
            ? ''
            : simulating
                ? `Boat: ${UI.BOAT_PHASE[phase]}`
                : 'Start the simulation to use the boat controls.');
    }

    renderVoyage(voyage) {
        UI.toggle('boatEmpty', !voyage);
        UI.toggle('boatGrid', Boolean(voyage));
        if (!voyage) {
            UI.setText('routeSummary', 'No voyage yet. Start the simulation to put the boat at the start position.');
            return;
        }

        UI.setText('routeSummary', `${UI.formatPosition(voyage.start)}  →  ${UI.formatPosition(voyage.destination)}`);
        UI.setText('vPosition', UI.formatPosition(voyage.position));
        UI.setValue('vSog', UI.knots(voyage.sog), 'kn');
        UI.setText('vStw', `Through water ${UI.knots(voyage.stw)} kn`);
        UI.setValue('vHeading', UI.degrees(voyage.heading), '°T');
        UI.setText('vCog', `Course over ground ${UI.degrees(voyage.cog)}°T`);
        UI.setValue('vDistance', UI.nauticalMiles(voyage.distanceToGo), 'nm');
        UI.setText('vTimeToGo', voyage.timeToGo === null ? '' : `About ${UI.formatDuration(voyage.timeToGo)} to go`);
        UI.setText('vElapsed', UI.formatDuration(voyage.elapsed));

        if (!this.state.wind) {
            // No wind (real weather with no real wind): no tack or point of sail
            UI.setText('vTack', '—');
            UI.setText('vLeeway', 'No wind');
            return;
        }
        const twa = this.state.wind.angleTrue;
        UI.setText('vTack', `${twa < 0 ? 'Port' : 'Starboard'} tack`);
        UI.setText('vLeeway', `${UI.pointOfSail(twa)} · leeway ${UI.angleSide(voyage.leeway)}`);
    }

    renderConditions(state) {
        UI.toggle('conditionsEmpty', !state);
        UI.toggle('conditionsGrid', Boolean(state));
        if (!state) return;

        UI.setText('conditionsSource', UI.weatherSource(state.weatherFeed));

        // wind, current and waveHeight are null when real weather has none of them
        const { wind, current } = state;
        if (wind) {
            UI.setValue('wTrue', UI.knots(wind.speedTrue), `kn from ${UI.degrees(wind.directionTrue)}°T`);
            UI.setText('wTrueAngle', `Angle ${UI.angleSide(wind.angleTrue)}`);
            UI.setValue('wApparent', UI.knots(wind.speedApparent), 'kn');
            UI.setText('wApparentAngle', `Angle ${UI.angleSide(wind.angleApparent)}`);
        } else {
            UI.setText('wTrue', '—');
            UI.setText('wTrueAngle', '');
            UI.setText('wApparent', '—');
            UI.setText('wApparentAngle', '');
        }
        if (current) {
            UI.setValue('cCurrent', UI.knots(current.drift), `kn toward ${UI.degrees(current.setTrue)}°T`);
        } else {
            UI.setText('cCurrent', '—');
        }
        if (state.waveHeight === null) {
            UI.setText('cWaves', '—');
        } else {
            UI.setValue('cWaves', state.waveHeight.toFixed(1), 'm');
        }

        const feed = state.weatherFeed || {};
        const sources = feed.sources || {};
        UI.setSourceTag('wTrueSource', feed.enabled, sources.windSpeed, sources.windDirection);
        UI.setSourceTag('wApparentSource', feed.enabled, sources.windSpeed, sources.windDirection);
        UI.setSourceTag('cCurrentSource', feed.enabled, sources.current);
        UI.setSourceTag('cWavesSource', feed.enabled, sources.waves);
    }

    // --- voyage controls -------------------------------------------------------

    setupControls() {
        document.getElementById('btnSimulation').addEventListener('click', () => {
            if (this.state && this.state.simulating) {
                this.command(() => Api.stopSimulation(), 'Simulation stopped. Nothing is published.', 'simulationMessage');
            } else {
                this.command(() => Api.startSimulation(), 'Simulation started.', 'simulationMessage');
            }
        });

        // Sail and Reset save the route boxes first: Sail uses them when it
        // begins a new voyage, Reset always moves the boat to their start.
        document.getElementById('btnStart').addEventListener('click', () => {
            const carryOn = this.state && this.state.phase === 'stopped' && this.routeMatchesVoyage();
            if (!carryOn && this.voyageUnderWay()
                && !window.confirm('Start a new voyage from the start position? Progress on this voyage is lost.')) return;
            this.command(() => this.withRouteSaved(() => Api.startVoyage()), carryOn ? 'Sailing on.' : 'New voyage started.');
        });
        document.getElementById('btnStop').addEventListener('click', () => {
            this.command(() => Api.stopVoyage(), 'Stopped.');
        });
        document.getElementById('btnReset').addEventListener('click', () => {
            if (this.voyageUnderWay()
                && !window.confirm('Move the boat back to the start position? Progress on this voyage is lost.')) return;
            this.command(() => this.withRouteSaved(() => Api.resetVoyage()), 'Boat moved to the start position. Press Sail to set off.');
        });
    }

    /** True when the voyage has progress that Sail on a new route or Reset would lose. */
    voyageUnderWay() {
        const voyage = this.state && this.state.voyage;
        return Boolean(voyage) && this.state.phase !== 'arrived' && voyage.elapsed > 0;
    }

    /** True when the route boxes hold the current voyage's start and destination. */
    routeMatchesVoyage() {
        const voyage = this.state && this.state.voyage;
        if (!voyage) return false;
        const parse = (name) => this.routeForm.elements[name].value.split(',').map((s) => Number.parseFloat(s));
        const [startLat, startLon] = parse('startPosition');
        const [endLat, endLon] = parse('endPosition');
        return startLat === voyage.start.latitude && startLon === voyage.start.longitude
            && endLat === voyage.destination.latitude && endLon === voyage.destination.longitude;
    }

    /** Save changed route boxes, then make the call. Resolves like an Api call. */
    async withRouteSaved(call) {
        const saved = await this.saveRoute();
        return saved.ok ? call() : saved;
    }

    async command(call, successText, messageId = 'controlMessage') {
        this.busy = true;
        this.renderControls();
        const r = await call();
        this.busy = false;
        UI.showMessage(messageId, r.ok ? successText : Api.errorMessage(r), r.ok ? 'success' : 'error');
        if (r.data.state) {
            this.state = r.data.state;
            this.render();
        } else {
            this.renderControls();
        }
    }

    // --- forms -----------------------------------------------------------------

    setupRouteForm() {
        this.routeForm.addEventListener('input', () => this.dirty.add(this.routeForm));
    }

    /** Save the route boxes if they changed. Resolves like an Api call. */
    async saveRoute() {
        const { changed } = this.changedSettings(this.routeForm);
        if (Object.keys(changed).length > 0) {
            const r = await Api.saveSettings(changed);
            if (!r.ok) return r;
            this.settings = r.data.settings;
        }
        this.dirty.delete(this.routeForm);
        this.fillForm(this.routeForm, this.settings);
        return { ok: true };
    }

    setupSettingsForm() {
        this.settingsForm.elements.useRealWeather.addEventListener('change', () => this.syncBuiltInWeather());
        this.settingsForm.addEventListener('input', () => {
            this.dirty.add(this.settingsForm);
            UI.showMessage('settingsMessage', '');
        });
        this.settingsForm.addEventListener('submit', (event) => {
            event.preventDefault();
            this.saveSettings();
        });
        document.getElementById('btnRevert').addEventListener('click', () => {
            this.dirty.delete(this.settingsForm);
            if (this.settings) this.fillForm(this.settingsForm, this.settings);
            UI.showMessage('settingsMessage', '');
        });
    }

    fillForm(form, settings) {
        for (const input of form.querySelectorAll('input[name]')) {
            const value = settings[input.name];
            if (input.type === 'checkbox') {
                input.checked = Boolean(value);
            } else {
                input.value = value === undefined ? '' : String(value);
            }
        }
        if (form === this.settingsForm) this.syncBuiltInWeather();
    }

    /** Grey out the built-in weather fields while the real weather box is ticked. */
    syncBuiltInWeather() {
        document.getElementById('builtInWeather').disabled = this.settingsForm.elements.useRealWeather.checked;
    }

    /** The form's values that differ from the saved settings, or { errors } for blank numbers. */
    changedSettings(form) {
        const changed = {};
        const errors = [];
        for (const input of form.querySelectorAll('input[name]')) {
            let value;
            if (input.type === 'checkbox') {
                value = input.checked;
            } else if (input.type === 'number') {
                if (input.value.trim() === '') {
                    errors.push(`${input.labels[0].textContent} is required`);
                    continue;
                }
                value = Number(input.value);
            } else {
                value = input.value.trim();
            }
            if (value !== this.settings[input.name]) changed[input.name] = value;
        }
        return errors.length ? { errors } : { changed };
    }

    async saveSettings() {
        if (!this.settings) return;
        const { changed, errors } = this.changedSettings(this.settingsForm);
        if (errors) {
            UI.showMessage('settingsMessage', errors.join('. '), 'error');
            return;
        }
        if (Object.keys(changed).length === 0) {
            this.dirty.delete(this.settingsForm);
            UI.showMessage('settingsMessage', 'No changes to save.', 'success');
            return;
        }

        const r = await Api.saveSettings(changed);
        if (!r.ok) {
            UI.showMessage('settingsMessage', Api.errorMessage(r), 'error');
            return;
        }
        this.dirty.delete(this.settingsForm);
        this.settings = r.data.settings;
        this.fillForm(this.settingsForm, this.settings);
        UI.showMessage('settingsMessage', 'Settings saved.', 'success');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.voyageApp = new VoyageApp();
});
