import { validDate } from "./filters.js";

import { isDemoId as isEventId } from './catalog-modes.js';
import { validateRealCatalog } from './real-catalog.js';

export { isEventId };
const allowedImages = new Set([
  "assets/124-163-figma.png", "assets/124-164-figma.png", "assets/124-165-figma.png",
]);
const text = (value) => typeof value === "string" && value.trim().length > 0;
const optionalText = (value) => value === null || text(value);

class CatalogError extends Error {
  constructor(kind, detail, cause) {
    super(detail, { cause });
    this.kind = kind;
  }
}

function requireSchema(condition, field) {
  if (!condition) throw new CatalogError("schema", `Campo incompatible: ${field}`);
}

function dictionary(items, name) {
  requireSchema(Array.isArray(items) && items.length > 0, name);
  const byId = new Map();
  for (const item of items) {
    requireSchema(item && text(item.id) && text(item.label) && !byId.has(item.id), name);
    byId.set(item.id, item.label);
  }
  return byId;
}

function validateEvent(event, categories, zones, city, timeZone, enriched) {
  requireSchema(event && text(event.id) && isEventId(event.id) && text(event.title)
    && categories.has(event.categoryId) && Array.isArray(event.tags) && event.tags.every(text)
    && optionalText(event.description), "evento");
  const { schedule, location, price, attendance, accessibility, image, provenance } = event;
  requireSchema(schedule && validDate(schedule.date) && typeof schedule.time === "string"
    && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(schedule.time) && schedule.timeZone === timeZone
    && (schedule.durationMinutes === null || (Number.isSafeInteger(schedule.durationMinutes) && schedule.durationMinutes > 0)), "schedule");
  requireSchema(location && location.cityId === city.id && location.city === city.label && zones.has(location.zoneId)
    && optionalText(location.venue) && optionalText(location.address), "location");
  const coordinates = location.coordinates;
  requireSchema(coordinates === null || (coordinates && Number.isFinite(coordinates.lat) && Number.isFinite(coordinates.lon)
    && Math.abs(coordinates.lat) <= 90 && Math.abs(coordinates.lon) <= 180), "location.coordinates");

  requireSchema(price?.currency === "EUR"
    && ((price.type === "free" && price.amountMinor === 0)
    || (price.type === "paid" && Number.isSafeInteger(price.amountMinor) && price.amountMinor > 0)
    || (price.type === "unknown" && price.amountMinor === null)), "price");
  requireSchema((attendance?.availability === "unconfirmed" || (enriched && attendance?.availability === "simulated"))
    && (attendance.reservationRequired === null || typeof attendance.reservationRequired === "boolean")
    && optionalText(attendance.conditions), "attendance");
  if (enriched) {
    requireSchema(coordinates === null && text(event.description) && text(location.venue)
      && (price.type !== "paid" || price.unit === "person"), "datos demo");
    requireSchema(accessibility?.sourceUrl === null && ((accessibility.status === "unknown" && accessibility.details === null)
      || (accessibility.status === "simulated" && text(accessibility.details))), "accesibilidad demo");
    requireSchema(image?.source === "demo-ai" && image.decorative === true && image.alt === ""
      && /^assets\/demo\/[a-z-]+\.(jpg|png)$/.test(image.path) && /^[a-f0-9]{64}$/.test(image.sha256)
      && Number.isInteger(image.width) && image.width > 0 && Number.isInteger(image.height) && image.height > 0, "ilustración");
  } else {
    requireSchema(accessibility?.status === "unknown" && accessibility.details === null && accessibility.sourceUrl === null, "accessibility");
    requireSchema(image === null || (image && allowedImages.has(image.path)
      && image.width === 512 && image.height === 288 && image.alt === ""
      && image.decorative === true && image.source === "figma-ai"), "image");
  }
  requireSchema(provenance?.kind === "demo" && ["prototype", "approved-expansion"].includes(provenance.origin), "provenance");
}

export function validateCatalog(data) {
  requireSchema(data?.schemaVersion === "1.0" && ["1.0", "1.1"].includes(data.catalogVersion) && data.kind === "demo"
    && data.referenceDate === "2026-12-10" && data.timeZone === "Europe/Madrid" && text(data.notice)
    && Array.isArray(data.cities) && Array.isArray(data.events), "catálogo demo");
  const categoriesById = dictionary(data.categories, "categories");
  const cities = dictionary(data.cities, "cities");
  const city = data.cities.find(({ id }) => id === "sevilla");
  requireSchema(cities.size === 1 && city?.label === "Sevilla", "ciudad piloto");
  const zonesById = dictionary(city.zones, "zones");
  const eventsById = new Map();
  for (const event of data.events) {
    validateEvent(event, categoriesById, zonesById, city, data.timeZone, data.catalogVersion === "1.1");
    requireSchema(!eventsById.has(event.id), "ID duplicado");
    eventsById.set(event.id, event);
  }
  const key = ({ schedule, id }) => `${schedule.date}T${schedule.time} ${id}`;
  const events = [...data.events].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  return { ...data, events, eventsById, categoriesById, zonesById };
}

export async function fetchCatalog(signal, mode = "demo") {
  let response;
  try {
    response = await fetch(new URL(mode === "real" ? "../data/events-real.json" : "../data/events-demo-v1.1.json", import.meta.url),
      { signal, mode: "same-origin", cache: mode === "real" ? "no-store" : "default" });
  } catch (error) {
    throw new CatalogError("network", "No se pudo solicitar el catálogo", error);
  }
  if (!response.ok) throw new CatalogError("http", `HTTP ${response.status}`);

  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new CatalogError("json", "JSON no válido", error);
    throw new CatalogError("network", "No se pudo leer la respuesta", error);
  }
  if (mode === "demo") return validateCatalog(data);
  return { ...validateRealCatalog(data), loadedAt: Date.now() };
}
