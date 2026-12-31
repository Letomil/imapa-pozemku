// Zameranie bodu v teréne: z dvoch vzdialeností od referenčných bodov (laser), alebo núdzovo ťuknutím do mapy.
// what: "plant" (nový strom alebo nová poloha stromu plantId) | "ref" (nový referenčný bod).
import { toLngLat, toSJTSK, circle } from "./geo.js";
import { solve, accuracy } from "./survey.js";
import { createLayer } from "./back.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const parse = (v) => { const n = parseFloat(String(v).replace(",", ".").trim()); return n > 0 ? n : null; };
const fmt = (n, d = 2) => n.toLocaleString("sk", { minimumFractionDigits: d, maximumFractionDigits: d });
const r2 = (n) => Math.round(n * 100) / 100;
const div = (cls, html = "") => { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; return d; };
export const REF_KIND = { stlpik: "stĺpik plota", kolik: "kolík", roh_domu: "roh domu", ine: "iný bod" };

function nextLabel(list, prefix) {
  const n = list.map((r) => r.label?.match(new RegExp(`^${prefix}\\s*(\\d+)$`))?.[1]).filter(Boolean).map(Number);
  return `${prefix}${n.length ? Math.max(...n) + 1 : 1}`;
}

export function startMeasure({ map, store, zAt, onDone }, { what, plantId }) {
  const g = store.garden;
  const plant = plantId ? store.get("plants", plantId) : null;
  const center = toSJTSK(map.getCenter().toArray());
  const refs = g.refPoints.filter((r) => !r.voided)
    .sort((a, b) => Math.hypot(a.x - center[0], a.y - center[1]) - Math.hypot(b.x - center[0], b.y - center[1]));
  const refZ = (r) => (r.z ?? zAt?.(r.x, r.y) ?? null);
  const st = { mode: refs.length >= 2 ? "laser" : "tap", slots: [null, null, null], pick: null, tap: null, cands: null };
  let markers = [];

  map._editing = true;
  map.addSource("survey", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "survey-line", type: "line", source: "survey", filter: ["!", ["get", "check"]],
    paint: { "line-color": "#e040fb", "line-width": 1.5 } });
  map.addLayer({ id: "survey-check", type: "line", source: "survey", filter: ["get", "check"],
    paint: { "line-color": "#e040fb", "line-width": 1.5, "line-dasharray": [2, 2] } });

  const title = plant ? `Poloha: ${esc(plant.name || plant.label)}` : what === "ref" ? "Nový referenčný bod" : "Nový strom";
  const opts = `<option value="">— vyber —</option>` + refs.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join("");
  const bar = div("editbar measure", `
    <header><b>${title}</b><span class="seg"><button type="button" data-mode="laser">Laserom</button><button type="button" data-mode="tap">Ťuknutím</button></span></header>
    <div class="laser">
      ${["A", "B", "Kontrola"].map((n, i) => `<div class="mrow"><span>${n}</span><select data-slot="${i}">${opts}</select>
        <input data-dist="${i}" inputmode="decimal" enterkeyhint="next" placeholder="${i < 2 ? "m" : "m, nepovinné"}" autocomplete="off"></div>`).join("")}
      <p class="hint">Ťukni na fialový bod na mape, doplní sa do prvého voľného riadku. Vzdialenosť zadaj, ako ju ukazuje laser.</p>
    </div>
    <p class="hint tap">Ťukni do mapy, kde bod je. Presnosť je len okolo ± 1 m, na upresnenie potom zameraj laserom.</p>
    ${plant ? "" : what === "ref"
      ? `<div class="row"><label>Názov <input name="label" value="${esc(nextLabel(g.refPoints, "stĺpik "))}" autocomplete="off"></label>
         <label>Druh <select name="kind">${Object.entries(REF_KIND).filter(([k]) => k !== "roh_domu").map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label></div>`
      : `<label>Označenie v teréne <input name="label" value="${esc(nextLabel(g.plants, "N"))}" autocomplete="off"></label>`}
    <p class="result"></p>
    <div class="buttons"><span></span><button type="button" class="cancel">Zrušiť</button><button type="button" class="primary save" disabled>Uložiť</button></div>`);
  document.body.append(bar);
  const q = (s) => bar.querySelector(s);
  const sel = [...bar.querySelectorAll("[data-slot]")], dist = [...bar.querySelectorAll("[data-dist]")];

  function setMode(m) {
    st.mode = m;
    bar.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
    q(".laser").hidden = m !== "laser";
    q(".tap").hidden = m !== "tap";
    update();
  }

  function chosen() {
    if (st.mode === "tap") return st.tap;
    return st.pick != null ? st.cands?.[st.pick] : null;
  }

  function draw(features) { map.getSource("survey").setData({ type: "FeatureCollection", features }); }
  function marker(cls, html, P, onClick, draggable = false) {
    const d = div(cls, html);
    const m = new maplibregl.Marker({ element: d, draggable }).setLngLat(toLngLat([P.x, P.y])).addTo(map);
    d.addEventListener("click", (e) => { e.stopPropagation(); onClick?.(); });
    markers.push(m);
    return m;
  }

  function update() {
    markers.forEach((m) => m.remove());
    markers = [];
    draw([]);
    const out = q(".result");
    st.cands = null;
    if (st.mode === "tap") {
      out.textContent = st.tap ? "Bod môžeš ešte potiahnuť." : "";
      if (st.tap) {
        const m = marker("cand sel", "", st.tap, null, true);
        m.on("dragend", () => { const [x, y] = toSJTSK(m.getLngLat().toArray()); st.tap = { x, y }; });
      }
    } else {
      const [A, B, C] = st.slots.map((id) => id && refs.find((r) => r.id === id));
      const [dA, dB, dC] = dist.map((i) => parse(i.value));
      if (!A || !B || !dA || !dB) out.textContent = "Vyber body A a B a zadaj obe vzdialenosti.";
      else if (A === B) out.textContent = "A a B musia byť rôzne body.";
      else {
        const pt = (r) => ({ x: r.x, y: r.y, z: refZ(r) });
        const cands = solve({ A: pt(A), B: pt(B), dA, dB, C: C && pt(C), dC: C && dC, zAt });
        if (cands[0].gap > 0.5) out.textContent = `Kružnice sa nepretnú, chýba ${fmt(cands[0].gap)} m. Skontroluj body a vzdialenosti.`;
        else {
          st.cands = cands;
          if (st.pick == null) {
            if (cands[0].residual != null) st.pick = Math.abs(cands[0].residual) <= Math.abs(cands[1].residual) ? 0 : 1;
            else if (plant) st.pick = Math.hypot(cands[0].x - plant.position.x, cands[0].y - plant.position.y)
              <= Math.hypot(cands[1].x - plant.position.x, cands[1].y - plant.position.y) ? 0 : 1;
          }
          const c = cands[st.pick ?? 0];
          const ring = (r, rad, check = false) => ({ type: "Feature", properties: { check },
            geometry: { type: "LineString", coordinates: circle(r.x, r.y, rad, 90).coordinates[0] } });
          draw([ring(A, c.rA), ring(B, c.rB), ...(C && dC && c.z != null ? [ring(C, Math.sqrt(Math.max(dC ** 2 - (c.z - refZ(C)) ** 2, 0)), true)] : [])]);
          const key = st.slots.join() + st.pick;
          if (key !== st.fitted) {
            st.fitted = key;
            const pts = [A, B, ...(st.pick != null ? [c] : cands)].map((p) => toLngLat([p.x, p.y]));
            const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0]));
            map.fitBounds(b, { padding: { top: 70, left: 40, right: 70, bottom: bar.offsetHeight + 30 }, maxZoom: 21, bearing: map.getBearing(), duration: 500 });
          }
          cands.forEach((k, i) => marker(`cand${i === st.pick ? " sel" : ""}`, i + 1, k, () => { st.pick = i; update(); }));
          if (st.pick == null) out.textContent = "Ťukni na 1 alebo 2 na mape, podľa toho, kde bod naozaj je.";
          else {
            const w = [];
            w.push(`Uhol pretnutia ${Math.round(c.angle)}°${c.angle < 30 || c.angle > 150 ? " (ostrý, výsledok je neistý" + (c.residual == null ? ", pridaj kontrolu" : "") + ")" : ""}`);
            if (c.gap > 0.02) w.push(`kružnice sa minuli o ${fmt(c.gap)} m`);
            if (c.residual != null) w.push(`kontrola ${c.residual > 0 ? "+" : ""}${fmt(c.residual)} m${Math.abs(c.residual) > 0.3 ? " – veľa, zmeraj znova" : ""}`);
            if (c.z == null) w.push("bez opravy na sklon (mimo terénu)");
            w.push(`presnosť asi ± ${fmt(accuracy(c))} m`);
            out.textContent = w.join(", ") + ".";
          }
        }
      }
    }
    q(".save").disabled = !chosen();
  }

  const onClick = (e) => {
    if (st.mode === "tap") { const [x, y] = toSJTSK(e.lngLat.toArray()); st.tap = { x, y }; update(); return; }
    const { x, y } = e.point;
    const hit = map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: ["refs"] })[0];
    if (!hit) return;
    const id = hit.properties.id, i = st.slots.indexOf(id);
    if (i >= 0) st.slots[i] = null;
    else {
      const k = st.slots.indexOf(null);
      if (k < 0) return;
      st.slots[k] = id;
      dist[k].focus({ preventScroll: true });
    }
    sel.forEach((s, j) => (s.value = st.slots[j] || ""));
    st.pick = null;
    update();
  };
  map.on("click", onClick);
  sel.forEach((s, i) => (s.onchange = () => { st.slots[i] = s.value || null; st.pick = null; update(); }));
  dist.forEach((inp) => (inp.oninput = () => { st.pick = st.cands && st.slots[2] ? null : st.pick; update(); }));
  bar.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  const kindSel = q("[name=kind]"), labelIn = q("[name=label]");
  let named = false;
  labelIn?.addEventListener("input", () => { named = true; });
  if (kindSel) kindSel.onchange = () => {
    const prefix = (REF_KIND[kindSel.value] || "bod").split(" ")[0] + " ";
    if (/^\S+ \d+$/.test(labelIn.value)) labelIn.value = nextLabel(g.refPoints, prefix);
  };

  const layer = createLayer(() => {
    markers.forEach((m) => m.remove());
    bar.remove();
    map.off("click", onClick);
    map.removeLayer("survey-line");
    map.removeLayer("survey-check");
    map.removeSource("survey");
    map._editing = false;
  }, { dirty: () => named || !!st.tap || st.slots.some(Boolean) || dist.some((i) => i.value.trim()), ask: "Zahodiť rozpísané zameranie?" });
  layer.open();

  q(".cancel").onclick = layer.close;
  q(".save").onclick = () => {
    const c = chosen();
    const label = q("[name=label]")?.value.trim();
    if (!plant && !label) { q("[name=label]").focus(); return; }
    const today = new Date().toISOString().slice(0, 10);
    const id = plant?.id || crypto.randomUUID();
    const z = c.z ?? zAt?.(c.x, c.y);
    const pos = { x: r2(c.x), y: r2(c.y), ...(z != null ? { z: r2(z) } : {}) };
    let measured = null, acc = 1;
    if (st.mode === "laser") {
      const [A, B, C] = st.slots;
      const [dA, dB, dC] = dist.map((i) => parse(i.value));
      acc = accuracy(c);
      measured = store.add("measurements", {
        target: { type: what === "ref" ? "refPoint" : "plant", id }, refA: A, refB: B, distA_m: dA, distB_m: dB, side: c.side,
        ...(C && dC ? { check: { ref: C, dist_m: dC } } : {}), date: today,
        result: { ...pos, angleDeg: Math.round(c.angle), ...(c.residual != null ? { residual_m: r2(c.residual) } : {}) },
      });
    }
    const how = measured ? "merane" : "ortofoto";
    if (what === "ref") {
      store.add("refPoints", { id, label, kind: q("[name=kind]").value, ...pos, origin: how, accuracy_m: acc,
        ...(measured ? { measurementId: measured.id } : {}) });
    } else if (plant) {
      const patch = { position: pos, positionSource: how, accuracy_m: acc };
      if (plant.status === "kandidat") Object.assign(patch, { status: "zivy", statusDate: today });
      store.update("plants", id, patch);
    } else {
      store.add("plants", { id, label, position: pos, positionSource: how, accuracy_m: acc, status: "zivy", statusDate: today });
    }
    layer.close();
    onDone?.({ what, id });
  };

  setMode(st.mode);
  if (refs.length < 2) q(".result").textContent = "Zatiaľ nie sú dva referenčné body, dá sa len ťuknutím.";
}
