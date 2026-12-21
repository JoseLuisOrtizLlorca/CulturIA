import { initialMap, verifiedPoint } from "./map-data.js";

const radius = 6_371_000;
const pilotLimit = 15_000;
const radians = (degrees) => degrees * Math.PI / 180;
const validPoint = (point) => Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
  && Number.isFinite(point?.lon) && Math.abs(point.lon) <= 180;

export function haversine(first, second) {
  if (!validPoint(first) || !validPoint(second)) return null;
  const lat = radians(second.lat - first.lat);
  const lon = radians(second.lon - first.lon);
  const a = Math.sin(lat / 2) ** 2 + Math.cos(radians(first.lat)) * Math.cos(radians(second.lat))
    * Math.sin(lon / 2) ** 2;
  const bounded = Math.min(1, Math.max(0, a));
  return 2 * radius * Math.atan2(Math.sqrt(bounded), Math.sqrt(1 - bounded));
}

export function assessPosition(coords) {
  const point = { lat: coords?.latitude, lon: coords?.longitude, accuracy: coords?.accuracy };
  if (!validPoint(point) || !Number.isFinite(point.accuracy) || point.accuracy < 0) return { status: "invalid" };
  if (point.accuracy > 500) return { status: "imprecise" };
  const distance = haversine(initialMap, point);
  if (distance - point.accuracy > pilotLimit) return { status: "outside" };
  if (distance + point.accuracy > pilotLimit) return { status: "boundary" };
  return { status: "active", point };
}

export function eventDistance(event, point) {
  const venue = event.location.coordinates;
  return event.provenance.kind === "real" && verifiedPoint(venue) ? haversine(point, venue) : null;
}

const kilometers = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

export function distanceLabel(distance, accuracy) {
  if (distance === null) return "Distancia no disponible";
  const step = accuracy <= 100 ? 100 : 500;
  if (distance < step) return `A menos de ${step} m`;
  const rounded = Math.round(distance / step) * step;
  return `A unos ${rounded < 1000 ? rounded + " m" : kilometers.format(rounded / 1000) + " km"}`;
}

export function distanceResults(events, point, sort) {
  const results = events.map((event) => ({ event, distance: eventDistance(event, point) }));
  if (sort) {
    results.sort((first, second) => first.distance === null ? Number(second.distance !== null)
      : second.distance === null ? -1 : first.distance - second.distance);
  }
  return results;
}
