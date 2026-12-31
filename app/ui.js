// Karta rastliny a objektu (spodný panel).
import { STATUS } from "./config.js";
import { REF_KIND } from "./measure.js";
import { createLayer } from "./back.js";

const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const SOURCE = { cad: "CAD", mracno_bodov: "mračno bodov LLS", merane: "zamerané", ortofoto: "ortofoto", gps: "GPS", model_domu: "model domu", kataster: "kataster" };
export const num = (n) => (n == null ? "?" : n.toLocaleString("sk"));
export const fmtDate = (d) => d ? d.split("-").reverse().map(Number).join(". ") : "";

export function createSheet(el, store, onClose, { onMeasure } = {}) {
  let before = null; // obsah formulára pri otvorení, podľa neho sa pozná neuložená zmena
  const content = () => { const f = $("form", el); return f && new URLSearchParams(new FormData(f)).toString(); };
  const layer = createLayer(() => { el.hidden = true; el.innerHTML = ""; onClose(); }, { dirty: () => content() !== before, ask: "Zahodiť neuložené zmeny v karte?" });
  const { close, tryClose } = layer;
  function show() { el.hidden = false; before = content(); $(".x", el).onclick = tryClose; layer.open(); }

  function showPlant(id) {
    const p = store.get("plants", id);
    const species = store.garden.species.filter((s) => !s.voided).sort((a, b) => a.name.localeCompare(b.name, "sk"));
    const size = p.sizes?.at(-1);
    el.innerHTML = `
      <header><h2>${esc(p.name || p.label)}${p.name ? ` <small>${esc(p.label)}</small>` : ""}</h2><button class="x" aria-label="Zavrieť">×</button></header>
      <form>
        <label>Meno <input name="name" value="${esc(p.name)}" placeholder="napr. Dedova jabloň" autocomplete="off"></label>
        <label>Druh <select name="speciesId"><option value="">— neurčený —</option>
          ${species.map((s) => `<option value="${s.id}"${s.id === p.speciesId ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
        <label>Stav <select name="status">
          ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === p.status ? " selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>
        <div class="row">
          <label>Odroda <input name="variety" value="${esc(p.variety)}" autocomplete="off"></label>
          <label>Podpník <input name="rootstock" value="${esc(p.rootstock)}" autocomplete="off"></label>
        </div>
        <label>Rok výsadby <input name="plantedYear" type="number" inputmode="numeric" min="1900" max="2100" value="${p.plantedYear ?? ""}"></label>
        <label>Poznámka <textarea name="note" rows="2">${esc(p.note)}</textarea></label>
        <p class="info">
          ${size ? `Výška ${num(size.height_m)} m, koruna ${num(size.crown_m)} m (${esc(SOURCE[size.source] || size.source)}, ${fmtDate(size.date)}).<br>` : ""}
          Poloha: ${esc(SOURCE[p.positionSource] || p.positionSource)}${p.accuracy_m ? `, ± ${num(p.accuracy_m)} m` : ""}.
          ${p.statusDate ? `<br>Stav od ${fmtDate(p.statusDate)}.` : ""}
          <br><small>Upravil ${esc(p.updatedBy)}, ${new Date(p.updatedAt).toLocaleString("sk")}</small>
        </p>
        <div class="buttons"><button type="button" class="measure">📏 Zamerať polohu</button><span></span><button type="button" class="cancel">Zrušiť</button><button type="submit" class="primary">Uložiť</button></div>
      </form>`;
    show();
    $(".cancel", el).onclick = close;
    $(".measure", el).onclick = () => { if (tryClose()) onMeasure?.(id); };
    $("form", el).onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const next = {
        name: f.get("name").trim() || undefined,
        speciesId: f.get("speciesId") || undefined,
        status: f.get("status"),
        variety: f.get("variety").trim() || undefined,
        rootstock: f.get("rootstock").trim() || undefined,
        plantedYear: f.get("plantedYear") ? parseInt(f.get("plantedYear"), 10) : undefined,
        note: f.get("note").trim() || undefined,
      };
      const patch = {};
      for (const [k, v] of Object.entries(next)) if (v !== p[k]) patch[k] = v;
      if (patch.status) patch.statusDate = new Date().toISOString().slice(0, 10);
      if (Object.keys(patch).length) store.update("plants", id, patch);
      close();
    };
  }

  function showFeature(id) {
    const f = store.get("features", id);
    el.innerHTML = `
      <header><h2>${esc(f.name || f.type)}</h2><button class="x" aria-label="Zavrieť">×</button></header>
      <p class="info">Zdroj: ${esc(SOURCE[f.source] || f.source || "?")}${f.accuracy_m ? `, ± ${f.accuracy_m} m` : ""}. Platí od ${fmtDate(f.validFrom)}.
      ${f.note ? `<br>${esc(f.note)}` : ""}<br><small>Úpravy objektov prídu vo fáze 2.</small></p>`;
    show();
  }

  function showRef(id) {
    const r = store.get("refPoints", id);
    const m = r.measurementId && store.get("measurements", r.measurementId);
    el.innerHTML = `
      <header><h2>${esc(r.label)} <small>${esc(REF_KIND[r.kind] || r.kind)}</small></h2><button class="x" aria-label="Zavrieť">×</button></header>
      <p class="info">Referenčný bod. Pôvod: ${esc(SOURCE[r.origin] || r.origin)}${r.accuracy_m ? `, ± ${num(r.accuracy_m)} m` : ""}${r.z != null ? `, výška ${num(r.z)} m n. m.` : "."}
        ${m?.result ? `<br>Zameraný ${fmtDate(m.date)}, uhol ${m.result.angleDeg}°${m.result.residual_m != null ? `, kontrola ${num(m.result.residual_m)} m` : ""}.` : ""}
        ${r.note ? `<br>${esc(r.note)}` : ""}<br><small>Upravil ${esc(r.updatedBy)}, ${new Date(r.updatedAt).toLocaleString("sk")}</small></p>
      ${r.kind === "roh_domu" ? "" : `<div class="buttons"><button type="button" class="void">Zrušiť bod</button></div>`}`;
    show();
    const v = $(".void", el);
    if (v) v.onclick = () => {
      if (!confirm(`Zrušiť referenčný bod ${r.label}? Ostane v histórii, z mapy zmizne.`)) return;
      store.update("refPoints", id, { voided: true });
      close();
    };
  }

  return { showPlant, showFeature, showRef, tryClose };
}
