import { civilInstant, normalizeOccurrences } from "./planner-occurrences.js";

const day = "2027-02-13";
const pass = (id, start, end, extra = {}) => ({ id, start, end, ...extra });
const rows = [
  ["c1", "Grabados del patio", [pass("mañana", "10:00", "11:00"), pass("tarde", "16:00", "17:00")]],
  ["c2", "Lecturas del zaguán", [pass("único", "10:45", "11:30")]],
  ["c3", "Taller de albero", [pass("único", "11:30", null)]],
  ["c4", "Visita al archivo de papel", [pass("ventana", "11:00", "17:00", { scheduleKind: "flexible" })]],
  ["c5", "Concierto del pasaje", [pass("único", "12:00", null, { duration: 45, durationQuality: "estimated" })]],
  ["c6", "Recorrido de las lámparas", [pass("nocturno", "23:30", "00:15", { endDate: "2027-02-14" })]],
  ["c7", "Muestra de fotografías de patio", [pass("pasado", "12:00", "13:00"), pass("cancelado", "09:00", "10:00")]],
];

export function trialCatalog() {
  const reference = civilInstant("2027-02-01", "10:00").instant;
  const data = { id: "ensayo-agenda-v1", catalogVersion: "ensayo-1.0", reference,
    eventDefaults: { scheduleKind: "fixed", expiryStatus: "active", currency: "EUR", priceUnit: "person" } };
  const occurrences = rows.flatMap(([id, title, passes]) => passes.flatMap(p => {
    const date = p.id === "pasado" ? "2027-01-31" : day;
    const event = { id: "trial:sevilla:" + id, title, venue: "Recinto ficticio", priceKind: "free", amountMinor: 0,
      passes: [p], expiryStatus: p.id === "cancelado" ? "cancelled" : "active",
      attendance: { reservationRequired: null, conditions: id === "c3" ? "Disponibilidad sin confirmar." : null } };
    return normalizeOccurrences("scenario", { ...data, scenarioDate: date, events: [event] }, date, reference)
      .map(item => ({ ...item, sourceMode: "trial", occurrenceId: JSON.stringify(["trial", item.eventId, date, item.passId]) }));
  }));
  return { ...data, occurrences };
}
