import { madridNow } from "./real-dates.js";

// El catálogo admite importes compactos. Los totales mantienen céntimos.
const currency = digits => new Intl.NumberFormat("es-ES", {
  style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: 2,
});
const compact = currency(0), full = currency(2);
export const money = (minor, short = false) => (short ? compact : full).format(minor / 100);
export const dayText = date => date.split("-").reverse().join("/");
export function eventCount(count, saved = false) {
  const name = count === 1 ? "evento" : "eventos";
  const suffix = count === 1 ? " guardado" : " guardados";
  return count + " " + name + (saved ? suffix : "");
}
export const clock = instant => madridNow(new Date(instant)).time.slice(0, 5);
