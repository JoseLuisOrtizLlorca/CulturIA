import { validDate } from "./filters.js";
import { madridNow } from "./real-dates.js";
import { civilInstant, occurrenceExpired, validTime, minute } from "./planner-occurrences.js";

export const limits = Object.freeze({ candidates: 60, branches: 10_000, visible: 8 });
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const numberOrder = (a, b) => a === b ? 0 : a < b ? -1 : 1;
const startOf = (item) => item.startInstant ?? Infinity;
const orderOccurrences = (first, second) => numberOrder(startOf(first), startOf(second))
  || compareText(first.occurrenceId, second.occurrenceId);
const within = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function periodProgress(criteria, reference = criteria.reference) {
  if (criteria.endInstant <= reference) return "elapsed";
  return criteria.startInstant < reference ? "partial" : "future";
}

export function temporalConflict(item, criteria, referenceDate = madridNow(new Date(criteria.reference)).date) {
  if (occurrenceExpired(item, criteria.reference, referenceDate)) return "expired";
  if (item.startInstant !== null) return null;
  const from = Math.max(criteria.startInstant, item.windowStart ?? -Infinity);
  const until = Math.min(criteria.endInstant, item.windowEnd ?? Infinity);
  return from < until && until <= criteria.reference ? "window-future" : null;
}

export function validateCriteria(criteria, reference, areas, categories) {
  const errors = {};
  const { date, start, end, count, groupSize, budgetMinor, marginMinutes, requiredZone, preferredCategories } = criteria;
  if (!Number.isFinite(reference)) return { errors: { date: "El origen carece de una fecha de referencia válida." } };
  if (!validDate(date) || date < madridNow(new Date(reference)).date) errors.date = "Elige una fecha a partir del " + madridNow(new Date(reference)).date.split("-").reverse().join("/") + ".";
  if (!validTime(start)) errors.start = "Indica una hora de inicio válida.";
  if (!validTime(end) || (validTime(start) && end <= start)) errors.end = "Indica una hora posterior al inicio, en el mismo día.";
  if (!within(count, 1, 4)) errors.count = "Indica entre 1 y 4 actividades.";
  if (!within(groupSize, 1, 12)) errors.groupSize = "Indica entre 1 y 12 asistentes.";
  if (budgetMinor !== null && !within(budgetMinor, 0, Number.MAX_SAFE_INTEGER)) errors.budgetMinor = "Indica un presupuesto positivo o de 0 €, con hasta dos decimales.";
  if (marginMinutes !== null && !within(marginMinutes, 0, 180)) errors.marginMinutes = "Indica un margen de 0 a 180 minutos o deja el campo vacío.";
  if (requiredZone && !areas.has(requiredZone)) errors.requiredZone = "Elige una zona de este origen.";
  if (!Array.isArray(preferredCategories) || preferredCategories.some(id => !categories.has(id))) errors.preferredCategories = "Revisa los intereses de este origen.";
  if (Object.keys(errors).length) return { errors };
  const first = civilInstant(date, start), last = civilInstant(date, end);
  if (first.issue) errors.start = "Esta hora no existe o es ambigua por el cambio horario.";
  if (last.issue) errors.end = "Esta hora no existe o es ambigua por el cambio horario.";
  else if (last.instant <= reference) errors.end = "La franja solicitada ya ha transcurrido. Elige una hora de fin posterior a la actual.";
  return Object.keys(errors).length ? { errors } : {
    value: { ...criteria, startInstant: first.instant, endInstant: last.instant, reference },
  };
}

export function costOf(item, count, { perPerson = false } = {}) {
  const { price } = item;
  let known = 0, pending = 0;
  const extras = [];
  function add(amount, unit, capacity, currency) {
    const total = unit === "person" ? amount * count
      : !perPerson && unit === "group" && Number.isSafeInteger(capacity) && capacity >= count ? amount : NaN;
    if (currency === "EUR" && Number.isSafeInteger(amount) && amount >= 0
      && Number.isSafeInteger(total) && Number.isSafeInteger(known + total)) known += total;
    else pending++;
  }
  if (price.priceKind === "unknown") pending++;
  else if (price.priceKind === "donation" && price.required !== true) {
    extras.push("Donativo " + (price.required === false ? "opcional" : "de obligatoriedad sin confirmar"));
    if (price.required !== false) pending++;
  } else if (price.priceKind !== "free" || price.amountMinor !== 0 || price.currency !== "EUR") {
    add(price.amountMinor, price.priceUnit, price.groupCapacity, price.currency);
  }
  for (const extra of price.extras) {
    if (extra.required === true) add(extra.amountMinor, extra.priceUnit, extra.groupCapacity, extra.currency);
    if (extra.required == null) pending++;
    extras.push(extra.label ?? "Posible coste adicional");
  }
  return { known, pending, extras };
}

function inspect(item, criteria, referenceDate) {
  const issues = [];
  const add = (rule, level) => issues.push({ rule, level, item: item.occurrenceId });
  if (item.exclusion && item.exclusion !== "expired") add(item.exclusion, "hard");
  else {
    const timeIssue = temporalConflict(item, criteria, referenceDate);
    if (timeIssue) add(timeIssue, "hard");
  }
  if (item.localDate !== criteria.date) add("wrong-date", "hard");
  if (item.status === "unknown" || item.declaredStatus === "unknown"
    || (item.scheduleKind === "unknown" && criteria.date === referenceDate)) add("validity", "uncertain");
  if (criteria.requiredZone && item.area !== criteria.requiredZone) add("zone", item.area ? "hard" : "uncertain");
  if (item.startInstant !== null) {
    if (item.startInstant < criteria.startInstant || item.startInstant > criteria.endInstant) add("start", "hard");
    if (item.endInstant === null) add("end-unknown", "uncertain");
    else if (item.durationQuality !== "confirmed") add(item.endInstant > criteria.endInstant ? "end-estimated-outside" : "duration-estimated", "uncertain");
    else if (item.endInstant > criteria.endInstant) add("end", "hard");
  } else {
    if ((item.windowEnd !== null && item.windowEnd <= criteria.startInstant)
      || (item.windowStart !== null && item.windowStart >= criteria.endInstant)) add("window", "hard");
    else add(item.scheduleKind === "flexible" ? "flexible" : "start-unknown", "uncertain");
  }
  return { item, issues, ...costOf(item, criteria.groupSize) };
}

function temporal(first, second, checkMargin, criteria, reasons) {
  const bothFixed = first.startInstant !== null && second.startInstant !== null;
  const add = (rule, level, data = {}) => reasons.push({ rule, level, pair: [first.occurrenceId, second.occurrenceId], ...data });
  if (bothFixed && first.startInstant === second.startInstant) add("simultaneous", "hard");
  else if (bothFixed && first.endInstant !== null && first.endInstant > second.startInstant) {
    add("overlap", first.durationQuality === "confirmed" ? "hard" : "uncertain",
      { from: second.startInstant, to: Math.min(first.endInstant, second.endInstant ?? Infinity) });
  } else if (checkMargin) {
    if (criteria.marginMinutes === null) {
      if (!first.venueKey || first.venueKey !== second.venueKey) add("margin-unset", "uncertain");
    } else if (!bothFixed || first.endInstant === null) add("margin-unknown", "uncertain");
    else {
      const gap = (second.startInstant - first.endInstant) / minute;
      if (gap < criteria.marginMinutes) add("margin", first.durationQuality === "confirmed" ? "hard" : "uncertain", { gap });
    }
  }
}

function evaluate(entries, criteria, exact) {
  const items = entries.map(({ item }) => item);
  const issues = entries.flatMap(row => row.issues);
  const price = { known: 0, pending: 0, extras: [] };
  for (const row of entries) {
    price.known += row.known;
    price.pending += row.pending;
    price.extras.push(...row.extras);
  }
  if (exact && items.length !== criteria.count) issues.push({ rule: "count", level: "hard", actual: items.length, requested: criteria.count });
  if (exact && periodProgress(criteria) === "elapsed") issues.push({ rule: "elapsed-period", level: "hard" });
  if (new Set(items.map(item => item.eventId)).size !== items.length) issues.push({ rule: "repeated-event", level: "hard" });
  if (!Number.isSafeInteger(price.known)) issues.push({ rule: "cost-range", level: "hard" });
  if (criteria.budgetMinor !== null && price.known > criteria.budgetMinor) issues.push({ rule: "budget", level: "hard" });
  else if (criteria.budgetMinor !== null && price.pending) issues.push({ rule: "budget-unknown", level: "uncertain" });
  const ordered = items.every(item => item.startInstant !== null);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) temporal(items[i], items[j], j === i + 1, criteria, issues);
  }
  if (!ordered && items.length > 1) issues.push({ rule: "order-unknown", level: "uncertain" });
  return { items, issues, price,
    classification: issues.some(issue => issue.level === "hard") ? "incompatible"
      : issues.length ? "conditioned" : "compatible",
  };
}

function proposal(evaluated, criteria) {
  const { items, issues } = evaluated;
  return { ...evaluated, criteria,
    id: JSON.stringify(items.map(item => item.occurrenceId)),
    matches: items.filter(item => criteria.preferredCategories.includes(item.category)).length,
    uncertainty: issues.filter(issue => issue.level === "uncertain").length,
    firstStart: items[0]?.startInstant ?? null,
    applied: { marginMinutes: items.length > 1 ? criteria.marginMinutes : null, groupSize: criteria.groupSize },
  };
}

function explain(plan) {
  const { items, issues, price, criteria } = plan;
  const clear = (...rules) => !issues.some(issue => rules.includes(issue.rule));
  const satisfied = [];
  if (items.length === criteria.count) satisfied.push("count");
  if (items.length && clear("wrong-date", "expired", "cancelled", "validity")) satisfied.push("date");
  if (items.length && items.every(item => item.startInstant !== null && item.endInstant !== null
    && item.durationQuality === "confirmed") && clear("start", "end", "expired", "elapsed-period")) satisfied.push("time-window");
  if (criteria.requiredZone && items.length && clear("zone")) satisfied.push("zone");
  if (criteria.budgetMinor !== null && items.length && clear("budget", "budget-unknown", "cost-range")) satisfied.push("budget");
  if (criteria.marginMinutes !== null && items.length > 1 && clear("simultaneous", "overlap", "margin", "margin-unknown", "order-unknown")) {
    const confirmed = items.slice(0, -1).every(item => item.endInstant !== null && item.durationQuality === "confirmed");
    if (confirmed) satisfied.push("margin");
  }
  return { ...plan, satisfied, assumptions: issues.filter(issue => issue.level === "uncertain"),
    warnings: ["availability", ...(price.pending ? ["price-pending"] : []), ...(price.extras.length ? ["extras"] : [])],
    access: items.map(item => ({ occurrenceId: item.occurrenceId, accessibility: item.accessibility, attendance: item.attendance })),
  };
}

export function revalidatePlan(items, criteria, reference = criteria.reference) {
  const current = { ...criteria, reference };
  const referenceDate = madridNow(new Date(reference)).date;
  const rows = [...items].sort(orderOccurrences).map(item => inspect(item, current, referenceDate));
  return explain(proposal(evaluate(rows, current, true), current));
}

function orderPlans(a, b) {
  return numberOrder(a.classification === "compatible" ? 0 : 1, b.classification === "compatible" ? 0 : 1)
    || b.matches - a.matches || a.uncertainty - b.uncertainty
    || numberOrder(a.firstStart ?? Infinity, b.firstStart ?? Infinity)
    || compareText(a.id, b.id);
}

// Lotes de trabajo para que la interfaz pueda ceder el turno e invalidar una generación.
export function* searchPlans(occurrences, criteria, maximums = limits) {
  if (periodProgress(criteria) === "elapsed") {
    return { plans: [], rejected: { "elapsed-period": 1 }, eligible: 0, visited: 0, total: 0, shown: 0,
      conditioned: 0, compatible: 0, partial: false, limits: { candidates: false, branches: false, visible: false } };
  }
  const referenceDate = madridNow(new Date(criteria.reference)).date;
  const rows = [...occurrences].sort(orderOccurrences).map(item => inspect(item, criteria, referenceDate));
  const rejected = new Map(), eligible = [];
  function reject(issues) {
    for (const rule of new Set(issues.filter(issue => issue.level === "hard").map(issue => issue.rule))) {
      rejected.set(rule, (rejected.get(rule) ?? 0) + 1);
    }
  }
  for (const row of rows) {
    const checked = evaluate([row], criteria, false);
    if (checked.classification === "incompatible") reject(checked.issues);
    else eligible.push(row);
  }
  const available = eligible.slice(0, maximums.candidates);
  const plans = [];
  let visited = 0, branchLimited = false;
  function* walk(prefix, from) {
    const missing = criteria.count - prefix.length;
    for (let i = from; i <= available.length - missing; i++) {
      if (visited === maximums.branches) { branchLimited = true; return; }
      visited++;
      const appended = [...prefix, available[i]];
      const evaluated = evaluate(appended, criteria, false);
      if (evaluated.classification === "incompatible") reject(evaluated.issues);
      else if (missing === 1) plans.push(proposal(evaluated, criteria));
      else yield* walk(appended, i + 1);
      if (branchLimited) return;
      if (visited % 128 === 0) yield;
    }
  }
  yield* walk([], 0);
  plans.sort(orderPlans);
  const visible = plans.slice(0, maximums.visible);
  const conditioned = plans.filter(plan => plan.classification === "conditioned").length;
  const limitsReached = { candidates: eligible.length > available.length, branches: branchLimited, visible: plans.length > visible.length };
  const exploration = { partial: limitsReached.candidates || limitsReached.branches, limits: limitsReached, total: plans.length, shown: visible.length };
  return {
    ...exploration, plans: visible.map(plan => ({ ...explain(plan), exploration })),
    rejected: Object.fromEntries(rejected), eligible: eligible.length, visited,
    conditioned, compatible: plans.length - conditioned,
  };
}

export function generatePlans(occurrences, criteria, maximums) {
  const search = searchPlans(occurrences, criteria, maximums);
  let next = search.next();
  while (!next.done) next = search.next();
  return next.value;
}
