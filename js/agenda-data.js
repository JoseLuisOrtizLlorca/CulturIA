import { validDate } from "./filters.js";
import { addDays, madridNow } from "./real-dates.js";
import { civilInstant, normalizeOccurrences, sourceReference, validTime, zone } from "./planner-occurrences.js";

export const agendaKeys = { demo: "culturia.agenda.v1", real: "culturia.agenda.real.v1" };
export const emptyAgenda = mode => ({ version: 1, mode, revision: null, entries: [], plans: [] });
const text = (value, limit) => typeof value === "string" && value.trim().length > 0 && value.length <= limit
  && !/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F-\x9F]/.test(value);
const stamp = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
const maybeStamp = value => value === null || stamp(value);
const only = (object, keys) => Object.keys(object).every(key => keys.includes(key));
const modePattern = { real: /^real:/, demo: /^demo:/, trial: /^trial:/ };
const ruleMessage = {
  unavailable: "No se ha podido comprobar el catálogo. Reintenta la lectura.",
  missing: "El pase ya no figura en el catálogo.",
  cancelled: "El pase está cancelado.",
  declaredExpired: "El catálogo declara caducado este pase.",
  expired: "El pase ya ha comenzado o la ventana se ha cerrado.",
  attendanceElapsed: "La hora de asistencia elegida ya se ha alcanzado.",
  ambiguous: "La identidad o el horario del pase requiere aclaración.",
  changed: "Los datos publicados han cambiado. Revisa la diferencia.",
  choice: "Revisa la hora elegida: debe ser futura y estar dentro de la apertura vigente.",
  noTime: "Hora por confirmar.",
};
export const agendaReason = key => ruleMessage[key] ?? "Revisa los datos de la actividad.";
export const planIdentity = (mode, ids) => JSON.stringify([mode, [...new Set(ids)].sort()]);

export function publicUrl(value) {
  if (typeof value !== "string" || value.length > 2000 || /[\s\x00-\x1F\x7F-\x9F]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function civilMatches(date, time, offset, instant) {
  return validTime(time) && stamp(instant) && civilInstant(date, time, offset).instant === instant;
}

export function validateEntry(entry, mode) {
  if (!entry || !text(entry.occurrenceId, 1200) || !text(entry.eventId, 240) || !modePattern[mode]?.test(entry.eventId)
    || !text(entry.passId, 400) || !stamp(entry.addedAt)
    || !only(entry, ["occurrenceId", "eventId", "passId", "addedAt", "snapshot"])) return false;
  const s = entry.snapshot;
  if (!s || !text(s.title, 400) || !(s.place === null || text(s.place, 600)) || !validDate(s.date)
    || s.zone !== zone || !["fixed", "flexible", "unknown"].includes(s.kind)
    || !["confirmed", "estimated", "unknown"].includes(s.quality)
    || !["active", "unknown", "cancelled", "expired"].includes(s.status)
    || ![s.start, s.end, s.opens, s.closes].every(maybeStamp)
    || !text(s.catalogVersion, 100) || !(s.url === null || publicUrl(s.url) === s.url)
    || !(s.consultedOn === null || validDate(s.consultedOn))
    || !s.provenance || !only(s.provenance, ["date", "schedule", "reference"])
    || !["confirmed", "estimated", "unknown", "synthetic"].includes(s.provenance.date)
    || !["confirmed", "estimated", "unknown", "synthetic"].includes(s.provenance.schedule)
    || !text(s.provenance.reference, 2000)
    || !only(s, ["title", "place", "date", "zone", "kind", "localStart", "startOffset", "start", "end", "quality",
      "opens", "closes", "chosen", "status", "catalogVersion", "url", "consultedOn", "provenance"])) return false;
  if (entry.occurrenceId !== JSON.stringify([mode, entry.eventId, s.date, entry.passId])) return false;
  if (s.kind === "fixed") {
    if (!civilMatches(s.date, s.localStart, s.startOffset, s.start) || s.opens !== null || s.closes !== null) return false;
    if (s.end === null ? s.quality !== "unknown" : s.end <= s.start || s.quality === "unknown") return false;
  } else if (s.start !== null || s.end !== null || s.quality !== "unknown") return false;
  if (s.kind === "flexible") {
    if (s.opens !== null && madridNow(new Date(s.opens)).date !== s.date) return false;
    if (s.closes !== null && ![s.date, addDays(s.date, 1)].includes(madridNow(new Date(s.closes)).date)) return false;
    if (s.opens !== null && s.closes !== null && s.closes <= s.opens) return false;
  } else if (s.opens !== null || s.closes !== null) return false;
  const c = s.chosen;
  return c === null || (s.kind === "flexible" && c?.source === "user" && only(c, ["date", "time", "zone", "instant", "offset", "source"])
    && c.date === s.date && c.zone === zone
    && civilMatches(c.date, c.time, c.offset, c.instant) && s.opens !== null && s.closes !== null
    && c.instant >= s.opens && c.instant < s.closes);
}

export function decodeAgenda(raw, mode) {
  if (raw === null) return { phase: "ready", data: emptyAgenda(mode), raw };
  if (typeof raw !== "string" || raw.length > 4_000_000) return { phase: "corrupt", raw };
  try {
    const data = JSON.parse(raw);
    if (Number.isSafeInteger(data?.version) && data.version > 1) return { phase: "version", raw };
    if (data?.version !== 1 || data.mode !== mode || !text(data.revision, 100) || !only(data, ["version", "mode", "revision", "entries", "plans"])
      || !Array.isArray(data.entries) || !Array.isArray(data.plans)
      || !data.entries.every(entry => validateEntry(entry, mode))) return { phase: "corrupt", raw };
    const ids = new Set(data.entries.map(entry => entry.occurrenceId));
    if (ids.size !== data.entries.length) return { phase: "corrupt", raw };
    if (!data.plans.every(plan => plan && only(plan, ["id", "label", "addedAt", "entries"])
      && text(plan.label, 150) && stamp(plan.addedAt) && Array.isArray(plan.entries)
      && plan.entries.length >= 1 && plan.entries.length <= 4 && new Set(plan.entries).size === plan.entries.length
      && plan.entries.every(id => ids.has(id)) && plan.id === planIdentity(mode, plan.entries))
      || new Set(data.plans.map(plan => plan.id)).size !== data.plans.length) return { phase: "corrupt", raw };
    return { phase: "ready", data, raw };
  } catch { return { phase: "corrupt", raw }; }
}

function sourceOffset(item) {
  return item.provenance.schedule.original.startOffset ?? null;
}

export function takeSnapshot(item, catalog, addedAt, chosen = null) {
  const source = item.provenance;
  return {
    occurrenceId: item.occurrenceId, eventId: item.eventId, passId: item.passId, addedAt,
    snapshot: {
      title: item.title, place: item.venue, date: item.localDate, zone, kind: item.scheduleKind, localStart: item.localStart,
      startOffset: sourceOffset(item), start: item.startInstant, end: item.endInstant, quality: item.durationQuality,
      opens: item.windowStart, closes: item.windowEnd, chosen, status: item.status,
      catalogVersion: catalog.catalogVersion, url: publicUrl(source.schedule.source), consultedOn: source.schedule.consultedOn,
      provenance: { date: source.date.quality, schedule: source.schedule.quality, reference: source.schedule.source },
    },
  };
}

export function chooseTime(item, time, reference, offset = null) {
  const date = item.localDate;
  const { instant } = civilInstant(date, time, offset);
  if (item.scheduleKind !== "flexible" || instant === null || instant <= reference
    || item.windowStart === null || item.windowEnd === null || instant < item.windowStart || instant >= item.windowEnd) return null;
  return { date, time, zone, instant, offset, source: "user" };
}

export const entryStart = entry => entry.snapshot.chosen?.instant ?? entry.snapshot.start;

export function chosenTimeIssue(entry, item, reference) {
  const chosen = entry.snapshot.chosen;
  if (!chosen) return null;
  if (chosen.instant <= reference) return "attendanceElapsed";
  return chooseTime(item, chosen.time, reference, chosen.offset)?.instant === chosen.instant ? null : "choice";
}

export function scheduleConflict(a, b) {
  if (a.snapshot.status === "cancelled" || b.snapshot.status === "cancelled") return false;
  const first = entryStart(a), second = entryStart(b);
  if (first === null || second === null) return false;
  if (first === second) return true;
  const earlier = first < second ? a : b;
  return earlier.snapshot.quality === "confirmed" && earlier.snapshot.end > Math.max(first, second);
}

export function dayOccurrences(mode, catalog, date, now) {
  const reference = mode === "trial" ? catalog.reference : sourceReference(mode, catalog, now);
  if (mode === "trial") return catalog.occurrences.filter(item => item.localDate === date);
  return normalizeOccurrences(mode, catalog, date, reference);
}

export function currentOccurrence(entry, mode, catalog, now) {
  if (!catalog) return { issue: "unavailable" };
  const items = dayOccurrences(mode, catalog, entry.snapshot.date, now);
  const item = items.find(row => row.occurrenceId === entry.occurrenceId);
  if (!item) return { issue: "missing" };
  return { item, issue: occurrenceIssue(item) };
}

export function occurrenceIssue(item) {
  if (item.declaredStatus === "cancelled") return "cancelled";
  // El normalizador usa «expired» también para los límites calculados con el reloj.
  if (item.declaredStatus === "expired") return "declaredExpired";
  if (item.exclusion && item.exclusion !== "expired") return "ambiguous";
  return null;
}

export function materialSignature(entry) {
  const { kind, localStart, startOffset, date, title, place, start, end, quality, opens, closes } = entry.snapshot;
  return JSON.stringify([kind, localStart, startOffset, date, title, place, start, end, quality, opens, closes]);
}

export function reconcile(entry, mode, catalog, now) {
  const { item, issue } = currentOccurrence(entry, mode, catalog, now);
  if (issue) return { issue, item };
  const candidate = takeSnapshot(item, catalog, entry.addedAt, entry.snapshot.chosen);
  if (materialSignature(candidate) !== materialSignature(entry)) return { issue: "changed", item, candidate };
  return { item };
}

export function classify(entry, reconciliation, reference) {
  const s = entry.snapshot, start = entryStart(entry);
  const day = madridNow(new Date(reference)).date;
  const issue = reconciliation.issue;
  const past = s.date < day || (start !== null && start <= reference)
    || (start === null && s.closes !== null && s.closes <= reference);
  if (past) return { group: "past", issue, label: s.chosen ? "Hora de asistencia alcanzada"
    : s.kind === "fixed" ? (s.end === null || reference < s.end ? "Pase iniciado" : "Pase transcurrido")
      : s.closes !== null && s.closes <= reference ? "Ventana cerrada" : "Fecha transcurrida · Hora sin confirmar" };
  if (issue || start === null) return { group: "pending", issue: issue ?? "noTime", label: s.chosen && issue ? "Revisar hora elegida" : "Pendiente de revisión" };
  return { group: "upcoming", label: "Próxima" };
}

export function compareEntries(a, b) {
  const binary = (x,y) => x === y ? 0 : x < y ? -1 : 1;
  return binary(a.snapshot.date,b.snapshot.date) || binary(entryStart(a) ?? Infinity,entryStart(b) ?? Infinity)
    || binary(a.occurrenceId,b.occurrenceId);
}

export function checkExport(entry, mode, catalog, reference) {
  const { issue, item } = reconcile(entry, mode, catalog, reference);
  if (issue) return issue;
  const choiceIssue = chosenTimeIssue(entry, item, reference);
  if (choiceIssue) return choiceIssue;
  if (classify(entry, {}, reference).group === "past") return "expired";
  return entryStart(entry) === null ? "noTime" : null;
}
