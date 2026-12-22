import { eligibleEvent } from "./reservation.js";
import { money } from "./format.js";
import { detailFragment } from "./router.js";
import { eventMode, modeLabels } from "./catalog-modes.js";
import { madridNow, nextOccurrence, realStatus } from "./real-dates.js";

const shortDate = new Intl.DateTimeFormat("es-ES", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const longDate = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "long", timeZone: "UTC",
});
const unavailable = "Información no disponible.";

export function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function calendarLabel(value, full = false) {
  const calendarDay = new Date(`${value}T00:00:00Z`);
  return (full ? longDate : shortDate).format(calendarDay);
}

function time(value, label = value) {
  const node = element("time", "", label);
  node.dateTime = value;
  return node;
}

export function priceLabel(price, real) {
  if (price.type === "free") return price.concept ? `${price.concept} · Gratis` : "Gratuito";
  if (price.type === "unknown") return real ? "Precio no confirmado" : "Precio desconocido";
  if (price.type === "donation") return `Donativo de ${money(price.amountMinor, true)} ${price.concept}`;
  return money(price.amountMinor, true) + (price.unit === "person" ? " por persona" : "");
}

function conditionsLabel(attendance) {
  if (attendance.conditions) return attendance.conditions;
  if (attendance.reservationRequired === true) return "Requiere reserva previa";
  if (attendance.reservationRequired === false) return "No requiere reserva previa";
  return "Condiciones de asistencia no confirmadas";
}

function locationLabel(event, catalog) {
  return `${event.location.city} · ${catalog.zonesById.get(event.location.zoneId)}`;
}

export function tagsFor(event, catalog) {
  return [
    element("span", "tag category", catalog.categoriesById.get(event.categoryId)),
    ...(catalog.kind === "demo" && eligibleEvent(event) ? [element("span", "tag bookable", "Reserva simulada")] : []),
    element("span", "tag " + catalog.kind, catalog.kind === "real" ? "Evento real" : "Demostración"),
  ];
}

function illustration(image, detail = false) {
  const figure = element("figure", detail ? "detail-image illustration" : "illustration");
  const img = element("img", "event-image");
  img.src = image.path;
  img.alt = image.alt;
  img.width = image.width;
  img.height = image.height;
  if (!detail) img.loading = "lazy";
  figure.append(img, element("figcaption", "", "Ilustración IA"));
  return figure;
}

export function savedControl(id, title, scope) {
  const control = element("div", "saved-control");
  const indicator = element("span", "saved-indicator");
  indicator.hidden = true;
  const button = element("button", scope === "detalle" ? "action action-primary" : "action action-secondary");
  button.id = `guardar-${scope}-${id}`;
  button.type = "button";
  button.dataset.savedId = id;
  button.dataset.eventTitle = title;
  button.dataset.savedScope = scope;
  control.append(indicator, button);
  return control;
}

// Pictogramas decorativos. La etiqueta de la tarjeta contiene el nombre accesible.
const culturalMotifs = {
  "arte-exposiciones": "M-32 -25H32V25H-32Z M-31 16L-9 -5L6 10L17 0L32 16 M12 -13a5 5 0 1 0 10 0a5 5 0 1 0 -10 0",
  "patrimonio-visitas": "M-35 -13L0 -32L35 -13Z M-32 27H32 M-28 19H28 M-23 -5V12 M-8 -5V12 M8 -5V12 M23 -5V12",
  "teatro-artes-escenicas": "M-28 -27Q0 -17 28 -27V0Q26 23 0 32Q-26 23 -28 0Z M-18 -6Q-12 -12 -6 -6 M6 -6Q12 -12 18 -6 M-12 9Q0 22 12 9",
  "tradiciones-cultura-popular": "M0 26L-39 -6Q0 -50 39 -6Z M0 26L-22 -19 M0 26V-26 M0 26L22 -19 M-12 16Q0 5 12 16",
  musica: "M-13 18V-19L25 -28V10 M-13 18a10 8 0 1 1 -20 0a10 8 0 1 1 20 0 M25 10a10 8 0 1 1 -20 0a10 8 0 1 1 20 0 M-13 -8L25 -17",
  literatura: "M0 25Q-16 13 -34 18V-24Q-14 -27 0 -15Q14 -27 34 -24V18Q16 13 0 25V-15",
  "cine-audiovisual": "M-33 -24H33V24H-33Z M-33 -14H33 M-33 14H33 M-6 -7L7 0L-6 7Z",
  "otras-actividades": "M0 -31Q3 -3 31 0Q3 3 0 31Q-3 3 -31 0Q-3 -3 0 -31Z M24 -27V-15 M18 -21H30",
};
function categoryCover(id) {
  const cover = element("div", "category-cover");
  cover.setAttribute("aria-hidden", "true");
  cover.dataset.category = id;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "-48 -42 96 84");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", culturalMotifs[id] ?? culturalMotifs["otras-actividades"]);
  svg.append(path);
  cover.append(svg, element("span", "", "Ilustración de categoría"));
  return cover;
}

export function eventCover(event) {
  if (!event.image) return categoryCover(event.categoryId);
  const figure = illustration(event.image);
  figure.querySelector("img").addEventListener("error", () => figure.replaceWith(categoryCover(event.categoryId)), { once: true });
  return figure;
}

export function appendConditions(card, event, real) {
  if (real && (event.attendance.reservationRequired !== null || event.attendance.conditions)) {
    const note = conditionsLabel(event.attendance);
    const short = note.startsWith("El Archivo publica") ? "Horario especial de Navidad. Confirma el cierre."
      : note.startsWith("La entrada es gratuita.") ? "Compras y servicios con posible coste."
      : note.startsWith("Reserva previa.") ? "Reserva previa. Consulta la ficha." : note;
    card.append(element("p", "", short));
  } else if (event.attendance.reservationRequired && !eligibleEvent(event)) {
    card.append(element("p", "", "Reserva previa"));
  }
}

export function eventCard(event, catalog, scope = "descubrir", now = new Date(), dates = []) {
  const card = element("article", "card event-card");
  card.dataset.eventId = event.id;
  card.append(eventCover(event));

  const tags = element("div", "tags");
  tags.append(...tagsFor(event, catalog));
  const when = element("p", "event-when");
  const real = catalog.kind === "real";
  if (real && (event.schedule.intervals.length > 1 || event.schedule.intervals[0].startDate !== event.schedule.intervals[0].endDate)) when.textContent = eventDates(event, now, dates);
  else if (real) when.append(...realSchedule(event));
  else when.append(time(event.schedule.date, calendarLabel(event.schedule.date)), " · ", time(event.schedule.time));
  const price = element("p", "event-price");
  price.append(element("strong", "", priceLabel(event.price, real)));
  const status = element("p", "", real ? realStatus(event, madridNow(now)) : "Disponibilidad no confirmada");
  if (real) status.dataset.realStatus = event.id;
  card.append(tags, element(scope === "mi-espacio" ? "h4" : "h3", "", event.title), when,
    element("p", "", scope === "mi-espacio" ? [event.location.venue, catalog.zonesById.get(event.location.zoneId)].filter(Boolean).join(" · ") || locationLabel(event, catalog) : real ? event.location.venue + " · " + locationLabel(event, catalog) : locationLabel(event, catalog)), price,
    ...(real && (scope === "mi-espacio" || event.status !== "scheduled") ? [status] : []));
  if (real && scope === "descubrir" && !event.location.coordinates) card.append(element("p", "", "Ubicación sin punto verificado"));
  if (!real && !eligibleEvent(event)) card.append(element("p", "", "Sin reserva simulada"));
  appendConditions(card, event, real);
  const action = element("a", "action action-primary", "Ver detalle");
  action.href = detailFragment(event.id);
  action.id = scope === "mi-espacio" ? `ver-guardado-${event.id}` : `ver-${event.id}`;
  action.setAttribute("aria-label", `Ver detalle de ${event.title}`);
  const actions = element("div", "event-actions");
  actions.append(action, savedControl(event.id, event.title, scope));
  card.append(actions);
  return card;
}

export function unresolvedSavedCard(id, phase, index) {
  const card = element("article", "card event-card");
  card.dataset.eventId = id;
  const title = phase === "ready" ? "Guardado sin ficha disponible" : "Guardado pendiente de consulta";
  const mode = eventMode(id);
  card.append(element("span", "tag " + mode, modeLabels[mode]), element("h4", "", title));
  const message = phase === "ready" ? (mode === "real" ? "Ficha no disponible en esta copia del catálogo real." : "El evento ya no está en este catálogo.")
    : phase === "error" ? "La ficha se podrá consultar si se recupera el catálogo." : "El catálogo se está cargando.";
  card.append(element("p", "", message), savedControl(id, `${title.toLowerCase()} ${index + 1}`, "mi-espacio"));
  return card;
}

function fact(label, value) {
  const row = element("div");
  const definition = element("dd");
  definition.append(...(Array.isArray(value) ? value : [value]));
  row.append(element("dt", "", label), definition);
  return row;
}

function detailBlock(title, ...lines) {
  const section = element("section", "card");
  section.append(element("h2", "", title), ...lines.map((text) => element("p", "", text)));
  return section;
}

export function eventDates(event, now = new Date(), dates = []) {
  const occurrence = nextOccurrence(event, madridNow(now), ...dates);
  if (!occurrence) return "Consulta las fechas en la ficha.";
  return (event.schedule.intervals.length > 1 || event.schedule.intervals[0].startDate !== event.schedule.intervals[0].endDate
    ? "Próximo pase: " : "") + calendarLabel(occurrence.date, true) + (occurrence.time ? " · " + occurrence.time : "");
}

const scopeLabels = { venue: "Recinto", entrance: "Acceso", room: "Sala", activity: "Actividad" };
const dayLabels = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

function realSchedule(event, full = false) {
  return event.schedule.intervals.flatMap((interval, index) => {
    const dates = [time(interval.startDate, calendarLabel(interval.startDate, full && event.schedule.intervals.length < 3))];
    if (interval.startDate !== interval.endDate) {
      dates.push(" a ", time(interval.endDate, calendarLabel(interval.endDate, full)));
      const days = interval.weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => interval.weekdays.includes(day))
        ? "de lunes a viernes" : interval.weekdays.map((day) => dayLabels[day]).join(", ");
      dates.push(" · ", days);
    }
    if (interval.startTime) dates.push(" · ", time(interval.startTime));
    else dates.push(" · Hora sin confirmar");
    if (interval.endTime) dates.push("–", time(interval.endTime));
    if (full && interval.excludedDates.length) {
      dates.push(". Sin apertura prevista: ", interval.excludedDates.map((date) => calendarLabel(date, true)).join(", "));
    }
    return index ? [element("br"), ...dates] : dates;
  });
}

function externalLink(url, label) {
  const link = element("a", "", label);
  link.href = url;
  link.rel = "noreferrer";
  return link;
}

function accessibilityBlock(event) {
  const section = detailBlock("Accesibilidad del recinto");
  const { facts, contactUrl } = event.accessibility;
  const list = element("ul", "accessibility-facts");
  for (const entry of facts) {
    const item = element("li");
    const status = entry.status === "available" ? "Disponible" : "No disponible";
    item.append(element("strong", "", entry.feature + " · " + status),
      element("p", "", scopeLabels[entry.scope] + " · " + entry.place + ". " + entry.details),
      element("p", "", "Fuente consultada el " + calendarLabel(entry.consultedOn, true) + "."),
      externalLink(entry.sourceUrl, "Fuente de " + entry.feature.toLowerCase()));
    list.append(item);
  }
  if (facts.length) section.append(list);
  section.append(element("p", "", facts.length ? "Información no confirmada para otras características o espacios."
    : "Información no confirmada sobre el acceso, los aseos y las ayudas sensoriales de esta actividad."));
  if (contactUrl) section.append(externalLink(contactUrl, "Consultar condiciones con la fuente oficial"));
  return section;
}

function provenanceBlock(event, catalog) {
  const { source } = catalog;
  const { sourceUrl, consultedOn, updatedOn, publishedOn } = event.provenance;
  const block = detailBlock("Procedencia de los datos", "Evento real · " + source.provider,
    element("p", "", "Confirma las condiciones con el organizador."),
    "Consulta: " + calendarLabel(consultedOn, true) + ".",
    updatedOn ? "Actualización del registro: " + calendarLabel(updatedOn, true) + "." : "Actualización del registro sin publicar.",
    "Selección parcial de datos normalizados. La copia se actualiza manualmente.");
  if (event.provenance.source === "junta-navidad") {
    const { supplement } = source;
    block.replaceChildren(element("h2", "", "Procedencia de los datos"),
      element("p", "", "Información obtenida del Portal de la Junta de Andalucía"),
      element("p", "", "Programación de Navidad 2026 · Consulta: " + calendarLabel(consultedOn, true) + "."),
      element("p", "", "Selección de datos de celebración normalizados. Actualización del registro sin publicar."),
      externalLink(sourceUrl, "Programa institucional de Navidad"), element("br"),
      externalLink(supplement.termsUrl, "Condiciones de reutilización del programa"));
    return block;
  }
  if (publishedOn) block.append(element("p", "", "Publicación de la fuente: " + calendarLabel(publishedOn, true) + "."));
  block.append(
    externalLink(sourceUrl, "Ficha oficial de " + event.title), element("br"),
    externalLink(source.datasetUrl, "Conjunto abierto de la Junta de Andalucía"), element("br"),
    externalLink(source.licenseUrl, "Licencia CC BY 4.0 del conjunto"),
  );
  return block;
}
export function eventDetail(event, catalog) {
  const layout = element("div", event.image ? "detail-layout" : "detail-layout detail-without-image");
  if (event.image) layout.append(illustration(event.image, true));

  const facts = element("dl", "detail-facts");
  const { schedule, location } = event;
  const real = catalog.kind === "real";
  const status = element("span", "", real ? realStatus(event, madridNow()) : event.attendance.availability === "simulated" ? "Plazas simuladas" : "Disponibilidad no confirmada");
  if (real) status.dataset.realStatus = event.id;
  facts.append(
    ...(real ? [fact("Fecha y horario", realSchedule(event, true))]
      : [fact("Fecha", time(schedule.date, calendarLabel(schedule.date, true))), fact("Hora", time(schedule.time))]),
    fact("Lugar", [location.venue, locationLabel(event, catalog)].filter(Boolean).join(" · ")),
    fact("Precio", priceLabel(event.price, real)),
    fact(real ? "Celebración" : "Disponibilidad", status),
    fact("Condiciones de asistencia", conditionsLabel(event.attendance)),
    fact("Duración", schedule.durationMinutes === null ? "Duración no disponible" : `${schedule.durationApproximate ? "Unos " : ""}${schedule.durationMinutes} min`),
  );
  const blocks = element("div", "detail-blocks");
  blocks.append(
    detailBlock("Sobre el evento", event.description ?? unavailable),
    detailBlock("Ubicación", locationLabel(event, catalog),
      `Recinto: ${location.venue ?? "sin confirmar"}`, `Dirección: ${location.address ?? "sin confirmar"}`),
    real ? accessibilityBlock(event) : detailBlock("Accesibilidad", event.accessibility.details ?? unavailable),
    real ? provenanceBlock(event, catalog) : detailBlock("Procedencia de los datos", "Evento ficticio de demostración.",
      `Fecha de referencia: ${calendarLabel(catalog.referenceDate, true)} (${catalog.timeZone}).`),
  );
  if (real && location.coordinates) {
    const point = location.coordinates;
    const place = blocks.children[1];
    place.append(element("p", "", "Punto orientativo del recinto. La entrada y el itinerario siguen sin confirmar."),
      externalLink(point.sourceUrl, "Referencia postal CartoCiudad · CC BY 4.0"),
      element("p", "", "Coordenadas consultadas el " + calendarLabel(point.consultedOn, true) + "."));
  }
  if (real) {
    layout.classList.add("detail-real");
    const overview = element("div", "detail-overview");
    overview.append(facts);
    layout.append(overview, blocks);
  } else layout.append(facts, blocks);
  return layout;
}

// No asignamos imágenes del catálogo demo a eventos reales o al escenario.
export function activityImage(catalog, item) {
  const image = catalog.eventsById?.get(item.eventId)?.image;
  if (!image) return catalog.kind === "real" ? categoryCover(item.category) : null;
  const figure = illustration(image);
  figure.classList.add("activity-image");
  return figure;
}

export function advancedSummary(form, target, group, margin) {
  const people = form.elements[group].value;
  const gap = margin && form.elements[margin].value;
  const count = people ? people + (people === "1" ? " asistente" : " asistentes") : "Revisa asistentes";
  target.textContent = count + (gap ? " · Margen: " + gap + " min" : "");
}
