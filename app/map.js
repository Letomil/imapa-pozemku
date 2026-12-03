// Mapa: ortofoto ZBGIS, hranice KN, objekty a rastliny. maplibregl je globálny (UMD z CDN).
import { CONFIG, STATUS, FEATURE_COLOR } from "./config.js";
import { fcToLngLat, geomToLngLat, circle, toLngLat } from "./geo.js";

const empty = { type: "FeatureCollection", features: [] };
const match = (prop, table, key, fallback) => ["match", ["get", prop], ...Object.entries(table).flatMap(([k, v]) => [k, key ? v[key] : v]), fallback];

export function createMap(container) {
  const map = new maplibregl.Map({
    container,
    style: {
      version: 8,
      glyphs: CONFIG.glyphs,
      sources: {
        orto: { type: "raster", tiles: [CONFIG.orthoTiles], tileSize: 256, maxzoom: 19, minzoom: 7, bounds: [16.8, 47.7, 22.6, 49.7],
          attribution: "Ortofoto, kataster © <a href=\"https://www.geoportal.sk\">ÚGKK SR</a>, CC BY 4.0" },
      },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#cfd8dc" } },
        { id: "orto", type: "raster", source: "orto" },
      ],
    },
    center: [19.5, 48.7], zoom: 7, maxZoom: 23,
    attributionControl: { compact: true },
    dragRotate: true, pitchWithRotate: false,
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-right");
  map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true }), "top-right");
  map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

  const ready = new Promise((res) => map.on("load", res));
  ready.then(() => {
    for (const id of ["parcels", "house", "features", "crowns", "stems"]) map.addSource(id, { type: "geojson", data: empty });
    map.addLayer({ id: "parcels-line", type: "line", source: "parcels",
      paint: { "line-color": "#ffeb3b", "line-width": 2, "line-dasharray": [3, 2] } });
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
  });

  let view = null;
  map.addControl(new HomeControl(() => view && map.easeTo(view)), "top-right");
  return {
    map, ready,
    setParcels(fc) { ready.then(() => map.getSource("parcels").setData(fcToLngLat(fc))); },
    // Z pôdorysu modelu domu len vonkajší obrys domu (miestnosti sú diery).
    setHouse(fc) {
      const dom = fc.features.filter((f) => f.properties.category === "dom").map((f) => ({ type: "Feature", properties: {},
        geometry: geomToLngLat({ type: "MultiLineString", coordinates: f.geometry.coordinates.map((poly) => poly[0]) }) }));
      ready.then(() => map.getSource("house").setData({ type: "FeatureCollection", features: dom }));
    },
    setGarden(g) {
      ready.then(() => {
        const species = new Map(g.species.map((s) => [s.id, s]));
        const live = (r) => !r.voided && !r.validTo;
        map.getSource("features").setData({ type: "FeatureCollection", features: g.features.filter(live).map((f) => ({
          type: "Feature", geometry: geomToLngLat(f.geometry), properties: { id: f.id, kind: "feature", type: f.type, name: f.name || f.type } })) });
        const plants = g.plants.filter((p) => !p.voided);
        const props = (p) => {
          const sp = species.get(p.speciesId);
          return { id: p.id, kind: "plant", status: p.status, text: sp ? `${p.label} ${sp.name}` : p.label };
        };
        map.getSource("crowns").setData({ type: "FeatureCollection", features: plants.map((p) => {
          const size = p.sizes?.at(-1)?.crown_m || species.get(p.speciesId)?.typicalCrown_m || 2;
          return { type: "Feature", geometry: circle(p.position.x, p.position.y, size / 2), properties: props(p) };
        }) });
        map.getSource("stems").setData({ type: "FeatureCollection", features: plants.map((p) => ({
          type: "Feature", geometry: { type: "Point", coordinates: toLngLat([p.position.x, p.position.y]) }, properties: props(p) })) });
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
        const hit = map.queryRenderedFeatures(e.point, { layers: ["stems", "crowns-fill", "features-fill"] })[0];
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

class HomeControl {
  constructor(onClick) { this.onClick = onClick; }
  onAdd() {
    this.el = document.createElement("div");
    this.el.className = "maplibregl-ctrl maplibregl-ctrl-group";
    this.el.innerHTML = '<button type="button" title="Celý pozemok" aria-label="Celý pozemok" style="font-size:17px">⌂</button>';
    this.el.firstChild.onclick = this.onClick;
    return this.el;
  }
  onRemove() { this.el.remove(); }
}
