import { eventCount } from "./format.js";
import { reservationFragment, routeFragment, routes, startRouter } from "./router.js";
import { fetchCatalog } from "./catalog.js";
import { calendarLabel, element, eventCard, eventDetail, tagsFor } from "./components.js";
import { emptyFilters, sameFilters, selectEvents, validDate, validRange, dateBounds } from "./filters.js";
import { state } from "./state.js";
import { modeLabels } from "./catalog-modes.js";
import { madridNow, realStatus } from "./real-dates.js";
import { createSavedView } from "./saved-view.js";
import { createMapView } from "./map-view.js";
import { createLocation } from "./location.js";
import { distanceLabel, distanceResults, eventDistance } from "./distances.js";
import { createPlanner } from "./planner-view.js";
import { createAgenda } from "./agenda-view.js";
import { createPersonalization } from "./personalization-view.js";
import { supportsReservation, eligibleEvent } from "./reservation.js";
import { createReservationView } from "./reservation-view.js";

const byId = (id) => document.getElementById(id);
const returnLink = byId("retorno");
const returnLabel = returnLink.querySelector("[data-return-label]");
const filterPanel = document.querySelector(".filters");
const detail = byId("vista-detalle");
const routeNotice = byId("route-notice");
const navigation = document.querySelector(".navigation");
const brand = byId("marca");
const form = byId("form-filtros");
const query = byId("consulta");
const dateEndInput = byId("fecha-fin");
const dateInput = byId("fecha");
const locationStart = byId("ubicacion-usar");
const locationStop = byId("ubicacion-dejar");
const order = byId("orden");
const orders = { demo: "date", real: "date" };
const locationStatus = byId("ubicacion-estado");
const locationLive = byId("live-ubicacion");
const chips = byId("chips");
const desktop = matchMedia("(min-width: 64rem)");
let renderedEntry;
let resultAnnouncement;
let previousAnnouncement = "";
let displayedDay;
let deferredFocus;
let returnAnnouncement = "";
let resizedEditorControl;
let lastFocused;
const saved = createSavedView({
  currentEntry: () => state.entry,
  catalog: (mode) => state.catalogs[mode],
  announce: announceSaved,
  focus,
  heading: viewHeading,
});

const mapView = createMapView({
  focus,
  remember(entry) {
    if (state.entry?.id === entry.id && history.state?.culturia?.id === entry.id) {
      history.replaceState({ culturia: { ...history.state.culturia, map: entry.map } }, "");
    }
  },
});
const agenda = createAgenda(focus);
const reservation = createReservationView(focus);
const personalization = createPersonalization({ catalogState: mode => state.catalogs[mode], retry: loadCatalog, focus });
const planner = createPlanner({
  focus,
  reviewAgenda: agenda.reviewPlan,
  preferences: personalization,
  loadCatalog: (mode) => mode === "real" ? fetchCatalog(undefined, mode)
    : Promise.resolve(state.catalogs[mode].data ?? fetchCatalog(undefined, mode)),
});
const criteria = (mode = state.mode) => state.discovery[mode];
const locationScope = (entry) => ["descubrir", "mapa", "filtros"].includes(entry.route)
  || (entry.route === "detalle" && entry.origin?.mode === entry.mode
    && ["descubrir", "mapa", "filtros"].includes(entry.origin.route));
const personal = createLocation((message) => {
  const active = personal.status === "active";
  const inUse = active || personal.status === "waiting";
  if (!inUse && locationStop === document.activeElement) focus(locationStart);
  locationStart.setAttribute("aria-disabled", String(inUse));
  locationStop.hidden = !inUse;
  byId("ubicacion-criterio").hidden = !active;
  locationStatus.hidden = !message;
  locationStatus.textContent = message;
  locationLive.textContent = message;
  if (!state.entry) return;
  renderResults(false);
  updateDetailDistance();
});
const queryError = "No hemos podido cargar los eventos. Vuelve a intentarlo.";
const realErrors = {
  network: "No se pudo acceder al catálogo por red.",
  http: "El servidor devolvió un error.",
  json: "La respuesta del catálogo es incompatible.",
  schema: "La respuesta del catálogo es incompatible.",
};
const consultation = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Madrid",
});
const dateLabels = { today: "Hoy", weekend: "Este fin de semana" };
const catalogConsultation = data => `Junta de Andalucía · Consulta del ${calendarLabel(data.source.consultedOn, true)}. Actualización manual. Versión ${data.catalogVersion}. Carga local del ${consultation.format(data.loadedAt)}.`;

let savedAnnouncement;
function announceSaved(message) {
  const live = byId("live-guardados");
  clearTimeout(savedAnnouncement);
  if (live.textContent !== message) {
    live.textContent = message;
  } else {
    live.textContent = "";
    savedAnnouncement = setTimeout(() => { live.textContent = message; }, 60);
  }
}

function announce(message, delay = 0) {
  clearTimeout(resultAnnouncement);
  if (!message) return;
  resultAnnouncement = setTimeout(() => {
    if (message !== previousAnnouncement) {
      byId("live-status").textContent = message;
      previousAnnouncement = message;
    }
  }, delay);
}

function focus(node) {
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function placeReturn(route) {
  const inFilters = route === "filtros";
  const inDetail = route === "detalle";
  const inPlanner = route === "planificar";
  const inContext = route === "contexto";
  const inHeader = !desktop.matches || !(inFilters || inDetail);
  const focused = document.activeElement === returnLink;
  const destination = inHeader ? brand.parentElement : inFilters ? filterPanel : detail;

  if (returnLink.parentElement !== destination) {
    if (inHeader) brand.before(returnLink);
    else if (inFilters) filterPanel.append(returnLink);
    else detail.prepend(returnLink);
  }
  returnLink.classList.toggle("header-return", inHeader);
  returnLink.hidden = !(inFilters || inDetail || inPlanner || inContext);
  const originRoute = inDetail || inFilters || inPlanner || inContext ? state.entry.origin?.route : null;
  returnLink.href = "#" + routeFragment(originRoute ?? "descubrir", inDetail || inPlanner || inContext
    ? state.entry.origin?.mode ?? state.mode : state.mode);
  returnLabel.textContent = originRoute === "mi-espacio" ? "Volver a Mi espacio"
    : originRoute === "mapa" ? "Volver al mapa" : originRoute === "planificar" ? "Volver a Planificar"
      : originRoute === "agenda" ? "Volver a Agenda"
      : originRoute === "contexto" ? "Volver a la búsqueda contextual"
      : inHeader && inFilters ? "Volver" : "Volver a Descubrir";
  if (focused && !returnLink.hidden && document.activeElement !== returnLink) focus(returnLink);
}

function viewHeading() {
  const route = state.entry.route;
  return byId(route === "filtros" && desktop.matches ? "titulo-panel" : `titulo-${route}`);
}

function updateTitle(title) {
  document.title = `${title} | CulturIA`;
}

function render(entry) {
  const previous = renderedEntry;
  const changedMode = previous?.mode !== entry.mode;
  const insideResultViews = ["descubrir", "mapa"].includes(previous?.route) && ["descubrir", "mapa"].includes(entry.route);
  if (previous && !insideResultViews && !resizedEditorControl && (changedMode || previous.route !== entry.route)) {
    criteria(previous.mode).draft = { ...criteria(previous.mode).applied };
    resetDraft();
  }
  renderedEntry = entry;
  if (previous && (changedMode || !locationScope(entry)) && personal.status !== "idle") personal.discard();
  deferredFocus = null;
  announce("");
  const { title, section } = routes.get(entry.route);
  const activeSection = entry.route === "detalle" ? routes.get(entry.origin?.route)?.section ?? section : section;
  if (byId("ajustes-dialogo").open) byId("ajustes-dialogo").close();
  updateTitle(title);
  document.body.dataset.route = entry.route;

  byId("vista-descubrir").hidden = section !== "descubrir" || ["detalle", "planificar", "contexto", "reserva"].includes(entry.route);
  byId("vista-contexto").hidden = entry.route !== "contexto";
  byId("vista-preferencias").hidden = entry.route !== "preferencias";
  byId("vista-planificar").hidden = entry.route !== "planificar";
  detail.hidden = entry.route !== "detalle";
  byId("vista-reserva").hidden = entry.route !== "reserva";
  byId("vista-mi-espacio").hidden = entry.route !== "mi-espacio";
  byId("vista-agenda").hidden = entry.route !== "agenda";
  placeReturn(entry.route);
  routeNotice.textContent = entry.recovered
    ? "No hemos encontrado esa pantalla. Estás en Descubrir."
    : "";

  for (const link of navigation.querySelectorAll("a")) {
    if (link.dataset.section === activeSection) {
      link.setAttribute("aria-current", entry.route === activeSection ? "page" : "true");
    } else {
      link.removeAttribute("aria-current");
    }
  }
  syncViews(entry);
  if (changedMode) showMode();
  else if (entry.route === "mapa" || previous?.route === "mapa") renderResults();
  if (entry.route === "detalle") renderDetail();
  if (!["planificar", "agenda", "reserva"].includes(entry.route)) ensureCatalog(entry.mode);
  reservation.visit(entry);
  planner.route(entry);
  agenda.visit(entry);
  personalization.route(entry);
  if (entry.route === "mi-espacio") {
    for (const origin of ["demo", "real"]) {
      const current = origin === entry.mode;
      byId("grupo-guardados-" + origin).closest("section").hidden = !current;
      const link = byId("guardados-modo-" + origin);
      if (current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  }
  saved.onRoute(entry, previous);
  if (["descubrir", "mapa"].includes(entry.route) && returnAnnouncement) {
    announce(returnAnnouncement);
    returnAnnouncement = "";
  }
}

function moveFocus(context, allowDeferral = true) {
  if (resizedEditorControl) {
    const control = resizedEditorControl;
    resizedEditorControl = null;
    focus(control.getClientRects().length ? control : viewHeading());
    return;
  }
  const previous = context && byId(context.focusId);
  if (previous?.getClientRects().length) {
    window.scrollTo({ top: context.scrollY });
    focus(previous);
    return;
  }
  const focusPhase = state.catalogs[context?.listMode ?? state.mode].phase;
  if (allowDeferral && /^(ver-|recomendacion-|contexto-)/.test(context?.focusId ?? "") && ["idle", "loading"].includes(focusPhase)) {
    deferredFocus = context;
  }
  if (!deferredFocus && state.entry.route === "mi-espacio" && Number.isInteger(context?.listIndex)) {
    window.scrollTo({ top: context.scrollY });
    focus(saved.focusAt(context.listIndex, true, context.listMode));
    return;
  }
  window.scrollTo({ top: 0 });
  if (state.entry.route === "mapa" && context?.focusId?.startsWith("ver-mapa-") && !deferredFocus) {
    byId("mapa-aviso-retorno").hidden = false;
  }
  focus(viewHeading());
}

function markDateInvalid(invalid, target = dateInput, message = "Introduce una fecha válida con día, mes y año.") {
  byId("error-fecha").hidden = !invalid;
  byId("error-fecha").textContent = message;
  for (const field of [dateInput, dateEndInput]) {
    const error = invalid && target === field;
    if (error) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
    field.setAttribute("aria-describedby", error ? "ayuda-fecha error-fecha" : "ayuda-fecha");
  }
}

function showDraft() {
  const { category, zone, dateMode, date, dateEnd = "" } = criteria().draft;
  form.elements.category.value = category;
  form.elements.zone.value = zone;
  form.elements.dateMode.value = dateMode;
  if (dateInput.value !== date) dateInput.value = date;
  const range = dateMode === "range";
  byId("fecha-concreta").hidden = !range && dateMode !== "custom";
  dateInput.labels[0].textContent = range ? "Desde (incluido)" : "Fecha concreta";
  dateEndInput.labels[0].hidden = dateEndInput.hidden = !range;
  if (dateEndInput.value !== dateEnd) dateEndInput.value = dateEnd;
  dateEndInput.required = range;
  dateInput.required = range || dateMode === "custom";
  byId("cambios-pendientes").hidden = sameFilters(criteria().draft, criteria().applied);
}

function resetDraft(filters = criteria().applied) {
  criteria().draft = { ...filters };
  markDateInvalid(false);
  showDraft();
}

function fillOptions(catalog) {
  for (const [select, entries] of [
    [form.elements.category, catalog.categoriesById],
    [form.elements.zone, catalog.zonesById],
  ]) {
    const options = Array.from(entries, ([id, label]) => new Option(label, id));
    select.replaceChildren(select.options[0], ...options);
  }
  showDraft();
}

function renderChips() {
  const { category, zone, dateMode, date, dateEnd = "" } = criteria().applied;
  const data = state.catalog.data;
  const labels = [
    ["category", category && data?.categoriesById.get(category)],
    ["dateMode", dateMode === "range" ? calendarLabel(date, true) + " – " + calendarLabel(dateEnd, true) : dateMode === "custom" ? calendarLabel(date) : dateLabels[dateMode]],
    ["zone", zone && data?.zonesById.get(zone)],
  ].filter(([, label]) => label);
  const items = labels.map(([key, label]) => {
    const item = element("li");
    const button = element("button", "chip", label);
    button.type = "button";
    button.dataset.criterion = key;
    button.setAttribute("aria-label", `Quitar filtro ${label}`);
    const icon = element("span", "icon icon-close");
    icon.setAttribute("aria-hidden", "true");
    button.append(icon);
    item.append(button);
    return item;
  });
  chips.replaceChildren(...items);
  chips.hidden = items.length === 0;
  byId("rotulo-filtros").textContent = items.length ? `Filtros (${items.length})` : "Filtros";
}

function showRetry(button, phase, retrying) {
  const keepDuringRetry = phase === "loading" && retrying && !button.hidden;
  button.hidden = phase !== "error" && !keepDuringRetry;
  if (keepDuringRetry) button.setAttribute("aria-disabled", "true");
  else button.removeAttribute("aria-disabled");
}

// selectEvents ya desempata por fecha e identidad. El sort estable conserva ese orden.
function sortResults(rows, key, ranked) {
  if (key === "recommended") {
    const rank = new Map(ranked.map((id, i) => [id, i]));
    rows.sort((a, b) => (rank.get(a.event.id) ?? rank.size) - (rank.get(b.event.id) ?? rank.size));
  } else if (key === "cheap" || key === "expensive") {
    const amount = ({ event: { price } }) => {
      if (price.type === "free") return 0;
      return price.type === "paid" && (price.unit === "person" || price.concept === "por persona")
        ? price.amountMinor : null;
    };
    rows.sort((a, b) => {
      const x = amount(a), y = amount(b);
      if (x === null || y === null) return Number(x === null) - Number(y === null);
      return key === "cheap" ? x - y : y - x;
    });
  }
}

function renderResults(updateMap = true) {
  const { phase, data, retrying } = state.catalog;
  const ready = phase === "ready";
  const now = new Date();
  if (state.mode === "real") displayedDay = madridNow(now).date;
  const events = ready ? selectEvents(data, criteria().query, criteria().applied, now) : [];
  const real = state.mode === "real";
  const bounds = real ? dateBounds(criteria().applied, displayedDay) : [];
  const emptyCatalog = ready && real && !data.events.length;
  const exhausted = ready && real && !emptyCatalog && !selectEvents(data, "", emptyFilters(), now).length;
  const list = byId("eventos");
  const point = personal.current();
  const results = point ? distanceResults(events, point, personal.proximity && orders[state.mode] === "near")
    : events.map((event) => ({ event }));
  const activeCardControl = list.contains(document.activeElement) ? document.activeElement.id : "";
  const resultsHeading = byId("titulo-resultados");
  resultsHeading.textContent = ready ? eventCount(events.length) : "Eventos";
  const ranked = ready ? personalization.rankedIds(state.mode, data) : null;
  const near = results.some(row => Number.isFinite(row.distance));
  order.querySelector('[value="near"]').disabled = !near;
  order.querySelector('[value="recommended"]').disabled = !ranked?.length;
  order.disabled = !events.length;
  order.value = orders[state.mode];
  if (order.selectedOptions[0].disabled || (order.value === "near" && !personal.proximity)) {
    order.value = orders[state.mode] = "date";
    personal.setProximity(false);
  }
  sortResults(results, order.value, ranked);
  if (updateMap) mapView.render(state.entry, results.map(row => row.event), phase, bounds);
  const status = byId("estado-resultados");
  status.hidden = ready && events.length > 0;
  status.dataset.kind = ready ? "empty" : phase;
  const headline = phase === "error" ? queryError : emptyCatalog ? "El catálogo real está vacío"
    : exhausted ? "El catálogo real no contiene eventos vigentes" : ready ? "No hay coincidencias" : "Cargando eventos…";
  byId("resultado-mensaje").replaceChildren(element("strong", "", headline));
  byId("resultado-ayuda").textContent = real && phase === "error"
    ? `${realErrors[state.catalog.error] ?? "No se pudo comprobar el catálogo real."} Se conservan tus criterios y datos locales. Puedes reintentar o abrir Demostración.`
    : emptyCatalog || exhausted ? "Puedes reintentar la carga o elegir Demostración."
    : ready ? "Modifica los filtros o prueba otra palabra."
    : "Se conservan los criterios de búsqueda.";
  showRetry(byId("reintentar-listado"), emptyCatalog || exhausted ? "error" : phase, retrying);
  byId("demo-desde-listado").hidden = !real || !(phase === "error" || emptyCatalog || exhausted);
  byId("modificar-filtros").hidden = !ready || !!events.length || emptyCatalog || exhausted;
  byId("quitar-filtros").hidden = !ready || !!events.length || emptyCatalog || exhausted || sameFilters(criteria().applied, emptyFilters());
  list.setAttribute("aria-busy", String(phase === "loading" || phase === "idle"));
  saved.beforeListingReplaced();
  list.replaceChildren(...results.map(({ event, distance }) => {
    const card = eventCard(event, data, "descubrir", now, bounds);
    if (point) card.querySelector(".event-actions").before(
      element("p", "event-distance", distanceLabel(distance, point.accuracy)),
    );
    return card;
  }));
  saved.refresh();
  if (activeCardControl) focus(byId(activeCardControl) ?? resultsHeading);
  return ready ? eventCount(events.length) : "";
}

function updateDetailDistance() {
  const output = byId("detalle-distancia");
  const point = personal.current();
  const event = state.catalog?.data?.eventsById.get(state.entry.eventId);
  const visible = state.entry.route === "detalle" && point && event;
  output.hidden = !visible;
  output.textContent = visible ? `${distanceLabel(eventDistance(event, point), point.accuracy)}. En línea recta. No indica un itinerario ni el tiempo de desplazamiento.` : "";
}

function renderDetail() {
  const { eventId, fragment } = state.entry;
  const { phase, data, retrying } = state.catalog;
  const event = data?.eventsById.get(eventId);
  const missing = !eventId || (phase === "ready" && !event);
  const found = phase === "ready" && event;
  const heading = byId("titulo-detalle");
  heading.textContent = found ? event.title : missing ? "Ficha no disponible" : "Detalle del evento";
  updateTitle(heading.textContent);
  const tags = byId("detalle-etiquetas");
  tags.hidden = !found;
  tags.replaceChildren(...(found ? tagsFor(event, data) : []));
  const content = byId("detalle-contenido");
  content.setAttribute("aria-busy", String(!missing && ["idle", "loading"].includes(phase)));
  content.replaceChildren(...(found ? [eventDetail(event, data)] : []));
  saved.displayDetail(found ? event : null);
  byId("anadir-agenda").hidden = !found;
  const reservationLink = byId("abrir-reserva");
  reservationLink.hidden = !found || !supportsReservation(state.mode, eventId) || !eligibleEvent(state.catalog.data.eventsById.get(eventId));
  if (!reservationLink.hidden) reservationLink.href = reservationFragment(eventId);
  const status = byId("estado-detalle");
  status.hidden = !!found;
  status.dataset.kind = missing ? "empty" : phase;
  byId("modo-detalle").textContent = modeLabels[state.mode];
  byId("detalle-mensaje").textContent = missing
    ? (fragment === "detalle" ? "Este enlace antiguo no identifica un evento. Puedes elegir uno en Descubrir."
      : state.mode === "real" ? "La ficha no figura en esta copia del catálogo real." : "No hemos encontrado esta ficha en el catálogo de demostración.")
    : phase === "error" && state.mode === "real" ? `${queryError} ${realErrors[state.catalog.error] ?? ""} Conéctate para comprobar los datos actuales.`
      : phase === "error" ? queryError : "Cargando el detalle del evento…";
  byId("recuperar-detalle").hidden = !missing;
  byId("demo-desde-detalle").hidden = state.mode !== "real" || !(missing || phase === "error");
  showRetry(byId("reintentar-detalle"), missing ? "ready" : phase, retrying);
  updateDetailDistance();
  return heading.textContent;
}

function syncViews(entry) {
  const mapping = entry.route === "mapa";
  for (const id of ["abrir-agenda", "agenda-actual"]) byId(id).href = "#" + routeFragment("agenda", entry.mode);
  for (const id of ["agenda-guardados", "vista-guardados"]) byId(id).href = "#" + routeFragment("mi-espacio", entry.mode);
  const listLink = byId("vista-lista");
  const mapLink = byId("activar-mapa");
  byId("nav-planificar").href = "#" + routeFragment("planificar", entry.mode);
  byId("abrir-planificar").href = "#" + routeFragment("planificar", entry.mode);
  byId("contexto-planificar").href = "#" + routeFragment("planificar", entry.mode);
  byId("abrir-contexto").href = "#" + routeFragment("contexto", entry.mode);
  for (const id of ["abrir-preferencias", "agenda-preferencias", "preferencias-actual", "descubrir-preferencias", "recomendaciones-editar"]) {
    byId(id).href = "#" + routeFragment("preferencias", entry.mode);
  }
  byId("preferencias-guardados").href = "#" + routeFragment("mi-espacio", entry.mode);
  byId("preferencias-agenda").href = "#" + routeFragment("agenda", entry.mode);
  listLink.href = "#" + routeFragment("descubrir", entry.mode);
  mapLink.href = "#" + routeFragment("mapa", entry.mode);
  if (mapping) {
    mapLink.setAttribute("aria-current", "true");
    listLink.removeAttribute("aria-current");
  } else {
    listLink.setAttribute("aria-current", "true");
    mapLink.removeAttribute("aria-current");
  }
  byId("modo-demo").href = "#" + (mapping ? "mapa" : "descubrir");
  byId("modo-real").href = "#" + routeFragment(mapping ? "mapa" : "descubrir", "real");
  byId("titulo-lista").hidden = !mapping;
  byId("mapa-aviso-retorno").hidden = true;
}

function showMode() {
  const mode = state.mode;
  document.body.dataset.catalogMode = mode;
  for (const id of ["marca", "nav-descubrir", "nav-mi-espacio", "abrir-filtros", "modificar-filtros", "recuperar-detalle"]) {
    const link = byId(id);
    const route = id === "nav-mi-espacio" ? "mi-espacio" : id.endsWith("-filtros") ? "filtros" : "descubrir";
    link.href = "#" + routeFragment(route, mode);
  }
  for (const option of ["demo", "real"]) {
    const link = byId("modo-" + option);
    if (option === mode) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  byId("modo-filtros").textContent = mode === "demo" ? "Demostración · Hoy es el 10/12/2026" : modeLabels[mode];
  byId("aviso-demo").classList.toggle("real-notice", mode === "real");
  query.value = criteria().query;
  showCatalogMetadata();
  renderChips();
  renderResults();
}

function showCatalogMetadata() {
  const { data, phase } = state.catalog;
  const label = byId("texto-demo");
  label.textContent = state.mode === "demo"
    ? (data ? "Actividades ficticias · Día de referencia: 10/12/2026" : "Catálogo de demostración · Fecha de referencia: 10/12/2026.")
    : "Eventos reales · Confirma la disponibilidad en la ficha oficial.";
  const consulted = byId("consulta-real");
  consulted.hidden = state.mode !== "real" || phase !== "ready" || !data?.loadedAt;
  if (!consulted.hidden) consulted.querySelector("p").textContent = catalogConsultation(data);
  byId("acciones-catalogo-real").hidden = state.mode !== "real" || phase === "error";
  const dictionaries = data ?? { categoriesById: [], zonesById: [] };
  fillOptions(dictionaries);
}

function ensureCatalog(mode) {
  if (state.catalogs[mode].phase === "idle") void loadCatalog(mode);
}

async function loadCatalog(mode, trigger) {
  const catalog = state.catalogs[mode];
  if (catalog.request) return;
  const request = new AbortController();
  const origin = state.entry.id;
  Object.assign(catalog, { phase: "loading", request, retrying: !!trigger });
  if (mode === state.mode) {
    byId("consulta-real").hidden = true;
    renderResults();
    if (state.entry.route === "detalle") renderDetail();
  }
  if (trigger) announce("Cargando eventos.");

  try {
    catalog.data = await fetchCatalog(request.signal, mode);
    catalog.phase = "ready";
    catalog.error = null;
  } catch (error) {
    catalog.phase = "error";
    catalog.data = null;
    catalog.error = error.kind;
    console.warn(`Catálogo (${error.kind ?? "desconocido"}): ${error.message}`);
  }
  catalog.request = null;
  catalog.retrying = false;
  personalization.catalogChanged(mode);
  const keptRetryFocus = state.entry.id === origin && trigger === document.activeElement;
  const route = state.entry.route;
  if (mode !== state.mode) {
    saved.refresh();
    if (keptRetryFocus && catalog.phase === "ready") focus(viewHeading());
    else restoreDeferredFocus(mode);
    return;
  }
  showCatalogMetadata();
  renderChips();
  const count = renderResults();
  const detailTitle = route === "detalle" ? renderDetail() : "";
  saved.refresh();
  if (keptRetryFocus && catalog.phase === "ready") {
    focus(["descubrir", "mapa", "filtros"].includes(route) ? byId("titulo-resultados") : viewHeading());
  } else restoreDeferredFocus(mode);
  if (route !== "mi-espacio" && route !== "planificar") {
    if (catalog.phase === "error") announce(queryError);
    else if (route === "detalle" && state.entry.eventId) announce(detailTitle);
    else if (count) announce(count);
  }
}
function restoreDeferredFocus(mode) {
  if (!deferredFocus || (deferredFocus.listMode ?? state.mode) !== mode || document.activeElement !== viewHeading()) return;
  const context = deferredFocus;
  deferredFocus = null;
  moveFocus(context, false);
}

function adjustForClock() {
  const age = madridNow();
  const catalog = state.catalogs.real.data;
  if (!catalog || document.hidden) return;
  for (const node of document.querySelectorAll("[data-real-status]")) {
    const event = catalog.eventsById.get(node.dataset.realStatus);
    if (!event) continue;
    const label = realStatus(event, age);
    if (node.textContent !== label) node.textContent = label;
  }
  if (state.mode !== "real" || !["descubrir", "filtros", "mapa"].includes(state.entry.route)) return;
  const currentIds = Array.from(byId("eventos").children, (card) => card.dataset.eventId);
  const eligible = selectEvents(catalog, criteria().query, criteria().applied);
  const point = personal.current();
  const next = personal.proximity && point ? distanceResults(eligible, point, true).map(({ event }) => event) : eligible;
  if (displayedDay !== age.date) showCatalogMetadata();
  if (displayedDay === age.date && currentIds.length === next.length && next.every(({ id }) => currentIds.includes(id))) return;
  const active = byId("eventos").contains(document.activeElement) ? document.activeElement.id : null;
  announce(renderResults());
  if (active) focus(byId(active) ?? byId("titulo-resultados"));
}

function applyCriteria(prefix = "") {
  renderChips();
  const count = renderResults();
  const message = count && `${prefix}${count}.`;
  announce(message);
  return message;
}

function editFilter(event) {
  const { name, value } = event.target;
  if (name === "date" || name === "dateEnd") {
    criteria().draft[name] = value;
    if (validDate(value)) markDateInvalid(false);
    byId("cambios-pendientes").hidden = sameFilters(criteria().draft, criteria().applied);
    return;
  }
  if (!["category", "zone", "dateMode"].includes(name)) return;
  criteria().draft[name] = value;
  if (name === "dateMode" && value !== "range") criteria().draft.dateEnd = "";
  if (name === "dateMode" && !["custom", "range"].includes(value)) {
    criteria().draft.date = "";
    markDateInvalid(false);
  }
  showDraft();
}

// Si cambia la altura real de la navegación (por ejemplo, con texto ampliado),
// su espacio reservado y la zona visible para el foco cambian con ella.
const observeNavigation = new ResizeObserver(() => {
  const em = parseFloat(getComputedStyle(navigation).fontSize);
  navigation.classList.toggle("in-flow", document.documentElement.clientWidth < 17 * em);
  const height = getComputedStyle(navigation).position === "fixed" ? navigation.offsetHeight : 0;
  document.documentElement.style.setProperty("--nav-overlay", `${height}px`);
});
observeNavigation.observe(navigation);
observeNavigation.observe(document.documentElement);

document.addEventListener("focusin", (event) => {
  if (event.target !== document.body) lastFocused = event.target;
});

desktop.addEventListener("change", () => {
  const route = state.entry.route;
  const active = document.activeElement;
  const previous = active === document.body ? lastFocused : active;
  placeReturn(route);
  if (route === "filtros" && (active?.id === "titulo-filtros" || active?.id === "titulo-panel")) {
    focus(viewHeading());
  } else if (!desktop.matches && ["descubrir", "mapa"].includes(route) && filterPanel.contains(previous)) {
    // Al estrechar la pantalla, continúa la edición abierta del panel en P02.
    resizedEditorControl = previous;
    byId("abrir-filtros").click();
  } else if (!desktop.matches && route === "filtros" && byId("vista-descubrir").contains(active)
      && !filterPanel.contains(active)) {
    focus(viewHeading());
  }
});

const router = startRouter(render, moveFocus);

// Mantener el recorrido dentro del diálogo incluso al llegar al primer o último control.
document.addEventListener("keydown", event => {
  if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
  const modal = event.target.closest("dialog[open]");
  if (!modal) return;
  const controls = [...modal.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex]")]
    .filter(node => node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (!first) return;
  const leaving = event.shiftKey ? event.target === first || event.target.tabIndex < 0 : event.target === last;
  if (leaving) {
    event.preventDefault();
    focus(event.shiftKey ? last : first);
  }
});

// Accesos transitorios a los controles existentes, sin duplicar su estado.
const settings = byId("ajustes-dialogo");
function networkLabel() {
  byId("ajustes-red").textContent = navigator.onLine ? "El navegador indica conexión." : "Sin conexión.";
}
window.addEventListener("online", networkLabel);
window.addEventListener("offline", networkLabel);
byId("ajustes").onclick = () => {
  networkLabel();
  settings.showModal();
  settings.scrollTop = 0;
};
byId("ajustes-cerrar").onclick = () => settings.close();
byId("ajustes-demo").onclick = () => settings.close();
byId("anadir-agenda").addEventListener("click", event => agenda.reviewDetail(state.mode, state.entry.eventId, event.currentTarget));

locationStart.addEventListener("click", () => {
  if (navigator.onLine === false || state.mode === "real" && state.catalogs.real.error === "network") {
    const message = "La ubicación del dispositivo requiere conexión. Puedes elegir una zona manual.";
    locationStatus.hidden = false;
    locationStatus.textContent = locationLive.textContent = message;
    return;
  }
  personal.start();
});
byId("actualizar-catalogo-real").addEventListener("click", event => { void loadCatalog("real", event.currentTarget); });

function refreshRealAfterConnection() {
  if (state.entry && (state.mode === "real" || (state.entry.route === "mi-espacio" && saved.needsCatalog("real")))) {
    void loadCatalog("real");
  }
  agenda.connectionChanged();
  planner.connectionChanged();
  if (state.entry?.route === "mapa" && state.mode === "demo") renderResults();
}
window.addEventListener("offline", () => {
  if (personal.status !== "idle") personal.discard();
  refreshRealAfterConnection();
});
window.addEventListener("online", refreshRealAfterConnection);
locationStop.addEventListener("click", personal.stop);
document.addEventListener("culturia-preferences-changed", () => {
  if (state.entry && ["mapa", "descubrir"].includes(state.entry.route) && state.catalog.phase === "ready") {
    renderResults();
  }
});
order.addEventListener("change", () => {
  orders[state.mode] = order.value;
  personal.setProximity(order.value === "near");
  renderResults();
  announce("Orden: " + order.selectedOptions[0].textContent);
});

query.addEventListener("input", () => {
  criteria().query = query.value;
  announce(renderResults(), 450);
});
byId("buscar").addEventListener("submit", (event) => {
  event.preventDefault();
  announce(renderResults());
});
form.addEventListener("change", editFilter);
dateInput.addEventListener("input", editFilter);
dateEndInput.addEventListener("input", editFilter);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const date = dateInput.value;
  const range = criteria().draft.dateMode === "range";
  if ((range || criteria().draft.dateMode === "custom") && (!validDate(date) || dateInput.validity.badInput)) {
    markDateInvalid(true);
    focus(dateInput);
    return;
  }
  if (range && !validRange(date, dateEndInput.value)) {
    markDateInvalid(true, dateEndInput, validDate(dateEndInput.value)
      ? "La fecha final debe ser igual o posterior a la inicial." : "Indica una fecha final válida.");
    focus(dateEndInput);
    return;
  }
  const pendingReturn = state.entry.route === "filtros" && !desktop.matches;
  if (criteria().draft.zone !== criteria().applied.zone && criteria().draft.zone) personal.discard();
  criteria().applied = { ...criteria().draft, dateEnd: range ? dateEndInput.value : "", date: range || criteria().draft.dateMode === "custom" ? date : "" };
  resetDraft();
  const feedback = applyCriteria("Filtros aplicados. ");
  if (pendingReturn) {
    returnAnnouncement = feedback;
    router.leaveFilters(byId("aplicar"));
  } else focus(byId("aplicar"));
});
byId("limpiar").addEventListener("click", () => {
  criteria().applied = emptyFilters();
  resetDraft();
  applyCriteria("Filtros limpiados. ");
});
byId("cancelar").addEventListener("click", () => {
  resetDraft();
  focus(byId("aplicar"));
});
chips.addEventListener("click", (event) => {
  const button = event.target.closest("[data-criterion]");
  if (!button) return;
  const index = [...chips.querySelectorAll("button")].indexOf(button);
  const key = button.dataset.criterion;
  const defaults = emptyFilters();
  criteria().applied[key] = defaults[key];
  criteria().draft[key] = defaults[key];
  if (key === "dateMode") {
    criteria().applied.date = "";
    criteria().applied.dateEnd = criteria().draft.dateEnd = "";
    criteria().draft.date = "";
    markDateInvalid(false);
  }
  showDraft();
  applyCriteria();
  const remaining = chips.querySelectorAll("button");
  focus(remaining[Math.min(index, remaining.length - 1)] ?? query);
});
byId("quitar-filtros").addEventListener("click", () => {
  criteria().applied = emptyFilters();
  resetDraft();
  applyCriteria();
  focus(query);
});
byId("modificar-filtros").addEventListener("click", (event) => {
  if (state.entry.route === "filtros" && desktop.matches) {
    event.preventDefault();
    focus(viewHeading());
  }
});
for (const button of document.querySelectorAll("[data-retry]")) {
  button.addEventListener("click", () => {
    void loadCatalog(button.dataset.retry || state.mode, button);
  });
}




document.addEventListener("visibilitychange", adjustForClock);
setInterval(adjustForClock, 30000);
