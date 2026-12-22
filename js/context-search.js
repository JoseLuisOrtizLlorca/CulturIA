import { validDate } from "./filters.js";
import { madridNow } from "./real-dates.js";
import { civilInstant, minute, normalizeOccurrences, occurrenceExpired } from "./planner-occurrences.js";
import { costOf } from "./planner-engine.js";

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const startOrder = (a, b) => compare(a.startInstant ?? Infinity, b.startInstant ?? Infinity);
const within = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
export const nextDate = (date, days = 1) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);

export function parseEuro(text) {
  if (!text.trim()) return null;
  const found = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
  const amount = found ? Number(found[1]) * 100 + Number((found[2] ?? "").padEnd(2, "0")) : NaN;
  return Number.isSafeInteger(amount) ? amount : NaN;
}

export function validateContext(input, reference, catalog) {
  const { date, start, end, duration, budget, group, categories, zone } = input;
  const errors = {};
  const today = madridNow(new Date(reference)).date;
  if (!validDate(date) || date < today) errors.date = "Elige una fecha a partir del " + today.split("-").reverse().join("/") + ".";
  if (!!start !== !!end) errors.start = "Indica el inicio y el fin de la franja, o deja ambos vacíos.";
  if (duration !== null && !within(duration, 15, 480)) errors.duration = "Indica entre 15 y 480 minutos.";
  if (budget !== null && !within(budget, 0, Number.MAX_SAFE_INTEGER)) errors.budget = "Indica un importe válido en euros, con hasta dos decimales.";
  if (!within(group, 1, 12)) errors.group = "Indica entre 1 y 12 asistentes.";
  if (zone && !catalog.zonesById.has(zone)) errors.zone = "Elige una zona de este catálogo.";
  if (categories.some(id => !catalog.categoriesById.has(id))) errors.categories = "Revisa las categorías de este catálogo.";
  if (Object.keys(errors).length) return { errors };
  const first = civilInstant(date, start || "00:00");
  const last = civilInstant(end ? date : nextDate(date), end || "00:00");
  if (first.issue) errors.start = "La hora de inicio no es válida o es ambigua.";
  if (last.issue) errors.end = "La hora final no es válida o es ambigua.";
  else if (last.instant <= reference) errors.end = "La franja ya ha transcurrido.";
  else if (last.instant <= first.instant) errors.end = "El fin debe ser posterior al inicio.";
  return Object.keys(errors).length ? { errors } : {
    criteria: { ...input, startInstant: Math.max(first.instant, reference), endInstant: last.instant,
      strictRange: !!start, partial: !!start && first.instant < reference, reference, today },
  };
}

const excluded = (item, reference, today) =>
  !!item.exclusion || item.declaredStatus === "cancelled" || item.declaredStatus === "expired"
  || occurrenceExpired(item, reference, today);

function preferenceRules(item, prefs) {
  if (!prefs) return [];
  const rows = [];
  function record(rule, dimension, declared, data, quality, result, uncertainty = null) {
    rows.push({ rule, dimension, declared, data, quality, result, uncertainty });
  }
  for (const [dimension, values, value] of [["categoria", prefs.categories, item.category], ["zona", prefs.zones, item.area]]) {
    if (values.length) record(dimension + "-elegida", dimension, values, value, value ? "confirmada" : "desconocida",
      value ? (values.includes(value) ? "match" : "miss") : "unknown", value ? null : dimension);
  }
  if (prefs.budget !== null) {
    const total = costOf(item, 1, { perPerson: true });
    record("presupuesto-habitual", "coste-obligatorio", prefs.budget, { ...total, source: item.price },
      total.pending ? "incompleta" : "confirmada", total.known > prefs.budget ? "miss" : total.pending ? "unknown" : "match",
      total.pending ? "coste-obligatorio" : null);
  }
  if (prefs.duration !== null) {
    const value = item.durationMinutes, quality = item.durationQuality;
    record("tiempo-habitual", "duracion-fin", prefs.duration, value, quality,
      value === null ? "unknown" : value > prefs.duration ? "miss" : quality === "confirmed" ? "match" : "estimated",
      value === null || quality !== "confirmed" ? "duracion-fin" : null);
  }
  return rows;
}

function matchRow(item, trace, uncertainty, reasons, price) {
  const matches = trace.filter(rule => rule.result === "match" || rule.result === "estimated");
  return { item, trace, matches, uncertainty: [...uncertainty], reasons, price,
    classification: reasons.length ? "incompatible" : uncertainty.size ? "conditioned" : "compatible" };
}

const ranking = (a, b) => compare(a.classification === "compatible" ? 0 : 1, b.classification === "compatible" ? 0 : 1)
  || b.matches.length - a.matches.length || a.uncertainty.length - b.uncertainty.length;

export function searchContext(occurrences, criteria, prefs = null) {
  const results = occurrences.map(item => {
    const issues = [], unknown = new Set();
    const { startInstant: start, endInstant: end, durationMinutes, durationQuality } = item;
    const price = costOf(item, criteria.group);
    if (item.localDate !== criteria.date || excluded(item, criteria.reference, criteria.today)) issues.push("vigencia");
    if (item.declaredStatus === "unknown") unknown.add("vigencia");
    if (criteria.categories.length && !criteria.categories.includes(item.category)) {
      if (item.category) issues.push("categoria"); else unknown.add("categoria");
    }
    if (criteria.zone && criteria.zone !== item.area) {
      if (item.area) issues.push("zona"); else unknown.add("zona");
    }
    if (start === null) {
      if (item.windowEnd !== null && item.windowEnd <= criteria.startInstant ||
          item.windowStart !== null && item.windowStart >= criteria.endInstant) issues.push("franja");
      else unknown.add("inicio");
    } else if (start < criteria.startInstant || start >= criteria.endInstant) issues.push("inicio");
    const outsideRange = criteria.strictRange && end !== null && end > criteria.endInstant;
    const exceedsDuration = criteria.duration !== null && durationMinutes !== null && durationMinutes > criteria.duration;
    if (outsideRange || exceedsDuration) {
      if (durationQuality === "confirmed") issues.push(outsideRange ? "fin" : "duracion");
      else unknown.add("duracion-fin");
    }
    if ((criteria.strictRange || criteria.duration !== null) &&
      (durationQuality !== "confirmed" || (criteria.strictRange && end === null) || (criteria.duration !== null && durationMinutes === null))) unknown.add("duracion-fin");
    if (criteria.budget !== null) {
      if (price.known > criteria.budget) issues.push("presupuesto");
      if (price.pending) unknown.add("coste-obligatorio");
    }
    const row = matchRow(item, preferenceRules(item, prefs), unknown, issues, price);
    row.estimatedOutside = (outsideRange || exceedsDuration) && durationQuality === "estimated";
    return row;
  });
  const sorted = results.filter(row => row.classification !== "incompatible").sort((a, b) =>
    ranking(a, b) || startOrder(a.item, b.item) || compare(a.item.occurrenceId, b.item.occurrenceId));
  const rejected = new Map();
  for (const row of results) for (const reason of new Set(row.reasons)) rejected.set(reason, (rejected.get(reason) ?? 0) + 1);
  return { sorted, rejected, evaluated: results };
}

export function recommendations(occurrences, reference, prefs) {
  const today = madridNow(new Date(reference)).date;
  const last = nextDate(today, 6);
  const found = [];
  for (const item of occurrences) {
    if (item.localDate < today || item.localDate > last || excluded(item, reference, today)) continue;
    const price = costOf(item, 1, { perPerson: true });
    const trace = preferenceRules(item, prefs);
    const unknown = new Set(trace.flatMap(rule => rule.uncertainty ? [rule.uncertainty] : []));
    if (item.startInstant === null) unknown.add("inicio");
    if (item.declaredStatus === "unknown") unknown.add("vigencia");
    const row = matchRow(item, trace, unknown, [], price);
    if (row.matches.length) found.push(row);
  }
  found.sort((a, b) => ranking(a, b) || compare(a.item.startInstant === null, b.item.startInstant === null)
    || compare(a.item.localDate, b.item.localDate) || startOrder(a.item, b.item)
    || compare(a.item.occurrenceId, b.item.occurrenceId));
  const seen = new Set();
  const ordered = found.filter(({ item }) => {
    if (seen.has(item.eventId)) return false;
    seen.add(item.eventId);
    return true;
  });
  return { ordered, visible: ordered.slice(0, 4) };
}

export function horizon(mode, catalog, reference) {
  const today = madridNow(new Date(reference)).date;
  return Array.from({ length: 7 }, (_, i) => normalizeOccurrences(mode, catalog, nextDate(today, i), reference)).flat();
}
