export const sevillaBounds = [[37.33, -6.08], [37.46, -5.88]];
export const initialMap = { lat: 37.3823, lon: -5.9937, zoom: 14 };

export function verifiedPoint(point) {
  return point?.crs === "EPSG:4326" && point.precision === "recinto"
    && typeof point.id === "string" && /^01\.41\.MUN_41091\d+$/.test(point.id)
    && Number.isFinite(point.lat) && Number.isFinite(point.lon)
    && point.lat >= sevillaBounds[0][0] && point.lat <= sevillaBounds[1][0]
    && point.lon >= sevillaBounds[0][1] && point.lon <= sevillaBounds[1][1]
    && point.original?.crs === "EPSG:4326" && point.original.order === "lat,lng"
    && Number.isFinite(point.original.lat) && Number.isFinite(point.original.lng)
    && +point.original.lat.toFixed(4) === point.lat && +point.original.lng.toFixed(4) === point.lon
    && typeof point.sourceUrl === "string" && /^https:\/\/www\.cartociudad\.es\/geocoder\/api\/geocoder\/candidates\?/.test(point.sourceUrl)
    && /^\d{4}-\d{2}-\d{2}$/.test(point.consultedOn) && point.license === "CC BY 4.0";
}

export function groupVenues(events) {
  const venues = new Map();
  for (const event of events) {
    const { venue, address, coordinates } = event.location;
    if (event.provenance.kind !== "real" || !verifiedPoint(coordinates)) continue;
    const { id, lat, lon } = coordinates;
    if (!venues.has(id)) venues.set(id, { id, venue, address, lat, lon, events: [] });
    venues.get(id).events.push(event);
  }
  return venues;
}
