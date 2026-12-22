import { dayText } from "./format.js";
import { detailFragment } from "./router.js";
import { element, activityImage } from "./components.js";
import { madridNow } from "./real-dates.js";
import { normalizeOccurrences, sourceReference, zone } from "./planner-occurrences.js";
import { periodProgress, revalidatePlan, searchPlans, temporalConflict, validateCriteria } from "./planner-engine.js";
import { money, planReasons, ruleLabels, timeLabel } from "./planner-copy.js";

const byId = id => document.getElementById(id);
const sourceNames = { real: "Eventos reales", demo: "Demostración", scenario: "Escenario ficticio" };
const classes = { compatible: "Compatible con tus criterios", conditioned: "Condicionada. Revisa los datos pendientes", incompatible: "Borrador incompatible" };
const fresh = () => ({ date: "", start: "10:00", end: "14:00", budgetMinor: "", count: "2", groupSize: "1",
  marginMinutes: "", requiredZone: "", preferredCategories: [] });
const turn = () => new Promise(resolve => setTimeout(resolve, 0));
const lostValidity = (plan) => plan.issues.some(({ rule }) => ["expired", "elapsed-period", "window-future"].includes(rule));
const amount = (text) => {
  if (!text.trim()) return null;
  const parsed = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return parsed ? Number(parsed[1]) * 100 + Number((parsed[2] ?? "").padEnd(2, "0")) : NaN;
};

async function loadScenario() {
  const response = await fetch(new URL("../data/planner-scenario.json", import.meta.url), { mode: "same-origin" });
  if (!response.ok) throw new Error("Escenario no disponible");
  const data = await response.json();
  if (data.kind !== "planner-scenario" || data.schemaVersion !== "1.0" || data.timeZone !== zone
    || !data.defaults || !data.eventDefaults || !data.zoneLabels || !data.categoryLabels
    || !Array.isArray(data.events) || !data.events.every(event => event.id?.startsWith("scenario:") && Array.isArray(event.passes))) {
    throw new Error("Escenario no válido");
  }
  return { ...data, categoriesById: new Map(Object.entries(data.categoryLabels)), zonesById: new Map(Object.entries(data.zoneLabels)) };
}

export function createPlanner({ loadCatalog, focus, reviewAgenda, preferences }) {
  const form = byId("plan-criterios"), source = byId("plan-origen"), output = byId("plan-salida");
  const heading = byId("plan-titulo-resultados"), live = byId("plan-estado"), zoneSelect = byId("plan-zona");
  const messageBox = byId("plan-errores"), interests = byId("plan-intereses"), generate = byId("plan-generar");
  const confirm = byId("plan-cambio-origen"), retry = byId("plan-reintentar"), example = byId("plan-ejemplo");
  const cancel = byId("plan-cancelar");
  const applyPreferences = byId("plan-usar-preferencias");
  const sessions = new Map(), catalogs = new Map();
  let session, active = false, token = 0, pendingSource, validityTimer;

  const referenceNow = () => sourceReference(session.mode, session.data, Date.now());
  const availableAlternative = (item, criteria) => (!item.exclusion || item.exclusion === "expired")
    && periodProgress(criteria) !== "elapsed" && !temporalConflict(item, criteria);

  function say(message) {
    session.message = message;
    live.textContent = message;
  }

  function requestData(mode) {
    if (mode === "real") return loadCatalog(mode);
    if (!catalogs.has(mode)) {
      const request = mode === "scenario" ? loadScenario() : loadCatalog(mode);
      catalogs.set(mode, request.catch(error => { catalogs.delete(mode); throw error; }));
    }
    return catalogs.get(mode);
  }

  function remember() {
    const data = new FormData(form);
    for (const key of Object.keys(session.values)) {
      session.values[key] = key === "preferredCategories" ? data.getAll(key) : String(data.get(key) ?? "");
    }
  }

  function updateControls() {
    const waiting = session.loading || session.searching;
    generate.disabled = waiting || session.failed || !session.data;
    form.setAttribute("aria-busy", String(session.loading));
    retry.hidden = !session.failed;
    cancel.hidden = !session.searching;
    example.hidden = session.mode !== "scenario" || !session.data;
    applyPreferences.hidden = session.loading || session.failed || !preferences.activePreferences(session.mode, session.data);
  }

  document.addEventListener("culturia-preferences-changed", () => { if (active && session) updateControls(); });
  applyPreferences.addEventListener("click", event => {
    remember();
    const target = session;
    preferences.openApply({ origin: target.mode, data: target.data, trigger: event.currentTarget, planner: true,
      currentData: () => active && target === session ? target.data : null,
      current: { group: Number(target.values.groupSize), budget: amount(target.values.budgetMinor),
        zone: target.values.requiredZone, categories: target.values.preferredCategories },
      apply(selected) {
        if (target !== session || !active) return;
        if (selected.categories) target.values.preferredCategories = selected.categories;
        if (selected.zone) target.values.requiredZone = selected.zone;
        if (selected.budget !== undefined) target.values.budgetMinor = (selected.budget / 100).toFixed(2);
        resetForm();
        say("Criterios revisados. Tus propuestas y borradores se conservan hasta que decidas generar de nuevo.");
      } });
  });

  function resetForm() {
    const data = session.data;
    source.value = session.mode;
    const notes = {
      real: "Copia local de eventos de Sevilla. Las fechas y reservas se contrastan con sus fuentes.",
      demo: "Actividades ficticias · Ilustraciones IA · Referencia 10/12/2026",
      scenario: data ? data.title + ". " + data.label : "Escenario ficticio del planificador.",
    };
    byId("plan-origen-ayuda").textContent = notes[session.mode];
    byId("plan-preferencias").hidden = session.mode === "scenario";
    byId("plan-preferencias").href = session.mode === "real" ? "#preferencias/real" : "#preferencias";
    zoneSelect.replaceChildren(new Option("Toda Sevilla", ""), ...Array.from(data?.zonesById ?? [], ([id, label]) => new Option(label, id)));
    interests.replaceChildren(...Array.from(data?.categoriesById ?? [], ([id, label]) => {
      const name = element("label", "action action-secondary planner-interest");
      const check = element("input");
      Object.assign(check, { type: "checkbox", name: "preferredCategories", value: id });
      check.checked = session.values.preferredCategories.includes(id);
      name.append(check, label);
      return name;
    }));
    for (const [name, value] of Object.entries(session.values)) {
      if (name !== "preferredCategories") form.elements.namedItem(name).value = value;
    }
    updateControls();
  }

  async function load() {
    const target = session;
    const request = target.request = Symbol();
    target.failed = false;
    target.loading = true;
    resetForm();
    renderResults();
    say("Cargando el catálogo…");
    try {
      const data = await requestData(target.mode);
      if (target.request !== request) return;
      target.data = data;
      target.values.date ||= target.mode === "scenario" ? target.data.scenarioDate
        : target.mode === "real" ? madridNow().date : target.data.referenceDate;
      target.message = "Catálogo disponible. Indica los criterios para generar propuestas.";
    } catch {
      if (target.request !== request) return;
      target.failed = true;
      target.message = target.mode === "real"
        ? "No se puede comprobar el catálogo real. Tus criterios y borradores se conservan. Puedes reintentar o elegir Demostración."
        : "No pudimos leer este catálogo. Puedes reintentar o cambiar de origen.";
    } finally { if (target.request === request) target.loading = false; }
    if (active && target === session) { resetForm(); renderResults(); say(target.message); }
  }

  function cleanErrors() {
    messageBox.hidden = true;
    messageBox.replaceChildren();
    for (const input of form.querySelectorAll("[aria-invalid]")) {
      input.removeAttribute("aria-invalid");
      const ids = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(id => !id.startsWith("plan-error-"));
      if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
      else input.removeAttribute("aria-describedby");
    }
  }

  function showErrors(errors) {
    const list = element("ul");
    messageBox.append(element("strong", "", "Revisa los criterios"), list);
    let first;
    for (const [key, message] of Object.entries(errors)) {
      const row = element("li", "", message);
      row.id = "plan-error-" + key;
      list.append(row);
      const control = form.querySelector(`[name="${key}"]`);
      if (!control) continue;
      if (control.closest("details")) control.closest("details").open = true;
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-describedby", [control.getAttribute("aria-describedby"), row.id].filter(Boolean).join(" "));
      first ??= control;
    }
    messageBox.hidden = false;
    say(first ? "" : Object.values(errors).join(" "));
    if (first) focus(first);
  }

  function endSearch(message) {
    token++;
    session.searching = false;
    updateControls();
    if (message) say(message);
  }

  const resetDialog = byId("plan-restablecer-dialogo");
  function resetCriteria() {
    clearTimeout(validityTimer);
    endSearch();
    pendingSource = undefined;
    confirm.hidden = true;
    const date = session.mode === "real" ? madridNow().date
      : session.mode === "scenario" ? session.data?.scenarioDate : session.data?.referenceDate;
    Object.assign(session, {
      values: { ...fresh(), date: date ?? "" }, result: null, criteria: null, occurrences: [],
      suggestions: null, drafts: new Map(), dismissed: new Set(), editing: null, picking: null,
      openPlan: null, validityMessage: "",
    });
    cleanErrors();
    resetForm();
    renderResults();
    say("Criterios restablecidos. Puedes buscar un nuevo plan.");
    focus(byId("plan-fecha"));
  }
  byId("plan-restablecer").onclick = () => {
    if (session.result || session.searching || session.drafts.size) resetDialog.showModal();
    else resetCriteria();
  };
  byId("plan-mantener").onclick = () => resetDialog.close();
  byId("plan-reiniciar").onclick = () => { resetDialog.close(); resetCriteria(); };

  function setMode(mode) {
    const owner = session.owner;
    token++;
    const next = { owner, mode, values: fresh(), message: "", drafts: new Map(), dismissed: new Set() };
    sessions.set(owner, next);
    session = next;
    confirm.hidden = true;
    pendingSource = undefined;
    cleanErrors();
    renderResults();
    void load();
  }

  function button(id, label, action, index, row) {
    const node = element("button", "action action-secondary", label);
    node.type = "button";
    node.id = id;
    Object.assign(node.dataset, { planAction: action, index: String(index), row: String(row ?? "") });
    return node;
  }

  function actions(...nodes) {
    const wrap = element("div", "planner-actions");
    wrap.append(...nodes);
    return wrap;
  }

  function regularDetail(item, index, row) {
    const link = element("a", "action action-secondary", "Ver detalle");
    link.href = detailFragment(item.eventId);
    link.id = `plan-ficha-${index}-${row}`;
    link.setAttribute("aria-label", "Ver detalle de " + item.title);
    return link;
  }

  function rowFor(item, index, row, editable, suggest = false) {
    const li = element("li");
    li.className = "activity-row";
    const picture = activityImage(session.data, item);
    if (picture) li.append(picture);
    li.append(element("strong", "activity-time", timeLabel(item)), element("h4", "", item.title));
    const place = [item.venue, session.data.zonesById.get(item.area)].filter(Boolean);
    if (place.length) li.append(element("p", "", place.join(" · ")));
    const price = item.price;
    if (price.priceKind === "free") li.append(element("p", "", "Entrada gratuita"));
    else if (price.amountMinor === null || price.currency !== "EUR") li.append(element("p", "", "Precio sin confirmar"));
    else {
      const unit = { person: " por persona", group: " por grupo", unknown: " · Unidad sin confirmar" };
      li.append(element("p", "", (price.priceKind === "donation" ? "Donativo publicado: " : "Importe publicado: ") + money(price.amountMinor) + unit[price.priceUnit]));
    }
    if (item.attendance?.reservationRequired && !item.attendance.conditions) li.append(element("p", "", "Requiere reserva. Plazas sin confirmar."));
    if (item.attendance?.conditions) li.append(element("p", "", item.attendance.conditions));
    if (item.attendance?.capacity) li.append(element("p", "", `Aforo publicado: ${item.attendance.capacity}.`));
    if (item.sourceMode === "scenario") {
      const details = element("details");
      details.id = `plan-ficha-local-${suggest ? "sugerida-" : ""}${index}-${row}`;
      const summary = element("summary", "", "Ficha ficticia de " + item.title);
      summary.id = details.id + "-resumen";
      details.append(summary,
        element("p", "", "Escenario ficticio. Accesibilidad sin confirmar. Sin reservas reales."));
      li.append(details);
    } else li.append(actions(regularDetail(item, suggest ? "sugerida-" + index : index, row)));
    if (editable) li.append(actions(
      button(`plan-sustituir-${index}-${row}`, "Sustituir actividad", "pick", index, row),
      button(`plan-retirar-${index}-${row}`, "Retirar", "remove", index, row),
    ));
    return li;
  }

  function priceSummary(plan) {
    const block = element("div", "planner-reason");
    block.append(element("strong", "", plan.price.pending ? "Total sin confirmar" : "Total en entradas: " + money(plan.price.known)));
    if (plan.price.pending) block.append(element("p", "", "Importe conocido: " + money(plan.price.known)
      + " · Conceptos pendientes: " + plan.price.pending));
    if (plan.price.extras.length) block.append(element("p", "", "Posibles costes adicionales: " + [...new Set(plan.price.extras)].join("; ") + "."));
    return block;
  }

  // Un borrador puede estar incompleto mientras se edita.
  const conflictsFor = plan => plan.issues.filter(issue => issue.level === "hard" && issue.rule !== "count");

  function picker(index, row, plan) {
    const wrapper = element("div", "field change-picker");
    const select = element("select");
    select.id = "plan-alternativa-" + index;
    const label = element("label", "", row === plan.items.length ? "Completar el borrador" : "Sustituir " + plan.items[row].title);
    label.htmlFor = select.id;
    const ids = new Set(plan.items.filter((_, n) => n !== row).map(item => item.eventId));
    const reasons = new Set();
    const reference = referenceNow();
    select.append(new Option("Elige actividad o pase", ""), ...session.occurrences
      .filter(item => availableAlternative(item, plan.criteria) && !ids.has(item.eventId) && item.occurrenceId !== plan.items[row]?.occurrenceId)
      .filter(item => {
        const items = [...plan.items];
        items.splice(row, 1, item);
        const conflicts = conflictsFor(revalidatePlan(items, plan.criteria, reference));
        for (const { rule } of conflicts) reasons.add(ruleLabels[rule] || "No cumple los criterios");
        return !conflicts.length;
      })
      .map(item => new Option(item.title + " · " + timeLabel(item), item.occurrenceId)));
    const preview = element("p");
    preview.setAttribute("role", "status");
    select.onchange = () => {
      preview.replaceChildren();
      apply.disabled = !select.value;
      const candidate = session.occurrences.find(item => item.occurrenceId === select.value);
      if (!candidate) return;
      const items = [...plan.items];
      items.splice(row, 1, candidate);
      const next = revalidatePlan(items, plan.criteria, referenceNow());
      const warnings = next.issues.filter(issue => issue.rule !== "count");
      preview.textContent = [...new Set(warnings.map(issue => ruleLabels[issue.rule]).filter(Boolean))].join(". ");
    };
    const apply = button("plan-aplicar-" + index, "Confirmar cambio", "replace", index, row);
    apply.disabled = true;
    wrapper.append(label, select, preview);
    if (select.options.length === 1) {
      preview.textContent = "Sin alternativas. " + (reasons.size ? [...reasons].join(". ") + "." : "No hay otros pases disponibles en este horario.");
      preview.id = "plan-aviso-" + index;
      select.setAttribute("aria-describedby", preview.id);
    }
    wrapper.append(actions(
      apply,
      button("plan-cerrar-" + index, "Cancelar", "close-picker", index, row),
    ));
    return wrapper;
  }

  function card(plan, index) {
    const draft = session.drafts.get(index), editing = index === session.editing;
    const node = element("article", "card planner-plan");
    const classification = !draft && lostValidity(plan) ? "Propuesta no vigente" : classes[plan.classification];
    const expanded = session.openPlan === index || editing;
    const size = plan.items.length;
    const title = element("h3", "", expanded ? "Tu plan cultural" : "Plan con " + size + (size === 1 ? " actividad" : " actividades"));
    title.id = "plan-tarjeta-" + index;
    title.tabIndex = -1;
    const state = element("strong", "plan-state", classification);
    state.dataset.kind = plan.classification;
    node.append(title, state);
    if (draft) node.append(element("p", "", "Borrador de esta sesión"));
    if (size < plan.criteria.count) node.append(element("p", "notice", "Actividades en el borrador: " + size + " de " + plan.criteria.count + " solicitadas."));
    const list = element("ol", "timeline");
    plan.items.forEach((item, row) => {
      const activity = rowFor(item, index, row, editing);
      if (expanded && !editing) {
        const replace = button(`plan-sustituir-${index}-${row}`, "Sustituir actividad", "pick", index, row);
        replace.setAttribute("aria-label", "Sustituir actividad · " + item.title);
        activity.append(actions(replace));
      }
      const previous = plan.items[row - 1];
      if (previous?.endInstant != null && item.startInstant != null) {
        const minutes = (item.startInstant - previous.endInstant) / 60000;
        activity.prepend(element("p", "plan-gap", minutes < 0 ? "Las actividades se solapan" :
          minutes + " min entre actividades · Comprueba el traslado."));
      }
      if (!expanded) {
        activity.querySelector(".planner-actions")?.remove();
        activity.classList.add("compact");
      }
      list.append(activity);
    });
    node.append(list, priceSummary(plan));
    if (plan.issues.length) node.append(element("p", "", planReasons(plan, session.data.categoriesById).slice(-plan.issues.length).join(" ")));
    if (!expanded) {
      const view = button("plan-ver-" + index, "Ver plan y cambiar actividades", "open", index);
      view.setAttribute("aria-label", "Ver plan y cambiar actividades · Plan " + (index + 1) + " · " + plan.items.map(item => item.title).join(", "));
      node.append(actions(view));
      return node;
    }
    node.prepend(actions(button("plan-volver-" + index, "Volver a las propuestas", "back", index)));
    const why = element("details");
    const reasons = element("ul", "planner-reason");
    const lines = planReasons(plan, session.data.categoriesById);
    reasons.append(...lines.slice(0, lines.length - plan.issues.length).map(line => element("li", "", line)));
    why.append(element("summary", "", "Criterios del plan"), reasons);
    const summary = element("div", "plan-review");
    summary.append(element("h4", "", "Resumen del plan"));
    const first = plan.items[0], last = plan.items.at(-1);
    if (first?.localStart && last?.localStart) {
      summary.append(element("p", "", first.localStart + (last.localEnd && madridNow(new Date(last.endInstant)).date === plan.criteria.date
        ? "–" + last.localEnd + (last.durationQuality === "estimated" ? " (fin estimado)" : "") : " · Fin sin confirmar")));
    }
    node.append(summary, why);
    if (editing && session.picking?.index === index) {
      node.append(picker(index, session.picking.row, plan));
      return node;
    }
    const discard = button("plan-descartar-" + index, "Descartar", "dismiss", index);
    if (editing) node.append(actions(
      ...(plan.items.length < plan.criteria.count ? [button("plan-completar-" + index, "Elegir actividad", "pick", index, plan.items.length)] : []),
      ...(draft?.undo ? [button("plan-deshacer-" + index, "Deshacer último cambio", "undo", index)] : []),
      button("plan-conservar-" + index, "Conservar borrador", "keep", index),
      discard,
    ));
    else node.append(actions(button("plan-editar-" + index, draft ? "Editar borrador" : "Editar plan", "edit", index), discard));
    if (session.mode !== "scenario" && plan.items.length) {
      node.append(actions(button("plan-agenda-" + index, "Añadir a mi agenda", "agenda", index)), element("p", "planner-reason", "La agenda no reserva entradas."));
    }
    return node;
  }

  function resultSummary(result) {
    return "Compatibles: " + result.compatible + " · Por confirmar: " + result.conditioned;
  }

  function scheduleValidity(reference) {
    session.renderedReference = reference;
    session.nextBoundary = Infinity;
    if (session.mode !== "real" || document.hidden) return;
    const { startInstant, endInstant } = session.criteria;
    const times = [startInstant + 1, endInstant, ...session.occurrences.flatMap(item => [item.startInstant, item.windowEnd])];
    session.nextBoundary = Math.min(...times.filter(time => time !== null && time > reference));
    const wait = session.nextBoundary - reference;
    if (wait <= 2_147_483_647) validityTimer = setTimeout(refreshVisible, Math.max(50, wait));
  }

  function refreshVisible() {
    if (!active || !session.result || session.mode !== "real" || session.loading || session.failed || document.hidden) return;
    const reference = referenceNow();
    if (reference >= session.renderedReference && reference < session.nextBoundary) {
      // Al recuperar visibilidad, rearma el límite si estaba pausado.
      clearTimeout(validityTimer);
      scheduleValidity(reference);
      return;
    }
    const activeNode = output.contains(document.activeElement) ? document.activeElement : null;
    const pickerNode = output.querySelector('select[id^="plan-alternativa-"]');
    const selected = pickerNode?.value;
    const expanded = [...output.querySelectorAll("details[open]")].map(node => node.id).filter(Boolean);
    const priorMessage = session.validityMessage;
    renderResults(reference);
    const newPicker = pickerNode && byId(pickerNode.id);
    const keptSelection = selected && newPicker && [...newPicker.options].some(option => option.value === selected);
    if (keptSelection) { newPicker.value = selected; newPicker.onchange(); }
    for (const id of expanded) {
      const details = byId(id);
      if (details) details.open = true;
    }
    if (selected && !keptSelection) say("La alternativa seleccionada ha perdido vigencia. Puedes elegir otra actividad.");
    else if (session.validityMessage && session.validityMessage !== priorMessage) say(session.validityMessage);
    if (activeNode) {
      const next = byId(activeNode.id);
      (next && !next.disabled ? next : newPicker ?? heading).focus({ preventScroll: true });
    }
  }

  function renderResults(reference) {
    clearTimeout(validityTimer);
    output.replaceChildren();
    if (!session.result) return;
    if (session.loading || session.failed) {
      output.append(element("p", "notice", "Las propuestas y el borrador se conservan. Podrás revisarlos después de comprobar el catálogo."));
      return;
    }
    const result = session.result, criteria = session.criteria;
    reference ??= referenceNow();
    const progress = periodProgress(criteria, reference);
    const shown = result.plans.map((base, index) => ({
      plan: revalidatePlan(session.drafts.get(index)?.items ?? base.items, base.criteria, reference), index,
    })).filter(({ index }) => !session.dismissed.has(index));
    const conflicts = shown.filter(({ plan }) => lostValidity(plan)).length;
    const previousSuggestions = session.suggestions?.plans ?? [];
    const suggestions = previousSuggestions.map((plan, index) => ({
      plan: revalidatePlan(plan.items, plan.criteria, reference), index,
    })).filter(({ plan }) => !lostValidity(plan));
    const removedSuggestions = previousSuggestions.length - suggestions.length;
    const expiredMessage = conflicts === 1 ? "Una propuesta de la última generación ha perdido vigencia."
      : conflicts ? `${conflicts} propuestas de la última generación han perdido vigencia.` : "";
    const periodMessage = progress === "elapsed" ? "La franja solicitada ya ha transcurrido. Revisa los horarios para buscar de nuevo."
      : progress === "partial" ? "Solo se tiene en cuenta el tiempo que queda de la franja elegida." : "";
    const suggestionsMessage = removedSuggestions ? "Se han dejado de mostrar sugerencias individuales que han perdido vigencia." : "";
    session.validityMessage = [periodMessage, expiredMessage, suggestionsMessage].filter(Boolean).join(" ");
    const area = criteria.requiredZone ? session.data.zonesById.get(criteria.requiredZone) : "Toda Sevilla";
    const day = dayText(criteria.date);
    const count = criteria.count === 1 ? "1 actividad" : `${criteria.count} actividades`;
    const group = criteria.groupSize === 1 ? "1 asistente" : `${criteria.groupSize} asistentes`;
    const brief = [sourceNames[session.mode], day, criteria.start + "–" + criteria.end, area, count, group];
    if (criteria.budgetMinor !== null) brief.push("Hasta " + money(criteria.budgetMinor));
    if (criteria.marginMinutes !== null) brief.push("Margen " + criteria.marginMinutes + " min");
    output.append(element("p", "", brief.join(" · ")));
    output.append(actions(button("plan-editar-criterios", "Editar criterios", "criteria", -1)));
    if (session.validityMessage) output.append(element("p", "notice", session.validityMessage));
    if (result.partial) {
      output.append(element("p", "notice", "Búsqueda parcial. Hay demasiadas combinaciones para revisarlas todas. Acota el horario o la zona."));
    }
    if (result.limits.visible) output.append(element("p", "", conflicts || progress === "elapsed"
      ? `La última búsqueda encontró ${result.total} propuestas. Se conservan las tarjetas mostradas.`
      : `Mostrando las 8 mejores propuestas${result.partial ? " encontradas" : ""} de ${result.total}.`));
    if (result.total) output.append(element("p", "", "Plazas y trayectos sin confirmar."));
    else if (!Object.keys(result.rejected).length && !session.validityMessage) {
      output.append(element("p", "notice", result.eligible === 0 ? "No hay actividades ese día. Elige otra fecha."
        : "Faltan actividades para completar el plan. Reduce la cantidad o prueba otra fecha."));
    }
    output.append(...shown.filter(({ index }) => session.openPlan == null || session.openPlan === index)
      .map(({ plan, index }) => card(plan, index)));
    if (result.total && !shown.length) output.append(element("p", "", "Has descartado todas las propuestas mostradas."));
    if (Object.keys(result.rejected).length && progress !== "elapsed") {
      const details = element("details", "card planner-plan");
      details.id = "plan-rechazos";
      if (!result.total) details.open = true;
      const list = element("ul");
      const tips = new Set();
      for (const rule of Object.keys(result.rejected)) {
        if (["start", "end", "window"].includes(rule)) tips.add("Hay actividades fuera de esa franja. Amplía el horario o cambia de día.");
        else if (rule === "margin") tips.add("Falta tiempo entre actividades. Revisa el margen o elige otro horario.");
        else if (["overlap", "simultaneous"].includes(rule)) tips.add("Algunos horarios coinciden. Prueba con menos actividades o elige otro día.");
        else if (rule === "budget") tips.add("Hay opciones que superan tu presupuesto. Revisa el importe o el número de entradas.");
        else if (rule === "zone") tips.add("Hay actividades en otras zonas. Prueba con toda Sevilla.");
        else tips.add((ruleLabels[rule] || "Hay pases que no cumplen los criterios") + ". Prueba otra fecha u otro horario.");
      }
      for (const tip of tips) list.append(element("li", "", tip));
      const summary = element("summary", "", result.total ? "¿Por qué no aparecen otras opciones?" : "¿Qué puedes cambiar?");
      summary.id = "plan-rechazos-resumen";
      details.append(summary, list);
      output.append(result.total ? details : list);
    }
    if (criteria.count > 1) output.append(actions(button("plan-sugerencias", "Ver sugerencias individuales", "suggest", -1)));
    if (session.suggestions) {
      const block = element("section", "card planner-plan");
      const subtitle = element("h3", "", "Actividades individuales con los mismos criterios");
      subtitle.id = "plan-titulo-sugerencias";
      subtitle.tabIndex = -1;
      block.append(subtitle);
      if (session.suggestions.partial) block.append(element("p", "", "Búsqueda parcial en las sugerencias individuales."));
      if (!session.suggestions.total) block.append(element("p", "", "Prueba con otro horario."));
      else if (!suggestions.length) block.append(element("p", "", "No quedan sugerencias vigentes entre las encontradas."));
      const list = element("ol");
      suggestions.forEach(({ plan, index }) => {
        const row = rowFor(plan.items[0], index, 0, false, true);
        row.append(element("p", "", classes[plan.classification]), priceSummary(plan));
        if (plan.issues.length) row.append(element("p", "", planReasons(plan, session.data.categoriesById).join(" ")));
        list.append(row);
      });
      block.append(list);
      output.append(block);
    }
    scheduleValidity(reference);
  }

  function validated(value) {
    const reference = referenceNow();
    const criteria = { ...value, count: Number(value.count), groupSize: Number(value.groupSize),
      budgetMinor: amount(value.budgetMinor), marginMinutes: value.marginMinutes.trim() === "" ? null : Number(value.marginMinutes) };
    return validateCriteria(criteria, reference, session.data.zonesById, session.data.categoriesById);
  }

  async function search(criteria, individual = false) {
    if (session.loading || session.failed || !session.data) return;
    const job = ++token;
    session.searching = true;
    updateControls();
    say(individual ? "Buscando actividades individuales…" : "Generando propuestas…");
    await turn();
    if (job !== token) return;
    try {
      const items = individual ? session.occurrences : normalizeOccurrences(session.mode, session.data, criteria.date, criteria.reference);
      const run = searchPlans(items, criteria);
      let step = run.next();
      while (!step.done) {
        await turn();
        if (job !== token) return;
        step = run.next();
      }
      if (!individual && periodProgress(criteria, referenceNow()) === "elapsed") {
        refreshVisible();
        endSearch("La franja solicitada ha transcurrido durante la búsqueda. Revisa los horarios para buscar de nuevo.");
        focus(byId("plan-hasta"));
        return;
      }
      if (individual) session.suggestions = step.value;
      else Object.assign(session, { criteria, occurrences: items, result: step.value, suggestions: null,
        drafts: new Map(), dismissed: new Set(), openPlan: null, editing: null, picking: null });
      endSearch();
      renderResults();
      const headline = individual ? (step.value.total ? "Sugerencias individuales disponibles." : "Sin sugerencias individuales.")
        : !step.value.total ? "No encontramos un plan con esos criterios." : resultSummary(step.value) + (step.value.partial ? ". Búsqueda parcial." : ".");
      say([headline, session.validityMessage].filter(Boolean).join(" "));
      focus(individual ? byId("plan-titulo-sugerencias") : heading);
    } catch {
      endSearch("No se pudo calcular el plan. Se conservan los criterios y el borrador. Puedes reintentar.");
      focus(generate);
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!session.data || session.searching) return;
    refreshVisible();
    remember();
    cleanErrors();
    const checked = validated(session.values);
    if (checked.errors) showErrors(checked.errors);
    else void search(checked.value);
  });
  form.addEventListener("input", event => {
    if (event.target === source) return;
    remember();
    if (session.searching) endSearch("Búsqueda cancelada al cambiar los criterios.");
    else if (session.result) say("Criterios modificados. Los resultados conservan los criterios del último cálculo.");
  });
  source.addEventListener("change", () => {
    const mode = source.value;
    if (mode === session.mode) return;
    if (session.result) {
      endSearch();
      pendingSource = mode;
      source.value = session.mode;
      confirm.hidden = false;
      focus(byId("plan-confirmar-origen"));
    } else setMode(mode);
  });
  byId("plan-confirmar-origen").addEventListener("click", () => { setMode(pendingSource); focus(source); });
  byId("plan-cancelar-origen").addEventListener("click", () => { confirm.hidden = true; pendingSource = undefined; focus(source); });
  retry.addEventListener("click", async () => { await load(); if (active) focus(session.failed ? retry : byId("plan-fecha")); });
  example.addEventListener("click", () => {
    const { defaults, scenarioDate } = session.data;
    if (session.searching) endSearch();
    session.values = { ...defaults, date: scenarioDate, budgetMinor: String(defaults.budgetMinor / 100) };
    resetForm();
    say("Ejemplo guiado cargado. Puedes generar o cambiar los criterios.");
    focus(generate);
  });
  cancel.addEventListener("click", () => { endSearch("Búsqueda cancelada."); focus(generate); });
  output.addEventListener("click", event => {
    const trigger = event.target.closest("[data-plan-action]");
    if (!trigger) return;
    const { planAction, index: raw, row: rawRow } = trigger.dataset;
    const index = Number(raw), row = Number(rawRow);
    if (planAction === "criteria") { focus(byId("plan-fecha")); return; }
    if (planAction === "suggest") { void search({ ...session.criteria, reference: referenceNow(), count: 1 }, true); return; }
    const base = session.result.plans[index];
    const draft = session.drafts.get(index) ?? { items: base.items, undo: null };
    const reference = referenceNow();
    if (planAction === "agenda") {
      reviewAgenda(revalidatePlan(draft.items, base.criteria, reference), trigger);
      return;
    }
    let destination = "plan-tarjeta-" + index;
    if (planAction === "open") session.openPlan = index;
    if (planAction === "back" || planAction === "dismiss") {
      session.openPlan = session.editing = session.picking = null;
      destination = "plan-ver-" + index;
    }
    if (planAction === "edit") { session.editing = index; session.picking = null; }
    if (planAction === "pick") { session.editing = index; session.picking = { index, row }; destination = "plan-alternativa-" + index; }
    if (planAction === "close-picker") { session.picking = null; destination = byId(`plan-sustituir-${index}-${row}`) ? `plan-sustituir-${index}-${row}` : "plan-completar-" + index; }
    if (["replace", "remove", "undo"].includes(planAction)) {
      const items = [...draft.items];
      if (planAction === "replace") {
        const selected = session.occurrences.find(item => item.occurrenceId === byId("plan-alternativa-" + index)?.value);
        if (!selected) { say("Elige una actividad o un pase antes de aplicar el cambio."); focus(byId("plan-alternativa-" + index)); return; }
        if (!availableAlternative(selected, { ...base.criteria, reference })) {
          renderResults(reference);
          say("La alternativa seleccionada ha perdido vigencia. Puedes elegir otra actividad.");
          focus(byId("plan-alternativa-" + index));
          return;
        }
        items.splice(row, row === items.length ? 0 : 1, selected);
      }
      if (planAction === "remove") items.splice(row, 1);
      const next = revalidatePlan(planAction === "undo" ? draft.undo : items, base.criteria, reference);
      if (planAction === "replace" && conflictsFor(next).length) {
        say("Se mantiene tu plan. " + conflictsFor(next).map(issue => ruleLabels[issue.rule]).join(". "));
        focus(byId("plan-alternativa-" + index));
        return;
      }
      session.drafts.set(index, { items: next.items, undo: planAction === "undo" ? null : draft.items });
      session.picking = null;
      say(classes[next.classification] + (next.issues.length ? ". " + planReasons(next, session.data.categoriesById).slice(-next.issues.length).join(" ") : "."));
      if (next.items.length) destination = `plan-sustituir-${index}-${Math.min(row, next.items.length - 1)}`;
      if (planAction === "remove" && next.items.length < base.criteria.count) destination = "plan-completar-" + index;
    }
    if (planAction === "keep") {
      session.drafts.set(index, draft);
      session.editing = null;
      session.picking = null;
      const current = revalidatePlan(draft.items, base.criteria, reference);
      say("Borrador conservado durante esta sesión." + (lostValidity(current) ? " Hay conflictos temporales pendientes de revisar." : ""));
      destination = "plan-editar-" + index;
    }
    if (planAction === "dismiss") {
      session.drafts.delete(index);
      session.dismissed.add(index);
      session.editing = null;
      session.picking = null;
      const indices = session.result.plans.map((_, n) => n).filter(n => !session.dismissed.has(n));
      destination = "plan-tarjeta-" + (indices.find(n => n > index) ?? indices.at(-1));
      say("Propuesta descartada.");
    }
    const priorMessage = session.validityMessage;
    renderResults(reference);
    if (["edit", "pick", "close-picker"].includes(planAction) && session.validityMessage && session.validityMessage !== priorMessage) {
      say(session.validityMessage);
    }
    focus(byId(destination) ?? heading);
  });
  confirm.addEventListener("keydown", event => { if (event.key === "Escape") byId("plan-cancelar-origen").click(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(validityTimer);
    else refreshVisible();
  });
  window.addEventListener("focus", refreshVisible);

  window.addEventListener("pagehide", () => {
    token++;
    clearTimeout(validityTimer);
    sessions.clear();
    session = undefined;
    active = false;
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted && document.body.dataset.route === "planificar") route({ route: "planificar", mode: document.body.dataset.catalogMode });
  });

  function route(entry) {
    if (resetDialog.open) resetDialog.close();
    const wasActive = active;
    active = entry.route === "planificar";
    if (!active) {
      clearTimeout(validityTimer);
      if (wasActive && session.searching) endSearch("Búsqueda cancelada al salir de Planificar.");
      return;
    }
    session = sessions.get(entry.mode);
    if (!session) { session = { owner: entry.mode }; setMode(entry.mode); }
    else {
      resetForm();
      renderResults();
      say(session.validityMessage || session.message);
      if (session.failed && session.mode === "real" && !session.loading) void load();
    }
  }
  function connectionChanged() {
    if (!active || session.mode !== "real") return;
    remember();
    if (session.searching) endSearch();
    void load();
  }
  return { route, connectionChanged };
}
