// Úprava hranice pozemku: ťahanie bodov, pridanie bodu cez „+“ v strede strany, zmazanie vybraného bodu.
import { toLngLat, toSJTSK } from "./geo.js";
import { createLayer } from "./back.js";

// Spojí parcely KN (S-JTSK) do jedného obrysu a vyhodí body bližšie ako 0,3 m. polygonClipping je globálny (UMD).
export function knOutline(fc) {
  const polys = fc.features.map((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)).flat();
  const union = polygonClipping.union(...polys.map((p) => [p]));
  const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  const ring = union.map((p) => p[0]).sort((a, b) => area(b) - area(a))[0];
  const out = [];
  for (const p of ring.slice(0, -1)) if (!out.length || Math.hypot(p[0] - out.at(-1)[0], p[1] - out.at(-1)[1]) > 0.3) out.push(p);
  return out;
}

const el = (cls, html = "") => { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; return d; };

// ring: body v S-JTSK bez zopakovaného prvého bodu. onSave dostane Polygon v S-JTSK.
export function editBoundary(map, ring, { onSave }) {
  let pts = ring.map(toLngLat);
  let sel = null, markers = [], changed = false;
  map._editing = true;
  map.setLayoutProperty("plot-line", "visibility", "none");
  map.addSource("edit", { type: "geojson", data: shape() });
  map.addLayer({ id: "edit-fill", type: "fill", source: "edit", paint: { "fill-color": "#ff6d00", "fill-opacity": 0.08 } });
  map.addLayer({ id: "edit-line", type: "line", source: "edit", paint: { "line-color": "#ff6d00", "line-width": 2.5 } });

  const bar = el("editbar", `<p>Ťahaj body na skutočnú hranicu (plot). <b>+</b> v strede strany pridá bod, ťuknutý bod sa dá zmazať.</p>
    <div class="buttons"><button type="button" class="del" disabled>Zmazať bod</button><span></span>
    <button type="button" class="cancel">Zrušiť</button><button type="button" class="primary save">Uložiť</button></div>`);
  document.body.append(bar);

  function shape() { return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] } }; }
  const redraw = () => map.getSource("edit").setData(shape());

  function render() {
    markers.forEach((m) => m.remove());
    markers = [];
    pts.forEach((p, i) => {
      const d = el(`vtx${i === sel ? " sel" : ""}`);
      const m = new maplibregl.Marker({ element: d, draggable: true }).setLngLat(p).addTo(map);
      m.on("drag", () => { changed = true; const ll = m.getLngLat(); pts[i] = [ll.lng, ll.lat]; redraw(); });
      m.on("dragend", () => { sel = i; render(); });
      d.addEventListener("click", (e) => { e.stopPropagation(); sel = i; render(); });
      markers.push(m);
    });
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      const d = el("mid", "+");
      const m = new maplibregl.Marker({ element: d }).setLngLat([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]).addTo(map);
      d.addEventListener("click", (e) => { e.stopPropagation(); pts.splice(i + 1, 0, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); sel = i + 1; changed = true; redraw(); render(); });
      markers.push(m);
    });
    bar.querySelector(".del").disabled = sel === null || pts.length <= 3;
  }

  const layer = createLayer(() => {
    markers.forEach((m) => m.remove());
    bar.remove();
    map.removeLayer("edit-line");
    map.removeLayer("edit-fill");
    map.removeSource("edit");
    map.setLayoutProperty("plot-line", "visibility", "visible");
    map._editing = false;
  }, { dirty: () => changed, ask: "Zahodiť úpravu hranice?" });
  layer.open();

  bar.querySelector(".del").onclick = () => { pts.splice(sel, 1); sel = null; changed = true; redraw(); render(); };
  bar.querySelector(".cancel").onclick = layer.close;
  bar.querySelector(".save").onclick = () => {
    const r = pts.map((p) => toSJTSK(p).map((v) => Math.round(v * 100) / 100));
    layer.close();
    onSave({ type: "Polygon", coordinates: [[...r, r[0]]] });
  };
  render();
}
