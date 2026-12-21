import { verifiedPoint } from "./map-data.js";
import { isRealId } from "./catalog-modes.js";
import { validDate } from "./filters.js";

const timeZone = "Europe/Madrid";
const text = (value) => typeof value === "string" && !!value.trim() && value.length <= 500;
const optionalText = (value) => value === null || text(value);
const optionalDate = (value) => value === null || validDate(value);
const optionalTime = (time) => time === null || (typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time));
const unique = (values) => new Set(values).size === values.length;

export function officialUrl(value) {
  if (!text(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      && (url.hostname === "juntadeandalucia.es" || url.hostname.endsWith(".juntadeandalucia.es"));
  } catch {
    return false;
  }
}

function requireField(condition, field) {
  if (!condition) throw Object.assign(new Error("Campo incompatible del catálogo real: " + field), { kind: "schema" });
}

function dictionary(items, field) {
  requireField(Array.isArray(items), field);
  const pairs = items.map((item) => {
    requireField(text(item?.id) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) && text(item.label), field);
    return [item.id, item.label];
  });
  const result = new Map(pairs);
  requireField(result.size === items.length, field);
  return result;
}

function validInterval(value) {
  return value && validDate(value.startDate) && validDate(value.endDate) && value.startDate <= value.endDate
    && optionalTime(value.startTime) && optionalTime(value.endTime)
    && (value.endTime === null || (value.startTime !== null && value.startTime < value.endTime))
    && Array.isArray(value.weekdays) && value.weekdays.length > 0 && unique(value.weekdays)
    && value.weekdays.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    && Array.isArray(value.excludedDates) && unique(value.excludedDates)
    && value.excludedDates.every((date) => validDate(date) && date >= value.startDate && date <= value.endDate);
}

function validAccess(access) {
  return access && Array.isArray(access.facts) && (access.contactUrl === null || officialUrl(access.contactUrl) || (text(access.contactUrl)
      && /^https:\/\/www\.museosdeandalucia\.es\/web\//.test(access.contactUrl)))
    && access.facts.every((fact) => fact && text(fact.feature) && ["available", "unavailable"].includes(fact.status)
      && ["venue", "entrance", "room", "activity"].includes(fact.scope)
      && text(fact.place) && text(fact.details) && officialUrl(fact.sourceUrl)
      && validDate(fact.consultedOn) && optionalDate(fact.publishedOn));
}

function validateEvent(event, categories, zones, source) {
  requireField(event && isRealId(event.id) && text(event.title) && optionalText(event.description)
    && categories.has(event.categoryId) && Array.isArray(event.tags) && event.tags.every(text)
    && optionalText(event.providerCategory) && ["scheduled", "cancelled", "expired", "unknown"].includes(event.status), "evento");
  const { schedule, location, price, attendance, provenance } = event;
  requireField(schedule?.timeZone === timeZone && Array.isArray(schedule.intervals) && schedule.intervals.length > 0
    && schedule.intervals.every(validInterval)
    && (schedule.durationMinutes === null || (Number.isSafeInteger(schedule.durationMinutes) && schedule.durationMinutes > 0)), "celebración");
  requireField(location?.city === "Sevilla" && zones.has(location.zoneId) && text(location.venue)
    && optionalText(location.address), "ubicación");
  requireField(price?.currency === "EUR" && optionalText(price.concept)
    && ((price.type === "free" && price.amountMinor === 0)
      || (["paid", "donation"].includes(price.type) && Number.isSafeInteger(price.amountMinor) && price.amountMinor > 0 && text(price.concept))
      || (price.type === "unknown" && price.amountMinor === null)), "precio");
  requireField(attendance && (attendance.reservationRequired === null || typeof attendance.reservationRequired === "boolean")
    && optionalText(attendance.conditions)
    && (attendance.capacity === null || (Number.isSafeInteger(attendance.capacity) && attendance.capacity > 0)), "asistencia");
  requireField(event.image === null && validAccess(event.accessibility), "imagen y accesibilidad");
  const supplemental = provenance?.source === "junta-navidad";
  const expectedId = supplemental ? "real:junta-navidad:" + provenance.occurrence + ":" + provenance.sourceId
    : "real:junta-andalucia:" + provenance?.sourceId + (provenance?.occurrence ? ":" + provenance.occurrence : "");
  requireField(provenance?.kind === "real" && typeof provenance.sourceId === "string" && event.id === expectedId
    && (supplemental ? source.supplement && provenance.sourceUrl === source.supplement.sourceUrl
      && provenance.consultedOn === source.supplement.consultedOn
      : provenance.source === undefined && /^\d+$/.test(provenance.sourceId) && provenance.consultedOn === source.consultedOn)
    && officialUrl(provenance.sourceUrl) && optionalDate(provenance.updatedOn) && optionalDate(provenance.publishedOn), "procedencia");
}
export function validateRealCatalog(data) {
  requireField(data?.kind === "real" && data.schemaVersion === "1.0"
    && typeof data.catalogVersion === "string" && /^\d{4}-\d{2}-\d{2}\.\d+$/.test(data.catalogVersion) && data.timeZone === timeZone
    && Array.isArray(data.events), "versión del catálogo");
  const { source } = data;
  requireField(source?.provider === "Junta de Andalucía"
    && officialUrl(source.datasetUrl) && officialUrl(source.downloadUrl)
    && source.licenseUrl === "https://creativecommons.org/licenses/by/4.0/deed.es"
    && validDate(source.consultedOn) && typeof source.sha256 === "string" && /^[a-f\d]{64}$/.test(source.sha256)
    && typeof source.modifiedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(source.modifiedAt)
    && Number.isFinite(Date.parse(source.modifiedAt)), "fuente del catálogo");
  const supplement = source.supplement;
  requireField(supplement === undefined || (supplement?.id === "junta-navidad" && text(supplement.provider)
    && officialUrl(supplement.sourceUrl) && officialUrl(supplement.termsUrl) && validDate(supplement.consultedOn)
    && supplement.licenseUrl === "https://creativecommons.org/licenses/by/3.0/deed.es"), "programa institucional");
  const categoriesById = dictionary(data.categories, "categorías");
  const zonesById = dictionary(data.zones, "zonas");
  const eventsById = new Map();
  for (const event of data.events) {
    validateEvent(event, categoriesById, zonesById, source);
    requireField(!eventsById.has(event.id), "ID duplicado");
    const coordinates = verifiedPoint(event.location.coordinates) ? event.location.coordinates : null;
    eventsById.set(event.id, { ...event, location: { ...event.location, coordinates } });
  }
  return { ...data, events: [...eventsById.values()], categoriesById, zonesById, eventsById };
}
