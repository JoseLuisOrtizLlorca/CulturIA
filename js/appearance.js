// Script clásico y local en la cabecera para aplicar la elección antes de mostrar la página.
(() => {
  const key = "culturia.appearance.v1";
  const valid = value => value === "light" || value === "dark";
  const title = theme => theme === "dark" ? "Oscuro" : "Claro";
  let theme, temporary = false, message = "";
  let updatePanel = () => {};

  function read() {
    try { return { value: localStorage.getItem(key) }; }
    catch { return { unavailable: true }; }
  }

  function apply(value) {
    theme = value;
    document.documentElement.dataset.theme = value;
  }

  function show(messageText) {
    message = messageText;
    updatePanel();
  }

  function choose(value, reset = false) {
    apply(value);
    try {
      if (reset) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      temporary = false;
      show(reset ? "Se ha restablecido el tema Claro." : `Tema ${title(value)} guardado en este navegador.`);
    } catch {
      temporary = true;
      show(reset
        ? "Se ha aplicado Claro en esta página. No se pudo borrar el ajuste anterior y una recarga podría recuperarlo."
        : "El tema se mantiene en esta página. No se pudo guardar.");
    }
  }

  const initial = read();
  apply(valid(initial.value) ? initial.value : "light");
  if (initial.unavailable) message = "No se pudo recuperar el ajuste. Puedes elegir un tema para esta página.";

  window.addEventListener("storage", event => {
    if (event.key !== key && event.key !== null) return;
    try { if (event.storageArea !== localStorage) return; }
    catch { return; }
    const current = read();
    if (current.unavailable || (current.value !== null && !valid(current.value))) return;
    if (temporary) {
      show("Hay un cambio en otra pestaña. Tu ajuste sin guardar se mantiene en esta página.");
      return;
    }
    const next = current.value ?? "light";
    if (next !== theme) {
      apply(next);
      show(`Se ha aplicado el tema ${title(next)} desde otra pestaña.`);
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("apariencia");
    const panel = document.getElementById("apariencia-panel");
    const status = document.getElementById("apariencia-estado");
    const options = panel.querySelectorAll("input[type=radio]");
    updatePanel = () => {
      for (const option of options) option.checked = option.value === theme;
      if (status.textContent !== message) status.textContent = message;
    };
    updatePanel();
    toggle.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute("aria-expanded", String(!panel.hidden));
    });
    for (const option of options) {
      option.addEventListener("change", () => { if (option.checked) choose(option.value); });
      option.addEventListener("click", () => {
        if (option.value === theme) choose(option.value);
      });
    }
    document.getElementById("apariencia-restablecer").addEventListener("click", () => choose("light", true));
  });
})();
