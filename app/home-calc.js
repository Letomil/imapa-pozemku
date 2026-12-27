// Výpočty nad odpočtami domu. Bez prehliadača, skúša ich tools/home_calc.test.mjs.

// "12 345,6" → 12345.6; neplatný alebo prázdny vstup → NaN
export function parseNum(s) {
  const t = String(s ?? "").replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

export const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const round = (n) => Math.round(n * 1000) / 1000;
const order = (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);

export const readingsOf = (readings, quantityId) =>
  readings.filter((r) => r.quantityId === quantityId && !r.voided).sort(order);

// Stav, od ktorého sa počíta ďalšia spotreba (po výmene merača začiatok nového).
const after = (r) => r.newStart ?? r.value;

// Ku každému odpočtu merača spotreba od predošlého: { reading, used, days, perDay }.
export function consumption(sorted) {
  return sorted.map((reading, i) => {
    if (!i) return { reading };
    const prev = sorted[i - 1], n = days(prev.date, reading.date);
    const used = round(reading.value - after(prev));
    return { reading, used, days: n, perDay: n > 0 && used >= 0 ? used / n : undefined };
  });
}

// Skontroluje nový alebo upravený odpočet merača voči susedom. Vráti { prev } / { next }, keď nesedí.
export function conflict(sorted, reading) {
  const list = [...sorted.filter((r) => r.id !== reading.id), reading].sort(order);
  const i = list.indexOf(reading), prev = list[i - 1], next = list[i + 1];
  if (prev && reading.value < after(prev)) return { prev, value: after(prev) };
  if (next && next.value < after(reading)) return { next, value: next.value };
  return null;
}

// Dávky: priemer na deň medzi prvou a poslednou (posledná sa ešte len míňa).
export function doseRate(sorted) {
  if (sorted.length < 2) return undefined;
  const n = days(sorted[0].date, sorted.at(-1).date);
  return n > 0 ? sorted.slice(0, -1).reduce((s, r) => s + r.value, 0) / n : undefined;
}
