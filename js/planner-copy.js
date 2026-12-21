import { clock } from "./format.js";
import { madridNow } from "./real-dates.js";
import { minute } from "./planner-occurrences.js";

export { money } from "./format.js";

export const ruleLabels = {
  cancelled: "Evento cancelado", expired: "Pase iniciado o franja transcurrida", "wrong-date": "Día distinto al solicitado",
  "elapsed-period": "La franja solicitada ya ha transcurrido",
  "window-future": "La apertura del recinto y la parte futura de la franja solicitada ya no coinciden",
  "time-invalid": "Hora de origen inválida", "time-missing": "Hora inexistente por el cambio horario de Madrid",
  "time-ambiguous": "Hora ambigua por el cambio horario de Madrid", "time-offset": "Desfase horario incompatible con la fuente",
  "time-invalid-end": "El fin publicado no es posterior al inicio", "duplicate-conflict": "Pases con la misma identidad y datos contradictorios",
  start: "Inicio fuera de la franja solicitada", end: "Fin confirmado fuera de la franja solicitada",
  "end-unknown": "Falta la hora de fin o la duración", "duration-estimated": "Duración estimada",
  "end-estimated-outside": "El fin estimado queda fuera de la franja", "start-unknown": "Falta confirmar la hora de inicio",
  flexible: "Franja de apertura. Falta fijar la hora y duración de asistencia", window: "Franja de apertura fuera del horario solicitado",
  validity: "Vigencia intradía sin confirmar", "margin-unset": "No se ha elegido margen entre recintos",
  "margin-unknown": "Faltan datos para comprobar el margen", "order-unknown": "El orden completo de asistencia queda por confirmar",
  "repeated-event": "Solo se admite un pase de cada actividad", "cost-range": "Importe fuera del rango de cálculo",
  simultaneous: "Dos pases empiezan a la misma hora", overlap: "Solapamiento de horarios", margin: "Margen insuficiente",
  zone: "Zona fuera de la selección", budget: "El subtotal conocido supera el presupuesto", "budget-unknown": "Faltan importes para verificar el presupuesto",
  count: "Cantidad de actividades distinta a la solicitada",
};

export function reasonText(reason, items, criteria) {
  const item = items.find(row => row.occurrenceId === reason.item);
  const title = item ? item.title + ". " : "";
  if (reason.rule === "zone" && reason.level === "uncertain") return title + "Falta la zona para comprobar el filtro obligatorio.";
  if (reason.rule === "count") return `Cantidad incumplida. El borrador tiene ${reason.actual} de las ${reason.requested} actividades solicitadas.`;
  if (reason.rule === "overlap") return `Solapamiento${reason.level === "uncertain" ? " estimado" : ""} de ${clock(reason.from)} a ${clock(reason.to)}.`;
  if (reason.rule === "margin") return `Separación ${reason.level === "uncertain" ? "estimada" : "comprobada"} de ${reason.gap} min. Se pidieron ${criteria.marginMinutes} min.`;
  return title + (ruleLabels[reason.rule] ?? reason.rule) + ".";
}

export function timeLabel(item) {
  if (item.scheduleKind === "flexible") return `Apertura ${item.opening ?? "sin confirmar"}–${item.closing ?? "sin confirmar"}`;
  if (!item.localStart) return "Hora sin confirmar";
  if (!item.localEnd) return `${item.localStart} · Fin sin confirmar`;
  const day = madridNow(new Date(item.endInstant)).date;
  return `${item.localStart}–${item.localEnd}${day !== item.localDate ? " del día siguiente" : ""}${item.durationQuality === "estimated" ? " (fin estimado)" : ""}`;
}

export function planReasons(plan, categories) {
  const labels = [...new Set(plan.items.filter(item => plan.criteria.preferredCategories.includes(item.category))
    .map(item => categories.get(item.category)))];
  const lines = [];
  if (labels.length) lines.push("Intereses que coinciden: " + labels.join(", ") + ".");
  else lines.push("Sin coincidencias con los intereses seleccionados.");
  if (plan.classification === "compatible") lines.push("Cumple la franja y las restricciones seleccionadas.");
  for (let i = 1; i < plan.items.length; i++) {
    const first = plan.items[i - 1], second = plan.items[i];
    if (first.endInstant !== null && second.startInstant !== null && second.startInstant >= first.endInstant) {
      lines.push(`Separación${first.durationQuality === "estimated" ? " estimada" : ""}: ${(second.startInstant - first.endInstant) / minute} min, entre ${first.title} y ${second.title}.`);
    }
  }
  if (plan.applied.marginMinutes === null && plan.items.length > 1) lines.push("No se ha aplicado un margen elegido.");
  return [...lines, ...plan.issues.map(reason => reasonText(reason, plan.items, plan.criteria))];
}
