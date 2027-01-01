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

// --- Faktúry, roky a mesiace ---
// Odpočet platí na konci svojho dňa. Faktúra od–do preto začína stavom z predošlého dňa.
export const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const FULL = 330;  // kratšie obdobie faktúry sa berie ako neúplný rok
const SHORT = 45;  // dlhšia medzera medzi odpočtami sa na mesiace presne rozdeliť nedá
const GAP = 100;   // do tejto medzery (jeden či dva vynechané odpočty) sa ukáže spoločný priemer, nad ňu nič
const ENOUGH = 25; // toľko dní z mesiaca musí byť známych

export const billsOf = (bills, quantityId) =>
  bills.filter((b) => b.quantityId === quantityId && !b.voided).sort((a, b) => a.from.localeCompare(b.from) || a.createdAt.localeCompare(b.createdAt));
export const overlap = (sorted, bill) => sorted.find((b) => b.id !== bill.id && b.from <= bill.to && bill.from <= b.to);

// Súčet spotreby od prvého odpočtu, výmena merača je v ňom započítaná: [{ date, total }].
function totals(sorted) {
  let total = 0;
  return sorted.map((r, i) => ({ date: r.date, total: (total = i ? round(total + r.value - after(sorted[i - 1])) : 0) }));
}
// Súčet ku koncu dňa. Medzi odpočtami len dopočet, a to najviac cez krátku medzeru; inak undefined.
function totalAt(points, date) {
  const i = points.findLastIndex((p) => p.date <= date), a = points[i], b = points[i + 1];
  if (!a) return undefined;
  if (a.date === date) return a.total;
  const n = b && days(a.date, b.date);
  return n <= SHORT ? a.total + (b.total - a.total) * days(a.date, date) / n : undefined;
}

// Spotreba za dni from–to vrátane. Ak chýba stav z predošlého dňa, poslúži stav z prvého dňa (začiatok odberu).
export function usedBetween(sorted, from, to) {
  const points = totals(sorted), start = totalAt(points, addDays(from, -1)) ?? points.find((p) => p.date === from)?.total, end = totalAt(points, to);
  return start == null || end == null ? undefined : round(end - start);
}

const middle = (from, to) => addDays(from, Math.floor(days(from, to) / 2)).slice(0, 4);
const priced = (list) => list.findLast((p) => p.full && p.used > 0) || list.findLast((p) => p.used > 0);

// Roky podľa faktúr, na konci bežiace obdobie po poslednej faktúre so sumou odhadnutou z poslednej ceny.
export function periods(bills, sorted) {
  const list = bills.map((bill) => {
    const n = days(bill.from, bill.to) + 1;
    return { bill, year: middle(bill.from, bill.to), from: bill.from, to: bill.to, days: n, full: n >= FULL,
      used: usedBetween(sorted, bill.from, bill.to) ?? bill.used, amount: bill.amount, energy: bill.energy, note: bill.note };
  });
  const last = bills.at(-1), end = sorted.at(-1);
  if (last && end?.date > last.to) {
    const from = addDays(last.to, 1), used = usedBetween(sorted, from, end.date), rate = unitPrice(list);
    if (used != null) list.push({ running: true, year: middle(from, addDays(from, 364)), from, to: end.date, days: days(from, end.date) + 1, full: false,
      used, amount: rate == null ? undefined : used * rate });
  }
  return list;
}

// Priemerná cena jednotky merača z posledného celého obdobia, slúži na odhady.
export function unitPrice(list) { const p = priced(list.filter((x) => x.bill)); return p && p.amount / p.used; }

// Spotreba po mesiacoch: { "2027-01": { used, known, days, estimate, group } }. known = koľko dní pokrývajú odpočty,
// group = mesiace, ktoré majú len spoločný priemer, lebo medzi nimi chýba odpočet.
export function months(sorted) {
  const points = totals(sorted), out = {};
  const add = (date, used, gap) => {
    const m = (out[date.slice(0, 7)] ||= { sum: 0, known: 0, long: 0, gaps: new Set() });
    m.sum += used; m.known++;
    if (gap) { m.long++; m.gaps.add(gap); }
  };
  points.slice(1).forEach((b, i) => {
    const a = points[i], n = days(a.date, b.date);
    if (n > 0 && n <= GAP) for (let k = 1; k <= n; k++) add(addDays(a.date, k), (b.total - a.total) / n, n > SHORT && b.date);
  });
  let prev = null;
  for (const key of Object.keys(out).sort()) {
    const m = out[key], n = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5), 0)).getUTCDate();
    if (m.known < ENOUGH) { delete out[key]; prev = null; continue; }
    const shared = m.known - m.long < ENOUGH;
    const r = (out[key] = { used: m.sum / m.known * n, known: m.known, days: n, estimate: shared || n - m.known > 3 });
    if (shared) {
      const joined = prev && [...m.gaps].some((g) => prev.gaps.has(g));
      r.group = joined ? prev.group : [];
      r.group.push(key);
      prev = { gaps: m.gaps, group: r.group };
    } else prev = null;
  }
  return out;
}

// Porovná rok s predošlým len v mesiacoch, ktoré majú oba. Spoločný priemer sa ráta, len keď sú v oboch rokoch všetky jeho mesiace.
export function compareYears(all, year) {
  const now = (m) => all[`${year}-${m}`], before = (m) => all[`${year - 1}-${m}`];
  let common = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).filter((m) => now(m) && before(m));
  for (let size = -1; size !== common.length;) {
    size = common.length;
    const whole = (r, y) => !r.group || r.group.every((k) => k.slice(0, 4) === String(y) && common.includes(k.slice(5)));
    common = common.filter((m) => whole(now(m), year) && whole(before(m), year - 1));
  }
  if (!common.length) return null;
  const sum = (f) => common.reduce((s, m) => s + f(m).used, 0);
  return { months: common, now: sum(now), before: sum(before), estimate: common.some((m) => now(m).estimate || before(m).estimate) };
}

// Čo sa má stať s odpočtom pri uložení faktúry: { add } nový, { update, patch } oprava odpočtu, ktorý vznikol s touto faktúrou,
// {} netreba nič, { same } k dátumu je iný stav, { prev } / { next } stav nesedí so susedmi.
export function billReading(sorted, { to, value }, old = null) {
  const own = old && sorted.find((r) => r.date === old.to && r.note?.startsWith(BILL_NOTE));
  const there = sorted.filter((r) => r.date === to);
  if (there.some((r) => r.value === value)) return {};
  const mine = own && (to === old.to || !there.length) ? own : null;
  if (there.some((r) => r !== mine)) return { same: there.find((r) => r !== mine) };
  const rec = mine ? { ...mine, date: to, value } : { id: "", createdAt: "9", date: to, value };
  const c = conflict(sorted, rec);
  return c || (mine ? { update: mine, patch: { date: to, value } } : { add: { date: to, value } });
}
export const BILL_NOTE = "Z faktúry";
