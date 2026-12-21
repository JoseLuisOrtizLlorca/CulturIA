import { validDate } from "./filters.js";
import { madridNow, weekday } from "./real-dates.js";
import { verifiedPoint } from "./map-data.js";

export const zone = "Europe/Madrid";
export const minute = 60_000;
export const validTime = (time) => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);

export function civilInstant(date, time, offset) {
  if (!validDate(date) || !validTime(time)) return { instant: null, issue: "time-invalid" };
  const naive = Date.parse(`${date}T${time}:00Z`);
  const possibilities = new Set();
  for (const delta of [-86_400_000, 0, 86_400_000]) {
    const sample = naive + delta;
    const parts = madridNow(new Date(sample));
    const difference = Date.parse(`${parts.date}T${parts.time}Z`) - sample;
    const value = naive - difference;
    const roundtrip = madridNow(new Date(value));
    if (roundtrip.date === date && roundtrip.time === time + ":00") possibilities.add(value);
  }
  if (offset != null) {
    const explicit = /^[+-](?:[01]\d|2[0-3]):[0-5]\d$/.test(offset)
      ? Date.parse(`${date}T${time}:00${offset}`) : NaN;
    return possibilities.has(explicit) ? { instant: explicit } : { instant: null, issue: "time-offset" };
  }
  if (possibilities.size === 1) return { instant: [...possibilities][0] };
  return { instant: null, issue: possibilities.size ? "time-ambiguous" : "time-missing" };
}

export function sourceReference(mode, data, realNow) {
  if (mode === "scenario") return Date.parse(data.referenceInstant);
  if (mode === "demo") return civilInstant(data.referenceDate, "00:00").instant;
  return realNow;
}

export function occurrenceExpired(item, reference, referenceDate) {
  const { localDate, startInstant, windowEnd, declaredStatus } = item;
  return declaredStatus === "expired" || localDate < referenceDate
    || (startInstant !== null && startInstant <= reference)
    || (windowEnd !== null && windowEnd <= reference);
}

function cost(event, mode) {
  const input = mode === "scenario" ? event : event.price ?? {};
  const type = input.priceKind ?? input.type;
  const priceKind = ({ paid: "fixed", fixed: "fixed", free: "free", donation: "donation" })[type] ?? "unknown";
  const priceUnit = input.priceUnit ?? input.unit ?? (input.concept === "por persona" ? "person" : "unknown");
  return {
    priceKind, priceUnit, currency: input.currency ?? (mode === "scenario" ? "EUR" : null),
    amountMinor: Number.isSafeInteger(input.amountMinor) && input.amountMinor >= 0 ? input.amountMinor : null,
    required: priceKind !== "donation" ? true : input.required ?? null,
    groupCapacity: input.groupCapacity ?? null, conditions: input.concept ?? null,
    extras: input.extras ?? (event.extraCosts ? [event.extraCosts] : event.id === "real:junta-andalucia:694396"
      ? [{ label: "Compras y servicios del festival", required: false }] : []),
  };
}

function dayPasses(mode, data, event, date) {
  if (mode === "scenario") {
    if (date !== data.scenarioDate) return [];
    return event.passes.map(pass => ({ ...pass, kind: pass.scheduleKind ?? event.scheduleKind ?? data.eventDefaults.scheduleKind }));
  }
  const schedule = event.schedule;
  if (mode === "demo") return schedule.date === date
    ? [{ start: schedule.time, duration: schedule.durationMinutes, kind: schedule.time ? "fixed" : "unknown" }] : [];
  return schedule.intervals.filter(interval => date >= interval.startDate && date <= interval.endDate
    && interval.weekdays.includes(weekday(date)) && !interval.excludedDates.includes(date)).map(interval => ({
    id: interval.id, start: interval.startTime, end: interval.endTime, endDate: interval.endDateOfPass,
    startOffset: interval.startOffset, endOffset: interval.endOffset, duration: schedule.durationMinutes,
    durationQuality: schedule.durationQuality ?? (schedule.durationMinutes ? "estimated" : "unknown"),
    kind: interval.scheduleKind ?? (interval.startTime && interval.endTime && !schedule.durationMinutes ? "flexible"
      : interval.startTime ? "fixed" : "unknown"),
    original: interval,
  }));
}

function occurrence(mode, data, event, date, pass, reference) {
  const scheduleKind = pass.kind ?? "unknown";
  const passId = pass.id ?? JSON.stringify([date, scheduleKind, pass.start ?? null, scheduleKind === "flexible" ? pass.end : null]);
  // Algunos IDs de pase son recurrentes. El día del pase forma parte de su referencia.
  const occurrenceId = JSON.stringify([mode, event.id, date, passId]);
  const start = pass.start == null ? { instant: null } : civilInstant(date, pass.start, pass.startOffset);
  const end = pass.end == null ? { instant: null } : civilInstant(pass.endDate ?? date, pass.end, pass.endOffset);
  const publishedDuration = Number.isSafeInteger(pass.duration) && pass.duration > 0 ? pass.duration : null;
  const fixed = scheduleKind === "fixed", flexible = scheduleKind === "flexible";
  const startInstant = fixed ? start.instant : null;
  const endInstant = fixed ? end.instant ?? (start.instant !== null && publishedDuration !== null
    ? start.instant + publishedDuration * minute : null) : null;
  const durationMinutes = endInstant !== null && startInstant !== null ? (endInstant - startInstant) / minute : null;
  const durationQuality = durationMinutes === null ? "unknown" : pass.durationQuality ?? "confirmed";
  const rawStatus = event.status ?? event.expiryStatus ?? data.eventDefaults?.expiryStatus ?? "active";
  const windowEnd = flexible ? end.instant : null;
  const expired = occurrenceExpired({ localDate: date, startInstant, windowEnd, declaredStatus: rawStatus },
    reference, madridNow(new Date(reference)).date);
  const status = rawStatus === "cancelled" ? "cancelled" : expired ? "expired"
    : rawStatus === "unknown" || (mode === "real" && !fixed) ? "unknown" : "active";
  const timeIssue = start.issue ?? end.issue ?? (pass.end != null && start.instant !== null && end.instant <= start.instant ? "time-invalid-end" : null);
  const exclusion = timeIssue ?? (status === "cancelled" || status === "expired" ? status : null);
  const location = event.location;
  const coordinates = location?.coordinates;
  const source = mode === "scenario" ? data.id : event.provenance?.sourceUrl ?? event.id;
  const consultedOn = event.provenance?.consultedOn ?? null;
  const field = (original, quality) => ({ original, quality, source, consultedOn, ...(mode === "scenario" ? { provenance: "synthetic" } : {}) });
  const price = cost(mode === "scenario" ? { ...data.eventDefaults, ...event } : event, mode);
  const access = event.accessibility ?? data.eventDefaults?.accessibility ?? null;
  return {
    sourceMode: mode, eventId: event.id, passId, occurrenceId, title: event.title, localDate: date,
    localStart: fixed ? pass.start ?? null : null, localEnd: endInstant === null ? null : madridNow(new Date(endInstant)).time.slice(0, 5),
    timeZone: zone, startInstant, endInstant, scheduleKind, durationMinutes, durationQuality,
    windowStart: flexible ? start.instant : null, windowEnd, declaredStatus: rawStatus,
    opening: flexible ? pass.start ?? null : null, closing: flexible ? pass.end ?? null : null,
    category: event.categoryId ?? event.category ?? null, area: location?.zoneId ?? event.zone ?? null,
    venue: location?.venue ?? event.venue ?? null, venueKey: verifiedPoint(coordinates) ? coordinates.id : mode === "scenario" ? event.venue : null,
    coordinates: verifiedPoint(coordinates) ? coordinates : null,
    price, accessibility: access, attendance: event.attendance ?? null, status, exclusion,
    provenance: {
      date: field(mode === "scenario" ? data.scenarioDate : pass.original ?? date, "confirmed"),
      schedule: field(pass.original ?? pass, start.instant === null ? "unknown" : "confirmed"),
      duration: field(pass.duration ?? pass.end ?? null, durationQuality),
      price: field(event.price ?? { amountMinor: event.amountMinor, priceKind: event.priceKind }, price.amountMinor === null ? "unknown" : "confirmed"),
      location: field(location ?? event.venue, location?.zoneId || event.zone ? "confirmed" : "unknown"),
      accessibility: field(access, access?.facts?.length ? "confirmed" : "unknown"),
      validity: field(rawStatus, status === "unknown" ? "unknown" : "confirmed"),
    },
  };
}

// Firma por datos, independiente del orden de propiedades de los registros.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

export function normalizeOccurrences(mode, data, date, reference) {
  const byId = new Map(), conflicts = new Map();
  for (const event of data.events) {
    for (const pass of dayPasses(mode, data, event, date)) {
      const current = occurrence(mode, data, event, date, pass, reference);
      const key = current.occurrenceId;
      const { provenance, ...facts } = current;
      const signature = JSON.stringify(canonical(facts));
      const prior = byId.get(key);
      if (prior && prior.signature !== signature) {
        const conflict = conflicts.get(key) ?? { ...prior.current, exclusion: "duplicate-conflict", conflictingProvenance: [prior.current.provenance] };
        conflict.conflictingProvenance.push(provenance);
        conflicts.set(key, conflict);
      }
      else if (!prior) byId.set(key, { current, signature });
    }
  }
  return [...byId].map(([key, item]) => conflicts.get(key) ?? item.current);
}
