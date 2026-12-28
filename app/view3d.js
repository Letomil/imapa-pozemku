// Skúška 3D pohľadu (IM18): terén z DMR, stromy a dom ako telesá priamo v MapLibre, bez ďalšej knižnice.
// Načíta sa až po zapnutí v menu. Po vypnutí odstráni všetko, čo do mapy pridal.
import { STATUS } from "./config.js";
import { toLngLat, toSJTSK, geomToLngLat, circle } from "./geo.js";

const HOUSE_H = 4; // výška domu nad podlahou v m, zatiaľ plochá strecha
const PITCH = 60, MAX_PITCH = 75;
const TEST_TREES = 100, TEST_MS = 8000;
// MapLibre osadí teleso podľa výšky v jeho strede, zvlášť v každej dlaždici, kam zasahuje. Aby to vyšlo rovnako
// (inak má dom na hranici dlaždíc dve strechy), dom je vo väčších dlaždiciach (HOUSE_ZOOM, presnosť 0,1 m), aby ho
// ich okraj neodrezal, a výšky celého pozemku sú v jednej dlaždici: 1024 px pri zoome 13 je asi 3 m na bod.
const DEM_ZOOM = 13, HOUSE_ZOOM = 15, SOLID = { type: "geojson", tolerance: 0 };
const LAYERS = ["house-3d", "trees-3d"], SOURCES = ["house-3d", "trees-3d", "dmr"];
const TRUNK = "#6d4c41", SKY = "#cfe8f7";

// ---------- Terén ----------
// Výšky sú len v úzkom páse. Okolo sa dopočítajú váženým priemerom okrajov pásu a ešte ďalej
// ostáva posledná hodnota, takže povrch je všade spojitý: žiadna stena ani diera.
export function heightField({ points, step_m: step }, margin = 100) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs) - margin, y0 = Math.min(...ys) - margin;
  const w = Math.round((Math.max(...xs) + margin - x0) / step) + 1, h = Math.round((Math.max(...ys) + margin - y0) / step) + 1;
  const grid = new Float32Array(w * h).fill(NaN);
  const cells = points.map(([x, y, z]) => ({ i: Math.round((x - x0) / step), j: Math.round((y - y0) / step), z }));
  for (const c of cells) grid[c.j * w + c.i] = c.z;
  const known = grid.slice();
  const edge = cells.filter(({ i, j }) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => Number.isNaN(known[(j + b) * w + i + a])));
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    if (!Number.isNaN(known[j * w + i])) continue;
    let sw = 0, sz = 0;
    for (const e of edge) {
      const d2 = (e.i - i) ** 2 + (e.j - j) ** 2, q = 1 / (d2 * d2);
      sw += q; sz += q * e.z;
    }
    grid[j * w + i] = sz / sw;
  }
  return (x, y) => {
    const fi = Math.min(Math.max((x - x0) / step, 0), w - 1.001), fj = Math.min(Math.max((y - y0) / step, 0), h - 1.001);
    const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j, k = j * w + i;
    return (grid[k] * (1 - u) + grid[k + 1] * u) * (1 - v) + (grid[k + w] * (1 - u) + grid[k + w + 1] * u) * v;
  };
}

// Dlaždice výšok (kódovanie terrarium) pre raster-dem. Na malom území stačí lineárny prevod Mercator → S-JTSK.
function demProtocol(zAt, base, center) {
  const merc = (ll) => maplibregl.MercatorCoordinate.fromLngLat(ll);
  const c = merc(toLngLat(center)), d = 1e-6;
  const at = (x, y) => toSJTSK(new maplibregl.MercatorCoordinate(x, y).toLngLat().toArray());
  const o = at(c.x, c.y), px = at(c.x + d, c.y), py = at(c.x, c.y + d);
  const A = [(px[0] - o[0]) / d, (py[0] - o[0]) / d, (px[1] - o[1]) / d, (py[1] - o[1]) / d];
  return async ({ url }) => {
    const [z, tx, ty] = url.split("://")[1].split("/").map(Number), size = 2 ** z, N = z === DEM_ZOOM ? 1024 : 256;
    const img = new ImageData(N, N);
    for (let r = 0, k = 0; r < N; r++) for (let s = 0; s < N; s++, k += 4) {
      const dx = (tx + (s + 0.5) / N) / size - c.x, dy = (ty + (r + 0.5) / N) / size - c.y;
      const v = zAt(o[0] + A[0] * dx + A[1] * dy, o[1] + A[2] * dx + A[3] * dy) - base + 32768;
      img.data[k] = v >> 8; img.data[k + 1] = v & 255; img.data[k + 2] = (v % 1) * 256; img.data[k + 3] = 255;
    }
    return { data: await createImageBitmap(img, { premultiplyAlpha: "none", colorSpaceConversion: "none" }) };
  };
}

// ---------- Stromy ----------
// Tvar koruny: polomery vrstiev zdola nahor ako podiel polomeru koruny; from = kde koruna začína (podiel výšky).
const SHAPES = {
  gulata: { from: 0.25, r: [0.62, 0.95, 1, 0.82, 0.45] },
  kuzel: { from: 0.18, r: [1, 0.8, 0.6, 0.4, 0.18] },
  ker: { from: 0, r: [0.8, 1, 0.7] },
  palmeta: { from: 0.2, r: [1, 1, 1] },
};
const shade = (hex, k) => "#" + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).toString(16).padStart(2, "0")).join("");

function treeModel(p, species) {
  const size = p.sizes?.at(-1), h = size?.height_m || species?.typicalHeight_m || 3;
  const r = (size?.crown_m || species?.typicalCrown_m || 2) / 2, color = STATUS[p.status]?.color || "#ffffff";
  const tr = Math.max(0.12, Math.min(0.3, h * 0.025));
  const { x, y } = p.position, base = { id: p.id, x, y };
  if (p.status === "vyrubany") return { ...base, parts: [{ r: Math.max(tr, 0.25), z0: 0, z1: 0.4, color }] }; // len peň
  const s = SHAPES[species?.shape3d] || SHAPES.gulata, z = h * s.from, dz = (h - z) / s.r.length;
  const parts = s.r.map((k, i) => ({ r: r * k, z0: z + i * dz, z1: z + (i + 1) * dz, color: shade(color, 0.72 + (0.4 * i) / s.r.length) }));
  if (z > 0) parts.unshift({ r: tr, z0: 0, z1: z + dz / 2, color: TRUNK });
  return { ...base, parts };
}

// Vymyslené stromy na skúšku výkonu, len v pamäti: medzi susednými skutočnými stromami.
function extraTrees(plants, total) {
  const out = [];
  for (let k = 0; plants.length > 1 && plants.length + out.length < total; k++) {
    const a = plants[k % plants.length], b = plants[(k + 1 + Math.floor(k / plants.length)) % plants.length];
    out.push({ ...a, id: null, position: { x: (a.position.x + b.position.x) / 2, y: (a.position.y + b.position.y) / 2 } });
  }
  return out;
}

export function createView3d({ mapView, store, terrain, footprint }) {
  const { map } = mapView;
  const zAt = heightField(terrain);
  const base = Math.floor(Math.min(...terrain.points.map((p) => p[2]))); // výšky v mape sú od najnižšieho bodu
  const mid = (k) => { const v = terrain.points.map((p) => p[k]); return (Math.min(...v) + Math.max(...v)) / 2; };
  maplibregl.addProtocol("dmr", demProtocol(zAt, base, [mid(0), mid(1)]));

  const houseRings = footprint.features.filter((f) => f.properties.category === "dom").flatMap((f) => f.geometry.coordinates.map((poly) => poly[0]));
  const corners = houseRings.flatMap((ring) => ring.slice(1)); // priemer rohov je stred, podľa ktorého MapLibre teleso osadí
  const houseC = [0, 1].map((k) => corners.reduce((sum, p) => sum + p[k], 0) / corners.length);
  const houseTop = store.garden.site.house.zFloorBpv + HOUSE_H;

  let on = false, trees = [], extra = 0, panel = null;

  function drawTrees() {
    const species = new Map(store.garden.species.map((s) => [s.id, s]));
    const plants = store.garden.plants.filter((p) => !p.voided);
    trees = [...plants, ...extraTrees(plants, extra)].map((p) => treeModel(p, species.get(p.speciesId)));
    map.getSource("trees-3d")?.setData({ type: "FeatureCollection", features: trees.flatMap((t) => t.parts.map((q) => ({
      type: "Feature", geometry: circle(t.x, t.y, q.r, 10), properties: { z0: q.z0, z1: q.z1, color: q.color } }))) });
    return plants.length;
  }
  const onChange = () => { drawTrees(); };

  // ---------- Klik ----------
  // queryRenderedFeatures pri telesách a bodoch neráta s výškou terénu, preto sa premietnu na obrazovku tu.
  // Spoľahlivé je len pre plochy ležiace na teréne. Vráti to isté čo klik v 2D: { kind, id } alebo null.
  // transform je vnútorná časť MapLibre 4.7.1: pri zmene verzie treba klikanie skontrolovať.
  function pick(point) {
    // Pri pohľade zďaleka sú rohy domu hneď pri sebe, vtedy má prednosť dom (ako v 2D).
    const solid = pickSolid(point), ref = pickRef(point);
    if (ref && (!solid || map.getZoom() >= 18.5)) return ref;
    return solid || map.queryRenderedFeatures(point, { layers: ["crowns-fill", "features-fill"] })[0]?.properties || null;
  }

  function pickRef(point) {
    const near = store.garden.refPoints.filter((r) => !r.voided)
      .map((r) => ({ id: r.id, d: map.project(toLngLat([r.x, r.y])).dist(point) })).sort((a, b) => a.d - b.d)[0];
    return near && near.d < 14 ? { kind: "ref", id: near.id } : null;
  }

  function pickSolid(point) {
    const t = map.transform, m = t.pixelMatrix3D;
    const project = (x, y, z) => {
      const c = maplibregl.MercatorCoordinate.fromLngLat(toLngLat([x, y])), a = c.x * t.worldSize, b = c.y * t.worldSize;
      const w = m[3] * a + m[7] * b + m[11] * z + m[15];
      return { x: (m[0] * a + m[4] * b + m[8] * z + m[12]) / w, y: (m[1] * a + m[5] * b + m[9] * z + m[13]) / w, w };
    };
    const perM = t.cameraToCenterDistance * t._pixelPerMeter; // veľkosť 1 m v pixeloch = perM / w
    const flat = Math.max(Math.cos((map.getPitch() * Math.PI) / 180), 0.15); // vodorovný kruh je pri sklone sploštený
    let best = null;
    const hit = (w, props) => { if (w > 0 && (!best || w < best.w)) best = { w, props }; };
    for (const tree of trees) {
      if (!tree.id) continue;
      const g = zAt(tree.x, tree.y) - base;
      for (const q of tree.parts) {
        const a = project(tree.x, tree.y, g + q.z0), b = project(tree.x, tree.y, g + q.z1), r = Math.max((q.r * perM) / a.w, 6);
        const dy = Math.max(b.y - point.y, 0, point.y - a.y) / flat;
        if (Math.hypot(point.x - (a.x + b.x) / 2, dy) < r) hit(a.w, { kind: "plant", id: tree.id });
      }
    }
    const ground = zAt(...houseC) - base - 1;
    for (const ring of houseRings) {
      const lo = ring.map((p) => project(p[0], p[1], ground)), hi = ring.map((p) => project(p[0], p[1], houseTop - base));
      const faces = [hi, ...ring.slice(1).map((_, i) => [lo[i], lo[i + 1], hi[i + 1], hi[i]])];
      for (const f of faces) if (inside(point, f)) hit(Math.min(...f.map((p) => p.w)), { kind: "house" });
    }
    return best?.props;
  }

  // ---------- Snímky za sekundu ----------
  let gaps = [], last = 0, frames = null, shown = 0;
  function onRender() {
    // MapLibre 4.7.1 prehliadne, že sa zmenili dlaždice terénu, a klik do zeme by vrátil posunuté miesto.
    map.painter.terrainFacilitator.dirty = true;
    const now = performance.now(), gap = now - last;
    last = now;
    if (gap > 500) return; // mapa stála
    frames?.push(gap);
    gaps.push(gap);
    if (gaps.length > 60) gaps.shift();
    if (now - shown > 300 && gaps.length > 5) { shown = now; panel.querySelector("b").textContent = Math.round((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)); }
  }

  const settled = () => new Promise((res) => {
    const t = setTimeout(res, 4000);
    map.once("idle", () => { clearTimeout(t); res(); });
    map.triggerRepaint();
  });

  // Otočí mapu dokola a vráti priemer a najpomalších 5 % snímok (oboje v snímkach za sekundu).
  async function spin(signal) {
    await settled();
    const b0 = map.getBearing(), t0 = performance.now();
    frames = [];
    await new Promise((res) => (function step() {
      const k = (performance.now() - t0) / TEST_MS;
      if (signal.aborted || k >= 1) { res(); return; }
      map.setBearing(b0 + 360 * k);
      requestAnimationFrame(step);
    })());
    const f = frames.slice(1).sort((a, b) => a - b);
    frames = null;
    if (signal.aborted) return null;
    map.setBearing(b0);
    if (!f.length) return { avg: 0, low: 0 };
    return { avg: Math.round((1000 * f.length) / f.reduce((a, b) => a + b, 0)), low: Math.round(1000 / f[Math.floor(f.length * 0.95)]) };
  }

  let test = null;
  async function measure() {
    if (test || map._editing) return;
    const ctl = (test = new AbortController()), out = panel.querySelector("output"), btn = panel.querySelector("button");
    const stop = () => ctl.abort(), canvas = map.getCanvasContainer();
    canvas.addEventListener("pointerdown", stop);
    btn.disabled = true;
    const lines = [];
    for (const n of [0, TEST_TREES]) {
      extra = n;
      drawTrees();
      out.textContent = [...lines, `Meriam ${trees.length} stromov…`].join("\n");
      const r = await spin(ctl.signal);
      if (!r) { lines.push("Meranie prerušené."); break; }
      lines.push(`${trees.length} stromov: priemer ${r.avg}, najpomalšie ${r.low}`);
    }
    canvas.removeEventListener("pointerdown", stop);
    test = null;
    extra = 0;
    if (!on) return;
    drawTrees();
    out.textContent = lines.join("\n");
    btn.disabled = false;
  }

  // Skloniť až keď sú výšky načítané, inak si MapLibre 4.7.1 počas animácie zapamätá výšku 0
  // a otáča sa okolo bodu pod zemou.
  let tilted = false;
  function onDem(e) {
    if (tilted || e.sourceId !== "dmr" || !e.tile) return;
    tilted = true;
    map.easeTo({ pitch: PITCH, duration: 800, freezeElevation: true });
  }

  function enable() {
    tilted = false;
    on = true;
    map.addSource("dmr", { type: "raster-dem", tiles: ["dmr://{z}/{x}/{y}"], tileSize: 256, maxzoom: DEM_ZOOM, encoding: "terrarium" });
    map.addSource("trees-3d", { ...SOLID, data: { type: "FeatureCollection", features: [] } });
    map.addSource("house-3d", { ...SOLID, maxzoom: HOUSE_ZOOM, data: { type: "Feature", properties: {},
      geometry: geomToLngLat({ type: "MultiPolygon", coordinates: houseRings.map((ring) => [ring]) }) } });
    map.addLayer({ id: "house-3d", type: "fill-extrusion", source: "house-3d",
      paint: { "fill-extrusion-color": "#e8d5c4", "fill-extrusion-height": houseTop - zAt(...houseC) } }, "labels");
    map.addLayer({ id: "trees-3d", type: "fill-extrusion", source: "trees-3d",
      paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-base": ["get", "z0"], "fill-extrusion-height": ["get", "z1"] } }, "labels");
    drawTrees();
    store.addEventListener("change", onChange);
    map._elevationFreeze = false; // ostáva zapnuté po animácii, ktorú prerušilo vypnutie 3D
    map.setTerrain({ source: "dmr" });
    map.setMaxPitch(MAX_PITCH);
    map.getContainer().style.background = SKY; // nad obzorom je plátno mapy priehľadné
    map.dragRotate._mousePitch.enable(); // na počítači sklon pravým tlačidlom, na telefóne dvoma prstami
    map.on("data", onDem);
    mapView.pick3d = pick;
    panel = document.createElement("div");
    panel.id = "fps";
    panel.innerHTML = `<span><b>–</b> snímok/s</span><button type="button">Zmerať</button><output></output>`;
    panel.querySelector("button").onclick = measure;
    document.body.append(panel);
    gaps = [];
    map.on("render", onRender);
  }

  function disable() {
    on = false;
    test?.abort();
    map.off("render", onRender);
    map.off("data", onDem);
    panel?.remove();
    mapView.pick3d = null;
    store.removeEventListener("change", onChange);
    map.stop();
    map.setTerrain(null);
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
    map.dragRotate._mousePitch.disable();
    map.jumpTo({ pitch: 0 });
    map.setMaxPitch(null);
    map.getContainer().style.background = "";
  }

  return {
    get on() { return on; },
    toggle(want) {
      if (want === on) return;
      if (!want) { disable(); return; }
      try { enable(); } catch (e) { disable(); throw e; } // nenechať mapu napoly v 3D
    },
  };
}

function inside(p, ring) {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}
