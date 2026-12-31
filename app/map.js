// Mapa: podklady ÚGKK, hranice, objekty a rastliny. maplibregl je globálny (UMD z CDN).
import { CONFIG, STATUS, FEATURE_COLOR } from "./config.js";
import { BED_TYPES } from "./beds-data.js";
import { fcToLngLat, geomToLngLat, circle, toLngLat } from "./geo.js";

const empty = { type: "FeatureCollection", features: [] };
const match = (prop, table, key, fallback) => ["match", ["get", prop], ...Object.entries(table).flatMap(([k, v]) => [k, key ? v[key] : v]), fallback];
const ATTR = "Ortofoto, LiDAR, kataster © <a href=\"https://www.geoportal.sk\">ÚGKK SR</a>, CC BY 4.0";
export const plantText = (p, sp) => p.name || (sp ? `${p.label} ${sp.name}` : p.label);

export function createMap(container) {
  const sources = {}, layers = [{ id: "bg", type: "background", paint: { "background-color": "#cfd8dc" } }];
  for (const [id, b] of Object.entries(CONFIG.bases)) {
    if (!b.tiles) continue;
    sources[id] = { type: "raster", tiles: [CONFIG.tileUrl(b.tiles)], tileSize: b.tileSize, maxzoom: b.maxzoom, minzoom: 7,
      bounds: [16.8, 47.7, 22.6, 49.7], attribution: ATTR };
    layers.push({ id: `base-${id}`, type: "raster", source: id, layout: { visibility: "none" } });
  }
  const map = new maplibregl.Map({
    container,
    style: { version: 8, glyphs: CONFIG.glyphs, sources, layers },
    center: [19.5, 48.7], zoom: 7, maxZoom: 23,
    attributionControl: { compact: true },
    dragRotate: true, pitchWithRotate: false,
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-right");
  map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }), "top-right");
  const scale = new maplibregl.ScaleControl({ unit: "metric" });
  map.addControl(scale, "bottom-left");

  const ready = new Promise((res) => map.on("load", res));
  ready.then(() => {
    for (const id of ["contours", "parcels", "plot", "house", "features", "crowns", "stems", "refs"]) map.addSource(id, { type: "geojson", data: empty });
    map.addLayer({ id: "contours", type: "line", source: "contours", layout: { visibility: "none" },
      paint: { "line-color": "#8d6e63", "line-width": ["case", ["get", "major"], 1.8, 0.8] } });
    map.addLayer({ id: "parcels-line", type: "line", source: "parcels",
      paint: { "line-color": "#ffeb3b", "line-width": 1.5, "line-dasharray": [3, 2] } });
    map.addLayer({ id: "plot-line", type: "line", source: "plot",
      paint: { "line-color": "#ff6d00", "line-width": 3 } });
    map.addLayer({ id: "house-fill", type: "fill", source: "house",
      paint: { "fill-color": FEATURE_COLOR.dom, "fill-opacity": 0.2 } });
    map.addLayer({ id: "house-line", type: "line", source: "house",
      paint: { "line-color": FEATURE_COLOR.dom, "line-width": 2.5 } });
    map.addLayer({ id: "features-fill", type: "fill", source: "features",
      paint: { "fill-color": match("type", FEATURE_COLOR, null, "#eeeeee"), "fill-opacity": 0.45 } });
    map.addLayer({ id: "features-line", type: "line", source: "features",
      paint: { "line-color": match("type", FEATURE_COLOR, null, "#eeeeee"), "line-width": 1.5 } });
    map.addLayer({ id: "crowns-fill", type: "fill", source: "crowns",
      paint: { "fill-color": match("status", STATUS, "color", "#ffffff"), "fill-opacity": 0.3 } });
    map.addLayer({ id: "crowns-line", type: "line", source: "crowns",
      paint: { "line-color": match("status", STATUS, "color", "#ffffff"), "line-width": 1.5 } });
    map.addLayer({ id: "crowns-sel", type: "line", source: "crowns", filter: ["==", ["get", "id"], ""],
      paint: { "line-color": "#ffffff", "line-width": 4 } });
    map.addLayer({ id: "stems", type: "circle", source: "stems",
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 16, 2, 21, 5],
        "circle-color": match("status", STATUS, "color", "#ffffff"), "circle-stroke-color": "#000", "circle-stroke-width": 1 } });
    map.addLayer({ id: "labels", type: "symbol", source: "stems", minzoom: 17.5,
      layout: { "text-field": ["get", "text"], "text-font": ["Open Sans Semibold"], "text-size": 13,
        "text-offset": [0, 0.9], "text-anchor": "top", "text-allow-overlap": false },
      paint: { "text-color": "#fff", "text-halo-color": "#000", "text-halo-width": 1.5 } });
    map.addLayer({ id: "refs", type: "circle", source: "refs",
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 16, 3, 21, 7], "circle-color": "#ffffff",
        "circle-stroke-color": "#d500f9", "circle-stroke-width": 2.5 } });
    map.addLayer({ id: "refs-label", type: "symbol", source: "refs", minzoom: 18.5,
      layout: { "text-field": ["get", "text"], "text-font": ["Open Sans Semibold"], "text-size": 12,
        "text-offset": [0, -0.9], "text-anchor": "bottom" },
      paint: { "text-color": "#f3e5f5", "text-halo-color": "#4a148c", "text-halo-width": 1.5 } });
  });

  // Prepnutie podkladu. Plán: bez fotky, so svetlým pozadím, vrstevnicami a sýtejšími korunami.
  function setBase(id) {
    if (!CONFIG.bases[id]) id = "foto";
    localStorage.setItem("base", id);
    ready.then(() => {
      for (const b of Object.keys(CONFIG.bases)) if (map.getLayer(`base-${b}`)) map.setLayoutProperty(`base-${b}`, "visibility", b === id ? "visible" : "none");
      const plan = id === "plan";
      map.setPaintProperty("bg", "background-color", plan ? "#f1f5ea" : "#cfd8dc");
      map.setLayoutProperty("contours", "visibility", plan ? "visible" : "none");
      map.setPaintProperty("crowns-fill", "fill-opacity", plan ? 0.6 : 0.3);
      map.setPaintProperty("crowns-line", "line-color", plan ? "#33691e" : match("status", STATUS, "color", "#ffffff"));
      map.setPaintProperty("crowns-line", "line-width", plan ? 1 : 1.5);
      map.setPaintProperty("crowns-sel", "line-color", plan ? "#d50000" : "#ffffff");
      map.setPaintProperty("labels", "text-color", plan ? "#1b1b1b" : "#ffffff");
      map.setPaintProperty("labels", "text-halo-color", plan ? "#ffffff" : "#000000");
      map.setPaintProperty("parcels-line", "line-color", plan ? "#9e9d24" : "#ffeb3b");
    });
  }
  setBase(localStorage.getItem("base") || "foto");
  const setKn = (on) => { localStorage.setItem("kn", on ? "1" : "0"); ready.then(() => map.setLayoutProperty("parcels-line", "visibility", on ? "visible" : "none")); };
  setKn(localStorage.getItem("kn") !== "0");

  let view = null;
  map.addControl(new ButtonControl("⌂", "Celý pozemok", () => view && map.easeTo(view)), "top-right");
  return {
    map, ready, setBase, setKn, scale,
    get base() { return localStorage.getItem("base"); },
    get homeBearing() { return view?.bearing || 0; }, // čo je hore pri pohľade na celý pozemok
    get kn() { return localStorage.getItem("kn") !== "0"; },
    setParcels(fc) { ready.then(() => map.getSource("parcels").setData(fcToLngLat(fc))); },
    setContours(fc) { ready.then(() => map.getSource("contours").setData(fc)); },
    // Z pôdorysu modelu domu len vonkajší obrys domu (miestnosti sú diery).
    setHouse(fc) {
      const dom = fc.features.filter((f) => f.properties.category === "dom").map((f) => ({ type: "Feature", properties: {},
        geometry: geomToLngLat({ type: "MultiPolygon", coordinates: f.geometry.coordinates.map((poly) => [poly[0]]) }) }));
      ready.then(() => map.getSource("house").setData({ type: "FeatureCollection", features: dom }));
    },
    setGarden(g) {
      ready.then(() => {
        const species = new Map(g.species.map((s) => [s.id, s]));
        const live = g.features.filter((r) => !r.voided && !r.validTo);
        const fc = (list) => ({ type: "FeatureCollection", features: list.map((f) => ({
          type: "Feature", geometry: geomToLngLat(f.geometry), properties: { id: f.id, kind: "feature", type: f.type, name: f.name || f.type } })) });
        map.getSource("plot").setData(fc(live.filter((f) => f.type === "plot")));
        map.getSource("features").setData(fc(live.filter((f) => f.type !== "plot")));
        const plants = g.plants.filter((p) => !p.voided);
        const props = (p) => ({ id: p.id, kind: "plant", status: p.status, text: plantText(p, species.get(p.speciesId)) });
        map.getSource("crowns").setData({ type: "FeatureCollection", features: plants.map((p) => {
          const size = p.sizes?.at(-1)?.crown_m || species.get(p.speciesId)?.typicalCrown_m || 2;
          return { type: "Feature", geometry: circle(p.position.x, p.position.y, size / 2), properties: props(p) };
        }) });
        map.getSource("stems").setData({ type: "FeatureCollection", features: plants.map((p) => ({
          type: "Feature", geometry: { type: "Point", coordinates: toLngLat([p.position.x, p.position.y]) }, properties: props(p) })) });
        map.getSource("refs").setData({ type: "FeatureCollection", features: g.refPoints.filter((r) => !r.voided).map((r) => ({
          type: "Feature", geometry: { type: "Point", coordinates: toLngLat([r.x, r.y]) }, properties: { id: r.id, kind: "ref", text: r.label } })) });
        if (!view && plants.length) {
          const house = g.refPoints.filter((r) => r.kind === "roh_domu" && !r.voided).map((r) => toLngLat([r.x, r.y]));
          view = plotView(map, plants.map((p) => toLngLat([p.position.x, p.position.y])), house);
          map.jumpTo(view);
        }
      });
    },
    select(id) { ready.then(() => map.setFilter("crowns-sel", ["==", ["get", "id"], id || ""])); },
    onPick(cb) {
      ready.then(() => map.on("click", (e) => {
        if (map._editing) return;
        if (this.pick3d) { cb(this.pick3d(e.point)); return; } // 3D pohľad (view3d.js)
        const { x, y } = e.point;
        const under = map.queryRenderedFeatures(e.point, { layers: ["stems", "crowns-fill", "features-fill"] });
        // Koruna stromu nesmie zakryť záhradku ani fóliovník pod ňou, strom sa tam otvorí kmeňom.
        const hit = map.queryRenderedFeatures([[x - 10, y - 10], [x + 10, y + 10]], { layers: ["refs"] })[0]
          || under.find((f) => f.layer.id === "stems") || under.find((f) => f.properties.type in BED_TYPES) || under[0];
        // Pri pohľade zďaleka sú rohy domu hneď pri sebe, vtedy má prednosť dom.
        const house = map.queryRenderedFeatures(e.point, { layers: ["house-fill"] }).length > 0;
        if (house && (!hit || (hit.properties.kind === "ref" && map.getZoom() < 18.5))) { cb({ kind: "house" }); return; }
        cb(hit ? hit.properties : null);
      }));
    },
  };
}

// Pohľad na celý pozemok: dlhá os zvisle, dom (ulica) dole.
function plotView(map, pts, anchors) {
  const all = [...pts, ...anchors];
  const c = all.reduce((a, p) => [a[0] + p[0] / all.length, a[1] + p[1] / all.length], [0, 0]);
  const kx = Math.cos((c[1] * Math.PI) / 180) * 111320, ky = 110540;
  const xy = (p) => [(p[0] - c[0]) * kx, (p[1] - c[1]) * ky];
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of all.map(xy)) { sxx += p[0] * p[0]; syy += p[1] * p[1]; sxy += p[0] * p[1]; }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let u = [Math.cos(ang), Math.sin(ang)];
  if (anchors.length) {
    const a = xy(anchors[0]);
    if (a[0] * u[0] + a[1] * u[1] > 0) u = [-u[0], -u[1]];
  }
  const v = [-u[1], u[0]];
  const along = all.map((p) => { const q = xy(p); return q[0] * u[0] + q[1] * u[1]; });
  const across = all.map((p) => { const q = xy(p); return q[0] * v[0] + q[1] * v[1]; });
  // rezerva: dole 20 m (dom, legenda), hore a do strán 6 m
  const [a0, a1, b0, b1] = [Math.min(...along) - 20, Math.max(...along) + 6, Math.min(...across) - 6, Math.max(...across) + 6];
  const ma = (a0 + a1) / 2, mb = (b0 + b1) / 2;
  const center = [c[0] + (u[0] * ma + v[0] * mb) / kx, c[1] + (u[1] * ma + v[1] * mb) / ky];
  const { width, height } = map.getContainer().getBoundingClientRect();
  const mpp = Math.max((a1 - a0) / height, (b1 - b0) / width);
  const zoom = Math.log2((40075016.686 * Math.cos((c[1] * Math.PI) / 180)) / (512 * mpp));
  return { center, zoom, bearing: (Math.atan2(u[0], u[1]) * 180) / Math.PI };
}

export class ButtonControl {
  constructor(label, title, onClick) { Object.assign(this, { label, title, onClick }); }
  onAdd() {
    this.el = document.createElement("div");
    this.el.className = "maplibregl-ctrl maplibregl-ctrl-group";
    this.el.innerHTML = `<button type="button" title="${this.title}" aria-label="${this.title}" style="font-size:17px">${this.label}</button>`;
    this.el.firstChild.onclick = this.onClick;
    return this.el;
  }
  onRemove() { this.el.remove(); }
}
