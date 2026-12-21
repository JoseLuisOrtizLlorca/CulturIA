import { compareEntries, entryStart, publicUrl } from "./agenda-data.js";

const encoder = new TextEncoder();
const validUtc = /^\d{8}T\d{6}Z$/;
function utc(instant) {
  const value = new Date(instant).toISOString().replaceAll(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  if (!validUtc.test(value)) throw new Error("Instante iCalendar inválido");
  return value;
}

function escapeText(value) {
  if (typeof value !== "string" || /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F-\x9F]/.test(value)) throw new Error("Texto iCalendar inválido");
  return value.replaceAll("\\", "\\\\").replaceAll(/\r\n|\r|\n/g, "\\n").replaceAll(",", "\\,").replaceAll(";", "\\;");
}

function fold(line) {
  const lines = [];
  let segment = "", bytes = 0;
  for (const character of line) {
    const length = encoder.encode(character).length;
    if (bytes + length > 75) { lines.push(segment); segment = " "; bytes = 1; }
    segment += character;
    bytes += length;
  }
  return [...lines, segment].join("\r\n");
}

async function uid(mode, occurrenceId) {
  const buffer = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(["culturia-agenda-v1", mode, occurrenceId])));
  return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, "0")).join("") + "@agenda.culturia.invalid";
}

export async function makeCalendar(entries, mode, generatedAt) {
  if (!["real", "demo", "trial"].includes(mode) || !entries.length
    || new Set(entries.map(entry => entry.occurrenceId)).size !== entries.length) throw new Error("Selección iCalendar inválida");
  const stamp = utc(generatedAt);
  const events = await Promise.all([...entries].sort(compareEntries).map(async entry => {
    const s = entry.snapshot, start = entryStart(entry);
    if (start === null) throw new Error("Falta el inicio");
    const knownEnd = s.quality === "confirmed" && s.end !== null && s.end > start;
    const origin = { trial:"Ensayo ficticio",demo:"Catálogo de demostración",real:"Catálogo de eventos reales" }[mode];
    const description = [
      origin, s.chosen ? "Hora de asistencia elegida por el usuario " + s.chosen.time + " (Madrid)"
        : "Hora publicada " + s.localStart + " (Madrid)",
      knownEnd ? "" : "Fin sin confirmar, omitido en la exportación",
      "Organización personal. Asistencia y disponibilidad sin confirmar.",
    ].filter(Boolean).join(". ");
    const url = mode !== "trial" ? publicUrl(s.url) : null;
    return [
      "BEGIN:VEVENT", "UID:" + await uid(mode, entry.occurrenceId), "DTSTAMP:" + stamp, "DTSTART:" + utc(start),
      ...(knownEnd ? ["DTEND:" + utc(s.end)] : []),
      "SUMMARY:" + escapeText((mode === "real" ? "" : "[Demostración] ") + s.title),
      "DESCRIPTION:" + escapeText(description), ...(s.place ? ["LOCATION:" + escapeText(s.place)] : []),
      ...(url ? ["URL:" + url] : []), "END:VEVENT",
    ];
  }));
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CulturIA//Agenda 1.0//ES", "CALSCALE:GREGORIAN", ...events.flat(), "END:VCALENDAR"];
  return lines.map(fold).join("\r\n") + "\r\n";
}
