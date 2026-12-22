import { madridNow, nextOccurrence, occurrenceKey, realWeekend } from "./real-dates.js";

export function emptyFilters() {
  return { category: "", dateMode: "any", date: "", dateEnd: "", zone: "" };
}

export function sameFilters(first, second) {
  return Object.keys(first).every((key) => first[key] === second[key]);
}

export function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validRange(start, end) {
  return validDate(start) && validDate(end) && start <= end;
}

export function dateBounds(filters, today) {
  if (filters.dateMode === "range") return [filters.date, filters.dateEnd];
  if (filters.dateMode === "custom") return [filters.date, filters.date];
  if (filters.dateMode === "today") return [today, today];
  return filters.dateMode === "weekend" ? realWeekend(today) : [];
}

function weekendOf(referenceDate) {
  // UTC se usa para operar con días del calendario, no para convertir las horas del evento.
  const day = new Date(`${referenceDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + (6 - day.getUTCDay() + 7) % 7);
  const saturday = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() + 1);
  return [saturday, day.toISOString().slice(0, 10)];
}

export function searchText(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function selectEvents(catalog, query, filters, now) {
  const words = searchText(query).split(/\s+/).filter(Boolean);
  const real = catalog.kind === "real";
  const clock = real ? madridNow(now) : null;
  const weekend = !real && filters.dateMode === "weekend" ? weekendOf(catalog.referenceDate) : [];
  const occurrences = new Map();
  if (filters.dateMode === "range" && !validRange(filters.date, filters.dateEnd)) return [];
  const range = real ? dateBounds(filters, clock.date) : [];
  const events = catalog.events.filter((event) => {
    if (filters.category && event.categoryId !== filters.category) return false;
    if (filters.zone && event.location.zoneId !== filters.zone) return false;
    if (real) {
      if (event.status === "cancelled") return false;
      const occurrence = nextOccurrence(event, clock, ...range);
      if (!occurrence) return false;
      occurrences.set(event.id, occurrence);
    } else {
      if (filters.dateMode === "range" && (event.schedule.date < filters.date || event.schedule.date > filters.dateEnd)) return false;
      if (filters.dateMode === "today" && event.schedule.date !== catalog.referenceDate) return false;
      if (filters.dateMode === "weekend" && !weekend.includes(event.schedule.date)) return false;
      if (filters.dateMode === "custom" && event.schedule.date !== filters.date) return false;
    }

    const text = searchText([
      event.title, catalog.categoriesById.get(event.categoryId),
      event.location.city, catalog.zonesById.get(event.location.zoneId),
      event.description, ...(real ? [event.location.venue, event.providerCategory] : []), ...event.tags,
    ].join(" "));
    return words.every((word) => text.includes(word));
  });
  if (!real) return events;
  const key = ({ id }) => occurrenceKey(occurrences.get(id)) + ' ' + id;
  return events.sort((a, b) => key(a).localeCompare(key(b)));
}
