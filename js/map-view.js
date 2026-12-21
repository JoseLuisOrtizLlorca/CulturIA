import { element, eventDates } from "./components.js";
import { groupVenues, initialMap, sevillaBounds } from "./map-data.js";
import { detailFragment } from "./router.js";

const tileUrl = "https://tms-ign-base.idee.es/1.0.0/IGNBaseSimplificado/{z}/{x}/{-y}.png";
const base = new URL("../vendor/leaflet-1.9.4/", import.meta.url);
let loadingLibrary;

function library() {
  if (loadingLibrary) return loadingLibrary;
  const css = element("link");
  css.rel = "stylesheet";
  css.href = new URL("leaflet.css", base);
  const script = element("script");
  script.src = new URL("leaflet.js", base);
  const load = (node) => new Promise((resolve, reject) => {
    node.addEventListener("load", resolve, { once: true });
    node.addEventListener("error", reject, { once: true });
    document.head.append(node);
  });
  const loaded = Promise.all([load(css), load(script)]);
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Tiempo de carga excedido")), 6000);
  });
  loadingLibrary = Promise.race([loaded, deadline]).then(() => {
    if (window.L?.version !== "1.9.4") throw new Error("Leaflet no disponible");
    return window.L;
  }).catch((error) => {
    css.remove();
    script.remove();
    loadingLibrary = undefined;
    throw error;
  }).finally(() => clearTimeout(timer));
  return loadingLibrary;
}

function hasCartography(tile) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(tile, 0, 0, 256, 256);
    return context.getImageData(0, 0, 256, 256).data.some((alpha, index) => index % 4 === 3 && alpha !== 0);
  } catch {
    return false;
  }
}

export function createMapView({ focus, remember }) {
  const byId = (id) => document.getElementById(id);
  const section = byId("vista-mapa");
  const mapNode = byId("mapa-lienzo");
  const controls = byId("mapa-controles");
  const status = byId("mapa-estado");
  const retry = byId("mapa-reintentar");
  const venuesList = byId("mapa-recintos");
  const panel = byId("mapa-seleccion");
  const panelTitle = byId("mapa-titulo-recinto");
  const markers = new Map();
  const modeViews = new Map();
  let active;
  let leaflet;
  let layer;
  let map;
  let timer;
  let attempt = 0;
  let retryTileVersion = 0;
  let groups = new Map();
  let selection;
  let triggerId;
  let venueSignature;
  let panelSignature;

  function setStatus(message, kind, retryable = false) {
    status.dataset.state = kind;
    if (status.textContent !== message) status.textContent = message;
    if (retry.hidden === retryable) {
      if (!retryable && document.activeElement === retry) focus(byId("titulo-mapa"));
      retry.hidden = !retryable;
    }
  }

  function store() {
    if (!active) return;
    const center = map?.getCenter();
    const camera = center ? { lat: center.lat, lon: center.lng, zoom: map.getZoom() } : active.map?.camera;
    const context = { selection, triggerId, camera };
    active.map = context;
    modeViews.set(active.mode, context);
    remember(active);
    if (map) {
      for (const [id, limit] of [["mapa-acercar", 16], ["mapa-alejar", 12]]) {
        const button = byId(id);
        if (map.getZoom() === limit) button.setAttribute("aria-disabled", "true");
        else button.removeAttribute("aria-disabled");
      }
    }
  }

  function renderSelection() {
    const venue = groups.get(selection);
    for (const [id, marker] of markers) {
      const node = marker.getElement();
      node?.classList.toggle("map-pin-selected", id === selection);
      node?.setAttribute("aria-pressed", String(id === selection));
    }
    for (const button of venuesList.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.venue === selection));
    }
    panel.hidden = !venue;
    if (!venue) {
      panelSignature = undefined;
      return;
    }
    const signature = venue.id + ":" + venue.events.map(event => event.id).join(",");
    if (signature === panelSignature) return;
    panelSignature = signature;
    panelTitle.textContent = venue.venue;
    byId("mapa-direccion").textContent = venue.address + " · Referencia orientativa de recinto";
    const items = venue.events.map((event) => {
      const item = element("li");
      const link = element("a", "action action-secondary", event.title);
      link.id = "ver-mapa-" + event.id;
      link.href = detailFragment(event.id);
      item.append(element("p", "", eventDates(event)), link);
      return item;
    });
    byId("mapa-eventos-recinto").replaceChildren(...items);
  }

  function choose(id, trigger) {
    selection = id;
    triggerId = trigger.id;
    renderSelection();
    store();
    focus(panelTitle);
  }

  function closePanel() {
    const returnTo = byId(triggerId) ?? byId("titulo-mapa");
    selection = undefined;
    renderSelection();
    store();
    focus(returnTo);
  }

  function renderVenues() {
    const signature = JSON.stringify([...groups.values()].map(({ id, events }) => [id, events.map(event => event.id)]));
    if (signature === venueSignature) return;
    venueSignature = signature;
    const previous = document.activeElement.id;
    venuesList.replaceChildren(...[...groups.values()].map(({ id, venue, events }) => {
      const li = element("li");
      const button = element("button", "action action-secondary", venue + " · " + events.length);
      button.id = "recinto-" + id;
      button.dataset.venue = id;
      button.type = "button";
      button.addEventListener("click", () => choose(id, button));
      li.append(button);
      return li;
    }));
    if (selection && !groups.has(selection)) {
      selection = undefined;
      triggerId = undefined;
      store();
    }
    if (map) updateMarkers();
    renderSelection();
    if (previous?.startsWith("recinto-") || previous?.startsWith("ver-mapa-") || previous?.startsWith("marcador-")) {
      focus(byId(previous) ?? (panel.hidden ? byId("titulo-mapa") : panelTitle));
    }
  }

  function updateMarkers() {
    for (const [id, marker] of markers) {
      if (!groups.has(id)) { marker.remove(); markers.delete(id); }
    }
    for (const [index, group] of [...groups.values()].entries()) {
      let marker = markers.get(group.id);
      if (!marker) {
        marker = leaflet.marker([group.lat, group.lon], {
          icon: leaflet.divIcon({ className: "map-pin", iconSize: [44, 44], iconAnchor: [22, 22] }),
          keyboard: false,
        }).addTo(map);
        markers.set(group.id, marker);
        const node = marker.getElement();
        node.id = "marcador-" + group.id;
        node.setAttribute("role", "button");
        marker.on("click", () => choose(group.id, node));
        node.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            choose(group.id, node);
          }
          if (["ArrowRight", "ArrowLeft"].includes(event.key)) {
            event.preventDefault();
            const sorted = [...groups.keys()];
            const offset = event.key === "ArrowRight" ? 1 : -1;
            const next = sorted[(sorted.indexOf(group.id) + offset + sorted.length) % sorted.length];
            markers.get(next)?.getElement()?.focus();
          }
        });
      }
      const node = marker.getElement();
      node.tabIndex = index === 0 || group.id === selection ? 0 : -1;
      node.textContent = String(group.events.length);
      node.setAttribute("aria-label", group.venue + " · " + group.events.length + (group.events.length === 1 ? " evento" : " eventos"));
    }
  }

  function addTiles(reload = false) {
    if (layer) { layer.off(); layer.remove(); }
    clearTimeout(timer);
    const tiles = new Map();
    const address = reload ? tileUrl + "?reintento=" + ++retryTileVersion : tileUrl;
    layer = leaflet.tileLayer(address, { minZoom: 12, maxZoom: 16, noWrap: true, bounds: sevillaBounds,
      crossOrigin: "anonymous", referrerPolicy: "no-referrer", keepBuffer: 0 });
    function update() {
      const pixels = map.getPixelBounds();
      const zoom = map.getZoom();
      const values = [...tiles.values()].filter(({ coords }) => coords.z === zoom
        && (coords.x + 1) * 256 > pixels.min.x && coords.x * 256 < pixels.max.x
        && (coords.y + 1) * 256 > pixels.min.y && coords.y * 256 < pixels.max.y).map(tile => tile.state);
      const ok = values.filter(value => value === "map").length;
      const errors = values.filter(value => value === "error").length;
      const blank = values.filter(value => value === "blank").length;
      if (!ok) {
        setStatus(blank && !errors ? "Cartografía transparente en esta vista. Consulta la lista o cambia el zoom."
          : "No se ha podido cargar la cartografía. La lista sigue disponible.", blank && !errors ? "blank" : "error", true);
      } else if (values.length > ok) {
        setStatus("Parte de la cartografía no está disponible. Puedes consultar la lista.", "partial", true);
      } else setStatus("Cartografía disponible. Los puntos indican la ubicación aproximada de cada recinto.", "ready");
    }
    layer.on("loading", () => {
      clearTimeout(timer);
      setStatus("Cargando teselas del IGN…", "tiles", !retry.hidden);
      timer = setTimeout(update, 5000);
    });
    layer.on("tileloadstart", ({ tile, coords }) => tiles.set(tile, { coords, state: "pending" }));
    layer.on("tileload", ({ tile, coords }) => tiles.set(tile, { coords, state: hasCartography(tile) ? "map" : "blank" }));
    layer.on("tileerror", ({ tile, coords }) => tiles.set(tile, { coords, state: "error" }));
    layer.on("tileunload", ({ tile }) => tiles.delete(tile));
    layer.on("load", () => { clearTimeout(timer); update(); });
    layer.addTo(map);
  }

  let consent = false;
  const notice = byId("aviso-ign");
  byId("cargar-ign").onclick = () => {
    if (!active || !groups.size || !navigator.onLine) return;
    consent = true;
    notice.hidden = true;
    byId("titulo-mapa").focus();
    void mount();
  };
  async function mount() {
    if (!consent) return;
    if (map) return;
    const request = ++attempt;
    setStatus("Cargando la biblioteca del mapa…", "library");
    try {
      leaflet = await library();
      if (request !== attempt || !active || !groups.size || map) return;
      const camera = active.map?.camera ?? initialMap;
      mapNode.hidden = controls.hidden = false;
      map = leaflet.map(mapNode, {
        minZoom: 12, maxZoom: 16, maxBounds: sevillaBounds, maxBoundsViscosity: 1,
        zoomControl: false, attributionControl: false, scrollWheelZoom: false,
        dragging: !matchMedia("(pointer: coarse)").matches,
        touchZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false,
        zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false,
      }).setView([camera.lat, camera.lon], camera.zoom, { animate: false });
      map.on("moveend", store);
      updateMarkers();
      renderSelection();
      store();
      addTiles();
    } catch {
      if (request === attempt) {
        unmount();
        setStatus("No se ha podido abrir el mapa. Puedes consultar todos los eventos en la lista.", "library-error", true);
      }
    }
  }

  function unmount() {
    attempt++;
    clearTimeout(timer);
    layer?.off();
    map?.remove();
    map = layer = null;
    markers.clear();
    mapNode.hidden = controls.hidden = true;
  }

  function render(entry, events, phase) {
    section.hidden = entry.route !== "mapa";
    if (section.hidden) {
      if (active) unmount();
      active = undefined;
      return;
    }
    if (active?.id !== entry.id) {
      active = entry;
      entry.map ??= modeViews.get(entry.mode);
      selection = entry.map?.selection;
      triggerId = entry.map?.triggerId;
      venueSignature = undefined;
    }
    groups = groupVenues(events);
    const pinned = [...groups.values()].reduce((sum, venue) => sum + venue.events.length, 0);
    const missing = events.length - pinned;
    byId("mapa-resumen").textContent = groups.size
      ? [groups.size + (groups.size === 1 ? " recinto" : " recintos"),
        "Eventos localizados: " + pinned + " de " + events.length,
        "Sin punto verificado: " + missing].join(" · ") : "";
    const oldSelection = selection;
    renderVenues();
    notice.hidden = consent || !groups.size || !navigator.onLine;
    if (navigator.onLine === false) {
      unmount();
      setStatus("El mapa requiere conexión. Puedes consultar el listado.", "offline");
      return;
    }
    if (!groups.size) {
      unmount();
      setStatus(phase === "ready" ? (events.length ? "No hay ubicaciones con un punto verificado. Todos los eventos siguen en la lista."
        : "No hay resultados para mostrar en el mapa.") : "El mapa espera los resultados del catálogo.", "no-points");
      return;
    }
    if (!consent) {
      setStatus("Puedes consultar los recintos sin cargar la cartografía.", "waiting");
      return;
    }
    if (oldSelection && !selection) {
      setStatus("El recinto seleccionado ya no está en los resultados. Consulta los recintos o la lista.", "selection-lost");
    }
    if (!map && status.dataset.state !== "library-error") void mount();
  }

  retry.addEventListener("click", () => {
    if (map && ["partial", "blank", "error"].includes(status.dataset.state)) addTiles(true);
    else if (!map && groups.size && status.dataset.state === "library-error") void mount();
  });
  byId("mapa-cerrar-seleccion").addEventListener("click", closePanel);
  section.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      closePanel();
    }
  });
  for (const [id, delta] of [["mapa-acercar", 1], ["mapa-alejar", -1]]) {
    byId(id).addEventListener("click", () => map?.setZoom(map.getZoom() + delta, { animate: false }));
  }
  for (const [id, vector] of [["norte", [0, -96]], ["sur", [0, 96]], ["oeste", [-96, 0]], ["este", [96, 0]]]) {
    byId("mapa-" + id).addEventListener("click", () => map?.panBy(vector, { animate: false }));
  }
  return { render };
}
