import { localUUID } from "./uuid.js";
import { emptyFilters } from "./filters.js";

// Cada entrada del historial tiene su propio foco y desplazamiento.
const contexts = new Map();

const catalogState = () => ({ phase: "idle", data: null, request: null, retrying: false });
const discoveryState = () => ({ query: "", applied: emptyFilters(), draft: emptyFilters() });

export const state = {
  entry: null,
  returning: false,
  catalogs: { demo: catalogState(), real: catalogState() },
  discovery: { demo: discoveryState(), real: discoveryState() },
  get mode() { return this.entry?.mode ?? "demo"; },
  get catalog() { return this.catalogs[this.mode]; },
};

export function newEntry(destination, { origin = null, recovered = false } = {}) {
  return { id: localUUID(), ...destination, origin, recovered };
}

export function rememberContext(focusId, scrollY, listIndex, listMode) {
  if (state.entry) contexts.set(state.entry.id, { focusId, scrollY, listIndex, listMode });
}

export function contextFor(entry) {
  return contexts.get(entry.id) ?? entry.context;
}
