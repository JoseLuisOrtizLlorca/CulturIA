import { localUUID } from "./uuid.js";
import { agendaKeys, decodeAgenda, emptyAgenda, materialSignature, planIdentity, scheduleConflict } from "./agenda-data.js";

export class AgendaError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const conflict = () => new AgendaError("conflict", "Otra pestaña cambió la agenda. Revisa la operación y vuelve a confirmarla.");
const access = () => new AgendaError("access", "No se pudo leer o comprobar el almacenamiento de la agenda.");
const invalidBase = () => new AgendaError("invalid-base", "La agenda guardada necesita revisión antes de aceptar cambios.");

export function createAgendaStore(mode, { storage, locks, revision = () => localUUID() } = {}) {
  const key = agendaKeys[mode];
  if (!key && mode !== "trial") throw new Error("Origen de agenda inválido");
  let memory = null;
  const adapter = () => storage ? storage() : globalThis.localStorage;
  const api = () => locks ? locks() : globalThis.navigator?.locks;
  function read() {
    try { return decodeAgenda(key ? adapter().getItem(key) : memory, mode); }
    catch { return { phase: "access" }; }
  }
  async function mutate(expected, operation, { reset = false, merge = false } = {}) {
    function transaction(coordinated) {
      const current = read();
      if (current.phase === "access") throw access();
      // Una revisión de interfaz corresponde solo a la copia exacta que vio el usuario.
      if (current.raw !== expected && !(coordinated && merge && !reset)) throw conflict();
      if (current.phase !== "ready" && !reset) throw invalidBase();
      const result = operation(current.data ?? emptyAgenda(mode));
      const raw = reset ? null : JSON.stringify({ ...result.data, revision: revision() });
      if (!reset && decodeAgenda(raw, mode).phase !== "ready") throw invalidBase();
      if (!coordinated) {
        const latest = read();
        if (latest.phase === "access") throw access();
        if (latest.raw !== current.raw) throw conflict();
      }
      try {
        if (!key) memory = raw;
        else if (raw === null) adapter().removeItem(key);
        else adapter().setItem(key, raw);
      } catch {
        throw new AgendaError("write", "No se pudo escribir la agenda. Se conserva la operación pendiente.");
      }
      const verified = read();
      if (verified.phase === "access") throw access();
      if (verified.raw !== raw) throw new AgendaError("verification-conflict",
        "El valor leído después de escribir es distinto. Comprueba el estado actual antes de volver a actuar.");
      return { snapshot: verified, result: result.result, coordinated };
    }
    if (!key) return transaction(true);
    try {
      const manager = api();
      if (typeof manager?.request === "function") return await manager.request(key, { mode: "exclusive" }, () => transaction(true));
      return transaction(false);
    } catch (error) {
      if (error instanceof AgendaError) throw error;
      throw new AgendaError("lock", "No se pudo coordinar la operación. Se conserva pendiente para reintentar.");
    }
  }
  return { mode, key, read, mutate, reset: expected => mutate(expected, data => ({ data }), { reset: true }) };
}

export function incorporate(data, entries, planLabel, now) {
  const added = entries.filter(entry => !data.entries.some(known => known.occurrenceId === entry.occurrenceId));
  const linked = entries.length - added.length;
  let plans = data.plans;
  if (planLabel) {
    const ids = entries.map(entry => entry.occurrenceId);
    const id = planIdentity(data.mode, ids);
    if (!plans.some(plan => plan.id === id)) plans = [...plans, { id, label: planLabel, addedAt: now, entries: ids }];
  }
  return { data: { ...data, entries: [...data.entries, ...added], plans }, result: { added: added.length, linked } };
}

export function removeFromAgenda(data, entryIds, planIds = []) {
  const entries = data.entries.filter(entry => entryIds.includes(entry.occurrenceId));
  const plans = data.plans.filter(plan => planIds.includes(plan.id) || plan.entries.some(id => entryIds.includes(id)));
  const references = data.entries.filter(entry => plans.some(plan => plan.entries.includes(entry.occurrenceId)));
  return { data: { ...data, entries: data.entries.filter(entry => !entries.includes(entry)), plans: data.plans.filter(plan => !plans.includes(plan)) },
    result: { entries, plans, references } };
}

export function advisePlanRemoval(data, id) {
  const plan = data.plans.find(item => item.id === id);
  if (!plan) return null;
  const shared = plan.entries.filter(entryId => data.plans.some(other => other !== plan && other.entries.includes(entryId)));
  return { plan, shared, exclusive: plan.entries.filter(entryId => !shared.includes(entryId)) };
}

export function restoreRemoved(data, removed) {
  const entries = [...data.entries];
  const sameEntry = (a, b) => a && a.snapshot.status === b.snapshot.status
    && a.snapshot.chosen?.instant === b.snapshot.chosen?.instant && materialSignature(a) === materialSignature(b);
  let blocked = 0;
  for (const entry of removed.entries) {
    const existing = entries.find(item => item.occurrenceId === entry.occurrenceId);
    if (existing) { if (!sameEntry(existing, entry)) blocked++; continue; }
    if (entries.some(item => scheduleConflict(entry, item))) blocked++;
    else entries.push(entry);
  }
  const plans = [...data.plans];
  for (const plan of removed.plans) {
    if (plans.some(item => item.id === plan.id)) continue;
    if (plan.entries.every(id => {
      const current = entries.find(entry => entry.occurrenceId === id);
      const original = removed.references.find(entry => entry.occurrenceId === id);
      return sameEntry(current, original);
    })) plans.push(plan);
    else blocked++;
  }
  return { data: { ...data, entries, plans }, result: { blocked } };
}
