import { agendaReason, chooseTime, chosenTimeIssue, currentOccurrence, materialSignature, scheduleConflict, takeSnapshot } from "./agenda-data.js";
import { madridNow } from "./real-dates.js";
import { occurrenceExpired } from "./planner-occurrences.js";

export function reviewAddition(items, selected, choices, data, catalog, reference, now) {
  const ready = [], retained = [], excluded = [], warned = [];
  const referenceDate = madridNow(new Date(reference)).date;
  for (const original of items) {
    const key = original.occurrenceId;
    if (!selected.has(key)) { excluded.push({ title: original.title, reason: "Fuera de la selección." }); continue; }
    const priorSnapshot = takeSnapshot(original, catalog, now);
    const current = currentOccurrence(priorSnapshot, data.mode, catalog, reference);
    const item = current.item;
    const reject = reason => excluded.push({ title: original.title, reason });
    if (current.issue) { reject(agendaReason(current.issue)); continue; }
    const fresh = takeSnapshot(item, catalog, now);
    if (materialSignature(fresh) !== materialSignature(priorSnapshot)) { reject(agendaReason("changed")); continue; }
    const existing = data.entries.find(entry => entry.occurrenceId === key);
    const storedIssue = existing && chosenTimeIssue(existing, item, reference);
    if (storedIssue) { reject(agendaReason(storedIssue)); continue; }
    if (occurrenceExpired(item, reference, referenceDate)) { reject(agendaReason("expired")); continue; }
    const time = choices.get(key);
    const choice = time ? chooseTime(item, time, reference) : null;
    if (time && !choice) { reject(agendaReason("choice")); continue; }
    if (existing && (materialSignature(existing) !== materialSignature(fresh)
      || (choice && existing.snapshot.chosen?.instant !== choice.instant))) {
      reject("Ya en agenda con datos distintos. Revisa esa entrada antes de vincularla."); continue;
    }
    const entry = existing ?? takeSnapshot(item, catalog, now, choice);
    const clashes = [...data.entries, ...ready, ...retained].find(other => other.occurrenceId !== key && scheduleConflict(entry, other));
    if (clashes) { reject("Solapamiento o inicio simultáneo con " + clashes.snapshot.title + "."); continue; }
    if (existing) retained.push(entry);
    else ready.push(entry);
    const warnings = [];
    if (entry.snapshot.start === null && !entry.snapshot.chosen) warnings.push("Hora por confirmar.");
    if (entry.snapshot.quality !== "confirmed") warnings.push("Fin de asistencia sin confirmar.");
    if (item.attendance?.reservationRequired) warnings.push("Requiere reserva previa.");
    if (item.attendance?.conditions) warnings.push(item.attendance.conditions);
    if (item.price.priceKind === "unknown" || item.price.priceKind === "donation" || (item.price.priceKind === "fixed" && item.price.priceUnit === "unknown")) {
      warnings.push("Importe de entradas sin confirmar.");
    }
    if (warnings.length) warned.push({ title: item.title, warnings });
  }
  return { ready, retained, excluded, warned };
}

export function reviewSignature(review) {
  const content = entries => entries.map(entry => [entry.occurrenceId, materialSignature(entry), entry.snapshot.chosen]);
  return JSON.stringify([content(review.ready), content(review.retained), review.excluded, review.warned]);
}
