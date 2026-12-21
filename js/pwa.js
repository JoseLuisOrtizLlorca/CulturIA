const scope = new URL("../", import.meta.url);
const worker = new URL("service-worker.js", scope);
const prepare = document.getElementById("pwa-prepare");
const install = document.getElementById("pwa-install");
const status = document.getElementById("pwa-state");
const installation = document.getElementById("pwa-install-state");
const readyNotice = document.getElementById("pwa-demo-ready");
const updateNotice = document.getElementById("pwa-update");
let registration, prompt, busy = false;
let revision = 0;

function showUpdate(message = "") {
  updateNotice.hidden = !message;
  if (updateNotice.textContent !== message) updateNotice.textContent = message;
  if (message) readyNotice.dataset.ready = "false";
}

function say(message) {
  if (status.textContent !== message) status.textContent = message;
}

function standalone() {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone === true) {
    installation.textContent = "CulturIA se está usando como aplicación.";
    install.hidden = true;
    return true;
  }
  return false;
}

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  prompt = event;
  if (!standalone()) {
    install.hidden = false;
    installation.textContent = "Instalación disponible. Puedes abrir CulturIA como aplicación o seguir usando la web.";
  }
  install.removeAttribute("aria-disabled");
});
window.addEventListener("appinstalled", () => {
  prompt = null;
  const restoreFocus = document.activeElement === install;
  if (!standalone()) installation.textContent = "CulturIA se ha instalado. Puedes abrirla desde las aplicaciones de tu navegador.";
  install.hidden = true;
  if (restoreFocus) installation.focus();
});
install.addEventListener("click", async () => {
  if (!prompt) return;
  const request = prompt;
  prompt = null;
  install.setAttribute("aria-disabled", "true");
  try {
    await request.prompt();
    const { outcome } = await request.userChoice;
    if (outcome === "dismissed") installation.textContent = "Instalación cancelada. Puedes seguir usando CulturIA desde el navegador.";
  } catch { installation.textContent = "Ahora no se pudo abrir la instalación. Puedes seguir usando CulturIA desde el navegador."; }
});
standalone();

function ask(target, type) {
  if (!target) return Promise.resolve(null);
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = result => { clearTimeout(timer); channel.port1.close(); resolve(result); };
    const timer = setTimeout(() => finish(null), 12000);
    channel.port1.onmessage = event => finish(event.data);
    try { target.postMessage({ type }, [channel.port2]); } catch { finish(null); }
  });
}

async function announce(type = "status") {
  const ticket = ++revision;
  const controller = navigator.serviceWorker.controller;
  const target = controller?.scriptURL === worker.href ? controller : registration?.active;
  const ready = (await ask(target, type))?.ready === true;
  if (ticket !== revision) return;
  const controlled = ready && controller === target;
  readyNotice.dataset.ready = String(controlled);
  prepare.textContent = ready ? "Comprobar actualizaciones" : "Preparar demostración";
  const waiting = registration?.waiting;
  if (waiting) {
    const next = await ask(waiting, "status");
    if (ticket !== revision || waiting !== registration.waiting) return;
    const message = next?.ready
      ? "Actualización preparada. Termina tus borradores y cierra todas las pestañas de CulturIA y la aplicación instalada. Vuelve a abrirla después. Recargar no basta. Los borradores en memoria se pierden al cerrar."
      : "No se pudo verificar la actualización. Vuelve a comprobarla con conexión desde Ajustes.";
    showUpdate(message);
    say(message);
    return;
  }
  showUpdate();
  if (ready) {
    say(controlled ? "Demostración disponible sin conexión."
      : "Demostración preparada. Vuelve a abrir CulturIA cuando termines para usar los recursos sin conexión.");
    return;
  }
  say("Aún no se ha preparado el acceso sin conexión. Puedes seguir usando CulturIA en línea y reintentar.");
}

function watch(candidate) {
  const states = () => {
    if (candidate.state === "installed" || candidate.state === "activated") void announce();
    if (candidate.state === "redundant") {
      if (registration?.active && !registration.waiting) {
        ++revision;
        say("No se pudo preparar la versión nueva. Se conserva la versión actual. Puedes reintentar.");
      }
      else void announce();
    }
  };
  candidate.addEventListener("statechange", states);
  states();
}

function observe(current) {
  if (registration === current) return;
  registration = current;
  if (current.installing) watch(current.installing);
  current.addEventListener("updatefound", () => {
    if (current.installing) watch(current.installing);
  });
}

// Solo para instalaciones ya preparadas. Nunca recargar ni tomar el control de una sesión activa.
async function checkUpdate() {
  if (!registration?.active || registration.installing || busy) return;
  if (registration.waiting) return announce();
  try {
    await registration.update();
  } catch {
    // Si el servidor no responde, la versión local sigue siendo utilizable.
  }
  if (!registration.installing) await announce();
}

if (navigator.serviceWorker && window.isSecureContext) {
  prepare.hidden = false;
  navigator.serviceWorker.getRegistration(scope).then(current => {
    if (current?.scope !== scope.href) return;
    observe(current);
    if (!current.installing) {
      void announce();
      if (navigator.onLine && !current.waiting) void checkUpdate();
    }
  }).catch(() => {});
  window.addEventListener("online", checkUpdate);
  window.addEventListener("pageshow", event => {
    if (event.persisted) void checkUpdate();
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => { void announce(); });
  document.getElementById("ajustes-dialogo").addEventListener("toggle", event => {
    if (event.currentTarget.open && registration?.active && !busy) void announce();
  });
  prepare.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    prepare.setAttribute("aria-disabled", "true");
    say("Preparando la demostración para usarla sin conexión…");
    try {
      if (!registration?.active) {
        observe(await navigator.serviceWorker.register(worker, { type: "module", updateViaCache: "none", scope: scope.pathname }));
      } else {
        await registration.update();
        if (!registration.installing) await announce("repair");
      }
    } catch {
      await announce();
      if (registration?.active && !registration.waiting) {
        say("No se pudo comprobar la actualización. Comprueba la conexión y vuelve a intentarlo.");
      }
    }
    finally { busy = false; prepare.removeAttribute("aria-disabled"); }
  });
} else {
  say("Puedes usar la web. Para preparar la demostración sin conexión necesitas un navegador compatible y HTTPS o localhost.");
}
