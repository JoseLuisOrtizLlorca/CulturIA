// Generación del inventario: 3c5cba86fdb32fe2cfc517c2de9a531ab1b41ad781213da331c6c814f3d97fab
import { validateCatalog } from "./js/catalog.js";
import { generation, essentials } from "./pwa-inventory.js";

const scope = new URL(self.registration.scope);
const owner = `culturia-shell:${encodeURIComponent(scope.href)}:`;
const version = owner + generation;
const shell = new URL("index.html", scope).href;
const demo = new URL("data/events-demo-v1.1.json", scope).href;
const onlineOnly = new Set(["data/events-real.json", "data/reservation-demo.json", "data/planner-scenario.json"]
  .map(path => new URL(path, scope).href));
const resources = new Map(essentials.map(entry => [new URL(entry.path, scope).href, entry]));
let repairInProgress;

async function matches(response, entry, url) {
  if (!response?.ok || response.type !== "basic" || response.url !== url) return false;
  const type = response.headers.get("content-type")?.split(";")[0].trim();
  if (!entry.types.includes(type)) return false;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== entry.bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") !== entry.sha256) return false;
  if (url === demo) validateCatalog(JSON.parse(new TextDecoder().decode(bytes)));
  return true;
}

async function check(cache) {
  for (const [url, entry] of resources) {
    if (!await matches(await cache.match(url), entry, url)) return false;
  }
  return true;
}

async function prepare(cache) {
  for (const [url, entry] of resources) {
    if (await matches(await cache.match(url), entry, url)) continue;
    const response = await fetch(url, { cache: "no-store", mode: "same-origin", redirect: "error" });
    if (!await matches(response.clone(), entry, url)) throw new Error(`Recurso esencial incompatible: ${entry.path}`);
    await cache.put(url, response);
  }
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(version);
      await prepare(cache);
      if (!await check(cache)) throw new Error("Inventario incompleto");
    }
    catch (error) {
      await caches.delete(version);
      throw error;
    }
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(owner) && name !== version) await caches.delete(name);
    }
  })());
});

function repair(cache) {
  repairInProgress ??= prepare(cache).finally(() => { repairInProgress = null; });
  return repairInProgress;
}

self.addEventListener("message", event => {
  const reply = event.ports[0];
  if (!reply || !["status", "repair"].includes(event.data?.type)) return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(version);
      if (event.data.type === "repair") await repair(cache);
      reply.postMessage({ generation, ready: await check(cache) });
    } catch { reply.postMessage({ generation, ready: false }); }
  })());
});

function unavailable(navigation) {
  if (!navigation) return new Response("Recurso de CulturIA pendiente de recuperar.", { status: 503 });
  return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CulturIA · Acceso sin conexión</title>
<main><h1>Demostración sin conexión no disponible</h1><p>Faltan recursos de esta versión. Vuelve a conectarte y recarga para comprobarlos. Si hay una versión nueva, termina y cierra las demás páginas de CulturIA antes de volver a abrirla.</p><a href="${scope.pathname}">Volver a abrir CulturIA</a></main></html>`,
  { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (onlineOnly.has(request.url)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }
  const destination = new URL(request.url);
  destination.hash = "";
  // Una consulta en la URL de inicio no debe combinar HTML de red con módulos antiguos.
  if (request.mode === "navigate") destination.search = "";
  const navigation = request.mode === "navigate" && (destination.href === scope.href || destination.href === shell);
  const url = navigation ? shell : request.url;
  if (!resources.has(url)) return;
  event.respondWith((async () => {
    try {
      const cache = await caches.open(version);
      if (navigation && !await check(cache)) await repair(cache);
      return await cache.match(url) ?? unavailable(navigation);
    } catch { return unavailable(navigation); }
  })());
});
