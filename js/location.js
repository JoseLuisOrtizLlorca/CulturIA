import { assessPosition } from "./distances.js";

const lifetime = 15 * 60 * 1000;
const errors = { 1: "denied", 2: "unavailable", 3: "timeout" };
const messages = {
  waiting: "Esperando al navegador. Puedes cancelar o elegir una zona.",
  active: "Ubicación activa. Ya puedes consultar distancias y ordenar por proximidad.",
  denied: "Permiso denegado o bloqueado. Revísalo en el navegador o elige una zona.",
  revoked: "El permiso de ubicación ha cambiado. Puedes volver a solicitarlo o elegir una zona.",
  unverified: "No se ha podido comprobar el permiso al volver. Vuelve a activar la ubicación o elige una zona.",
  timeout: "Se agotó el tiempo para obtener la ubicación. Puedes reintentar o elegir una zona.",
  unavailable: "El navegador no ha podido obtener tu ubicación. Puedes reintentar o elegir una zona.",
  incompatible: "La ubicación requiere un navegador compatible y una conexión segura. Puedes elegir una zona.",
  invalid: "El navegador ha devuelto una ubicación inválida. Puedes reintentar o elegir una zona.",
  imprecise: "La precisión supera los 500 m. Puedes reintentar o elegir una zona.",
  outside: "La ubicación está fuera del ámbito piloto de Sevilla. Puedes consultar los eventos por zona.",
  boundary: "La precisión no permite confirmar si estás dentro del ámbito piloto. Puedes reintentar o elegir una zona.",
  cancelled: "Solicitud cancelada. Puedes elegir una zona.",
  stopped: "Ubicación desactivada. Ya no se muestran distancias personales.",
  expired: "La ubicación ha caducado. Puedes volver a activarla o elegir una zona.",
};

export function createLocation(onChange) {
  let status = "idle";
  let point;
  let expires;
  let timer;
  let generation = 0;
  let stopWatching;
  let verifying;
  let permissionCheck = 0;
  let proximity = false;

  function report(next) {
    status = next;
    onChange(messages[next] ?? "");
  }

  function discard(next = "idle", notify = true) {
    generation++;
    point = expires = verifying = undefined;
    proximity = false;
    clearTimeout(timer);
    stopWatching?.();
    stopWatching = undefined;
    if (notify) report(next);
    else status = next;
  }

  async function checkPermission(request, onReturn) {
    const check = ++permissionCheck;
    let permission;
    try {
      permission = await navigator.permissions?.query({ name: "geolocation" });
    } catch {
      // Algunos navegadores pueden localizar sin ofrecer la API de permisos.
    }
    if (generation !== request || permissionCheck !== check) return;
    stopWatching?.();
    stopWatching = undefined;
    if (!permission || !["granted", "prompt", "denied"].includes(permission.state)) {
      if (onReturn) discard("unverified");
      return;
    }
    if (permission.state === "denied" || (onReturn && permission.state !== "granted")) {
      discard(status === "waiting" ? "denied" : "revoked");
      return;
    }
    const changed = () => {
      if (generation === request && permission.state !== "granted"
        && (status === "active" || permission.state === "denied")) {
        discard(status === "waiting" ? "denied" : "revoked");
      }
    };
    permission.addEventListener?.("change", changed);
    stopWatching = () => permission.removeEventListener?.("change", changed);
    if (onReturn && !permission.addEventListener) discard("unverified");
  }

  function start() {
    if (status === "waiting" || status === "active") return;
    if (!window.isSecureContext || typeof navigator.geolocation?.getCurrentPosition !== "function") {
      report("incompatible");
      return;
    }
    if (document.permissionsPolicy?.allowsFeature("geolocation") === false
      || document.featurePolicy?.allowsFeature("geolocation") === false) {
      report("denied");
      return;
    }
    const request = ++generation;
    report("waiting");
    try {
      navigator.geolocation.getCurrentPosition((position) => {
        if (generation !== request || status !== "waiting") return;
        const assessed = assessPosition(position?.coords);
        if (!assessed.point) {
          discard(assessed.status);
          return;
        }
        const { timestamp } = position;
        const now = Date.now();
        const read = Number.isFinite(timestamp) && timestamp > 0 ? Math.min(timestamp, now) : now;
        expires = read + lifetime;
        if (expires <= now) {
          discard("expired");
          return;
        }
        point = assessed.point;
        timer = setTimeout(() => discard("expired"), expires - now);
        report("active");
      }, (error) => {
        if (generation === request && status === "waiting") discard(errors[error?.code] ?? "unavailable");
      }, { maximumAge: 0, timeout: 10000, enableHighAccuracy: false });
    } catch {
      if (generation === request) discard("unavailable");
    }
    if (generation === request) void checkPermission(request, false);
  }

  function current() {
    if (point && Date.now() >= expires) {
      // Actualizar los controles al terminar el render que detectó el vencimiento.
      discard("expired", false);
      const request = generation;
      queueMicrotask(() => { if (request === generation) report("expired"); });
    }
    return point;
  }

  function foreground() {
    if (document.hidden || !current() || verifying) return;
    const request = generation;
    verifying = checkPermission(request, true).finally(() => {
      if (request === generation) verifying = undefined;
    });
  }

  window.addEventListener("focus", foreground);
  document.addEventListener("visibilitychange", foreground);
  window.addEventListener("pagehide", () => discard());

  return {
    start,
    current,
    discard,
    stop: () => discard(status === "waiting" ? "cancelled" : "stopped"),
    get status() { return status; },
    get proximity() { return proximity; },
    setProximity(value) { proximity = !!current() && value; },
  };
}
