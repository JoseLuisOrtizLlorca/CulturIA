import { money } from "./format.js";
import { fetchCatalog } from "./catalog.js";
import { activityImage, calendarLabel, element } from "./components.js";
import { detailFragment } from "./router.js";
import {
  createReservationSession, demoReservationReference, evaluateReservation, fetchReservationFixture, optionsFor,
  reservationContext, supportsReservation,
} from "./reservation.js";

const notice = "Esta reserva es una simulación de demostración.";
const lifetime = "La simulación se conserva durante la vida de esta página en esta pestaña. Al recargar se reinicia.";
const disclaimer = "No se ha efectuado ningún pago ni emitido una entrada válida. No se ha reservado ninguna plaza real.";
const unitLabel = minor => minor === 0 ? "Gratis" : money(minor);
const passText = (date, time) => `${calendarLabel(date, true)} · ${time} (Madrid)`;
const byId = id => document.getElementById(id);

function button(text, id, action, primary = false) {
  const control = element("button", `action action-${primary ? "primary" : "secondary"}`, text);
  control.id = id;
  control.type = "button";
  if (action) control.addEventListener("click", action);
  return control;
}

function inputField(label, control, instruction, error) {
  const field = element("div", "field");
  const caption = element("label", "", label);
  caption.htmlFor = control.id;
  const hint = element("p", "", instruction);
  hint.id = control.id + "-ayuda";
  const invalid = element("p", "field-error", error ?? "");
  invalid.id = control.id + "-error";
  invalid.hidden = !error;
  control.setAttribute("aria-describedby", error ? `${hint.id} ${invalid.id}` : hint.id);
  if (error) control.setAttribute("aria-invalid", "true");
  field.append(caption, control, hint, invalid);
  return field;
}

export function createReservationView(focus, { loadCatalog = fetchCatalog, loadFixture = fetchReservationFixture } = {}) {
  const session = createReservationSession();
  const content = byId("reserva-contenido"), status = byId("reserva-estado"), heading = byId("titulo-reserva");
  const back = byId("reserva-volver");
  let route, context, pending;
  const current = () => route?.eventId;
  const eventTitle = () => context?.occurrences.find(item => item.eventId === current())?.title;
  const updateStatus = message => { status.textContent = message; };
  const focusHeading = () => focus(heading);

  function show(title, ...nodes) {
    heading.textContent = title;
    content.replaceChildren(...nodes);
  }
  function actions(...nodes) {
    const row = element("div", "reservation-actions");
    row.append(...nodes);
    return row;
  }
  function identity() {
    const event = context?.event;
    if (!event) return element("p", "", eventTitle() || notice);
    const card = element("article", "reservation-event");
    const picture = activityImage(context.catalog, { eventId: event.id });
    if (picture) card.append(picture);
    card.append(element("h2", "", event.title),
      element("p", "", [event.location.city, context.catalog.zonesById.get(event.location.zoneId)].filter(Boolean).join(" · ")),
      element("p", "", passText(event.schedule.date, event.schedule.time)),
      element("p", "planner-reason", context.catalog.categoriesById.get(event.categoryId)));
    return card;
  }
  function summary(review) {
    const list = element("dl", "reservation-summary");
    const fields = [["Actividad", review.title], ["Pase", passText(review.localDate, review.localStart)],
      ["Número de entradas", String(review.quantity)], ["Precio simulado por entrada", unitLabel(review.price.minor)],
      ["Total simulado", money(review.price.total)]];
    for (const [label, value] of fields) list.append(element("dt", "", label), element("dd", "", value));
    return list;
  }
  function recovery(message, action) {
    const retry = button("Reintentar", "reserva-reintentar", action, true);
    show("Reserva simulada", element("p", "notice", message), actions(retry));
    focus(retry);
  }
  async function load(entry) {
    if (!navigator.onLine) throw new Error("Sin conexión");
    const [catalog, fixture] = await Promise.all([loadCatalog(undefined, "demo"), loadFixture()]);
    const reference = demoReservationReference(catalog);
    if (reference === null) throw new Error("Referencia de demostración incompatible");
    return { ...reservationContext(catalog, fixture, entry.eventId, reference), catalog };
  }
  async function refresh(next, onError, confirming = false) {
    if (pending) return;
    const operation = { confirming };
    pending = operation;
    try {
      const live = await load(route);
      if (!navigator.onLine) throw new Error("Sin conexión");
      if (pending !== operation) return;
      context = live;
      next(live);
    } catch {
      if (pending === operation) onError();
    } finally { if (pending === operation) pending = null; }
  }

  function abandonConfirmation() {
    if (!pending?.confirming) return;
    pending = null;
    session.revise(current());
    updateStatus("");
  }

  function askDiscard() {
    abandonConfirmation();
    const yes = button("Descartar selección", "reserva-descartar-si", () => {
      session.discard(current());
      back.click();
    });
    const keep = button("Conservar borrador", "reserva-descartar-no", () => {
      const reviewed = session.draft(current()).review;
      if (reviewed) reviewPage(reviewed);
      else editForm();
    }, true);
    show("Reserva simulada", element("h2", "", "¿Descartar el borrador?"),
      element("p", "", "Se eliminarán el pase y la cantidad de esta selección."), actions(keep, yes));
    focus(keep);
  }
  function discardControl() {
    return button("Cancelar", "reserva-descartar", askDiscard);
  }

  function editForm(errors = {}, focusControl = true) {
    const eventId = current(), draft = session.draft(eventId);
    const options = optionsFor(context);
    const pass = element("select");
    pass.id = "reserva-pase";
    pass.append(new Option("Selecciona un pase", ""));
    for (const { item, issue } of options) {
      const option = new Option(calendarLabel(item.localDate) + " · " + item.localStart + (issue ? " · " + issue : ""), item.occurrenceId);
      pass.append(option);
    }
    if (options.some(row => row.item.occurrenceId === draft.pass)) pass.value = draft.pass;
    const count = element("input");
    count.id = "reserva-cantidad";
    count.type = "text";
    count.inputMode = "numeric";
    count.autocomplete = "off";
    count.value = draft.quantity;
    if (!draft.pass && options.length === 1 && !options[0].issue) pass.value = options[0].item.occurrenceId;
    if (!draft.pass && !draft.quantity) count.value = "1";
    const price = element("dl", "reservation-summary");
    price.id = "reserva-precio";
    price.setAttribute("role", "status");
    price.setAttribute("aria-atomic", "true");
    const step = delta => {
      if ((delta > 0 ? more : less).getAttribute("aria-disabled") === "true") return;
      const current = Number(count.value);
      const next = Number.isInteger(current) && current > 0 ? current + delta : 1;
      const maximum = options.find(row => row.item.occurrenceId === pass.value)?.condition.maximum ?? 6;
      count.value = String(Math.max(1, Math.min(next, maximum)));
      updateField(count, "quantity");
    };
    const less = button("−", "reserva-menos", () => step(-1));
    const more = button("+", "reserva-mas", () => step(1));
    less.setAttribute("aria-label", "Restar una entrada");
    more.setAttribute("aria-label", "Añadir una entrada");
    const paint = () => {
      const option = options.find(row => row.item.occurrenceId === pass.value);
      const maximum = option && !option.issue ? option.condition.maximum : 6;
      const value = Number(count.value);
      less.setAttribute("aria-disabled", String(value === 1));
      more.setAttribute("aria-disabled", String(value >= maximum));
      byId("reserva-cantidad-ayuda").textContent = "Máximo: " + maximum + " entradas.";
      if (!option || option.issue) {
        price.textContent = option?.issue || "Selecciona un horario para consultar el precio.";
        return;
      }
      const result = evaluateReservation(context, { pass: pass.value, quantity: count.value });
      price.replaceChildren(element("dt", "", "Precio simulado por entrada"),
        element("dd", "", unitLabel(option.condition.price.minor)),
        element("dt", "", "Total simulado"), element("dd", "", result.review ? money(result.review.price.total) : "—"));
    };
    const save = () => { session.edit(eventId, pass.value, count.value); paint(); };
    function updateField(control, field) {
      save();
      if (field === "quantity") {
        const error = evaluateReservation(context, session.draft(eventId)).errors?.quantity;
        if (error) {
          const message = byId("reserva-cantidad-error");
          message.hidden = false;
          message.textContent = error;
          control.setAttribute("aria-invalid", "true");
          control.setAttribute("aria-describedby", "reserva-cantidad-ayuda reserva-cantidad-error");
          return;
        }
      }
      if (!control.hasAttribute("aria-invalid") || evaluateReservation(context, session.draft(eventId)).errors?.[field]) return;
      control.removeAttribute("aria-invalid");
      control.setAttribute("aria-describedby", control.id + "-ayuda");
      byId(control.id + "-error").hidden = true;
      if (!form.querySelector("[aria-invalid]") && status.textContent === "Revisa los campos indicados.") updateStatus("");
    }
    pass.addEventListener("change", () => updateField(pass, "pass"));
    count.addEventListener("input", () => updateField(count, "quantity"));
    const form = element("form", "reservation-form");
    form.noValidate = true;
    const editable = options.some(row => !row.issue);
    const review = button("Continuar", "reserva-revisar", null, true);
    review.type = "submit";
    review.disabled = !editable;
    const quantity = inputField("Número de entradas", count, "", errors.quantity);
    const group = element("div", "quantity-stepper");
    count.before(group);
    group.append(less, count, more);
    quantity.lastElementChild.setAttribute("role", "alert");
    form.append(inputField("Horario", pass, "Hora de Madrid.", errors.pass),
      quantity, price, actions(review, discardControl()));
    form.addEventListener("submit", event => {
      event.preventDefault();
      save();
      const reviewed = session.prepare(context);
      if (reviewed.errors) { editForm(reviewed.errors); updateStatus("Revisa los campos indicados."); }
      else {
        const existing = session.resultsFor(eventId).find(result => result.occurrenceId === reviewed.review.occurrenceId && result.state === "confirmed");
        if (existing) resultPage(existing);
        else reviewPage(reviewed);
      }
    });
    const previous = session.resultsFor(eventId);
    const consultations = previous.length ? actions(...previous.map((result, index) => button(
      (result.state === "confirmed" ? "Consultar simulación" : "Consultar simulación cancelada")
        + (previous.length > 1 ? " · " + passText(result.localDate, result.localStart) : ""),
      `reserva-consulta-${index}`, () => resultPage(result)))) : null;
    const retry = !editable ? button("Volver a comprobar el pase", "reserva-reintentar", visitCurrent) : null;
    show("Simular reserva", identity(),
      ...(!editable ? [element("p", "notice", "Ahora no hay pases disponibles para esta simulación.")] : []),
      ...(editable ? [form] : [element("p", "", options[0]?.issue || "Vuelve al evento.")]), ...[retry, consultations].filter(Boolean));
    if (!editable) { if (focusControl) focusHeading(); return; }
    paint();
    if (focusControl) focus(errors.pass ? pass : errors.quantity || pass.value ? count : pass);
  }

  function reviewPage(presented, message = "") {
    const { review, signature } = presented;
    const form = element("form", "reservation-form");
    const confirm = button("Confirmar simulación", "reserva-confirmar", null, true);
    confirm.type = "submit";
    form.append(actions(confirm, button("Editar selección", "reserva-editar", () => {
      pending = null;
      session.revise(current());
      updateStatus("");
      editForm();
    }), discardControl()));
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (pending) return;
      confirm.setAttribute("aria-disabled", "true");
      updateStatus("Comprobando el pase y las condiciones ficticias…");
      void refresh(live => {
        const outcome = session.confirm(live, signature);
        if (outcome.result) { resultPage(outcome.result); return; }
        if (outcome.code === "changed") {
          if (outcome.errors) {
            editForm(outcome.errors);
            updateStatus("El pase o las condiciones han cambiado. Corrige lo indicado y vuelve a revisar.");
          } else {
            const latest = session.prepare(live);
            const before = outcome.previous;
            const changes = [];
            if (before.price.minor !== latest.review.price.minor || before.price.kind !== latest.review.price.kind
              || before.price.unit !== latest.review.price.unit) changes.push("el precio ficticio");
            if (before.maximum !== latest.review.maximum) changes.push("el límite ficticio");
            const message = changes.length ? `Cambios en ${changes.join(" y ")}.` : "Los datos del pase han cambiado.";
            reviewPage(latest, message + " Revisa los nuevos datos y confirma de nuevo.");
          }
          return;
        }
        confirm.removeAttribute("aria-disabled");
        updateStatus("Vuelve a revisar la selección antes de confirmar.");
      }, () => {
        updateStatus("No se pudieron comprobar las condiciones. La selección se conserva.");
        recovery("No se ha completado la simulación.", recheck);
      }, true);
    });
    function recheck() {
      void refresh(live => {
        const latest = session.prepare(live);
        if (latest.errors) {
          editForm(latest.errors);
          updateStatus("Revisa los campos indicados antes de confirmar.");
        } else reviewPage(latest, "Condiciones comprobadas. Revisa y confirma la simulación.");
      }, () => recovery("Las condiciones siguen sin estar disponibles. La selección se conserva.", recheck));
    }
    const subheading = element("h2", "", "Tu selección");
    subheading.tabIndex = -1;
    show("Revisar simulación", identity(), subheading, summary(review),
      element("p", "", `Límite ficticio por simulación: ${review.maximum} entradas.`), element("p", "", lifetime), form);
    updateStatus(message);
    focus(subheading);
  }

  function resultPage(result, disconnected = false) {
    const cancelled = result.state === "cancelled";
    const action = cancelled ? button("Iniciar otra simulación", "reserva-nueva", () => { updateStatus(""); editForm(); })
      : button("Cancelar simulación", "reserva-cancelar", () => {
        const cancel = button("Confirmar cancelación", "reserva-cancelar-si", () => {
          const updated = session.cancel(result.eventId, result.occurrenceId);
          if (updated) resultPage(updated, disconnected);
        });
        const keep = button("Conservar simulación", "reserva-cancelar-no", () => { resultPage(result, disconnected); focus(byId("reserva-cancelar")); }, true);
        show("Reserva simulada", element("h2", "", "¿Cancelar esta simulación?"), summary(result), actions(keep, cancel));
        focus(keep);
      });
    const resultHeading = element("h2", "", cancelled ? "Simulación cancelada" : "Simulación completada");
    resultHeading.id = "reserva-resultado";
    resultHeading.tabIndex = -1;
    const next = disconnected ? button("Reintentar consulta", "reserva-reintentar", visitCurrent) : action;
    show("Reserva simulada", identity(), resultHeading, summary(result), element("p", "notice", disclaimer), element("p", "", lifetime),
      actions(next, ...(!cancelled && disconnected ? [action] : []), ...(!cancelled && !disconnected ? [button("Elegir otro pase", "reserva-otro-pase", () => {
        session.discard(current()); updateStatus(""); editForm();
      })].filter(() => optionsFor(context).some(row => !row.issue && row.item.occurrenceId !== result.occurrenceId)) : [])));
    updateStatus(disconnected ? "Resultado de una simulación anterior. Conéctate para comprobar las condiciones ficticias."
      : cancelled ? "Resultado cancelado." : "Resultado disponible en esta pestaña.");
    focus(resultHeading);
  }

  function visitCurrent() {
    function previousResult() {
      const results = session.resultsFor(current());
      const result = results.find(item => item.state === "confirmed") ?? results.at(-1);
      const draft = session.draft(current());
      return result && (draft.pass === result.occurrenceId || !draft.pass && !draft.quantity) ? result : null;
    }
    void refresh(() => {
      const result = previousResult();
      const draft = session.draft(current());
      updateStatus("");
      if (result) resultPage(result);
      else if (draft.review) {
        const updated = session.prepare(context);
        if (updated.errors) editForm(updated.errors);
        else reviewPage(updated, updated.signature === draft.review.signature ? "" : "El pase ha cambiado. Revisa los datos.");
      }
      else editForm({}, false);
    }, () => {
      const result = previousResult();
      if (result) resultPage(result, true);
      else recovery("No se pudieron cargar las condiciones ficticias. La selección se conserva. Conéctate para comprobar la simulación.", visitCurrent);
    });
  }

  function visit(entry) {
    if (entry.id === route?.id) return;
    abandonConfirmation();
    pending = null;
    route = entry;
    context = null;
    if (entry.route !== "reserva") return;
    back.href = entry.eventId ? detailFragment(entry.eventId) : "#descubrir";
    back.textContent = entry.eventId ? "Volver al evento" : "Volver a Descubrir";
    if (!supportsReservation(entry.mode, entry.eventId)) {
      updateStatus("");
      show("Reserva simulada", element("p", "notice", "La simulación solo está disponible en determinadas fichas de demostración."));
      return;
    }
    show("Reserva simulada", element("p", "", "Cargando los pases y las condiciones ficticias…"));
    updateStatus("");
    visitCurrent();
  }
  return { visit };
}
