export const modeLabels = Object.freeze({ demo: "Demostración", real: "Eventos reales" });

export const isDemoId = (id) => typeof id === "string" && /^demo:sevilla:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
export const isRealId = (id) => typeof id === "string" && /^real:(?:junta-andalucia:\d+(?::[a-z0-9]+(?:-[a-z0-9]+)*)?|junta-navidad:\d{4}:[a-z0-9]+(?:-[a-z0-9]+)*)$/.test(id);

export function eventMode(id) {
  if (isDemoId(id)) return "demo";
  if (isRealId(id)) return "real";
  return null;
}
