import { contextFor, newEntry, rememberContext, state } from "./state.js";
import { eventMode } from "./catalog-modes.js";
import { validDate } from "./filters.js";

export const routes = new Map([
  ["descubrir", { title: "Descubrir", section: "descubrir" }],
  ["mapa", { title: "Mapa de eventos", section: "descubrir" }],
  ["filtros", { title: "Filtros", section: "descubrir" }],
  ["planificar", { title: "Planificar actividades", section: "planificar" }],
  ["contexto", { title: "Buscar según mi disponibilidad", section: "descubrir" }],
  ["detalle", { title: "Detalle del evento", section: "descubrir" }],
  ["reserva", { title: "Reserva simulada", section: "descubrir" }],
  ["mi-espacio", { title: "Mi espacio", section: "mi-espacio" }],
  ["agenda", { title: "Agenda", section: "mi-espacio" }],
  ["preferencias", { title: "Preferencias culturales", section: "mi-espacio" }],
]);

const resultView = (route) => route === "descubrir" || route === "mapa";

function discoveryContext(mode) {
  const { query, applied, draft } = state.discovery[mode];
  return { query, applied: { ...applied }, draft: { ...draft } };
}

function restoreDiscovery(entry) {
  const value = entry.discovery;
  if (!value || typeof value.query !== "string") return;
  for (const filters of [value.applied, value.draft]) {
    if (!filters || typeof filters.category !== "string" || typeof filters.zone !== "string"
      || !["any", "today", "weekend", "custom", "range"].includes(filters.dateMode)
      || (filters.dateEnd && !validDate(filters.dateEnd))
      || (filters.date !== "" && !validDate(filters.date))) return;
  }
  state.discovery[entry.mode] = value;
}

const isChild = (route) => ["filtros", "detalle", "planificar", "contexto", "reserva"].includes(route);

export const routeFragment = (route, mode) => mode === "real" ? route + "/real" : route;

function validOrigin(origin, route) {
  if (!origin || typeof origin.id !== "string" || !/^[\da-f-]{36}$/i.test(origin.id)) return null;
  if (["filtros", "planificar", "contexto"].includes(route) && ["descubrir", "mapa"].includes(origin.route)) return origin;
  if (route === "planificar" && origin.route === "contexto") return origin;
  if (route === "detalle" && ["descubrir", "mapa", "filtros", "mi-espacio", "agenda", "planificar", "contexto"].includes(origin.route)) return origin;
  if (route === "reserva" && origin.route === "detalle" && eventMode(origin.eventId) === origin.mode) return origin;
  return null;
}

export function detailFragment(id) {
  return `#detalle/${encodeURIComponent(id)}`;
}

export function reservationFragment(id) {
  return `#reserva/${encodeURIComponent(id)}`;
}

export function parseFragment(fragment) {
  const view = fragment.split("/",1)[0];
  if (view === "detalle" || view === "reserva") {
    let eventId = null;
    try {
      const decoded = decodeURIComponent(fragment.slice(view.length + 1));
      if (eventMode(decoded)) eventId = decoded;
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
    }
    return { route: view, fragment, eventId, mode: eventMode(eventId) ?? "demo" };
  }
  const route = fragment.replace(/\/real$/, "");
  if (route !== "detalle" && routes.has(route)) {
    return { route, fragment, mode: fragment.endsWith("/real") ? "real" : "demo" };
  }
  return null;
}

export function startRouter(render, moveFocus) {
  function show(entry, { initial = false, restore = false } = {}) {
    state.entry = entry;
    render(entry);
    if (!initial) moveFocus(restore ? contextFor(entry) : null);
  }

  function readLocation(initial) {
    const fragment = location.hash.slice(1);
    const stored = history.state?.culturia;
    // Los enlaces antiguos al contenido aterrizan en la portada sin crear otra entrada.
    const destination = parseFragment(fragment);
    const recovered = !!fragment && fragment !== "contenido" && !destination;
    const replaceFragment = recovered || fragment === "contenido";
    const target = destination ?? { route: "descubrir", mode: "demo", fragment: replaceFragment ? "descubrir" : "" };
    const sameEntry = stored?.route === target.route && stored.mode === target.mode && stored.fragment === target.fragment && !replaceFragment
      && (target.route !== "reserva" || stored.eventId === target.eventId);
    const entry = sameEntry ? { ...stored, origin: validOrigin(stored.origin, target.route) } : newEntry(target, { recovered });
    if (!sameEntry || entry.origin !== stored.origin) {
      history.replaceState({ culturia: entry }, "", replaceFragment ? "#descubrir" : location.href);
    }
    if (state.entry?.id === entry.id) return;
    state.returning = false;
    if (initial) restoreDiscovery(entry);
    show(entry, { initial: initial && !recovered && target.route === "descubrir", restore: !recovered });
  }

  function navigate(target, trigger, returnLink) {
    const entry = state.entry;
    if (target.route === entry.route && target.eventId === entry.eventId && target.mode === entry.mode && !entry.recovered) return;
    if (state.returning) return;
    captureContext(trigger);
    if (resultView(entry.route)) entry.discovery = discoveryContext(entry.mode);
    history.replaceState({ culturia: { ...entry, context: contextFor(entry) } }, "");

    if (returnLink && entry.origin && entry.origin.route === target.route && entry.origin.mode === target.mode
      && (entry.route !== "reserva" || entry.origin.eventId === target.eventId) && history.length > 1) {
      state.returning = true;
      history.back();
      return;
    }

    const fromListing = ["descubrir", "mapa"].includes(entry.route) || (target.route === "detalle"
      && ["filtros", "mi-espacio", "agenda", "planificar", "contexto"].includes(entry.route))
      || (target.route === "planificar" && entry.route === "contexto");
    const fromDetail = target.route === "reserva" && entry.route === "detalle" && target.eventId && entry.eventId === target.eventId;
    const origin = fromDetail ? { id: entry.id, route: entry.route, mode: entry.mode, eventId: entry.eventId }
      : fromListing && target.route !== "reserva" && isChild(target.route) ? { id: entry.id, route: entry.route, mode: entry.mode } : null;
    const next = newEntry(target, { origin });
    if (entry.route === "mapa" && isChild(target.route)) next.discovery = discoveryContext(target.mode);
    if (trigger.closest(".catalog-selector")) next.context = { focusId: trigger.id, scrollY: window.scrollY };
    if (target.route === entry.route && entry.recovered) {
      history.replaceState({ culturia: next }, "", `#${target.fragment}`);
    } else {
      history.pushState({ culturia: next }, "", `#${target.fragment}`);
    }
    show(next, { restore: !!next.context });
  }

  history.scrollRestoration = "manual";
  readLocation(true);
  window.addEventListener("popstate", () => readLocation(false));
  window.addEventListener("hashchange", () => readLocation(false));

  function captureContext(element = document.activeElement) {
    const card = element.closest(".saved-grid [data-event-id]");
    const listIndex = card ? [...card.parentElement.children].indexOf(card) : undefined;
    rememberContext(element.id, window.scrollY, listIndex, card?.parentElement.dataset.mode);
  }
  document.addEventListener("focusin", () => captureContext());
  window.addEventListener("scroll", () => captureContext(), { passive: true });

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href^='#']");
    if (!link || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    const fragment = link.hash.slice(1);
    const destination = parseFragment(fragment);
    if (fragment === "contenido") {
      event.preventDefault();
      const main = document.querySelector("main");
      main.focus({ preventScroll: true });
      main.scrollIntoView({ block: "start" });
    } else if (destination) {
      event.preventDefault();
      navigate(destination, link, link.hasAttribute("data-back"));
    }
  });

  return {
    openSpace(trigger) {
      navigate(parseFragment(routeFragment("mi-espacio", state.mode)), trigger, false);
    },
    leaveFilters(trigger) {
      const parent = state.entry.origin?.route === "mapa" ? "mapa" : "descubrir";
      navigate(parseFragment(routeFragment(parent, state.mode)), trigger, true);
    },
  };
}
