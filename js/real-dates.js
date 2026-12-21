const madridClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

const toDay = (date) => new Date(date + "T00:00:00Z");
export const weekday = (date) => toDay(date).getUTCDay();

export function addDays(date, days) {
  const day = toDay(date);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

export function madridNow(now = new Date()) {
  const parts = Object.fromEntries(madridClock.formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

export function realWeekend(date) {
  const day = weekday(date);
  const saturday = addDays(date, day === 0 ? -1 : 6 - day);
  return [saturday, addDays(saturday, 1)];
}

export function nextOccurrence(event, clock, start = clock.date, end = "9999-12-31") {
  if (event.status === "expired") return undefined;
  let earliest;
  for (const interval of event.schedule.intervals) {
    const first = [interval.startDate, start, clock.date].sort().at(-1);
    const last = interval.endDate < end ? interval.endDate : end;
    const lastDay = toDay(last);
    for (const day = toDay(first); day <= lastDay; day.setUTCDate(day.getUTCDate() + 1)) {
      const date = day.toISOString().slice(0, 10);
      if (!interval.weekdays.includes(weekday(date)) || interval.excludedDates.includes(date)) continue;
      const finish = interval.endTime;
      if (date === clock.date && finish && clock.time >= finish + ":00") continue;
      const occurrence = { date, time: interval.startTime };
      if (!earliest || occurrenceKey(occurrence) < occurrenceKey(earliest)) earliest = occurrence;
      break;
    }
  }
  return earliest;
}

export const occurrenceKey = ({ date, time }) => date + "T" + (time ?? "99:99");

export function realStatus(event, clock) {
  if (event.status === "cancelled") return "Evento cancelado";
  if (event.status === "expired") return "El catálogo declara caducado este evento";
  if (!nextOccurrence(event, clock)) return "Fecha de celebración transcurrida";
  return event.status === "unknown" ? "Celebración no confirmada" : "Celebración programada";
}
