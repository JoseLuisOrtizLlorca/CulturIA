import { eventCount } from "./format.js";
import { eventMode, modeLabels } from "./catalog-modes.js";
import { eventCard, savedControl, unresolvedSavedCard } from "./components.js";
import { createSavedEvents, positionOf } from "./saved-events.js";

const byId = (id) => document.getElementById(id);
const readUnknown = (phase) => phase === "read" || phase === "invalid";

function warningFor({ phase, pending }) {
  const notices = {
    invalid: "El formato de los guardados no es válido. Los datos anteriores se conservan. Se muestra una lista parcial de esta sesión.",
    read: "No se ha podido leer el almacenamiento. Se desconoce la lista anterior. Se muestra una lista parcial de esta sesión.",
    write: "No se han podido conservar los cambios en el navegador. La lista muestra los cambios de esta sesión.",
  };
  const consequences = {
    save: "Los nuevos guardados podrían perderse al recargar o cerrar.",
    remove: "Los eventos retirados podrían volver a aparecer.",
    restore: "Los eventos recuperados podrían desaparecer.",
  };
  if (!notices[phase]) return "";
  const actions = new Set(pending.map(({ action }) => action));
  return [notices[phase], ...[...actions].map((action) => consequences[action])].join(" ");
}

function confirmation(action, persisted) {
  if (action === "save") return persisted ? "Evento guardado en tu lista." : "Evento guardado solo durante esta sesión.";
  if (action === "remove") return persisted ? "Evento quitado de tu lista."
    : "El evento se ha quitado durante esta sesión, pero podría volver a aparecer al recargar.";
  return persisted ? "Evento recuperado en tu lista."
    : "El evento se ha recuperado durante esta sesión, pero el cambio no se ha podido guardar.";
}

export function createSavedView({ currentEntry, catalog, announce, focus, heading }) {
  const groups = Object.fromEntries(Object.keys(modeLabels).map((mode) => {
    const suffix = mode === "real" ? "-real" : "";
    return [mode, {
      store: createSavedEvents(undefined, mode),
      list: byId("guardados" + suffix),
      count: byId("recuento-guardados" + suffix),
      status: byId("estado-guardados" + suffix),
      retry: byId("reintentar-fichas" + suffix),
      exit: byId("salir-mi-espacio" + suffix),
      warning: byId("aviso-almacenamiento" + suffix),
      warningText: byId("texto-almacenamiento" + suffix),
      retryStorage: byId("reintentar-guardados" + suffix),
    }];
  }));
  const feedback = byId("mensaje-guardados");
  const undoButton = byId("deshacer");
  const tools = document.querySelector(".detail-tools");
  const detailActions = byId("acciones-detalle");
  const detailMessage = byId("mensaje-detalle");
  let undo;
  let message = "";
  let messageAnchor;
  let messageTone = "";

  function refreshControls(snapshots) {
    for (const button of document.querySelectorAll("[data-saved-id]")) {
      const { savedId, eventTitle, savedScope } = button.dataset;
      const snapshot = snapshots[eventMode(savedId)];
      const included = snapshot.ids.includes(savedId);
      const action = included ? "Quitar" : readUnknown(snapshot.phase) ? "Guardar en esta sesión"
        : savedScope === "detalle" ? "Guardar evento" : "Guardar";
      if (button.textContent !== action) button.textContent = action;
      button.setAttribute("aria-label", `${action} ${eventTitle}`);
      const indicator = button.previousElementSibling;
      const label = included && snapshot.pending.some(({ id }) => id === savedId) ? "Guardado solo durante esta sesión" : "Guardado";
      if (indicator.textContent !== label) indicator.textContent = label;
      indicator.hidden = !included;
    }
  }

  function focusAt(index = 0, preferLink = false, mode = "demo") {
    const { list } = groups[mode];
    const card = list.children[Math.max(0, Math.min(index, list.children.length - 1))];
    return (preferLink && card?.querySelector("a[href]")) || card?.querySelector("button") || byId("titulo-mi-espacio");
  }

  function renderList(mode, snapshot) {
    const { phase, data } = catalog(mode);
    const group = groups[mode];
    const { list, retry, count, status, exit } = group;
    const unknown = readUnknown(snapshot.phase);
    const total = snapshot.ids.length;
    count.textContent = unknown ? "Total de guardados sin confirmar"
      : !total && snapshot.phase === "ready" ? "Aún no tienes eventos guardados" : `${eventCount(total, true)}${snapshot.phase === "write" ? " en esta sesión" : ""}`;
    status.textContent = unknown ? "Lista parcial de guardados disponibles en esta sesión."
      : total === 0 ? "Guarda un evento desde Descubrir para encontrarlo aquí." : "";
    if (total && phase === "loading") status.textContent += " Cargando fichas del catálogo.";
    if (total && phase === "error") status.textContent += " No hemos podido cargar las fichas del catálogo.";
    status.hidden = !status.textContent && !total;
    list.toggleAttribute("data-cargando-varios", mode === "demo" && total > 2 && ["idle", "loading"].includes(phase));

    const retrying = phase === "loading" && !retry.hidden;
    retry.hidden = !total || (phase !== "error" && !retrying);
    if (retrying) retry.setAttribute("aria-disabled", "true");
    else retry.removeAttribute("aria-disabled");
    exit.hidden = total > 0;
    const sameList = group.ids?.length === total && group.ids.every((id, index) => id === snapshot.ids[index]);
    if (sameList && group.phase === phase && group.data === data) return;

    const oldFocus = document.activeElement;
    const oldCard = list.contains(oldFocus) && oldFocus.closest("[data-event-id]");
    const cardIndex = oldCard ? [...list.children].indexOf(oldCard) : null;
    Object.assign(group, { ids: snapshot.ids, phase, data });
    list.replaceChildren(...snapshot.ids.map((id, index) => {
      const event = data?.eventsById.get(id);
      return phase === "ready" && event ? eventCard(event, data, "mi-espacio") : unresolvedSavedCard(id, phase, index);
    }));
    if (oldCard && oldFocus.id) {
      focus(byId(oldFocus.id) ?? focusAt(cardIndex, oldFocus.id.startsWith("ver-"), mode));
    }
  }

  function placeFeedback() {
    const entry = currentEntry();
    if (!entry) return;
    const view = ["filtros", "mapa", "planificar", "contexto"].includes(entry.route) ? "descubrir"
      : ["agenda", "preferencias"].includes(entry.route) ? "mi-espacio" : entry.route;
    const anchor = (view === "descubrir" && messageAnchor && byId(messageAnchor)?.closest("article"))
      || byId(`mensaje-${view}`);
    if (feedback.parentElement !== anchor) anchor.append(feedback);
    feedback.hidden = !message;
    byId("texto-guardados").textContent = message;
    feedback.dataset.tone = messageTone;
    undoButton.hidden = !undo;
  }

  function refresh() {
    const entry = currentEntry();
    const snapshots = {};
    for (const [mode, group] of Object.entries(groups)) {
      const snapshot = group.store.snapshot();
      snapshots[mode] = snapshot;
      const text = warningFor(snapshot);
      group.warning.hidden = !text || entry?.mode !== mode;
      group.warningText.textContent = text;
      renderList(mode, snapshot);
    }
    refreshControls(snapshots);
    placeFeedback();
  }

  function onRoute(entry, previous) {
    if (entry.id !== previous?.id) {
      undo = undefined;
      message = "";
      messageAnchor = undefined;
    }
    refresh();
  }

  function perform(button) {
    const { savedId: id } = button.dataset;
    const mode = eventMode(id);
    const { store } = groups[mode];
    const before = store.snapshot();
    const remove = before.ids.includes(id);
    const position = remove ? positionOf(before.ids, id) : undefined;
    const after = remove ? store.remove(id) : store.save(id);
    if (remove) undo = { id, position, mode, scope: currentEntry().route };
    const action = remove ? "remove" : "save";
    message = confirmation(action, after.phase === "ready");
    messageTone = after.phase === "ready" ? "success" : "warning";
    messageAnchor = button.id;
    refresh();
    if (remove && currentEntry().route === "mi-espacio") {
      const replacement = focusAt(position.index, false, mode);
      if (document.activeElement !== replacement) focus(replacement);
    }
    announce(message);
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-saved-id]");
    if (button) perform(button);
  });
  undoButton.addEventListener("click", () => {
    if (!undo) return;
    const { id, position, scope, mode } = undo;
    undo = undefined;
    const after = groups[mode].store.restore(id, position);
    message = confirmation("restore", after.phase === "ready");
    messageTone = after.phase === "ready" ? "success" : "warning";
    const control = `guardar-${["filtros", "mapa"].includes(scope) ? "descubrir" : scope}-${id}`;
    messageAnchor = control;
    refresh();
    focus(byId(control) ?? heading());
    announce(message);
  });
  for (const { retryStorage, store } of Object.values(groups)) {
    retryStorage.addEventListener("click", () => {
      const after = store.retry();
      message = after.phase === "ready" ? "Se han recuperado los guardados del navegador."
        : "Todavía no se han podido recuperar o guardar los cambios.";
      messageTone = after.phase === "ready" ? "success" : "warning";
      messageAnchor = undefined;
      refresh();
      if (after.phase === "ready") focus(heading());
      announce(message);
    });
  }

  return {
    refresh,
    onRoute,
    focusAt,
    needsCatalog: (mode) => !!groups[mode].store.snapshot().ids.length,
    beforeListingReplaced() {
      if (feedback.closest("#eventos")) byId("mensaje-descubrir").append(feedback);
    },
    displayDetail(event) {
      detailActions.hidden = !event;
      detailActions.replaceChildren(...(event ? [savedControl(event.id, event.title, "detalle")] : []));
      detailActions.append(detailMessage);
      if (event) document.querySelector(".detail-facts").after(tools);
      else byId("vista-detalle").append(tools);
    },
  };
}
