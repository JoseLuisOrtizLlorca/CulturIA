import { isDemoId } from "./catalog-modes.js";
import { validDate } from "./filters.js";
import { madridNow } from "./real-dates.js";
import { normalizeOccurrences, occurrenceExpired, sourceReference } from "./planner-occurrences.js";

const enabled = new Map([
  ["demo:sevilla:paseo-historia", { minor: 800, maximum: 4 }],
  ["demo:sevilla:concierto-acustico", { minor: 0, maximum: 6 }],
]);

export function eligibleEvent(event) {
  const rule = enabled.get(event?.id);
  return !!rule && event.attendance?.availability === "simulated" && event.attendance.reservationRequired === true
    && event.price?.currency === "EUR" && event.price.amountMinor === rule.minor
    && (rule.minor === 0 ? event.price.type === "free" : event.price.type === "paid" && event.price.unit === "person");
}
export const supportsReservation = (mode, id) => mode === "demo" && enabled.has(id);
export const occurrenceKey = (eventId, date, passId) => JSON.stringify(["demo", eventId, date, passId]);
export const referenceDemo = Date.parse("2026-12-09T23:00:00Z");
export const quantityError = "Introduce un número entero de 1 a 6.";

function priceFor(price, quantity) {
  if (!price || price.currency !== "EUR") return null;
  const { kind, unit, minor } = price;
  if (unit !== "ticket" || !Number.isSafeInteger(minor)
    || !((kind === "free" && minor === 0) || (kind === "fixed" && minor > 0))) return null;
  const total = minor * quantity;
  return Number.isSafeInteger(total) ? { kind, unit, minor, total } : null;
}

export async function fetchReservationFixture() {
  const response = await fetch(new URL("../data/reservation-demo.json", import.meta.url), { mode: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Condiciones no disponibles");
  const data = await response.json();
  if (data.version !== 1 || data.mode !== "demo" || data.group !== "navegable" || data.reference !== "2026-12-09T23:00:00Z"
    || typeof data.purpose !== "string" || typeof data.provenance !== "string" || !Array.isArray(data.entries)
    || data.entries.some(row => !row || (!enabled.has(row.eventId) && row.eventId !== "demo:sevilla:jazz-directo") || !validDate(row.date) || typeof row.passId !== "string")) {
    throw new Error("Condiciones incompatibles");
  }
  return data;
}

export function reservationContext(catalog, fixture, eventId, reference = referenceDemo) {
  const dates = new Set([catalog.eventsById.get(eventId)?.schedule.date, ...fixture.entries
    .filter(row => row.eventId === eventId).map(row => row.date)]);
  const occurrences = [...dates].filter(validDate).flatMap(date => normalizeOccurrences("demo", catalog, date, reference));
  return { mode: catalog.kind, eventId, event: catalog.eventsById.get(eventId), reference, occurrences, conditions: fixture.entries, version: fixture.version };
}

export function optionsFor(context) {
  if (!supportsReservation(context.mode, context.eventId)) return [];
  const options = new Map();
  for (const item of context.occurrences) {
    const { eventId, sourceMode, localDate, passId, occurrenceId } = item;
    if (sourceMode !== "demo" || !isDemoId(eventId) || eventId !== context.eventId || typeof passId !== "string"
      || occurrenceId !== occurrenceKey(eventId, localDate, passId)) continue;
    const matching = context.conditions.filter(row => row.eventId === eventId && row.date === localDate && row.passId === passId);
    if (!matching.length) continue;
    const condition = matching[0];
    const fingerprint = row => JSON.stringify([row.maximum, row.price?.kind, row.price?.unit, row.price?.currency, row.price?.minor]);
    const rule = enabled.get(eventId);
    let issue = "";
    if (item.declaredStatus === "cancelled") issue = "El pase está cancelado.";
    else if (item.declaredStatus === "expired") issue = "El catálogo declara caducado este pase.";
    else if (item.exclusion?.startsWith("time-") || !Number.isSafeInteger(item.startInstant) || item.scheduleKind !== "fixed") issue = "La hora del pase no se puede determinar.";
    else if (occurrenceExpired(item, context.reference, madridNow(new Date(context.reference)).date)) issue = "El pase ya ha comenzado.";
    else if (item.exclusion || matching.some(row => fingerprint(row) !== fingerprint(condition))) issue = "Hay datos incompatibles para este pase.";
    else if (!eligibleEvent(context.event) || context.event.id !== eventId || !priceFor(condition.price, 1)
      || condition.price.minor !== rule.minor || item.price?.amountMinor !== rule.minor) {
      issue = "Precio o disponibilidad sin confirmar. Vuelve al evento para revisar las condiciones.";
    } else if (item.attendance?.availability !== "simulated" || !Number.isInteger(condition.maximum)
      || condition.maximum < 1 || condition.maximum > rule.maximum) issue = "Este pase no tiene plazas simuladas disponibles.";
    const option = { item, condition, issue };
    const prior = options.get(occurrenceId);
    if (prior) {
      const signature = row => JSON.stringify([row.item.title, row.item.localStart, row.item.startInstant, row.item.declaredStatus, row.issue]);
      if (signature(prior) !== signature(option)) prior.issue = "Hay datos incompatibles para este pase.";
    } else options.set(occurrenceId, option);
  }
  return [...options.values()];
}

export function evaluateReservation(context, selection) {
  const options = optionsFor(context);
  const option = options.find(row => row.item.occurrenceId === selection.pass);
  const errors = {};
  if (!selection.pass) errors.pass = "Selecciona un pase.";
  else if (!option) errors.pass = "El pase o su horario ha cambiado o ya no está disponible. Selecciona de nuevo.";
  else if (option.issue) errors.pass = option.issue;
  const validQuantity = typeof selection.quantity === "string" && selection.quantity.length === 1 && /^[1-6]$/.test(selection.quantity);
  const quantity = validQuantity ? Number(selection.quantity) : null;
  if (!validQuantity) errors.quantity = option && !option.issue
    ? "Introduce un número entero de 1 a " + option.condition.maximum + "." : quantityError;
  else if (option && !option.issue && quantity > option.condition.maximum) {
    errors.quantity = option.condition.maximum === 1 ? "Solo se permite 1 entrada." : "Introduce entre 1 y " + option.condition.maximum + " entradas.";
  }
  if (Object.keys(errors).length) return { errors };
  const { item, condition } = option;
  const price = priceFor(condition.price, quantity);
  if (!price) return { errors: { pass: "El importe ficticio no se puede calcular con seguridad." } };
  const { eventId, occurrenceId, passId, title, localDate, localStart, startInstant, declaredStatus } = item;
  const review = { eventId, occurrenceId, passId, title, localDate, localStart, quantity, maximum: condition.maximum, price };
  const signature = JSON.stringify([context.mode, context.version, review, startInstant, declaredStatus]);
  return { review, signature };
}

export function createReservationSession() {
  const drafts = new Map(), results = new Map();
  const draft = eventId => drafts.get(eventId) ?? { pass: "", quantity: "", review: null };
  function edit(eventId, pass, quantity) {
    const next = { pass, quantity, review: null };
    drafts.set(eventId, next);
    return next;
  }
  function revise(eventId) {
    const { pass, quantity } = draft(eventId);
    edit(eventId, pass, quantity);
  }
  function prepare(context) {
    const current = draft(context.eventId);
    const reviewed = evaluateReservation(context, current);
    drafts.set(context.eventId, { ...current, review: reviewed.review ? reviewed : null });
    return reviewed;
  }
  function confirm(context, signature) {
    const { eventId, mode } = context;
    if (!supportsReservation(mode, eventId)) return { code: "blocked" };
    const current = draft(eventId);
    const existing = results.get(current.pass);
    if (existing?.state === "confirmed" && existing.eventId === eventId) return { result: existing };
    if (!current.review || current.review.signature !== signature) return { code: "review" };
    const next = evaluateReservation(context, current);
    if (next.signature !== signature) {
      drafts.set(eventId, { ...current, review: null });
      return { code: "changed", ...next, previous: current.review.review };
    }
    const result = Object.freeze({ ...next.review, price: Object.freeze(next.review.price), state: "confirmed" });
    results.set(result.occurrenceId, result);
    return { result };
  }
  function cancel(eventId, occurrenceId) {
    const result = results.get(occurrenceId);
    if (result?.state !== "confirmed" || result.eventId !== eventId) return null;
    const cancelled = Object.freeze({ ...result, state: "cancelled" });
    results.set(occurrenceId, cancelled);
    drafts.delete(eventId);
    return cancelled;
  }
  return { draft, edit, revise, prepare, confirm, cancel, discard: eventId => drafts.delete(eventId),
    resultsFor: eventId => [...results.values()].filter(result => result.eventId === eventId) };
}

export function demoReservationReference(catalog) {
  return sourceReference("demo", catalog) === referenceDemo ? referenceDemo : null;
}
