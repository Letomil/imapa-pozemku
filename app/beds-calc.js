// Výpočty záhradiek: miestne osi, mriežka, výber, život rastlín a odhad rastu. Bez prehliadača, skúša ich tools/beds_calc.test.mjs.
// Poloha výsadby je v metroch v osiach záhradky (stred x, y a rozmer w, h). Mriežka je len pomôcka na výber, do záznamov sa neukladá.

export const toDay = (iso) => Math.round(Date.parse(iso) / 864e5);
export const toIso = (n) => new Date(Math.round(n) * 864e5).toISOString().slice(0, 10);
const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);
const mm = (v) => Math.round(v * 1000) / 1000;

export function insideRing([x, y], ring) {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) on = !on;
  }
  return on;
}

// ---------- Osi a mriežka ----------
const ringsOf = (g) => (g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map((p) => p[0]) : []);

// Osi novej záhradky: x pozdĺž najdlhšej strany, nula v rohu. Rovnaký obrys dá na každom telefóne rovnaké osi.
export function defaultFrame(geometry) {
  const rings = ringsOf(geometry);
  let best = 0, a = 0;
  for (const r of rings) for (let i = 0; i + 1 < r.length; i++) {
    const dx = r[i + 1][0] - r[i][0], dy = r[i + 1][1] - r[i][1], len = Math.hypot(dx, dy);
    if (len > best + 0.01) { best = len; a = Math.atan2(dy, dx); }
  }
  if (a < 0) a += Math.PI;
  const f = { origin: { x: 0, y: 0 }, rotationDeg: mm((a * 180) / Math.PI) };
  const pts = rings.flat().map((p) => toLocal(f, p)), min = [0, 1].map((k) => Math.min(...pts.map((p) => p[k])));
  const [x, y] = toMap(f, min);
  return { ...f, origin: { x: mm(x), y: mm(y) } };
}

const turn = (f) => { const a = (f.rotationDeg * Math.PI) / 180; return [Math.cos(a), Math.sin(a)]; };
export function toLocal(f, [x, y]) {
  const [c, s] = turn(f), dx = x - f.origin.x, dy = y - f.origin.y;
  return [dx * c + dy * s, -dx * s + dy * c];
}
export function toMap(f, [x, y]) {
  const [c, s] = turn(f);
  return [f.origin.x + x * c - y * s, f.origin.y + x * s + y * c];
}

// Obrys záhradky v jej osiach.
export const outline = (geometry, frame) => ringsOf(geometry).map((r) => r.map((p) => toLocal(frame, p)));

// Mriežka políčok približne cell × cell, ktorá presne vyplní obdĺžnik okolo obrysu. Políčka so stredom mimo obrysu neplatia.
export function makeGrid(rings, cell) {
  const pts = rings.flat(), [x0, y0] = [0, 1].map((k) => Math.min(...pts.map((p) => p[k]))), [x1, y1] = [0, 1].map((k) => Math.max(...pts.map((p) => p[k])));
  const nx = Math.max(1, Math.round((x1 - x0) / cell)), ny = Math.max(1, Math.round((y1 - y0) / cell)), dx = (x1 - x0) / nx, dy = (y1 - y0) / ny, cells = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + (i + 0.5) * dx, y = y0 + (j + 0.5) * dy;
    if (rings.some((r) => insideRing([x, y], r))) cells.push({ key: `${i},${j}`, i, j, x: mm(x), y: mm(y), w: mm(dx), h: mm(dy) });
  }
  return { x0, y0, x1, y1, nx, ny, dx, dy, cells, byKey: new Map(cells.map((c) => [c.key, c])) };
}

export const cellAt = (grid, x, y) => grid.byKey.get(`${Math.floor((x - grid.x0) / grid.dx)},${Math.floor((y - grid.y0) / grid.dy)}`);
export const covers = (r, x, y) => Math.abs(x - r.x) <= r.w / 2 + 1e-6 && Math.abs(y - r.y) <= r.h / 2 + 1e-6;
// Rastlina patrí k políčku, v ktorom má stred, aj ku každému, ktorého stred zaberá. Platí aj po zmene mriežky.
export const touches = (cell, p) => covers(cell, p.x, p.y) || covers(p, cell.x, cell.y);

// Susedné políčka spojí do väčších obdĺžnikov, aby rýľovanie celej záhradky nebolo sto záznamov.
export function mergeAreas(cells) {
  const near = (a, b) => Math.abs(a - b) < 0.006, box = (c) => ({ a: c.x - c.w / 2, b: c.x + c.w / 2, c: c.y - c.h / 2, d: c.y + c.h / 2 });
  const join = (list, lo, hi, same1, same2) => {
    const out = [];
    for (const r of [...list].sort((p, q) => p[same1] - q[same1] || p[lo] - q[lo])) {
      const last = out.find((o) => near(o[same1], r[same1]) && near(o[same2], r[same2]) && near(o[hi], r[lo]));
      if (last) last[hi] = r[hi]; else out.push({ ...r });
    }
    return out;
  };
  return join(join(cells.map(box), "a", "b", "c", "d"), "c", "d", "a", "b").map((r) => ({ x: mm((r.a + r.b) / 2), y: mm((r.c + r.d) / 2), w: mm(r.b - r.a), h: mm(r.d - r.c) }));
}

// Ktorému plánu patria časti modelu a v akej výške má hlinu. beds: [{ id, part, mid }], mid je stred obrysu v mape,
// parts: [{ category, soil, tris }], soil je null pri častiach bez hliny (riadky, fólia).
// Plán berie len časti svojho druhu a už pridelenú časť nechá, výšku hliny si však môže prečítať aj z cudzej (starší model má hlinu v kuse).
export function bedOwners(beds, parts) {
  const owner = new Map(), soil = new Map();
  for (const { id, part, mid } of beds) {
    const under = parts.filter((p) => p.soil !== null && p.tris.some((t) => insideRing(mid, t))), own = under.find((p) => p.category === part) || under[0];
    if (!own) continue;
    soil.set(id, own.soil);
    for (const p of parts) if (p.category === part && (p === own || p.soil === null) && !owner.has(p)) owner.set(p, id);
  }
  // Hlina fóliovníka, ktorý v mape nemá záznam, patrí k záhradke.
  const garden = parts.find((p) => p.category === "zahradka" && p.soil !== null);
  if (owner.has(garden)) for (const p of parts) if (p.soil !== null && p.category !== "zahradka" && !owner.has(p)) owner.set(p, owner.get(garden));
  return { owner, soil };
}

// ---------- Život rastlín ----------
// Koniec rastliny nie je v nej, ale v zápise, ktorý ju ukončil (ends). Zrušením zápisu ožijú všetky naraz.
export function bedModel(data, bedId) {
  const live = (r) => !r.voided && r.bedId === bedId, crops = new Map(data.crops.map((c) => [c.id, c]));
  const events = data.events.filter(live).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const plants = data.plantings.filter((p) => live(p) && crops.has(p.cropId)).map((rec) => ({ ...rec, rec, crop: crops.get(rec.cropId), events: [], end: null }));
  const byId = new Map(plants.map((p) => [p.id, p]));
  for (const e of events) for (const id of e.plantIds || []) {
    const p = byId.get(id);
    if (!p) continue;
    p.events.push(e);
    if (e.ends && !p.end && e.date >= p.plantedOn) p.end = e;
  }
  return { plants, events, byId, crops };
}

// V deň ukončenia je políčko už voľné, aby sa dalo hneď zasadiť iné.
export const aliveOn = (p, iso) => p.plantedOn <= iso && (!p.end || iso < p.end.date);

// Výber: rastliny podľa id a prázdne políčka podľa kľúča. Vracia, čo je na políčku v daný deň.
export function itemsAt(cell, alive) {
  const here = alive.filter((p) => touches(cell, p));
  return here.length ? here.map((p) => p.id) : [`cell:${cell.key}`];
}
export const sameKind = (alive, cropId, variety) => alive.filter((p) => p.cropId === cropId && (variety === undefined || (p.variety || "") === variety)).map((p) => p.id);

// Čo sa dialo na mieste (staršie rastliny a zápisy), od najnovšieho.
export function placeHistory(model, place) {
  const plants = model.plants.filter((p) => touches(place, p)), ids = new Set(plants.map((p) => p.id));
  const events = model.events.filter((e) => e.plantIds?.some((id) => ids.has(id)) || e.areas?.some((a) => covers(a, place.x, place.y)));
  return { plants: plants.sort((a, b) => b.plantedOn.localeCompare(a.plantedOn)), events: [...events].reverse() };
}

// Denník záhradky od najnovšieho. Výsadba viacerých rastlín naraz je jeden riadok.
export function journal(model) {
  const groups = new Map();
  for (const p of model.plants) {
    const key = [p.createdAt, p.createdBy, p.cropId, p.variety, p.plantedOn, p.note].join("|");
    (groups.get(key) || groups.set(key, { kind: "planting", date: p.plantedOn, createdAt: p.createdAt, plants: [] }).get(key)).plants.push(p);
  }
  return [...groups.values(), ...model.events.map((event) => ({ kind: "event", date: event.date, createdAt: event.createdAt, event }))]
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

// ---------- Rast ----------
// Rastový deň má v lete váhu 1 a v zime 0, preto plodiny sadené na jeseň počkajú na jar.
const WARM = [0, 0.05, 0.4, 0.8, 1, 1, 1, 1, 0.9, 0.5, 0.15, 0];
const CUM = [0];
for (let d = 0; d < 366; d++) {
  const m = d / 30.5 - 0.5, i = Math.floor(m), u = m - i;
  CUM.push(CUM[d] + WARM[(i + 12) % 12] * (1 - u) + WARM[(i + 13) % 12] * u);
}
const jan1 = (y) => Date.UTC(y, 0, 1) / 864e5, yearOf = (t) => new Date(Math.floor(t) * 864e5).getUTCFullYear();
const nov5 = (y) => Date.UTC(y, 10, 5) / 864e5;
const cumAt = (t) => { const d = t - jan1(yearOf(t)), i = Math.floor(d); return CUM[i] + (CUM[i + 1] - CUM[i]) * (d - i); };
export function growingDays(from, to) {
  if (to <= from) return 0;
  const a = yearOf(from), b = yearOf(to);
  let sum = cumAt(to) - cumAt(from);
  for (let y = a; y < b; y++) sum += CUM[jan1(y + 1) - jan1(y)];
  return sum;
}
const ease = (x) => { const c = clamp(x); return c * c * (3 - 2 * c); };

// Kedy mráz ukončí jednoročnú rastlinu. Ozimná sadená od augusta prežije najbližšiu zimu.
function frost(crop, planted) {
  const y = yearOf(planted), first = nov5(y) > planted ? y : y + 1;
  return nov5(crop.life === "ozimna" && planted >= Date.UTC(y, 7, 1) / 864e5 ? y + 1 : first);
}

// Podiel veľkosti bez meraní: { k: 0..1, age: podiel dozretia, dry: 0..1 uschnutie }.
function shape(crop, planted, t) {
  if (crop.life === "trvalka") {
    const y = yearOf(t), first = y === yearOf(planted), age = growingDays(first ? planted : jan1(y), t) / crop.days;
    const sleep = clamp((t - nov5(y) + 15) / 30), strength = [0.65, 0.85][y - yearOf(planted)] ?? 1; // na jar rastie znova
    return { k: 0.07 + 0.93 * ease(age / 0.85) * strength * (1 - sleep), age: age * (1 - sleep), dry: 0 };
  }
  const age = growingDays(planted, t) / crop.days;
  return { k: 0.06 + 0.94 * ease(age / 0.85), age, dry: Math.max(clamp((t - frost(crop, planted)) / 14), clamp((age - 1.5) / 0.5)) };
}

// Odhad v deň t (môže byť aj zlomok dňa, pri prehrávaní rastu). Namerané výšky odhad opravia:
// medzi meraniami sa výška spojí s nimi, po poslednom pribúda toľko, koľko by pribudlo bežne.
export function growth(p, t) {
  const { crop } = p, planted = toDay(p.plantedOn), s = shape(crop, planted, t), H = crop.height_m;
  let h = H * s.k;
  const season = crop.life === "trvalka" ? yearOf(t) : null;
  const marks = (p.events || []).filter((e) => e.type === "vyska" && e.height_m > 0 && e.date >= p.plantedOn && (season === null || yearOf(toDay(e.date)) === season))
    .map((e) => ({ t: toDay(e.date), h: e.height_m, k: shape(crop, planted, toDay(e.date)).k }));
  if (marks.length) {
    const next = marks.find((m) => m.t > t), prev = marks.filter((m) => m.t <= t).at(-1);
    if (prev && next) h = prev.h + ((next.h - prev.h) * (t - prev.t)) / (next.t - prev.t);
    else if (prev) h = Math.max(prev.h + H * (s.k - prev.k), 0.02);
    else h = (next.h * s.k) / next.k;
  }
  const ratio = clamp(h / (H * s.k), 0.5, 1.6);
  return { k: s.k, h: h * (1 - 0.45 * s.dry), spread: crop.spread_m * s.k * ratio, dry: s.dry, fruit: clamp((s.age - 0.55) / 0.4), ripe: clamp((s.age - 0.8) / 0.2), age: s.age };
}

// Prvý deň, keď je plodina podľa odhadu zrelá. Pri trvalkách sa neuvádza.
export function ripeOn(p) {
  if (p.crop.life === "trvalka") return null;
  const from = toDay(p.plantedOn);
  for (let t = from; t < from + 500; t++) if (growingDays(from, t) >= p.crop.days) return t < frost(p.crop, from) ? toIso(t) : null;
  return null;
}
