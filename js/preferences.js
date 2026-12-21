import { localUUID } from "./uuid.js";
import { parseEuro } from "./context-search.js";

export const preferenceKeys = Object.freeze({ demo: "culturia.preferences.v1", real: "culturia.preferences.real.v1" });
export const emptyPreferences = () => ({ categories: [], zones: [], budget: null, duration: null });
export const hasPreferences = values => !!values && (values.categories.length > 0 || values.zones.length > 0
  || values.budget !== null || values.duration !== null);
const bounds = (value, min, max) => value === null || Number.isSafeInteger(value) && value >= min && value <= max;
const ids = (values, max) => Array.isArray(values) && values.length <= max && new Set(values).size === values.length
  && values.every(id => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(id));

export function validPreferences(value) {
  return value && Object.keys(value).length === 4 && ids(value.categories, 5) && ids(value.zones, 3)
    && bounds(value.budget, 0, 100000) && bounds(value.duration, 15, 480);
}

export function preferencesFromForm(form) {
  const data = new FormData(form);
  const duration = String(data.get("duration") ?? "").trim();
  return { categories: data.getAll("categories"), zones: data.getAll("zones"), budget: parseEuro(String(data.get("budget") ?? "")),
    duration: duration ? Number(duration) : null };
}

export function availablePreferences(values, catalog) {
  return { ...values, categories: values.categories.filter(id => catalog.categoriesById.has(id)),
    zones: values.zones.filter(id => catalog.zonesById.has(id)) };
}

export function createPreferences({ storage = () => localStorage, locks = () => navigator.locks,
  revision = () => localUUID(), changed = () => {} } = {}) {
  const states = new Map(Object.keys(preferenceKeys).map(mode => [mode, {
    raw: undefined, phase: "initial", recorded: null, values: emptyPreferences(), active: false, remembered: false, notice: "",
  }]));
  const state = mode => states.get(mode);

  function read(mode) {
    let raw;
    try { raw = storage().getItem(preferenceKeys[mode]); }
    catch { return { phase: "unavailable" }; }
    if (raw === null) return { raw, phase: "ready", recorded: null };
    try {
      const data = JSON.parse(raw);
      if (data && Number.isInteger(data.version) && data.version !== 1) return { raw, phase: "future" };
      if (data?.version === 1 && data.mode === mode && Object.keys(data).length === 4 &&
          typeof data.revision === "string" && validPreferences(data.values)) return { raw, phase: "ready", recorded: data.values };
    } catch { /* Preserve unreadable bytes. */ }
    return { raw, phase: "corrupt" };
  }

  function observe(mode, latest = read(mode)) {
    const current = state(mode);
    if (latest.phase === "unavailable") {
      current.phase = latest.phase;
      if (current.remembered) current.active = false;
      return;
    }
    const first = current.raw === undefined;
    if (current.raw !== latest.raw && (latest.raw !== null || current.raw != null || first)) {
      Object.assign(current, { raw: latest.raw, recorded: latest.recorded ?? null, active: false, remembered: !!latest.recorded,
        values: latest.recorded ?? emptyPreferences(),
        notice: first ? "" : latest.raw === null ? "Las preferencias recordadas se eliminaron en otra pestaña. Revisa antes de volver a guardarlas."
          : "Las preferencias guardadas cambiaron. Revisa la versión vigente antes de aplicarlas." });
    }
    current.phase = latest.phase;
  }

  function sync(mode) {
    const before = state(mode);
    const raw = before.raw, phase = before.phase;
    observe(mode);
    if (raw !== before.raw || phase !== before.phase) changed(mode);
  }

  async function write(mode, { values, remember, expected, remove = false }) {
    if (!remove && !validPreferences(values)) return { ok: false, issue: "invalid" };
    const current = state(mode);
    const key = preferenceKeys[mode];
    async function apply() {
      const latest = read(mode);
      // A session-only edit can still be used with unavailable/corrupt storage if it does not replace bytes.
      if (!remove && !remember && !current.remembered && latest.raw === expected
          && (latest.phase !== "ready" || latest.raw === null)) {
        Object.assign(current, { values, active: current.active && hasPreferences(values), notice: "Preferencias guardadas en esta sesión." });
        return { ok: true };
      }
      if (latest.phase === "unavailable") return { ok: false, issue: "unavailable" };
      if (latest.raw !== expected) {
        observe(mode, latest);
        return { ok: false, issue: "conflict" };
      }
      if (!remove && latest.phase !== "ready") return { ok: false, issue: latest.phase };
      const save = remember && !remove && hasPreferences(values);
      const raw = save ? JSON.stringify({ version: 1, mode, revision: revision(), values }) : null;
      try {
        const area = storage();
        if (save) area.setItem(key, raw);
        else if (latest.raw !== null) area.removeItem(key);
        const check = read(mode);
        if (check.phase === "unavailable") return { ok: false, issue: "unavailable" };
        if (check.raw !== raw) {
          observe(mode, check);
          return { ok: false, issue: "conflict" };
        }
        Object.assign(current, { raw, phase: "ready", values: remove ? emptyPreferences() : values,
          recorded: save ? values : null, remembered: save,
          active: !remove && current.active && hasPreferences(values),
          notice: remove ? "Preferencias eliminadas de este origen." : save ? "Preferencias recordadas en este navegador."
            : "Preferencias guardadas en esta sesión." });
        return { ok: true };
      } catch {
        return { ok: false, issue: "write" };
      }
    }
    if (remove) current.active = false;
    let result;
    try {
      const api = locks();
      result = api?.request ? await api.request(key, apply) : await apply();
    } catch { result = { ok: false, issue: "write" }; }
    changed(mode);
    return result;
  }

  function activate(mode, enabled) {
    const current = state(mode);
    const reviewed = current.raw;
    if (enabled) sync(mode);
    current.active = enabled && reviewed === current.raw && hasPreferences(current.values)
      && !(current.remembered && current.phase === "unavailable");
    changed(mode);
  }

  return { state, sync, write, activate, active(mode) { return state(mode)?.active ? state(mode).values : null; } };
}
