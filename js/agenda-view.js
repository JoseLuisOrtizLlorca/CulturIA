import { dayText, clock as local } from "./format.js";
import { fetchCatalog } from "./catalog.js";
import { element } from "./components.js";
import { detailFragment, routeFragment } from "./router.js";
import { addDays, madridNow, weekday } from "./real-dates.js";
import { civilInstant, occurrenceExpired, sourceReference } from "./planner-occurrences.js";
import { planReasons, timeLabel } from "./planner-copy.js";
import { revalidatePlan } from "./planner-engine.js";
import {
  agendaReason, checkExport, chooseTime, classify, compareEntries, dayOccurrences, entryStart, materialSignature,
  occurrenceIssue, planIdentity, reconcile, scheduleConflict, takeSnapshot,
} from "./agenda-data.js";
import { AgendaError, advisePlanRemoval, createAgendaStore, incorporate, removeFromAgenda, restoreRemoved } from "./agenda-store.js";
import { reviewAddition, reviewSignature } from "./agenda-review.js";
import { trialCatalog } from "./agenda-trial.js";
import { makeCalendar } from "./agenda-ical.js";

const byId = id => document.getElementById(id);
const labels = { real: "Eventos reales", demo: "Catálogo demo", trial: "Ensayo de agenda" };
const phaseText = { access: "No se puede leer el almacenamiento de esta agenda.", version: "Esta agenda usa una versión futura desconocida.",
  corrupt: "Los datos guardados de esta agenda están dañados o tienen un formato incompatible." };
const groups = [["upcoming", "Próximas actividades"], ["pending", "Pendientes"], ["past", "Pasadas"]];
const controlId = (kind, entry) => "agenda-" + kind + "-" + encodeURIComponent(entry.occurrenceId);
const storageConflict = error => ["conflict", "verification-conflict"].includes(error.code);
const entryDescription = entry => entry.snapshot.title + " · " + dayText(entry.snapshot.date) + " · " + describe(entry.snapshot);

function button(name, action, id, primary = false) {
  const node = element("button", "action action-" + (primary ? "primary" : "secondary"), name);
  node.type = "button";
  if (id) node.id = id;
  node.addEventListener("click", action);
  return node;
}

function row(...children) {
  const node = element("div", "planner-actions");
  node.append(...children);
  return node;
}

function field(name, control) {
  const wrap = element("div", "field");
  const label = element("label", "", name);
  label.htmlFor = control.id;
  wrap.append(label, control);
  return wrap;
}

function describe(s) {
  if (s.kind === "flexible") {
    const window = s.opens !== null && s.closes !== null ? `Apertura ${local(s.opens)}–${local(s.closes)}` : "Apertura incompleta";
    return window + (s.chosen ? " · Hora de asistencia elegida " + s.chosen.time : " · Hora por confirmar");
  }
  if (s.start === null) return "Hora por confirmar";
  if (s.end === null) return local(s.start) + " · Fin sin confirmar";
  const endDate = madridNow(new Date(s.end)).date;
  return local(s.start) + "–" + local(s.end) + (endDate === s.date ? "" : " del día siguiente")
    + (s.quality === "estimated" ? " · Fin estimado" : "");
}

export function createAgenda(focus) {
  const area = byId("agenda-contenido"), origin = byId("agenda-origen"), status = byId("agenda-estado");
  const dialog = byId("agenda-dialogo"), title = byId("agenda-dialogo-titulo");
  const body = byId("agenda-dialogo-contenido"), notice = byId("agenda-dialogo-estado");
  const back = byId("agenda-dialogo-volver");
  const stores = Object.fromEntries(Object.keys(labels).map(mode => [mode, createAgendaStore(mode)]));
  const catalogs = new Map(), loading = new Map();
  const selections = new Map(Object.keys(labels).map(mode => [mode, new Set()]));
  let route, mode, undo, opener, busy = false, rememberedMode, requestedMode, refreshTimer, downloadUrl;

  const reference = (key, catalog) => key === "trial" ? catalog.reference : sourceReference(key, catalog, Date.now());
  function say(message) { status.textContent = message; }
  function feedback(message) { notice.textContent = message; }
  function link(label, href, id) { const a = element("a", "action action-secondary", label); a.href = href; if (id) a.id = id; return a; }

  async function load(key, reload = false) {
    if (loading.has(key)) return loading.get(key);
    if (key === "trial") {
      if (!catalogs.has(key)) catalogs.set(key, trialCatalog());
      return catalogs.get(key);
    }
    if (!reload && catalogs.has(key)) return catalogs.get(key);
    const request = fetchCatalog(undefined, key).then(catalog => {
      catalogs.set(key, catalog);
      return catalog;
    }).catch(() => { catalogs.set(key, null); return null; })
      .finally(() => loading.delete(key));
    loading.set(key, request);
    return request;
  }

  function open(heading, trigger) {
    opener = trigger;
    if (dialog.open) { title.textContent = heading; body.replaceChildren(); feedback(""); focus(title); return; }
    back.textContent = "Volver";
    title.textContent = heading;
    body.replaceChildren();
    feedback("");
    dialog.showModal();
    focus(title);
  }

  function close(restore = true) {
    const target = restore ? (opener?.isConnected ? opener : byId(opener?.id) ?? byId("titulo-agenda")) : null;
    opener = null;
    dialog.close();
    if (target?.isConnected && !target.disabled) focus(target);
  }
  back.addEventListener("click", () => { if (!busy) close(); });
  dialog.addEventListener("cancel", event => { event.preventDefault(); if (!busy) close(); });

  async function attempt(action, control) {
    if (busy) return;
    busy = true;
    control.disabled = true;
    back.disabled = true;
    try { await action(); }
    catch (error) {
      feedback(error instanceof AgendaError ? error.message : "La operación no se pudo completar. Puedes reintentar o volver.");
      if (control.isConnected) { control.disabled = false; focus(control); }
    } finally {
      busy = false;
      back.disabled = false;
      if (control.isConnected) control.disabled = false;
    }
  }

  function retryCatalog(key, draw) {
    const control = button("Reintentar catálogo", () => attempt(async () => { const data = await load(key, true); draw(data); }, control));
    return control;
  }

  function passPicker(key, catalog, eventId, draw, initialDate, initialId) {
    const date = element("select"); date.id = "agenda-pase-fecha";
    const dates = publishedDates(catalog.eventsById.get(eventId), initialDate);
    date.append(...dates.map(day => new Option(dayText(day), day)));
    date.value = initialDate;
    const select = element("select"); select.id = "agenda-pase";
    const outlet = element("div", "agenda-grid");
    const fill = () => {
      const options = dayOccurrences(key, catalog, date.value, reference(key, catalog)).filter(item => item.eventId === eventId);
      select.replaceChildren(new Option("Elige un pase", ""), ...options.map(item => new Option(timeLabel(item), item.occurrenceId)));
      select.value = options.some(item => item.occurrenceId === initialId) ? initialId
        : !initialId && options.length === 1 ? options[0].occurrenceId : "";
      update(options);
    };
    const update = (options = dayOccurrences(key, catalog, date.value, reference(key, catalog))) => {
      outlet.replaceChildren();
      const item = options.find(item => item.occurrenceId === select.value);
      if (item) draw(item, outlet);
      else if (select.options.length === 1) outlet.append(element("p", "", "No hay pases para este día."));
    };
    date.addEventListener("change", fill); select.addEventListener("change", () => update());
    body.append(field("Fecha del pase", date), field("Pase", select), outlet);
    fill();
  }

  function publishedDates(event, from) {
    if (event.schedule.date) return [event.schedule.date];
    const dates = new Set([from]);
    for (const interval of event.schedule.intervals) {
      for (let first = interval.startDate; first <= interval.endDate; first = addDays(first, 1)) {
        if (interval.weekdays.includes(weekday(first)) && !interval.excludedDates.includes(first)) dates.add(first);
      }
    }
    return [...dates].sort();
  }

  function detailDefault(event, key, catalog) {
    if (event.schedule.date) return event.schedule.date;
    const today = madridNow(new Date(reference(key, catalog))).date;
    const dates = publishedDates(event, today);
    return dates.find(date => dayOccurrences(key, catalog, date, reference(key, catalog)).some(item => item.eventId === event.id && !item.exclusion))
      ?? event.schedule.intervals[0].startDate;
  }

  function reviewDetail(key, eventId, trigger) {
    open("Revisar para agenda", trigger);
    feedback("Cargando el catálogo…");
    async function draw(catalog) {
      if (!dialog.open || opener !== trigger) return;
      body.replaceChildren(); feedback("");
      const event = catalog?.eventsById.get(eventId);
      if (!event) { body.append(element("p", "", agendaReason(catalog ? "missing" : "unavailable")), retryCatalog(key, draw)); return; }
      passPicker(key, catalog, eventId, (item, destination) => reviewOptions(key, [item], null, destination), detailDefault(event, key, catalog));
    }
    void load(key, true).then(draw);
  }

  function reviewPlan(plan, trigger) {
    const key = plan.items[0]?.sourceMode;
    if (!["real", "demo"].includes(key)) return;
    open("Revisar para agenda", trigger);
    feedback("Comprobando el catálogo…");
    function draw(catalog) {
      if (!dialog.open || opener !== trigger) return;
      body.replaceChildren(); feedback("");
      if (!catalog) { body.append(element("p", "", agendaReason("unavailable")), retryCatalog(key, draw)); return; }
      reviewOptions(key, plan.items, plan, body);
    }
    void load(key, true).then(draw);
  }

  function reviewOptions(key, items, plan, target) {
    const selected = new Set(items.map(item => item.occurrenceId)), choices = new Map();
    let acceptPartial = false, shown, expected, reviewedPlan, partial;
    const information = element("div", "agenda-grid");
    const result = element("div", "agenda-grid");
    const dataStore = stores[key];
    target.append(element("p", "", "Origen · " + labels[key]),
      element("p", "", "Programar en CulturIA no reserva entradas ni confirma asistencia."), information, result);
    for (const [i, item] of items.entries()) {
      const box = element("div", "agenda-grid");
      const label = item.title + " · " + dayText(item.localDate) + " · " + timeLabel(item);
      if (plan && items.length > 1) {
        const check = element("input"); check.type = "checkbox"; check.checked = true; check.id = "agenda-incluir-" + i;
        const line = field("Incluir " + label, check); line.className = "agenda-selection";
        check.addEventListener("change", () => {
          if (check.checked) selected.add(item.occurrenceId); else selected.delete(item.occurrenceId);
          acceptPartial = false; draw();
        });
        box.append(line);
      } else box.append(element("p", "", label));
      if (item.scheduleKind === "flexible") {
        const time = element("input"); time.type = "time"; time.id = "agenda-asistencia-" + i;
        time.addEventListener("change", () => { choices.set(item.occurrenceId, time.value); acceptPartial = false; draw(); });
        box.append(field("Hora de asistencia opcional · " + item.title, time), element("p", "", "Puedes guardar la actividad sin hora concreta."));
      }
      if (plan) {
        box.classList.add("plan-review");
        if (item.venue) box.append(element("p", "", item.venue));
        if (item.attendance?.reservationRequired) box.append(element("p", "", "Requiere reserva previa."));
      }
      information.append(box);
    }
    function inspection(catalog, data, now) {
      const clock = reference(key, catalog);
      const inspected = reviewAddition(items, selected, choices, data, catalog, clock, now);
      const currentPlan = plan ? revalidatePlan(plan.items, plan.criteria, clock) : null;
      const isPartial = inspected.excluded.length > 0 || currentPlan?.classification === "incompatible";
      return { inspected, currentPlan, isPartial };
    }
    function draw() {
      result.replaceChildren();
      const snapshot = dataStore.read(), catalog = catalogs.get(key);
      expected = snapshot.raw;
      if (!catalog || snapshot.phase !== "ready") {
        result.append(element("p", "notice", !catalog ? agendaReason("unavailable") : phaseText[snapshot.phase]),
          !catalog ? retryCatalog(key, draw) : button("Reintentar lectura", draw));
        return;
      }
      const inspected = inspection(catalog, snapshot.data, Date.now());
      ({ inspected: shown, currentPlan: reviewedPlan, isPartial: partial } = inspected);
      title.textContent = partial ? "Revisar incorporación parcial" : "Revisar para agenda";
      result.append(element("p", "", `Nuevas: ${shown.ready.length} · ${shown.retained.length} ya en agenda · ${shown.excluded.length} omitidas`));
      for (const entry of shown.ready) result.append(element("p", "", entry.snapshot.title + " · Nueva"));
      for (const entry of shown.retained) result.append(element("p", "", entry.snapshot.title + " · Ya en agenda"));
      for (const item of shown.excluded) result.append(element("p", "notice", item.title + " · " + item.reason));
      for (const item of shown.warned) result.append(element("p", "", item.title + ". " + item.warnings.join(" ")));
      if (reviewedPlan?.issues.length) result.append(element("p", "", planReasons(reviewedPlan, catalog.categoriesById).join(" ")));
      if (partial && plan && shown.ready.length + shown.retained.length) {
        const check = element("input"); check.type = "checkbox"; check.id = "agenda-confirmar-subconjunto"; check.checked = acceptPartial;
        const line = field("Confirmo solo las actividades aptas como selección independiente", check); line.className = "agenda-selection";
        check.addEventListener("change", () => { acceptPartial = check.checked; confirm.disabled = !acceptPartial; });
        result.append(line);
      }
      if (plan && items.length > 1) result.append(element("p", "", "Comprueba el traslado entre actividades."));
      const confirm = button(plan && shown.ready.length ? "Añadir " + shown.ready.length +
        (shown.ready.length === 1 ? " actividad" : " actividades") : "Confirmar incorporación", () => attempt(confirmWrite, confirm), "agenda-confirmar", true);
      confirm.disabled = !shown.ready.length && (!plan || !shown.retained.length) || Boolean(partial && (!plan || !acceptPartial));
      result.append(confirm);
    }
    async function confirmWrite() {
      const checkedRaw = expected, signature = reviewSignature(shown), checkedPartial = Boolean(partial);
      const catalog = await load(key, true);
      if (!catalog) { draw(); feedback(agendaReason("unavailable")); return; }
      const snapshot = dataStore.read();
      if (snapshot.phase !== "ready") {
        acceptPartial = false; draw(); feedback("La agenda ha cambiado. Revisa y confirma la operación de nuevo."); return;
      }
      function build(data) {
        const now = Date.now();
        const { inspected: latest, isPartial } = inspection(catalog, data, now);
        if (reviewSignature(latest) !== signature || Boolean(isPartial) !== checkedPartial) {
          throw new AgendaError("review", "Han cambiado la vigencia, los datos o los conflictos. Revisa la selección antes de confirmar.");
        }
        return incorporate(data, [...latest.ready, ...latest.retained], plan && !isPartial ? "Plan cultural" : null, now);
      }
      try {
        build(snapshot.data);
        const { result: applied } = await dataStore.mutate(checkedRaw, build, { merge: true });
        if (route?.route === "agenda" && mode === key) render();
        body.replaceChildren();
        feedback((checkedPartial ? "Incorporación parcial verificada. " : "Incorporación verificada. ")
          + `Nuevas: ${applied.added} · ${applied.linked} ya presentes · ${shown.excluded.length} omitidas.`);
        if (key === "trial") { body.append(button("Volver al ensayo", () => close(), "agenda-ver")); }
        else {
          const anchor = link("Ver agenda", "#" + routeFragment("agenda", route.mode), "agenda-ver");
          anchor.addEventListener("click", () => { requestedMode = key; close(false); });
          body.append(anchor);
        }
        focus(byId("agenda-ver"));
      } catch (error) {
        acceptPartial = false;
        draw();
        feedback(error.message);
        const next = byId("agenda-confirmar");
        if (next && !next.disabled) focus(next);
      }
    }
    draw();
  }

  let selecting = false;
  let exportable = new Set();
  function updateSelection() {
    const count = selections.get(mode).size;
    const all = byId("agenda-todas");
    if (all) {
      all.disabled = !exportable.size;
      all.checked = count > 0 && count === exportable.size;
      all.indeterminate = count > 0 && count < exportable.size;
    }
    const label = byId("agenda-cuenta");
    if (label) label.textContent = count + (count === 1 ? " actividad seleccionada" : " actividades seleccionadas");
    const review = byId("agenda-revisar-exportacion");
    if (review) review.disabled = !count;
  }

  function entryCard(entry, state, catalog, data) {
    const item = element("li", "card agenda-entry");
    const select = element("input"); select.type = "checkbox"; select.id = controlId("seleccionar", entry);
    select.checked = selections.get(mode).has(entry.occurrenceId);
    select.addEventListener("change", () => {
      if (select.checked) selections.get(mode).add(entry.occurrenceId); else selections.get(mode).delete(entry.occurrenceId);
      updateSelection();
    });
    select.disabled = !exportable.has(entry.occurrenceId);
    const s = entry.snapshot;
    const fields = field("Seleccionar " + s.title + " · " + dayText(s.date), select); fields.className = "agenda-selection";
    const stamp = element("time", "agenda-stamp", dayText(s.date));
    stamp.dateTime = s.date;
    item.append(stamp, element("h3", "", s.title), element("strong", "", describe(s)));
    if (selecting) {
      item.classList.add("agenda-choice");
      fields.querySelector("label").classList.add("visually-hidden");
      item.prepend(fields);
      if (select.disabled) item.append(element("p", "planner-reason", "No exportable"));
    }
    if (state.issue || state.group === "pending") item.append(element("p", "", state.label));
    const event = catalog?.eventsById?.get(entry.eventId);
    const place = [s.place, catalog?.zonesById?.get(event?.location.zoneId)].filter(Boolean);
    if (place.length) item.append(element("p", "", place.join(" · ")));
    if (event && !state.issue && mode === "demo") {
      const price = event.price;
      item.append(element("p", "", price.type === "free" ? "Gratis" : price.type === "unknown"
        ? "Precio sin confirmar" : (price.amountMinor / 100).toLocaleString("es-ES", { style: "currency", currency: "EUR" }) + " por persona"));
    }
    if (state.issue) item.append(element("p", "notice", agendaReason(state.issue)));
    if (s.kind === "fixed" && s.quality !== "confirmed") item.append(element("p", "", "La hora de fin queda sin confirmar."));
    const plans = data.plans.filter(plan => plan.entries.includes(entry.occurrenceId));
    if (plans.length) item.append(element("p", "", plans.map(plan => plan.label).join(" · ")));
    const controls = [];
    if (event) {
      const detail = link("Ver detalle", detailFragment(entry.eventId), controlId("detalle", entry));
      detail.setAttribute("aria-label", "Ver detalle de " + s.title);
      controls.push(detail);
    }
    if (catalog && (s.kind === "flexible" || state.issue === "changed" || state.issue === "missing")
      && !["cancelled", "declaredExpired", "unavailable"].includes(state.issue)) {
      controls.push(button(state.issue && !["noTime"].includes(state.issue) ? "Revisar cambios" : "Revisar hora",
        e => updateEntry(entry, e.currentTarget), controlId("revisar", entry)));
    }
    if (mode !== "real" || catalog) controls.push(button("Exportar", e => exportPreview([entry.occurrenceId], e.currentTarget), controlId("exportar", entry)));
    controls.push(button("Retirar", e => removal(entry.occurrenceId, "entry", e.currentTarget), controlId("retirar", entry)));
    if (!selecting) {
      for (const action of controls) {
        if (action.tagName === "BUTTON") action.setAttribute("aria-label", action.textContent + " · " + s.title + " · " + dayText(s.date));
      }
      item.append(row(...controls));
    }
    return item;
  }

  function render() {
    clearTimeout(refreshTimer);
    if (route?.route !== "agenda") return;
    const focused = area.contains(document.activeElement) ? document.activeElement.id : "";
    const key = mode, snapshot = stores[key].read(), catalog = catalogs.get(key);
    area.replaceChildren();
    for (const control of origin.querySelectorAll("button")) control.setAttribute("aria-pressed", String(control.dataset.origin === key));
    for (const [id, target] of [["agenda-guardados", "mi-espacio"], ["agenda-preferencias", "preferencias"]]) {
      byId(id).href = "#" + routeFragment(target, key === "trial" ? route.mode : key);
    }
    byId("agenda-contexto").textContent = key === "trial" ? "Ensayo ficticio · Reloj fijo: 01/02/2027 a las 10:00 (Madrid). Los cambios quedan en memoria."
      : key === "demo" ? "Actividades ficticias · 10/12/2026 (Madrid)"
        : "Estos datos quedan en este navegador y origen.";
    const tools = [];
    if (key === "trial" && catalog) tools.push(trialSelector(catalog));
    if (key === "trial") tools.push(button("Reiniciar ensayo", e => resetAgenda(e.currentTarget), "agenda-borrar"));
    else {
      tools.push(button("Actualizar catálogo", async () => { await load(key, true); if (mode === key) render(); }, "agenda-actualizar-catalogo"));
      tools.push(button(key === "demo" ? "Borrar agenda de demostración" : "Borrar agenda de eventos reales", e => resetAgenda(e.currentTarget), "agenda-borrar"));
    }
    const maintenance = row(...tools);
    if (undo?.mode === key) area.append(button("Deshacer retirada", undoRemoval, "agenda-deshacer"));
    if (snapshot.phase !== "ready") {
      area.append(maintenance, element("p", "notice", phaseText[snapshot.phase]), button("Reintentar lectura", render, "agenda-reintentar"));
      if (focused && byId(focused)) focus(byId(focused));
      return;
    }
    const { data } = snapshot;
    if (loading.has(key) && (key === "real" || !catalog)) {
      area.append(element("p", "", "Comprobando el catálogo…"));
    } else if (!catalog) {
      area.append(element("p", "notice", key === "real"
        ? "Agenda real guardada en este dispositivo. Los pases se comprobarán al conectar."
        : agendaReason("unavailable")), retryCatalog(key, render));
    }
    const selection = selections.get(key);
    for (const id of selection) if (!data.entries.some(entry => entry.occurrenceId === id)) selection.delete(id);
    if (!data.entries.length || (key === "real" && !catalog)) selecting = false;
    if (!data.entries.length) {
      area.append(element("h2", "", "Tu agenda está vacía"), element("p", "", "Añade las actividades a las que quieras asistir."));
      if (key !== "trial") area.append(row(link("Descubrir eventos", "#" + routeFragment("descubrir", key))));
    } else {
      const clock = key === "real" ? Date.now() : catalog ? reference(key, catalog) : key === "demo" ? civilInstant("2026-12-10", "00:00").instant : 0;
      let selectionFooter;
      if (selecting) {
        exportable = new Set(data.entries.filter(entry => !checkExport(entry, key, catalog, clock)).map(entry => entry.occurrenceId));
        for (const id of selection) if (!exportable.has(id)) selection.delete(id);
        const all = element("input");
        all.type = "checkbox";
        all.id = "agenda-todas";
        const label = element("label", "agenda-selection");
        label.append(all, "Seleccionar todas las actividades exportables");
        all.onchange = () => {
          selection.clear();
          if (all.checked) for (const id of exportable) selection.add(id);
          for (const box of area.querySelectorAll(".agenda-choice input")) box.checked = all.checked && !box.disabled;
          updateSelection();
        };
        area.append(element("h2", "", "Exportar a calendario"), label);
        const count = element("p");
        count.id = "agenda-cuenta";
        count.setAttribute("role", "status");
        selectionFooter = element("div", "agenda-grid");
        selectionFooter.append(count,
          row(button("Revisar exportación", e => exportPreview([...selection], e.currentTarget), "agenda-revisar-exportacion", true),
            button("Cancelar", () => { selecting = false; selection.clear(); render(); focus(byId("agenda-exportar")); }, "agenda-cancelar-exportacion")));
      } else if (key !== "real" || catalog) {
        area.append(row(button("Exportar a calendario", () => {
          selecting = true;
          render();
          focus(exportable.size ? byId("agenda-todas") : byId("agenda-cancelar-exportacion"));
        }, "agenda-exportar")));
      }
      const entries = [...data.entries].sort(compareEntries).map(entry => ({
        entry, state: classify(entry, reconcile(entry, key, catalog, clock), clock),
      }));
      for (const [group, label] of groups) {
        const subset = entries.filter(item => item.state.group === group);
        const section = element("section");
        const heading = element("h2", "", label + " · " + subset.length);
        heading.id = "agenda-grupo-" + group; heading.tabIndex = -1;
        section.setAttribute("aria-labelledby", heading.id);
        const list = element("ul", "agenda-list");
        list.append(...subset.map(({ entry, state }) => entryCard(entry, state, catalog, data)));
        section.append(heading);
        if (subset.length) section.append(list);
        area.append(section);
      }
      if (selectionFooter) { area.append(selectionFooter); updateSelection(); }
      if (!selecting && data.plans.length) {
        const section = element("section");
        section.append(element("h2", "", "Planes vinculados"));
        data.plans.forEach(plan => {
          const entries = plan.entries.map(id => data.entries.find(entry => entry.occurrenceId === id));
          const card = element("article", "card agenda-entry");
          card.append(element("h3", "", plan.label), element("p", "", entries.map(entry => entry.snapshot.title).join(" · ")));
          const { exclusive } = advisePlanRemoval(data, plan.id);
          const planControl = kind => "agenda-plan-" + kind + "-" + encodeURIComponent(plan.id);
          card.append(row(button("Desvincular plan", e => removal(plan.id, "plan", e.currentTarget), planControl("desvincular")),
            ...(exclusive.length ? [button("Retirar plan y sus entradas exclusivas", e => removal(plan.id, "exclusive", e.currentTarget), planControl("retirar"))] : [])));
          section.append(card);
        });
        area.append(section);
      }
      if (key === "real" && !document.hidden) {
        const midnight = civilInstant(addDays(madridNow(new Date(clock)).date, 1), "00:00").instant;
        const boundaries = [midnight, ...data.entries.flatMap(entry => [entryStart(entry), entry.snapshot.closes, entry.snapshot.end])];
        const next = Math.min(...boundaries.filter(value => value > clock));
        if (next - clock <= 2_147_483_647) refreshTimer = setTimeout(render, Math.max(50, next - clock));
      }
    }
    area.append(element("p", "planner-reason", "La agenda no reserva entradas ni confirma asistencia."));
    if (!selecting) area.append(maintenance);
    if (focused) focus(byId(focused) ?? byId("agenda-actualizar-catalogo") ?? byId("titulo-agenda"));
  }

  function trialSelector(catalog) {
    const select = element("select"); select.id = "agenda-ensayo-actividad";
    select.append(...catalog.occurrences.map(item => new Option(item.title + " · " + dayText(item.localDate) + " · " + timeLabel(item)
      + (item.exclusion === "cancelled" ? " · Cancelado" : item.exclusion === "expired" ? " · Pasado" : ""), item.occurrenceId)));
    return row(field("Actividad ficticia y pase", select), button("Revisar para agenda", e => {
      const item = catalog.occurrences.find(item => item.occurrenceId === select.value);
      open("Revisar para agenda", e.currentTarget);
      reviewOptions("trial", [item], null, body);
    }, "agenda-ensayo-anadir"));
  }

  function reviewMutation(key, heading, trigger, label, inspect, complete) {
    function draw(message = "") {
      open(heading, trigger);
      const current = stores[key].read();
      const review = inspect(current);
      for (const detail of review.details) body.append(element("p", "", detail));
      feedback(message);
      if (!review.write) return;
      const confirm = button(label, () => attempt(async () => {
        try { complete(await review.write(current.raw)); }
        catch (error) {
          if (!storageConflict(error)) throw error;
          draw(error.message);
        }
      }, confirm), "agenda-confirmar", true);
      body.append(confirm);
    }
    draw();
  }

  function resetAgenda(trigger) {
    const key = mode;
    reviewMutation(key, key === "trial" ? "Reiniciar ensayo" : "Borrar agenda", trigger,
      key === "trial" ? "Confirmar reinicio" : "Confirmar borrado", current => {
        if (current.phase === "access") return { details: [phaseText.access] };
        if (current.raw === null) return { details: ["La agenda ya está vacía."] };
        const { data } = current;
        const details = [data ? `Se borrarán ${data.entries.length} actividades y ${data.plans.length} planes de ${labels[key]}.`
          : phaseText[current.phase] + " Si confirmas, se borrarán los datos conservados de " + labels[key] + "."];
        if (data) details.push(...data.entries.map(entryDescription), ...data.plans.map(plan => plan.label));
        return { details, write: raw => stores[key].reset(raw) };
      }, () => {
        undo = null; selections.get(key).clear(); close(false); render(); say("Agenda restablecida."); focus(byId("titulo-agenda"));
      });
  }

  function removal(id, kind, trigger) {
    const key = mode;
    const next = [...area.querySelectorAll("button[id^='agenda-retirar-']")];
    const index = next.indexOf(trigger);
    const target = index >= 0 ? next[index + 1]?.id ?? next[index - 1]?.id : null;
    reviewMutation(key, "Confirmar retirada", trigger, "Confirmar retirada", current => {
      if (current.phase !== "ready") return { details: [phaseText[current.phase]] };
      const { data } = current;
      const plan = kind === "entry" ? null : advisePlanRemoval(data, id);
      if (kind === "entry" ? !data.entries.some(entry => entry.occurrenceId === id) : !plan) {
        return { details: [kind === "entry" ? "La actividad ya no está en la agenda." : "El plan ya no está vinculado."] };
      }
      const entryIds = kind === "entry" ? [id] : kind === "exclusive" ? plan.exclusive : [];
      const planIds = plan ? [id] : [];
      const remove = data => removeFromAgenda(data, entryIds, planIds);
      const { entries, plans } = remove(data).result;
      const details = [];
      if (entries.length) details.push("Actividades que se retirarán", ...entries.map(entryDescription));
      if (plans.length) details.push("Planes que se desvincularán", ...plans.map(item => item.label));
      if (plan) {
        const kept = plan.plan.entries.filter(entryId => !entryIds.includes(entryId));
        if (kept.length) details.push("Actividades que se conservarán", ...kept.map(entryId => entryDescription(
          data.entries.find(entry => entry.occurrenceId === entryId))));
      }
      return { details, write: raw => stores[key].mutate(raw, remove) };
    }, saved => {
        undo = { mode: key, removed: saved.result };
        saved.result.entries.forEach(entry => selections.get(key).delete(entry.occurrenceId));
        close(false); render(); say("Retirada verificada. Puedes deshacerla."); focus(byId(target) ?? byId("agenda-deshacer") ?? byId("titulo-agenda"));
    });
  }

  async function undoRemoval(event) {
    const action = undo;
    if (!action || busy) return;
    busy = true;
    event.currentTarget.disabled = true;
    try {
      const { result } = await stores[action.mode].mutate(stores[action.mode].read().raw, data => restoreRemoved(data, action.removed), { merge: true });
      undo = null;
      render();
      say(result.blocked ? "Se restauraron las entradas disponibles. Hay elementos que no se pudieron recuperar por conflicto."
        : "Retirada deshecha.");
      focus(byId(controlId("retirar", action.removed.entries[0] ?? { occurrenceId: "" })) ?? byId("titulo-agenda"));
    } catch (error) { say(error.message); render(); focus(byId("agenda-deshacer") ?? byId("titulo-agenda")); }
    finally { busy = false; }
  }

  function updateEntry(entry, trigger) {
    const key = mode;
    const id = entry.occurrenceId;
    let draftTime, draftPass = id, draftDate = entry.snapshot.date;
    open("Revisar actividad de agenda", trigger);
    function draw(catalog, message = "") {
      if (!dialog.open || opener !== trigger) return;
      body.replaceChildren();
      feedback(message);
      const current = stores[key].read();
      const accepted = current.data?.entries.find(row => row.occurrenceId === id);
      if (!accepted) {
        body.append(element("p", "notice", current.phase === "ready" ? "La entrada anterior ya no está en la agenda." : phaseText[current.phase]));
        focus(title);
        return;
      }
      body.append(element("p", "", "Datos conservados · " + entryDescription(accepted)));
      const links = current.data.plans.filter(plan => plan.entries.includes(id));
      if (links.length) body.append(element("p", "", "Planes vinculados a esta entrada · " + links.map(plan => plan.label).join(" · ")));
      const event = catalog?.eventsById?.get(accepted.eventId);
      if (message) focus(title);
      function updateIssue(item, clock) {
        return occurrenceIssue(item) ?? (item.occurrenceId !== id
          && occurrenceExpired(item, clock, madridNow(new Date(clock)).date) ? "expired" : null);
      }
      function candidate(item, target) {
        draftDate = item.localDate;
        draftPass = item.occurrenceId;
        const clock = reference(key, catalog);
        target.append(element("p", "", "Datos publicados · " + dayText(item.localDate) + " · " + timeLabel(item)
          + (item.venue ? " · " + item.venue : "")));
        const issue = updateIssue(item, clock);
        if (issue) { target.append(element("p", "notice", agendaReason(issue))); return; }
        if (links.length && item.occurrenceId !== id) {
          target.append(element("p", "", "Los planes vinculados pasarán a referenciar este pase."));
        }
        const previousChoice = accepted.snapshot.chosen;
        const time = element("input"); time.id = "agenda-nueva-hora"; time.type = "time";
        time.value = draftTime ?? previousChoice?.time ?? "";
        if (item.scheduleKind === "flexible") {
          time.addEventListener("input", () => { draftTime = time.value; });
          target.append(field("Hora de asistencia opcional", time));
          if (previousChoice?.instant <= clock) target.append(element("p", "notice", agendaReason("attendanceElapsed")));
        }
        const accept = button("Aceptar actualización", () => attempt(async () => {
          const latestCatalog = await load(key, true);
          if (!latestCatalog) { feedback(agendaReason("unavailable")); return; }
          const now = reference(key, latestCatalog);
          const live = dayOccurrences(key, latestCatalog, item.localDate, now).find(row => row.occurrenceId === item.occurrenceId);
          if (!live || updateIssue(live, now) || materialSignature(takeSnapshot(live, latestCatalog, 0)) !== materialSignature(takeSnapshot(item, catalog, 0))) {
            draw(latestCatalog, live ? agendaReason(updateIssue(live, now) ?? "changed") : agendaReason("missing")); return;
          }
          const update = data => {
            const referenceTime = reference(key, latestCatalog);
            const issue = updateIssue(live, referenceTime);
            if (issue) throw new AgendaError(issue, agendaReason(issue));
            const offset = live.occurrenceId === id && time.value === previousChoice?.time ? previousChoice.offset : null;
            const chosen = live.scheduleKind === "flexible" && time.value ? chooseTime(live, time.value, referenceTime, offset) : null;
            if (live.scheduleKind === "flexible" && time.value && !chosen) throw new AgendaError("choice", agendaReason("choice"));
            const replacement = takeSnapshot(live, latestCatalog, accepted.addedAt, chosen);
            if (data.entries.some(row => row.occurrenceId !== id
              && (row.occurrenceId === replacement.occurrenceId || scheduleConflict(replacement, row)))) {
              throw new AgendaError("overlap", "La actualización duplica una actividad o se solapa con otra entrada.");
            }
            const plans = new Map();
            for (const plan of data.plans) {
              const ids = plan.entries.map(entryId => entryId === id ? replacement.occurrenceId : entryId);
              const planId = planIdentity(key, ids);
              plans.set(planId, { ...plan, id: planId, entries: ids });
            }
            return { data: { ...data, entries: data.entries.map(row => row.occurrenceId === id ? replacement : row),
              plans: [...plans.values()] }, result: replacement };
          };
          try {
            const { result } = await stores[key].mutate(current.raw, update);
            const marked = selections.get(key);
            if (marked.delete(id)) marked.add(result.occurrenceId);
            close(false); render(); say("Actualización verificada."); focus(byId(controlId("retirar", result)) ?? byId("titulo-agenda"));
          } catch (error) {
            if (!storageConflict(error)) throw error;
            draw(latestCatalog, error.message);
          }
        }, accept), "agenda-aceptar-actualizacion", true);
        target.append(accept);
      }
      if (event) passPicker(key, catalog, accepted.eventId, candidate, draftDate, draftPass);
      else if (catalog && key === "trial") {
        const item = catalog.occurrences.find(row => row.occurrenceId === id);
        if (item) candidate(item, body);
      } else body.append(element("p", "notice", agendaReason(catalog ? "missing" : "unavailable")), retryCatalog(key, draw));
    }
    void load(key, true).then(draw);
  }

  function revoke() {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = undefined;
  }
  function download(text, key, now) {
    revoke();
    const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
    downloadUrl = url;
    const anchor = element("a");
    anchor.href = url;
    anchor.download = "culturia-" + (key === "trial" ? "demostracion" : key) + "-" + madridNow(new Date(now)).date + ".ics";
    document.body.append(anchor);
    try { anchor.click(); }
    finally {
      anchor.remove();
      setTimeout(() => { if (downloadUrl === url) revoke(); }, 30_000);
    }
  }

  function exportPreview(ids, trigger) {
    const key = mode;
    open("Revisar exportación iCalendar", trigger);
    if (!ids.length) { body.append(element("p", "", "Selecciona alguna actividad para exportar.")); return; }
    if (typeof globalThis.crypto?.subtle?.digest !== "function") {
      body.append(element("p", "", "La exportación a calendario requiere un navegador compatible y una conexión segura (HTTPS o localhost). Tu agenda se conserva en esta dirección. En otra dirección tendrás que seleccionar allí las actividades."));
      return;
    }
    function inspect(catalog) {
      const snapshot = stores[key].read();
      const clock = catalog ? reference(key, catalog) : 0;
      return ids.map(id => {
        const entry = snapshot.data?.entries.find(row => row.occurrenceId === id);
        return { id, entry, issue: !entry ? "missing" : checkExport(entry, key, catalog, clock) };
      });
    }
    const signature = rows => JSON.stringify(rows);
    function draw(catalog) {
      if (!dialog.open || opener !== trigger) return;
      body.replaceChildren();
      const reviewed = inspect(catalog);
      const exported = reviewed.filter(item => !item.issue);
      const omitted = reviewed.length - exported.length;
      body.append(element("p", "", labels[key] + ` · ${exported.length} exportables · ${omitted} omitidas.`));
      for (const { entry, issue } of reviewed) {
        body.append(element("p", issue ? "notice" : "", entry ? entry.snapshot.title + " · " + dayText(entry.snapshot.date) + " · " + describe(entry.snapshot)
          + (issue ? " · " + agendaReason(issue) : entry.snapshot.quality !== "confirmed" ? " · El archivo omite el fin." : "") : agendaReason("missing")));
      }
      if (!catalog) body.append(retryCatalog(key, draw));
      if (!exported.length) return;
      body.append(element("p", "", "Descarga el archivo .ics para importarlo en tu calendario."));
      const confirm = button(omitted ? "Descargar solo las actividades exportables" : "Descargar archivo .ics", () => attempt(async () => {
        const latest = await load(key, true);
        const rechecked = inspect(latest);
        if (signature(rechecked) !== signature(reviewed)) { draw(latest); feedback("La selección ha cambiado. Revisa y confirma otra vez."); return; }
        const now = Date.now();
        const text = await makeCalendar(rechecked.filter(item => !item.issue).map(item => item.entry), key, now);
        if (signature(inspect(latest)) !== signature(rechecked)) { draw(latest); feedback("Una actividad ha perdido vigencia. Revisa antes de descargar."); return; }
        download(text, key, now);
        feedback("Descarga solicitada. Si el navegador no entrega el archivo, puedes reintentar.");
      }, confirm), "agenda-descargar", true);
      body.append(confirm);
    }
    feedback("Comprobando la selección…");
    void load(key, true).then(catalog => { feedback(""); draw(catalog); });
  }

  origin.addEventListener("click", event => {
    const target = event.target.closest("[data-origin]");
    if (!target || target.dataset.origin === mode) return;
    selecting = false;
    mode = target.dataset.origin; rememberedMode = mode; undo = null; say("");
    const key = mode;
    void load(key, true).then(() => { if (mode === key) render(); });
    render();
  });
  window.addEventListener("storage", event => {
    if (route?.route === "agenda" && (event.key === stores[mode].key || event.key === null)) {
      render();
      say("La agenda se actualizó desde el almacenamiento.");
    }
    if (dialog.open && Object.values(stores).some(store => store.key && event.key === store.key)) {
      feedback("Hay cambios de otra pestaña. Revisa la operación antes de confirmarla.");
    }
  });
  const foreground = () => { if (!document.hidden && route?.route === "agenda") render(); };
  window.addEventListener("focus", foreground);
  document.addEventListener("visibilitychange", foreground);
  window.addEventListener("pagehide", revoke);

  function visit(entry) {
    const previous = route;
    route = entry;
    if (entry.route !== "agenda") { clearTimeout(refreshTimer); undo = null; return; }
    if (previous?.id === entry.id) return;
    mode = requestedMode ?? (previous?.route === "detalle" ? rememberedMode : null) ?? entry.mode;
    requestedMode = undefined;
    rememberedMode = mode;
    selecting = false;
    const key = mode;
    if (key === "real" || !catalogs.has(key)) {
      void load(key, key === "real").then(() => { if (mode === key) render(); });
    }
    render();
  }
  function connectionChanged() {
    if (route?.route !== "agenda" || mode !== "real") return;
    catalogs.delete("real");
    void load("real", true).then(render);
    render();
  }
  return { visit, reviewDetail, reviewPlan, connectionChanged };
}
