import { element, calendarLabel, activityImage, advancedSummary } from "./components.js";
import { detailFragment, routeFragment } from "./router.js";
import { madridNow } from "./real-dates.js";
import { civilInstant, normalizeOccurrences, sourceReference } from "./planner-occurrences.js";
import { horizon, nextDate, parseEuro, recommendations, searchContext, validateContext } from "./context-search.js";
import { availablePreferences, createPreferences, hasPreferences, preferenceKeys, preferencesFromForm, validPreferences } from "./preferences.js";
import { money } from "./planner-copy.js";

const byId = id => document.getElementById(id);
const euros = value => value === null ? "" : (value / 100).toFixed(2);
const optional = value => value === "" ? null : Number(value);
const modeName = { demo: "Demostración", real: "Eventos reales" };
const issueText = {
  unavailable: "El almacenamiento no está disponible. Conserva la edición y vuelve a intentarlo.",
  corrupt: "Las preferencias guardadas están dañadas. Puedes usar una selección en sesión o decidir eliminarlas.",
  future: "Hay una versión de preferencias que esta aplicación no reconoce. Puedes mantenerla o eliminarla expresamente.",
  conflict: "La versión guardada cambió. Revisa los valores vigentes antes de confirmar otra vez.",
  write: "No se ha podido confirmar el guardado. Conservamos tu edición para volver a intentarlo.",
};
const labels = {
  inicio: "Hora de inicio sin confirmar", "duracion-fin": "Duración o fin por confirmar",
  "coste-obligatorio": "Coste obligatorio sin confirmar", categoria: "Categoría por confirmar",
  zona: "Zona por confirmar", vigencia: "Vigencia por confirmar",
};
const reasons = {
  vigencia: "fuera de vigencia", inicio: "inicio fuera de franja", franja: "apertura fuera de franja",
  fin: "fin fuera de franja", duracion: "duración superior al máximo", presupuesto: "presupuesto insuficiente",
  zona: "zona distinta", categoria: "categoría distinta",
};

function choices(container, dictionary, name, selected) {
  const keys = new Map(dictionary);
  for (const id of selected) if (!keys.has(id)) keys.set(id, id + " (ya no disponible en este catálogo)");
  container.replaceChildren(...Array.from(keys, ([value, label]) => {
    const node = element("label");
    const input = element("input");
    Object.assign(input, { name, value, type: "checkbox", checked: selected.includes(value) });
    node.append(input, label);
    return node;
  }));
}

function reasonLabel(rule, item, catalog) {
  if (rule.dimension === "categoria") return "Categoría elegida: " + catalog.categoriesById.get(item.category);
  if (rule.dimension === "zona") return "Zona elegida: " + catalog.zonesById.get(item.area);
  if (rule.dimension === "coste-obligatorio") {
    const amount = "Coste obligatorio acreditado: " + money(rule.data.known) + " por persona";
    return (item.price.priceKind === "free" ? "Entrada gratuita. " : "") + amount + ", dentro de tu presupuesto habitual.";
  }
  return rule.data + " min " + (rule.result === "estimated"
    ? "estimados, dentro de tu tiempo habitual. Confirma la duración." : "confirmados, dentro de tu tiempo habitual.");
}

function recommendationNotes(item, price) {
  const { priceKind, priceUnit, amountMinor, currency, required, extras } = item.price;
  const notes = [];
  if (priceKind === "free" && amountMinor === 0 && currency === "EUR") notes.push("Entrada gratuita.");
  if (price.known > 0) notes.push((price.pending ? "Subtotal obligatorio acreditado: " : "Coste obligatorio acreditado: ")
    + money(price.known) + " por persona.");
  if (price.pending) notes.push("Importe obligatorio sin confirmar.");
  if ((priceKind === "fixed" || priceKind === "donation" && required === true) && priceUnit === "group"
    || extras.some(extra => extra.required === true && extra.priceUnit === "group")) {
    notes.push("Precio grupal sin equivalencia acreditada por persona.");
  }
  if (priceKind === "donation" && required !== true) {
    notes.push(required === false ? "Donativo opcional." : "Donativo de obligatoriedad sin confirmar.");
  }
  for (const extra of extras) {
    const label = extra.label ?? "Coste adicional";
    notes.push(label + (extra.required === false ? " · gasto opcional." : extra.required === true
      ? " · gasto obligatorio." : " · obligatoriedad sin confirmar."));
  }
  if (item.attendance?.conditions) notes.push("Condiciones publicadas: " + item.attendance.conditions);
  return notes;
}

function cards(rows, catalog, kind) {
  return rows.map(({ item, matches, uncertainty, price, estimatedOutside, classification }) => {
    const card = element("article", "card context-card");
    const title = element("h3", "", item.title);
    const key = kind + "-" + encodeURIComponent(item.occurrenceId);
    const link = element("a", "action action-secondary", "Ver detalle");
    Object.assign(link, { href: detailFragment(item.eventId), id: key + "-detalle" });
    link.setAttribute("aria-label", "Ver detalle de " + item.title);
    const schedule = item.localStart
      ? item.localStart + (item.localEnd ? "–" + item.localEnd + (item.durationQuality === "estimated" ? " (estimado)" : "") : "")
      : item.opening ? "Apertura " + item.opening + "–" + item.closing + " · hora de asistencia sin fijar" : "Hora por confirmar";
    if (kind === "contexto") {
      const image = activityImage(catalog, item);
      if (image) card.append(image);
      card.append(element("p", "planner-reason", [catalog.categoriesById.get(item.category), catalog.zonesById.get(item.area)].filter(Boolean).join(" · ")));
      if (item.attendance?.reservationRequired) card.append(element("p", "", "Reserva previa"));
    }
    card.append(title, element("p", "", calendarLabel(item.localDate, true) + " · " + schedule));
    if (kind === "contexto") {
      const badge = element("strong", "plan-state", classification === "compatible" ? "Encaja" : "Por confirmar");
      badge.dataset.kind = classification;
      card.append(badge);
      card.append(element("p", "", (item.price.priceKind === "free" && !price.pending ? "Gratis" : price.known || !price.pending ? "Subtotal conocido: " + money(price.known) : "Precio sin confirmar")
        + (price.pending ? " · " + price.pending + (price.pending === 1 ? " concepto pendiente" : " conceptos pendientes") : "")));
      if (price.extras.length) card.append(element("p", "", price.extras.join(" · ")));
    }
    if (matches.length) {
      card.append(element("p", "", reasonLabel(matches[0], item, catalog)));
      const details = element("details");
      details.dataset.key = key;
      const summary = element("summary", "", "Por qué");
      summary.id = key + "-razones";
      const list = element("ul");
      for (const match of matches) list.append(element("li", "", reasonLabel(match, item, catalog)));
      if (kind === "recomendacion") {
        for (const note of recommendationNotes(item, price)) list.append(element("li", "", note));
      }
      details.append(summary, list);
      card.append(details);
    }
    const warnings = uncertainty.map(value => labels[value]);
    if (estimatedOutside) warnings.push("La duración estimada no encaja en el límite.");
    if (item.endInstant === null && !uncertainty.includes("duracion-fin")) warnings.push("Fin sin confirmar.");
    if (kind === "recomendacion" && item.attendance?.reservationRequired === true) warnings.push("Reserva previa necesaria.");
    warnings.push(kind === "recomendacion" ? "Disponibilidad de plazas sin confirmar." : "Disponibilidad sin confirmar.");
    card.append(element("p", "", warnings.join(" · ")), link);
    return card;
  });
}

export function createPersonalization({ catalogState, retry, focus }) {
  const prefsForm = byId("preferencias-form"), contextForm = byId("contexto-form");
  const modal = byId("detalle-preferencias-dialogo");
  const sessions = new Map(), editors = new Map();
  let entry, dialog, timer, recKey, contextKey, busy = false;
  const store = createPreferences({ changed: mode => {
    if (entry?.mode === mode) {
      refreshPreferenceStatus();
      refreshRecommendations();
    }
    if (entry) updateApplyButtons();
  } });
  const mode = () => entry.mode;
  const catalog = () => catalogState(mode()).data;
  const activePreferences = (origin, data) => {
    const value = store.active(origin);
    if (!value || !data) return null;
    const active = availablePreferences(value, data);
    return hasPreferences(active) ? active : null;
  };
  const say = (id, value) => { if (byId(id).textContent !== value) byId(id).textContent = value; };

  function updateApplyButtons() {
    const applicable = !!activePreferences(mode(), catalog());
    byId("contexto-usar-preferencias").hidden = !applicable;
    document.dispatchEvent(new Event("culturia-preferences-changed"));
  }

  function refreshPreferenceStatus() {
    if (entry?.route !== "preferencias") return;
    const current = store.state(mode());
    const editor = editors.get(mode());
    const phase = issueText[current.phase];
    const status = [
      phase || (/^Preferencias (recordadas|guardadas)/.test(current.notice) ? "" : current.notice),
      (hasPreferences(current.values) ? current.remembered ? "Recordadas en este navegador." : "En esta sesión." : "Sin preferencias."),
      current.active ? "Personalización activa." : "Personalización inactiva.",
    ].filter(Boolean).join(" ");
    const phaseCatalog = catalogState(mode()).phase;
    const notice = phaseCatalog === "error"
      ? "No pudimos leer el catálogo. Conservamos tus preferencias. Comprueba la conexión y pulsa Reintentar lectura."
      : phaseCatalog !== "ready" ? "Cargando categorías y zonas…" : "";
    say("preferencias-estado", [notice, status, editor && editor.raw !== current.raw
      ? "La edición se conserva para revisión." : ""].filter(Boolean).join(" "));
    const vocab = catalog();
    const values = current.values;
    const label = (ids, dictionary) => ids.map(id => dictionary?.get(id) || id).join(", ");
    const summary = byId("preferencias-vigente");
    summary.hidden = !hasPreferences(values) || !!editor;
    summary.replaceChildren();
    for (const [title, value] of [
      ["Categorías", label(values.categories, vocab?.categoriesById)],
      ["Zonas", label(values.zones, vocab?.zonesById)],
      ["Presupuesto por persona", values.budget !== null ? money(values.budget) : ""],
      ["Duración ideal del evento", values.duration !== null ? values.duration + " min" : ""],
    ]) {
      summary.append(element("dt", "", title), element("dd", "", value || "Sin preferencia"));
    }
    const activation = byId("preferencias-activar");
    activation.hidden = !hasPreferences(values);
    activation.setAttribute("aria-checked", String(current.active));
    say("estado-interruptor", current.active ? "Activadas" : "Desactivadas");
    byId("preferencias-olvidar").hidden = !current.remembered || !!editor;
    byId("preferencias-editar").hidden = !!editor && !!vocab;
    byId("preferencias-editar").textContent = hasPreferences(values) ? "Editar preferencias" : "Elegir intereses";
    byId("preferencias-eliminar").hidden = !(current.raw != null || hasPreferences(values));
    byId("preferencias-reintentar").hidden = current.phase === "ready" && catalogState(mode()).phase !== "error";
    prefsForm.hidden = !editor || !vocab;
    prefsForm.querySelector("[type=submit]").disabled = !vocab;
  }

  const durationOption = byId("duracion-opcion");
  const duration = prefsForm.elements.duration;
  function showCounts() {
    for (const [id, limit] of [["categorias", 5], ["zonas", 3]]) {
      const count = byId("preferencias-" + id).querySelectorAll(":checked").length;
      say("cuenta-" + id, count + " de " + limit);
    }
  }
  function populateEditor(editor) {
    const data = catalog();
    const values = editor.values;
    choices(byId("preferencias-categorias"), data?.categoriesById ?? [], "categories", values.categories);
    choices(byId("preferencias-zonas"), data?.zonesById ?? [], "zones", values.zones);
    Object.assign(prefsForm.elements.budget, { value: euros(values.budget) });
    duration.value = values.duration ?? "";
    durationOption.value = editor.custom || ![null, 30, 60, 90, 120, 180].includes(values.duration)
      ? "custom" : duration.value;
    byId("duracion-personal").hidden = durationOption.value !== "custom";
    byId("preferencias-error").hidden = true;
    showCounts();
    prefsForm.elements.remember.checked = editor.remember;
  }

  function rememberEditor() {
    const editor = editors.get(mode());
    if (editor && !prefsForm.hidden) {
      editor.values = preferencesFromForm(prefsForm);
      editor.remember = prefsForm.elements.remember.checked;
    }
  }

  function openDialog(title, body, trigger, apply, label = "Confirmar selección") {
    dialog = { trigger, apply };
    say("detalle-preferencias-titulo", title);
    byId("detalle-preferencias-confirmar").textContent = label;
    byId("detalle-preferencias-opciones").replaceChildren(...body);
    modal.showModal();
    focus(byId("detalle-preferencias-titulo"));
  }

  modal.addEventListener("close", () => {
    if (dialog?.trigger?.getClientRects().length) focus(dialog.trigger);
    else if (entry) focus(byId("titulo-" + entry.route));
    dialog = null;
  });
  byId("detalle-preferencias-cancelar").onclick = () => modal.close();
  byId("detalle-preferencias-form").onsubmit = event => {
    event.preventDefault();
    const apply = dialog.apply;
    const fields = new FormData(event.currentTarget).getAll("apply");
    modal.close();
    apply(fields);
  };

  byId("preferencias-editar").onclick = () => {
    const current = store.state(mode());
    const editor = { values: current.values, raw: current.raw, remember: current.remembered };
    editors.set(mode(), editor);
    populateEditor(editor);
    refreshPreferenceStatus();
    if (!prefsForm.hidden) focus(prefsForm.querySelector("input"));
    else if (!byId("preferencias-reintentar").hidden) focus(byId("preferencias-reintentar"));
  };
  byId("preferencias-cancelar").onclick = () => {
    editors.delete(mode()); refreshPreferenceStatus(); focus(byId("preferencias-editar"));
  };
  byId("preferencias-activar").onclick = () => store.activate(mode(), !store.state(mode()).active);
  byId("preferencias-reintentar").onclick = event => {
    store.sync(mode());
    if (catalogState(mode()).phase === "error") retry(mode(), event.currentTarget);
    refreshPreferenceStatus();
  };
  prefsForm.addEventListener("input", event => {
    if (event.target === durationOption) {
      const custom = durationOption.value === "custom";
      editors.get(mode()).custom = custom;
      byId("duracion-personal").hidden = !custom;
      duration.value = custom ? "" : durationOption.value;
    }
    byId("preferencias-error").hidden = true;
    showCounts();
    rememberEditor();
  });
  byId("preferencias-olvidar").onclick = event => {
    const origin = mode(), current = store.state(origin);
    const copy = { values: current.values, remember: false };
    const revision = current.raw;
    openDialog("Dejar de recordar", [element("p", "", "Se eliminará la copia de este catálogo en el navegador. Conservarás tus preferencias durante la sesión.")],
      event.currentTarget, () => saveEditor(origin, copy, revision), "Dejar de recordar");
  };
  prefsForm.onsubmit = event => {
    event.preventDefault();
    if (busy || !catalog() || prefsForm.hidden) return;
    rememberEditor();
    const origin = mode(), editor = editors.get(origin);
    if (!validPreferences(editor.values) || (durationOption.value === "custom" && !duration.value)
      || duration.validity.badInput) {
      const message = byId("preferencias-error");
      message.hidden = false;
      message.textContent = "Selecciona hasta cinco categorías y tres zonas. Usa un presupuesto de 0 a 1.000 € y una duración de 15 a 480 minutos o Sin preferencia.";
      if (durationOption.value === "custom" && (!duration.value || !duration.validity.valid)) focus(duration);
      else focus(message);
      return;
    }
    const current = store.state(origin);
    const revision = current.raw;
    const changed = revision !== editor.raw;
    if (changed || (current.remembered && !editor.remember)) {
      const warning = changed
        ? "La revisión cambió. Confirma solo si quieres aplicar tu edición sobre estos valores vigentes."
        : "Se eliminará la copia persistida de este origen. Tus valores seguirán disponibles durante la sesión.";
      const content = [element("p", "", warning)];
      if (changed) content.push(element("p", "", Array.from(byId("preferencias-vigente").children, node => node.textContent).join(" · ") || "Sin valores vigentes disponibles."));
      openDialog("Revisar el guardado", content,
        event.submitter, () => saveEditor(origin, editor, revision), "Confirmar guardado");
    } else void saveEditor(origin, editor, editor.raw);
  };

  async function saveEditor(origin, editor, expected) {
    busy = true;
    prefsForm.setAttribute("aria-busy", "true");
    const result = await store.write(origin, { values: editor.values, remember: editor.remember, expected });
    busy = false;
    prefsForm.removeAttribute("aria-busy");
    if (result.ok) editors.delete(origin);
    if (entry.route !== "preferencias" || mode() !== origin) return;
    refreshPreferenceStatus();
    if (!result.ok) say("preferencias-estado", issueText[result.issue] ?? "Revisa las preferencias.");
    else focus(byId("preferencias-activar").hidden ? byId("preferencias-editar") : byId("preferencias-activar"));
  }

  byId("preferencias-eliminar").onclick = event => {
    if (busy) return;
    const origin = mode();
    const expected = store.state(origin).raw;
    openDialog("Eliminar preferencias de " + modeName[origin], [element("p", "", "Se eliminarán los valores de este origen. Se conservan Guardados y Agenda.")],
      event.currentTarget, async () => {
        busy = true;
        const result = await store.write(origin, { expected, remove: true });
        busy = false;
        if (result.ok) editors.delete(origin);
        if (entry.route !== "preferencias" || mode() !== origin) return;
        refreshPreferenceStatus();
        if (!result.ok) say("preferencias-estado", issueText[result.issue]);
        focus(byId("preferencias-editar"));
      }, "Confirmar eliminación");
  };

  function openApply({ origin, data, trigger, current, apply, planner = false, currentData = catalog }) {
    const prefs = activePreferences(origin, data);
    if (!prefs) return;
    const group = current.group;
    const total = prefs.budget === null ? null : prefs.budget * group;
    const budget = Number.isSafeInteger(total) && Number.isSafeInteger(group) && group >= 1 && group <= 12;
    const vocab = (ids, dictionary) => ids.map(id => dictionary.get(id)).join(", ");
    const options = [
      !planner && ["order", "Orden flexible por todas las preferencias (no filtra)", current.order ? "Activo" : "Inactivo", "Activar"],
      prefs.categories.length && ["categories", planner ? "Categorías preferidas" : "Categorías obligatorias",
        vocab(current.categories, data.categoriesById), vocab(prefs.categories, data.categoriesById)],
      prefs.zones.length && ["zone", "Zona obligatoria", data.zonesById.get(current.zone), data.zonesById.get(prefs.zones[0])],
      budget && ["budget", "Presupuesto total obligatorio", current.budget === null ? null : money(current.budget),
        money(prefs.budget) + " × " + group + " = " + money(total)],
      !planner && prefs.duration !== null && ["duration", "Duración máxima obligatoria", current.duration, prefs.duration],
    ].filter(Boolean);
    const body = options.map(([key, title, old, next]) => {
      const label = element("label");
      const input = element("input");
      Object.assign(input, { name: "apply", value: key, type: "checkbox" });
      label.append(input, " " + title + " · actual: " + (old || (old === 0 ? 0 : "sin indicar")) + " · propuesto: " + next);
      return label;
    });
    if (!budget && prefs.budget !== null) body.push(element("p", "", "Revisa el número de asistentes antes de aplicar el presupuesto."));
    if (planner && prefs.duration !== null) body.push(element("p", "", "El tiempo habitual no se convierte en una franja del plan."));
    if (prefs.zones.length > 1) body.push(element("p", "", "Para la zona obligatoria se propone la primera de las elegidas. Puedes cambiarla en el formulario."));
    const approvedSnapshot = store.active(origin);
    const approvedEntry = entry;
    const approvedCatalog = catalogState(origin).data;
    openDialog("Usar mis preferencias", body, trigger, fields => {
      store.sync(origin);
      if (entry !== approvedEntry) return;
      if (store.active(origin) !== approvedSnapshot || currentData() !== data || catalogState(origin).data !== approvedCatalog) {
        say(planner ? "plan-estado" : "contexto-estado", "La vista previa ha cambiado. Conservamos tus criterios. Revisa las preferencias y abre una nueva vista previa.");
        return;
      }
      const selected = {};
      if (fields.includes("order")) selected.order = prefs;
      if (fields.includes("categories")) selected.categories = prefs.categories;
      if (fields.includes("zone")) selected.zone = prefs.zones[0];
      if (fields.includes("budget")) selected.budget = total;
      if (fields.includes("duration")) selected.duration = prefs.duration;
      apply(selected);
    });
  }

  function values() {
    const data = new FormData(contextForm);
    return { date: data.get("date"), start: data.get("start"), end: data.get("end"), duration: optional(data.get("duration")),
      budget: parseEuro(data.get("budget")), budgetText: data.get("budget"), group: Number(data.get("group")), zone: data.get("zone"), categories: data.getAll("categories") };
  }
  function setValues(value) {
    const data = catalog();
    const zone = contextForm.elements.zone;
    const zones = new Map(data?.zonesById ?? []);
    if (value.zone && !zones.has(value.zone)) zones.set(value.zone, value.zone + " (no disponible)");
    zone.replaceChildren(new Option("Cualquier zona", ""), ...Array.from(zones, ([id, label]) => new Option(label, id)));
    zone.value = value.zone;
    choices(byId("contexto-categorias"), data?.categoriesById ?? [], "categories", value.categories);
    for (const field of ["date", "start", "end", "duration", "budget", "group"]) {
      contextForm.elements[field].value = field === "budget" ? value.budgetText ?? euros(value[field]) : value[field] ?? "";
    }
    showAdvanced();
  }
  function showAdvanced() {
    advancedSummary(contextForm, byId("contexto-resumen-mas"), "group");
  }
  function contextSession() {
    if (!sessions.has(mode())) sessions.set(mode(), { order: null, form: { date: "", start: "", end: "", duration: null,
      budget: null, group: 1, zone: "", categories: [] } });
    return sessions.get(mode());
  }
  function orderLabel() {
    const order = contextSession().order;
    say("contexto-afinidad", order ? "Orden flexible por preferencias aplicadas. Se conserva hasta que lo cambies." : "");
    byId("contexto-quitar-afinidad").hidden = !order;
  }
  function clearContextErrors() {
    for (const field of contextForm.querySelectorAll("[aria-invalid]")) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
    say("contexto-aviso", "");
    say("contexto-errores", "");
  }
  contextForm.oninput = () => {
    showAdvanced();
    const form = values();
    contextSession().form = form;
    const data = catalog();
    if (data && byId("contexto-errores").textContent &&
        !validateContext(form, sourceReference(mode(), data, Date.now()), data).errors) clearContextErrors();
  };
  byId("contexto-editar").onclick = () => focus(byId("contexto-date"));
  byId("contexto-quitar-afinidad").onclick = event => {
    contextSession().order = null;
    orderLabel();
    say("contexto-estado", "El próximo resultado usará el orden habitual.");
    if (event.currentTarget.hidden) focus(byId("contexto-date"));
  };
  byId("contexto-usar-preferencias").onclick = event => {
    const view = contextSession();
    openApply({ origin: mode(), data: catalog(), trigger: event.currentTarget, current: { ...values(), order: view.order },
      apply({ order, ...selected }) {
        if (order) view.order = order;
        view.form = { ...values(), ...selected };
        if (selected.budget !== undefined) view.form.budgetText = euros(selected.budget);
        setValues(view.form);
        orderLabel();
        say("contexto-estado", "Criterios revisados. Pulsa Buscar actividades para aplicarlos.");
      } });
  };
  byId("contexto-reintentar").onclick = event => retry(mode(), event.currentTarget);

  function preserveReplacement(container, next, fallback) {
    const focused = container.contains(document.activeElement) ? document.activeElement.id : null;
    const expanded = new Set([...container.querySelectorAll("details[open]")].map(node => node.dataset.key));
    container.replaceChildren(...next);
    for (const node of container.querySelectorAll("details")) node.open = expanded.has(node.dataset.key);
    if (focused && document.body.contains(fallback) && !fallback.closest("[hidden]")) {
      focus(byId(focused) ?? fallback);
    }
  }

  function showResults(force = false) {
    if (entry?.route !== "contexto") return;
    const session = contextSession(), data = catalog(), heading = byId("contexto-resultados");
    const button = byId("contexto-editar");
    const search = session.last;
    const error = catalogState(mode()).phase === "error";
    byId("contexto-reintentar").hidden = !error;
    if (!data || !search) {
      heading.hidden = button.hidden = true;
      byId("contexto-lista").replaceChildren();
      if (!data) say("contexto-estado", error ? "No pudimos leer el catálogo. Conservamos los criterios." : "Cargando el catálogo…");
      return;
    }
    const reference = sourceReference(mode(), data, Date.now());
    const input = validateContext(search.form, reference, data);
    heading.hidden = button.hidden = false;
    let rows = [], stateText;
    if (input.errors) {
      stateText = Object.values(input.errors).join(" ") + " Se conservan los criterios.";
    } else {
      const occurrences = normalizeOccurrences(mode(), data, search.form.date, reference);
      const result = searchContext(occurrences, input.criteria, search.order);
      rows = result.sorted;
      const compatible = rows.filter(row => row.classification === "compatible").length;
      const rejected = [...result.rejected].map(([reason, count]) => reasons[reason] + " (" + count + ")");
      stateText = (input.criteria.partial ? "Se evalúa únicamente el tramo futuro. " : "") +
        (rows.length ? "Compatibles: " + compatible + ". Condicionadas: " + (rows.length - compatible) + "."
          : "Sin actividades que encajen. " + (rejected.length ? "Motivos: " + rejected.join(", ") + "." : "No hay ocurrencias para ese día."));
    }
    const key = JSON.stringify([mode(), stateText, rows]);
    if (force || contextKey !== key) preserveReplacement(byId("contexto-lista"), cards(rows, data, "contexto"), heading);
    contextKey = key;
    say("contexto-estado", stateText);
  }

  contextForm.onsubmit = event => {
    event.preventDefault();
    const data = catalog();
    if (!data) return;
    const view = contextSession();
    view.form = values();
    const check = validateContext(view.form, sourceReference(mode(), data, Date.now()), data);
    clearContextErrors();
    if (check.errors) {
      const target = byId("contexto-" + Object.keys(check.errors)[0]);
      if (target.closest("details")) target.closest("details").open = true;
      const error = byId("contexto-errores");
      target.after(error);
      say("contexto-errores", Object.entries(check.errors).map(([id, message]) =>
        id === "end" ? "Hasta: " + message : message).join(" "));
      for (const id of Object.keys(check.errors)) {
        const field = byId("contexto-" + id);
        field?.setAttribute("aria-invalid", "true");
        field?.setAttribute("aria-describedby", "contexto-errores");
      }
      // El campo describe el error. Solo avisamos en vivo si el foco no se mueve.
      if (target === document.activeElement) say("contexto-aviso", error.textContent);
      else focus(target);
      return;
    }
    view.last = { form: view.form, order: view.order };
    showResults(true);
    focus(byId("contexto-resultados"));
  };

  function refreshRecommendations() {
    const block = byId("recomendaciones");
    if (entry?.route !== "descubrir") { block.hidden = true; return; }
    const data = catalog(), prefs = activePreferences(mode(), data);
    if (!prefs) {
      const focused = block.contains(document.activeElement);
      block.hidden = true;
      if (focused) focus(byId("descubrir-preferencias"));
      return;
    }
    block.hidden = false;
    const reference = sourceReference(mode(), data, Date.now());
    const result = recommendations(horizon(mode(), data, reference), reference, prefs);
    const key = JSON.stringify([mode(), result.visible]);
    if (key !== recKey) preserveReplacement(byId("recomendaciones-lista"), cards(result.visible, data, "recomendacion"), byId("titulo-recomendaciones"));
    recKey = key;
    say("recomendaciones-estado", result.visible.length ? ""
      : "No hay coincidencias con tus preferencias en los próximos siete días. Puedes editar tus preferencias o ver todos los eventos.");
  }
  byId("recomendaciones-pausar").onclick = () => store.activate(mode(), false);
  byId("recomendaciones-todos").onclick = event => { event.preventDefault(); focus(byId("titulo-resultados")); };

  function clock() {
    clearTimeout(timer);
    if (!entry || document.hidden || !["contexto", "descubrir"].includes(entry.route)) return;
    refreshRecommendations();
    showResults();
    const data = catalog();
    if (!data || mode() !== "real" ||
      (entry.route === "descubrir" && !store.active("real")) || (entry.route === "contexto" && !contextSession().last)) return;
    const now = Date.now(), today = madridNow(new Date(now)).date;
    const occurrences = entry.route === "contexto" ? normalizeOccurrences(mode(), data, contextSession().last.form.date, now)
      : horizon(mode(), data, now);
    const limits = [civilInstant(nextDate(today), "00:00").instant,
      ...occurrences.flatMap(item => [item.startInstant, item.windowEnd])];
    if (entry.route === "contexto") {
      const search = contextSession().last.form;
      if (search.end) limits.push(civilInstant(search.date, search.end).instant);
    }
    const next = Math.min(...limits.filter(value => value > now));
    if (Number.isFinite(next)) timer = setTimeout(clock, Math.min(next - now, 2_147_483_647));
  }
  function refreshVisible() {
    if (!entry || document.hidden) { clearTimeout(timer); return; }
    store.sync(mode());
    clock();
  }
  window.addEventListener("storage", event => {
    for (const [origin, key] of Object.entries(preferenceKeys)) if (event.key === key || event.key === null) store.sync(origin);
    clock();
  });
  window.addEventListener("pageshow", refreshVisible);
  window.addEventListener("focus", refreshVisible);
  document.addEventListener("visibilitychange", refreshVisible);

  function route(next) {
    if (entry?.route === "preferencias") rememberEditor();
    entry = next;
    store.sync(mode());
    updateApplyButtons();
    if (next.route === "preferencias") {
      for (const origin of ["demo", "real"]) {
        const link = byId("preferencias-" + origin);
        if (origin === mode()) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
      }
      const editor = editors.get(mode());
      if (editor) populateEditor(editor);
      refreshPreferenceStatus();
    }
    if (next.route === "contexto") refreshContextForm();
    clock();
  }

  function refreshContextForm() {
    const session = contextSession();
    const data = catalog();
    if (!session.form.date && data) session.form.date = madridNow(new Date(sourceReference(mode(), data, Date.now()))).date;
    setValues(session.form);
    for (const origin of ["demo", "real"]) {
      const link = byId("contexto-" + origin);
      if (origin === mode()) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    say("contexto-origen", mode() === "demo" ? "Actividades ficticias · Ilustraciones IA" : modeName[mode()]);
    clearContextErrors();
    say("contexto-estado", "");
    byId("contexto-reintentar").hidden = catalogState(mode()).phase !== "error";
    contextForm.querySelector("[type=submit]").disabled = !data;
    orderLabel();
  }

  function catalogChanged(origin) {
    if (entry?.mode !== origin) return;
    if (entry.route === "preferencias" && editors.has(origin)) {
      rememberEditor();
      populateEditor(editors.get(origin));
    }
    if (entry.route === "contexto") refreshContextForm();
    refreshPreferenceStatus();
    updateApplyButtons();
    clock();
  }
  function rankedIds(origin, data) {
    const prefs = activePreferences(origin, data);
    if (!prefs) return null;
    const reference = sourceReference(origin, data, Date.now());
    return recommendations(horizon(origin, data, reference), reference, prefs).ordered.map(row => row.item.eventId);
  }
  return { route, catalogChanged, openApply, activePreferences, rankedIds };
}
