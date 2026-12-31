// Skúška 3D pohľadu (IM18, IM19, IM30): terén z DMR priamo v MapLibre, stromy, dom a záhradka cez three.js (trees3d.js, house3d.js, plants3d.js).
// Načíta sa až po zapnutí v menu. Po vypnutí odstráni všetko, čo do mapy pridal.
import { STATUS, SUN } from "./config.js";
import { toLngLat, toSJTSK, geomToLngLat } from "./geo.js";
import { createTreeLayer, treeModel } from "./trees3d.js";
import { readHouse, houseMesh } from "./house3d.js";
import { createPlants } from "./plants3d.js";
import { bedFeatures, bedFrame } from "./beds.js";
import { bedModel, bedOwners, outline, toMap, insideRing, toDay, toIso } from "./beds-calc.js";
import { BED_TYPES } from "./beds-data.js";
import { createDayBar } from "./day.js";
import { tuneTerrain, calmScale, createSharpness } from "./speed3d.js";

const HOUSE_H = 4; // výška náhradného hranola nad podlahou v m, keď model domu chýba alebo je starý
const PITCH = 60, MAX_PITCH = 75;
const TEST_TREES = 100, TEST_MS = 8000;
// Náhradný hranol domu: MapLibre osadí teleso podľa výšky v jeho strede, zvlášť v každej dlaždici, kam zasahuje. Aby to vyšlo rovnako
// (inak má dom na hranici dlaždíc dve strechy), dom je vo väčších dlaždiciach (HOUSE_ZOOM, presnosť 0,1 m), aby ho
// ich okraj neodrezal, a výšky celého pozemku sú v jednej dlaždici: 1024 px pri zoome 13 je asi 3 m na bod.
const DEM_ZOOM = 13, DEM_SIZE = 1024, HOUSE_ZOOM = 15, EMPTY = { type: "FeatureCollection", features: [] };
const LAYERS = ["beds-3d", "paving-3d", "shadows-3d", "status-3d", "house-3d", "trees-3d"], SOURCES = ["beds-3d", "paving-3d", "shadows-3d", "house-3d", "dmr"];
const FLAT_HOUSE = ["house-fill", "house-line"]; // obrys domu z 2D, v 3D by trčal spod múrov
// Farebné plochy, ktoré v 3D nahradí dlažba a model. Ostávajú priehľadné, aby sa na ne dalo kliknúť.
const COVERED = ["spevnena_plocha", "terasa", "letna_kuchyna", ...Object.keys(BED_TYPES)], NO_LINE = ["letna_kuchyna", ...Object.keys(BED_TYPES)];
const BED_PARTS = Object.values(BED_TYPES).map((t) => t.part);
const SOIL = "#6b5544", PLAY_DAY_MS = 40; // farba hliny na teréne, prehrávanie: ms na deň
const SKY = "#cfe8f7";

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

// Výšky v mape majú bod len každé asi 3 m, preto by sa svah za múrikom záhradky rozlial cez jej roh dovnútra.
// Body, ktoré na záhradku ešte dosiahnu, preto nesmú byť vyššie než tesne pod hlinou. Terén sa tým nikde nezvýši.
function belowSoil(zAt, parts, lat) {
  const reach = (40075016.686 * Math.cos((lat * Math.PI) / 180) * Math.SQRT2) / (2 ** DEM_ZOOM * DEM_SIZE), UNDER = 0.06;
  const beds = parts.filter((p) => p.soil !== null).map((part) => {
    const tris = part.meshes.flatMap(({ pos }) => pos.flatMap((_, i) => (i % 3 ? [] : [pos.slice(i, i + 3)]))), all = tris.flat();
    const [x, y] = [0, 1].map((k) => (Math.min(...all.map((p) => p[k])) + Math.max(...all.map((p) => p[k]))) / 2);
    return { tris, x, y, r: Math.max(...all.map((p) => Math.hypot(p[0] - x, p[1] - y))) + reach, top: part.soil - UNDER };
  });
  const near = (x, y, tri) => insideRing([x, y], tri) || tri.some((a, i) => {
    const b = tri[(i + 1) % 3], dx = b[0] - a[0], dy = b[1] - a[1], k = Math.min(Math.max(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0), 1);
    return Math.hypot(x - a[0] - k * dx, y - a[1] - k * dy) < reach;
  });
  return (x, y) => {
    const z = zAt(x, y), bed = beds.find((b) => z > b.top && Math.hypot(x - b.x, y - b.y) < b.r && b.tris.some((t) => near(x, y, t)));
    return bed ? bed.top : z;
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
    const [z, tx, ty] = url.split("://")[1].split("/").map(Number), size = 2 ** z, N = z === DEM_ZOOM ? DEM_SIZE : 256;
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
// Tieň na zemi: elipsa pretiahnutá od slnka, vystretá po teréne.
function shadow(t) {
  const len = Math.hypot(SUN[0], SUN[1]), ux = -SUN[0] / len, uy = -SUN[1] / len, reach = (t.h * len) / SUN[2];
  const c = t.blobs.length ? reach * 0.5 : reach * 0.4, a = t.blobs.length ? t.r + reach * 0.22 : reach * 0.4, b = t.blobs.length ? t.r * 0.95 : 0.2;
  const ring = Array.from({ length: 25 }, (_, i) => { const k = (i % 24) * 0.2618, p = c + Math.cos(k) * a, q = Math.sin(k) * b; return toLngLat([t.x + ux * p - uy * q, t.y + uy * p + ux * q]); });
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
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

export function createView3d({ mapView, store, source, terrain, footprint, bedStore, day }) {
  const { map } = mapView;
  let zAt = heightField(terrain);
  const base = Math.floor(Math.min(...terrain.points.map((p) => p[2]))); // výšky v mape sú od najnižšieho bodu
  const mid = (k) => { const v = terrain.points.map((p) => p[k]); return (Math.min(...v) + Math.max(...v)) / 2; };
  const center = [mid(0), mid(1)], treeLayer = createTreeLayer("trees-3d", center, (x, y) => zAt(x, y) - base);
  maplibregl.addProtocol("dmr", demProtocol((x, y) => zAt(x, y), base, center));

  const houseRings = footprint.features.filter((f) => f.properties.category === "dom").flatMap((f) => f.geometry.coordinates.map((poly) => poly[0]));
  const corners = houseRings.flatMap((ring) => ring.slice(1)); // priemer rohov je stred, podľa ktorého MapLibre teleso osadí
  const houseC = [0, 1].map((k) => corners.reduce((sum, p) => sum + p[k], 0) / corners.length);
  const houseTop = store.garden.site.house.zFloorBpv + HOUSE_H;

  const plants = createPlants(treeLayer);
  let on = false, trees = [], extra = 0, panel = null, undo = [], sharp = null;

  // ---------- Dom ----------
  // faces: rovinné plochy na klikanie, body v S-JTSK a výška od nuly mapy.
  // Časť domu s vlastným záznamom v mape (owner.props) otvorí jeho kartu.
  let house = null, houseLoad = null, faces = [], flatPaint = null, decor = null;

  function loadHouse() {
    const { house: site } = store.garden.site;
    return houseLoad ||= source.loadBinary(site.model).then((buffer) => {
      house = readHouse(buffer, site);
      faces = house.parts.flatMap((part) => {
        const feature = part.category !== "dom" && store.garden.features.find((f) => f.type === part.category && !f.voided && !f.validTo);
        // Letná kuchyňa a schody majú vlastnú kartu ako v 2D. Okolie bez záznamu len zakrýva dom za sebou (props null).
        part.owner = { props: feature ? { kind: "feature", id: feature.id } : ["dom", "letna_kuchyna"].includes(part.category) ? { kind: "house" } : null };
        // Fólia zachytí klik, len keď má fóliovník plán, inak ho prepustí ako trámy.
        const surfaces = (list, through) => list.flatMap(({ pos }) => pos.flatMap((_, i) => (i % 3 ? [] : [{ owner: part.owner, through, points: pos.slice(i, i + 3).map(([x, y, z]) => [x, y, z - base]) }])));
        return [...surfaces(part.meshes, false), ...(BED_PARTS.includes(part.category) ? surfaces(part.through, true) : [])];
      });
      treeLayer.add(houseMesh({ parts: house.parts.filter((p) => !p.decor) }, center, base));
      if (house.parts.some((p) => p.decor)) treeLayer.add(decor = houseMesh({ parts: house.parts.filter((p) => p.decor) }, center, base));
      // Hrany záhradky a schodov by riedka mriežka výšok rozmazala do svahu. Prejaví sa pri zapnutí 3D.
      const patch = (p) => house.ground.find((q) => inside({ x: p[0], y: p[1] }, q.ring.map(([x, y]) => ({ x, y }))));
      zAt = belowSoil(heightField({ ...terrain, points: terrain.points.map((p) => [p, patch(p)]).filter(([, q]) => !q || q.z !== null).map(([p, q]) => (q ? [p[0], p[1], q.z] : p)) }), house.parts, toLngLat(center)[1]);
      if (on) { drawHouse(); drawBeds(); }
    }).catch((e) => {
      console.warn("Model domu", e);
      houseLoad = null; // pri ďalšom zapnutí skúsiť znova
      if (on) drawBox();
    });
  }

  // Dlažba a tieň domu na teréne, bez zafarbenia plôch z 2D pod nimi.
  function drawHouse() {
    if (!house) return;
    drawShadows();
    map.getSource("paving-3d").setData({ type: "FeatureCollection", features: house.paving.map((p) => ({ type: "Feature", properties: { color: p.color }, geometry: geomToLngLat({ type: "MultiPolygon", coordinates: p.polys }) })) });
    flatPaint ||= [["features-fill", "fill-opacity"], ["features-line", "line-opacity"]].map(([id, prop]) => [id, prop, map.getPaintProperty(id, prop)]);
    for (const [id, prop, value] of flatPaint) map.setPaintProperty(id, prop, ["match", ["get", "type"], id === "features-fill" ? COVERED : NO_LINE, 0, value ?? 1]);
  }

  function drawBox() {
    const lo = zAt(...houseC) - base - 1, hi = houseTop - base, at = (p, z) => [p[0], p[1], z];
    faces = houseRings.flatMap((ring) => [ring.map((p) => at(p, hi)), ...ring.slice(1).map((p, i) => [at(ring[i], lo), at(p, lo), at(p, hi), at(ring[i], hi)])]).map((points) => ({ owner: { props: { kind: "house" } }, points }));
    map.addSource("house-3d", { type: "geojson", tolerance: 0, maxzoom: HOUSE_ZOOM, data: { type: "Feature", properties: {},
      geometry: geomToLngLat({ type: "MultiPolygon", coordinates: houseRings.map((ring) => [ring]) }) } });
    map.addLayer({ id: "house-3d", type: "fill-extrusion", source: "house-3d",
      paint: { "fill-extrusion-color": "#e8d5c4", "fill-extrusion-height": houseTop - zAt(...houseC) } }, "trees-3d");
  }

  function drawShadows() {
    const dom = house ? [{ type: "Feature", properties: {}, geometry: geomToLngLat({ type: "MultiPolygon", coordinates: house.shadow }) }] : [];
    map.getSource("shadows-3d")?.setData({ type: "FeatureCollection", features: [...dom, ...trees.map(shadow)] });
  }

  function drawTrees() {
    const species = new Map(store.garden.species.map((s) => [s.id, s]));
    const plants = store.garden.plants.filter((p) => !p.voided);
    trees = [...plants, ...extraTrees(plants, extra)].map((p) => treeModel(p, species.get(p.speciesId)));
    treeLayer.setTrees(trees);
    drawShadows();
  }

  // ---------- Záhradky ----------
  // Záhradka a fóliovník v modeli domu majú hlinu vo výške modelu, iné sú na teréne a hlina je plocha na ňom.
  function drawBeds() {
    const soil = [], list = [], parts = house?.parts.filter((p) => BED_PARTS.includes(p.category)) || [];
    for (const p of parts) p.tris ||= p.meshes.flatMap(({ pos }) => pos.flatMap((_, i) => (i % 3 ? [] : [pos.slice(i, i + 3)])));
    const beds = (bedStore.garden ? bedFeatures(store.garden) : []).map((f) => {
      const frame = bedFrame(f, bedStore.garden), rings = outline(f.geometry, frame), pts = rings.flat(), mid = toMap(frame, [0, 1].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2));
      return { id: f.id, part: BED_TYPES[f.type].part, mid, f, frame, rings };
    }), owners = bedOwners(beds, parts);
    for (const p of parts) p.owner.props = owners.owner.has(p) ? { kind: "feature", id: owners.owner.get(p) } : null;
    for (const { f, frame, rings } of beds) {
      const top = owners.soil.get(f.id) ?? null;
      if (top === null) soil.push({ type: "Feature", properties: {}, geometry: geomToLngLat(f.geometry) });
      list.push({ id: f.id, plants: bedModel(bedStore.garden, f.id).plants, turn: (frame.rotationDeg * Math.PI) / 180,
        toScene: (x, y) => { const p = toMap(frame, [x, y]); return [p[0] - center[0], p[1] - center[1]]; },
        z: (x, y) => (top ?? zAt(...toMap(frame, [x, y]))) - base, inside: (x, y) => rings.some((r) => insideRing([x, y], r)) });
    }
    if (decor) decor.visible = !parts.some((p) => p.decor && p.owner.props); // ozdobné riadky len bez záznamu v mape
    map.getSource("beds-3d")?.setData({ type: "FeatureCollection", features: soil });
    plants.setBeds(list);
    showDayBar(list.length > 0);
  }

  // Zvolený deň: posúvatko dole na mape, ▶ prehrá rast do konca sezóny.
  let bar = null, playing = 0;
  function showDayBar(want) {
    if (want === !!bar) return;
    if (!want) { stopPlay(); bar.remove(); bar = null; return; }
    const el = document.createElement("div");
    el.id = "day3d";
    document.body.append(el);
    bar = createDayBar(el, day);
    const play = document.createElement("button");
    Object.assign(play, { type: "button", className: "play", textContent: "▶", title: "Prehrať rast" });
    el.querySelector(".dayrow").prepend(play);
    play.onclick = () => (playing ? stopPlay() : startPlay(play));
    el.addEventListener("pointerdown", (e) => { if (e.target !== play) stopPlay(); }, true);
  }
  function startPlay(button) {
    const from = toDay(day.value), y = Number(day.value.slice(0, 4)), stop = toDay(`${y}-11-25`), to = from < stop - 20 ? stop : toDay(`${y + 1}-11-25`), t0 = performance.now();
    button.textContent = "⏸";
    playing = requestAnimationFrame(function step(now) {
      const t = Math.min(from + Math.max(now - t0, 0) / PLAY_DAY_MS, to);
      day.set(toIso(t));
      if (t < to) playing = requestAnimationFrame(step); else stopPlay();
    });
  }
  function stopPlay() { cancelAnimationFrame(playing); playing = 0; const b = bar && document.querySelector("#day3d .play"); if (b) b.textContent = "▶"; }
  const onDay = () => plants.show(toDay(day.value));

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
    let best = null;
    const hit = (w, props) => { if (w > 0 && (!best || w < best.w)) best = { w, props }; };
    for (const tree of trees) {
      if (!tree.id) continue;
      const g = zAt(tree.x, tree.y) - base;
      for (const q of tree.blobs) {
        const c = project(tree.x + q.x, tree.y + q.y, g + q.z);
        if (Math.hypot(point.x - c.x, point.y - c.y) < (perM * (q.r + q.rz)) / 2 / c.w) hit(c.w, { kind: "plant", id: tree.id });
      }
      for (const q of tree.limbs) {
        const [a, b] = [q.a, q.b].map((p) => project(tree.x + p[0], tree.y + p[1], g + Math.max(p[2], 0)));
        const dx = b.x - a.x, dy = b.y - a.y, k = Math.min(Math.max(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0), 1);
        if (Math.hypot(point.x - a.x - k * dx, point.y - a.y - k * dy) < Math.max((perM * q.ra) / a.w, 6)) hit(a.w, { kind: "plant", id: tree.id });
      }
    }
    for (const q of plants.spheres) {
      const c = project(q.x + center[0], q.y + center[1], q.z);
      if (Math.hypot(point.x - c.x, point.y - c.y) < (perM * q.r) / c.w) hit(c.w, { kind: "feature", id: q.bed });
    }
    for (const { points, owner, through } of faces) {
      if (through && !owner.props) continue;
      const f = points.map((p) => project(...p));
      if (f.every((p) => p.w > 0) && inside(point, f)) hit(depthAt(point, f), owner.props);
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
      sharp?.reset(); // každé meranie začína s plným rozlíšením
      const r = await spin(ctl.signal), share = Math.round(100 * (sharp?.lowest ?? 1));
      if (!r) { lines.push("Meranie prerušené."); break; }
      lines.push(`${trees.length} stromov: priemer ${r.avg}, najpomalšie ${r.low}, rozlíšenie ${share < 100 ? `znížené na ${share} %` : "plné"}`);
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
    map.addSource("paving-3d", { type: "geojson", tolerance: 0, data: EMPTY });
    map.addSource("shadows-3d", { type: "geojson", data: EMPTY });
    map.addSource("beds-3d", { type: "geojson", tolerance: 0, data: EMPTY });
    map.addLayer({ id: "beds-3d", type: "fill", source: "beds-3d", paint: { "fill-color": SOIL, "fill-opacity": 0.95 } }, "features-fill");
    map.addLayer({ id: "paving-3d", type: "fill", source: "paving-3d", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.9, "fill-antialias": false } }, "features-fill");
    map.addLayer({ id: "shadows-3d", type: "fill", source: "shadows-3d", paint: { "fill-color": "#0d1a08", "fill-opacity": 0.3, "fill-antialias": false } }, "crowns-sel");
    // Koruny sú zelené, stav stromu ukazuje krúžok na zemi.
    map.addLayer({ id: "status-3d", type: "line", source: "crowns", paint: { "line-width": ["interpolate", ["linear"], ["zoom"], 17, 1.2, 20, 3.5],
      "line-color": ["match", ["get", "status"], ...Object.entries(STATUS).flatMap(([k, v]) => [k, v.color]), "#ffffff"] } }, "crowns-sel");
    map.addLayer(treeLayer.layer, "labels");
    for (const id of FLAT_HOUSE) map.setLayoutProperty(id, "visibility", "none");
    drawTrees();
    drawHouse();
    drawBeds();
    plants.show(toDay(day.value), true);
    loadHouse();
    store.addEventListener("change", drawTrees);
    store.addEventListener("change", drawBeds);
    bedStore.addEventListener("change", drawBeds);
    day.addEventListener("change", onDay);
    map._elevationFreeze = false; // ostáva zapnuté po animácii, ktorú prerušilo vypnutie 3D
    undo.push(calmScale(map, mapView.scale));
    map.setTerrain({ source: "dmr" });
    undo.push(tuneTerrain(map, "dmr"));
    sharp = createSharpness(map);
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
    store.removeEventListener("change", drawTrees);
    store.removeEventListener("change", drawBeds);
    bedStore.removeEventListener("change", drawBeds);
    day.removeEventListener("change", onDay);
    showDayBar(false);
    plants.stop();
    map.stop();
    sharp?.stop();
    sharp = null;
    for (const back of undo.splice(0).reverse()) back();
    map.setTerrain(null);
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
    for (const id of FLAT_HOUSE) map.setLayoutProperty(id, "visibility", "visible");
    for (const [id, prop, value] of flatPaint || []) map.setPaintProperty(id, prop, value);
    flatPaint = null;
    map.dragRotate._mousePitch.disable();
    map.jumpTo({ pitch: 0 });
    map.setMaxPitch(null);
    map.getContainer().style.background = "";
  }

  return {
    get on() { return on; },
    // Model domu upravuje aj terén, preto naň zapnutie chvíľu počká. Keď mešká, dokreslí sa neskôr.
    prepare: () => Promise.race([loadHouse(), new Promise((res) => setTimeout(res, 4000))]),
    toggle(want) {
      if (want === on) return;
      if (!want) { disable(); return; }
      try { enable(); } catch (e) { disable(); throw e; } // nenechať mapu napoly v 3D
    },
  };
}

// Vzdialenosť plochy v mieste kliknutia: pri rovinnej ploche sa 1/w na obrazovke mení lineárne.
function depthAt(p, f) {
  for (let i = 2; i < f.length; i++) {
    const [a, b, c] = [f[0], f[i - 1], f[i]], d = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(d) < 1e-3) continue;
    const u = ((p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y)) / d, v = ((b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)) / d;
    return 1 / ((1 - u - v) / a.w + u / b.w + v / c.w);
  }
  return Math.min(...f.map((q) => q.w));
}

function inside(p, ring) {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}
