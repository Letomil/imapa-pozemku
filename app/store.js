// Stav jedného súboru s dátami (garden.json, dom.json alebo zahradky.json), neuložené zmeny a bezpečné ukladanie.
// Pravidlá (schéma v1): záznam sa mení celý, novšie updatedAt vyhrá, nič sa nemaže.
import { AuthError } from "./drive.js";

const COLS = ["species", "refPoints", "measurements", "features", "plants"];
const RETRY_MS = 30e3;

export class Store extends EventTarget {
  constructor(source, cols = COLS) {
    super();
    this.source = source;
    this.cols = cols;
    this.pkey = `pending:${source.key}`;
    this.pending = JSON.parse(localStorage.getItem(this.pkey) || "{}");
    this.state = "ok"; // ok | pending | saving | error | auth
    this.message = "";
  }

  emit(type) { this.dispatchEvent(new Event(type)); }
  setState(state, message = "") { this.state = state; this.message = message; this.emit("status"); }
  pendingCount() { return Object.values(this.pending).reduce((n, c) => n + Object.keys(c).length, 0); }
  persist() { localStorage.setItem(this.pkey, JSON.stringify(this.pending)); }

  async load() {
    const { data, version } = await this.source.loadGarden();
    this.garden = data;
    this.version = version;
    merge(this.garden, this.pending, this.cols);
    this.emit("change");
    if (this.pendingCount()) this.save();
    else this.setState("ok");
  }

  get(col, id) { return this.garden[col].find((r) => r.id === id); }

  // patch: hodnota undefined alebo "" pole odstráni
  update(col, id, patch) {
    const rec = { ...this.get(col, id) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v))) delete rec[k];
      else rec[k] = v;
    }
    rec.updatedAt = this.now || new Date().toISOString();
    rec.updatedBy = this.source.user;
    this.garden[col] = this.garden[col].map((r) => (r.id === id ? rec : r));
    (this.pending[col] ||= {})[id] = rec;
    this.commit();
  }

  add(col, fields) {
    const now = this.now || new Date().toISOString(), by = this.source.user;
    const rec = { id: crypto.randomUUID(), createdAt: now, createdBy: by, updatedAt: now, updatedBy: by, ...fields };
    this.garden[col].push(rec);
    (this.pending[col] ||= {})[rec.id] = rec;
    this.commit();
    return rec;
  }

  commit() {
    if (this.now) return;
    this.persist();
    this.emit("change");
    this.save();
  }

  // Viac zmien naraz: spoločný čas, jedno prekreslenie a jeden zápis.
  batch(fn) {
    this.now = new Date().toISOString();
    try { return fn(); } finally { this.now = null; this.commit(); }
  }

  // Ak sa verzia na Disku zmenila, načíta ju, vloží do nej naše zmeny a až potom zapíše.
  async save() {
    if (this.saving || !this.pendingCount()) return;
    this.saving = true;
    clearTimeout(this.retry);
    const snapshot = JSON.parse(JSON.stringify(this.pending));
    this.setState("saving");
    try {
      let base = this.garden;
      const rv = await this.source.remoteVersion();
      if (rv !== this.version) {
        const remote = await this.source.loadGarden();
        base = remote.data;
        const lost = merge(base, snapshot, this.cols);
        if (lost.length) console.warn("Na Disku boli novšie úpravy týchto záznamov:", lost);
      }
      const v = await this.source.saveGarden(base);
      this.version = v;
      this.garden = base;
      for (const [col, recs] of Object.entries(snapshot))
        for (const [id, rec] of Object.entries(recs))
          if (this.pending[col]?.[id]?.updatedAt === rec.updatedAt) delete this.pending[col][id];
      merge(this.garden, this.pending, this.cols); // zmeny urobené počas ukladania
      this.persist();
      this.emit("change");
      this.setState(this.pendingCount() ? "pending" : "ok");
      this.saving = false;
      if (this.pendingCount()) this.save();
    } catch (e) {
      this.saving = false;
      console.error(e);
      if (e instanceof AuthError) this.setState("auth", "Prihláste sa znova, zmeny sú odložené v telefóne");
      else {
        this.setState("error", `Neuložené (${e.message}). Skúsim znova.`);
        this.retry = setTimeout(() => this.save(), RETRY_MS);
      }
    }
  }

  // Pri návrate do appky: ak niekto iný zmenil dáta, načítaj ich.
  async refresh() {
    if (this.saving) return;
    if (this.pendingCount()) return this.save();
    try {
      if ((await this.source.remoteVersion()) !== this.version) await this.load();
    } catch (e) {
      if (e instanceof AuthError) this.setState("auth", "Prihláste sa znova");
    }
  }
}

// Vloží záznamy z pending do garden; vráti tie, kde garden mal novší záznam (tie ostanú).
function merge(garden, pending, cols) {
  const lost = [];
  for (const col of cols) {
    garden[col] ||= []; // starší súbor nemusí mať zoznam, ktorý pribudol neskôr
    const recs = pending[col];
    if (!recs) continue;
    const idx = new Map(garden[col].map((r, i) => [r.id, i]));
    for (const rec of Object.values(recs)) {
      const i = idx.get(rec.id);
      if (i === undefined) garden[col].push(rec);
      else if (garden[col][i].updatedAt > rec.updatedAt) lost.push(`${col}/${rec.label || rec.name || rec.id}`);
      else garden[col][i] = rec;
    }
  }
  return lost;
}
