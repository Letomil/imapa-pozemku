// Model domu so skutočným tvarom striech z laserového skenu: niekoľko rovných plôch namiesto siete bodov.
// Vstupy: data/house_roofs.json (časti domu, múry a strany, ku ktorým strecha klesá), data/lls_plot_points.json (trieda 6 = budovy),
//         data/house_step_footprint.geojson (pôdorys zo step_to_gltf.mjs), data/terrain_dmr6.json, data/georef.json, data/site.local.json, ortofoto
// Výstupy: data/house.glb (3D model pre appku) a data/house_footprint.geojson (pôdorys domu bez dvora, dvor je samostatne)
// Osi sú miestne osi modelu v metroch: x od ulice dozadu, y k SZ susedovi, výška od podlahy. Použitie: node tools/house_roofs.mjs
import fs from "node:fs";
import sharp from "sharp";
import pc from "polygon-clipping";
import { SUN } from "../app/config.js";

const file = (f) => new URL(`../data/${f}`, import.meta.url), rd = (f) => JSON.parse(fs.readFileSync(file(f)));
const cfg = rd("house_roofs.json"), georef = rd("georef.json"), site = rd("site.local.json");
const THICK = 0.2;                     // hrúbka strechy na okraji
const NEAR = 0.3;                      // bod patrí k strešnej ploche, ak je od nej najviac toľkoto
const DIG = 1.5;                       // o koľko siahajú múry pod najnižší terén pri nich

const th = (georef.rotationDeg * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th), [ox, oy] = georef.originSJTSK;
const toLocal = ([x, y]) => [(x - ox) * cos + (y - oy) * sin, -(x - ox) * sin + (y - oy) * cos];
const toMap = ([x, y]) => [+(ox + x * cos - y * sin).toFixed(3), +(oy + x * sin + y * cos).toFixed(3)];
const local3 = ([x, y, z]) => [...toLocal([x, y]), z - site.zFloorBpv];
const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(Math.floor(q * s.length), s.length - 1)]; };

const scan = rd("lls_plot_points.json").points.filter((p) => p[3] === 6).map(local3);
const ground = rd("terrain_dmr6.json").points.map(local3);
const groundAt = (x, y) => {
  let sw = 0, sz = 0;
  for (const g of ground) { const d2 = (g[0] - x) ** 2 + (g[1] - y) ** 2; if (d2 > 36) continue; const w = 1 / (d2 + 0.01) ** 2; sw += w; sz += w * g[2]; }
  return sw ? sz / sw : 0;
};

// ---------- Strešné plochy zo skenu ----------
// Strecha je najnižšia z rovín, ktoré stúpajú od svojich okrajov: z = eave + slope · vzdialenosť od okraja.
const SIDE = { "-x": [0, 1], "+x": [0, -1], "-y": [1, 1], "+y": [1, -1] }; // os a smer dovnútra
const zPlane = (p, x, y) => p.a * x + p.b * y + p.c;
const zRoof = (s, x, y) => Math.min(...s.planes.map((p) => zPlane(p, x, y)));

function solve(M, v) { // Gaussova eliminácia
  const n = v.length, A = M.map((r, i) => [...r, v[i]]);
  for (let i = 0; i < n; i++) {
    const p = A.slice(i).reduce((b, r, k) => (Math.abs(r[i]) > Math.abs(A[b][i]) ? k + i : b), i);
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c]; }
  }
  return A.map((r, i) => r[n] / r[i]);
}

// Okraj strechy: krajný 10 cm pás, v ktorom je ešte aspoň tretina bežného počtu bodov (jednotlivé zatúlané body nerozhodnú).
function extent(list) {
  const bins = new Map();
  for (const v of list) { const k = Math.floor(v * 10); bins.set(k, (bins.get(k) || 0) + 1); }
  const full = quantile([...bins.values()], 0.5) / 3, ok = [...bins].filter(([, n]) => n >= full).map(([k]) => k);
  return [Math.min(...ok) / 10, (Math.max(...ok) + 1) / 10];
}

const sections = [];
for (const c of cfg.sections) {
  const s = { ...c }, [ax, ay, bx, by] = c.area;
  const pts = scan.filter(([x, y]) => x > ax && x < bx && y > ay && y < by), high = quantile(pts.map((p) => p[2]), 0.5);
  const roof = pts.filter((p) => p[2] > high - 2); // bez bodov na múroch a na zemi
  const [xs, ys] = [0, 1].map((k) => roof.map((p) => p[k])), [ex, ey] = [xs, ys].map(extent);
  const edge = { "-x": ex[0], "+x": ex[1], "-y": ey[0], "+y": ey[1], ...c.edges };
  for (const [side, name] of Object.entries(c.alignTo || {})) { const q = sections.find((o) => o.name === name); edge[side] = q.edge[side] = (edge[side] + q.edge[side]) / 2; }
  s.edge = Object.fromEntries(Object.entries(edge).map(([k, v]) => [k, +v.toFixed(2)]));
  const n = c.slopes.length, dist = c.slopes.map((side) => { const [axis, dir] = SIDE[side]; return (p) => (p[axis] - s.edge[side]) * dir; });
  // eave je spoločný (jeden parameter), alebo má každá strana vlastný
  const eaveAt = (k) => (c.sameEave ? 0 : k), m = (c.sameEave ? 1 : n) + n, slopeAt = (k) => m - n + k;
  let par = Array.from({ length: m }, (_, i) => (i < m - n ? quantile(roof.map((p) => p[2]), 0.05) : n > 1 ? 0.7 : 0));
  const zOf = (p, k) => par[eaveAt(k)] + par[slopeAt(k)] * dist[k](p);
  for (let it = 0; it < 60; it++) {
    const limit = Math.max(NEAR, 1.5 - it * 0.05), M = Array.from({ length: m }, () => Array(m).fill(0)), v = Array(m).fill(0);
    for (const p of roof) {
      const k = c.slopes.map((_, i) => i).reduce((a, b) => (zOf(p, b) < zOf(p, a) ? b : a)), r = Math.abs(p[2] - zOf(p, k));
      if (r > limit) continue;
      const row = Array(m).fill(0), w = 1 / Math.max(r, 0.03);
      row[eaveAt(k)] = 1; row[slopeAt(k)] = dist[k](p);
      for (let i = 0; i < m; i++) { v[i] += w * row[i] * p[2]; for (let j = 0; j < m; j++) M[i][j] += w * row[i] * row[j]; }
    }
    par = solve(M, v);
  }
  s.planes = c.slopes.map((side, k) => {
    const [axis, dir] = SIDE[side], g = par[slopeAt(k)] * dir;
    return { side, a: axis ? 0 : g, b: axis ? g : 0, c: par[eaveAt(k)] - g * s.edge[side], eave: par[eaveAt(k)], slope: par[slopeAt(k)] };
  });
  s.points = roof;
  // Nadväzujúca plocha susednej časti: jedna spoločná rovina z bodov oboch častí, aby v streche nebol schodík.
  for (const [side, name] of Object.entries(c.alignTo || {})) {
    const both = [sections.find((q) => q.name === name), s], pair = both.map((q) => q.planes.find((p) => p.side === side)), [axis] = SIDE[side];
    const list = both.flatMap((q, i) => q.points.filter((p) => { const z = zPlane(pair[i], p[0], p[1]); return z - zRoof(q, p[0], p[1]) < 1e-9 && Math.abs(p[2] - z) < NEAR; }));
    let n = 0, sv = 0, sz = 0, svv = 0, svz = 0;
    for (const p of list) { const v = p[axis]; n++; sv += v; sz += p[2]; svv += v * v; svz += v * p[2]; }
    const g = (n * svz - sv * sz) / (n * svv - sv * sv), c0 = (sz - g * sv) / n;
    for (const p of pair) Object.assign(p, { a: axis ? 0 : g, b: axis ? g : 0, c: c0, eave: c0 + g * s.edge[side], slope: Math.abs(g) });
  }
  if (c.chimney) {
    const top = roof.filter((p) => p[2] > zRoof(s, p[0], p[1]) + 0.35 && zRoof(s, p[0], p[1]) > high + 1);
    if (top.length > 4) s.chimneyBox = [0, 1].flatMap((k) => [quantile(top.map((p) => p[k]), 0.05), quantile(top.map((p) => p[k]), 0.95)]).concat(quantile(top.map((p) => p[2]), 0.9));
  }
  sections.push(s);
}

// ---------- Skladanie plôch ----------
// Orezanie vypuklého mnohouholníka polrovinou a·x + b·y + c >= 0.
function clip(poly, { a, b, c }) {
  const out = [], f = ([x, y]) => a * x + b * y + c;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], u = f(p), v = f(q);
    if (u >= -1e-9) out.push(p);
    if ((u > 1e-9 && v < -1e-9) || (u < -1e-9 && v > 1e-9)) { const t = u / (u - v); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  });
  return out;
}
const minus = (p, q) => ({ a: p.a - q.a, b: p.b - q.b, c: p.c - q.c });
const box = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
const mm = (r) => r.map((p) => p.map((v) => Math.round(v * 1000) / 1000));
const insideRing = ([x, y], r) => r.reduce((on, a, i) => { const b = r[(i + 1) % r.length]; return (a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !on : on; }, false);

for (const s of sections) {
  s.outline = [s.edge["-x"], s.edge["-y"], s.edge["+x"], s.edge["+y"]];
  s.faces = s.planes.map((plane) => ({ plane, poly: s.planes.reduce((poly, q) => (q === plane ? poly : clip(poly, minus(q, plane))), box(s.outline)) })).filter((f) => f.poly.length > 2);
}
// Čo je pod vyššou strechou inej časti, sa vynechá. Pri zhodných plochách ostáva tá prvá.
sections.forEach((s, i) => {
  for (const f of s.faces) {
    const cover = sections.flatMap((o, j) => (j === i ? [] : o.faces.map((g) => {
      const d = minus(g.plane, f.plane), same = Math.abs(d.a) + Math.abs(d.b) + Math.abs(d.c) < 1e-6;
      return same ? (j < i ? g.poly : []) : clip(g.poly, d);
    }))).filter((r) => r.length > 2 && Math.abs(area(r)) > 1e-4);
    f.parts = pc.difference([mm(f.poly)], ...cover.map((r) => [mm(r)])).filter((p) => Math.abs(area(p[0])) > 0.005);
  }
});
const surface = (x, y) => Math.max(...sections.map((s) => (x >= s.outline[0] && x <= s.outline[2] && y >= s.outline[1] && y <= s.outline[3] ? zRoof(s, x, y) : -Infinity)));

// ---------- Trojuholníky ----------
// Rozdelí mnohouholník (bez dier) na trojuholníky odrezávaním uší.
function triangulate(ring) {
  let r = ring.slice(0, -1);
  if (area(r) < 0) r = r.reverse();
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), out = [];
  while (r.length > 3) {
    const n = r.length;
    let k = r.findIndex((b, i) => { const a = r[(i + n - 1) % n], c = r[(i + 1) % n]; return cross(a, b, c) > 1e-9 && !r.some((p) => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0); });
    if (k < 0) k = r.findIndex((b, i) => Math.abs(cross(r[(i + n - 1) % n], b, r[(i + 1) % n])) < 1e-6); // bod na priamke
    if (k < 0) throw new Error("Plochu strechy sa nedarí rozdeliť na trojuholníky");
    if (cross(r[(k + n - 1) % n], r[k], r[(k + 1) % n]) > 1e-9) out.push([r[(k + n - 1) % n], r[k], r[(k + 1) % n]]);
    r.splice(k, 1);
  }
  return [...out, r];
}
const quad = (a, b, c, d) => [[a, b, c], [a, c, d]];

for (const s of sections) {
  const roof = (s.roof = []), under = (s.under = []), walls = (s.wallTris = []), [x0, y0, x1, y1] = s.outline;
  for (const { plane, parts } of s.faces) for (const part of parts) {
    if (part.length > 1) throw new Error(`Diera v streche (${s.name}) nie je podporovaná`);
    const up = ([x, y], dz = 0) => [x, y, zPlane(plane, x, y) + dz], ring = area(part[0].slice(0, -1)) > 0 ? part[0] : [...part[0]].reverse();
    for (const t of triangulate(ring)) { roof.push(t.map((p) => up(p))); under.push([...t].reverse().map((p) => up(p, -THICK))); }
    for (let i = 0; i + 1 < ring.length; i++) { // čelo strechy na jej vonkajšom okraji
      const a = ring[i], b = ring[i + 1], on = (k, v) => Math.abs(a[k] - v) < 0.002 && Math.abs(b[k] - v) < 0.002;
      if (on(0, x0) || on(0, x1) || on(1, y0) || on(1, y1)) under.push(...quad(up(a, -THICK), up(b, -THICK), up(b), up(a)));
    }
  }
  // Múry: od zeme po spodok strechy, na štíte zalomené podľa hrebeňa.
  const base = box(s.walls), low = Math.min(...base.map((p) => groundAt(...p))) - DIG;
  base.forEach((a, i) => {
    const b = base[(i + 1) % 4], at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], cuts = [0, 1];
    s.planes.forEach((p, k) => s.planes.slice(k + 1).forEach((q) => { const d = minus(p, q), u = d.a * a[0] + d.b * a[1] + d.c, v = d.a * b[0] + d.b * b[1] + d.c; if (u * v < 0) cuts.push(u / (u - v)); }));
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const p = at(cuts[k]), q = at(cuts[k + 1]);
      if (cuts[k + 1] - cuts[k] > 1e-4) walls.push(...quad([...p, low], [...q, low], [...q, zRoof(s, ...q) - THICK / 2], [...p, zRoof(s, ...p) - THICK / 2]));
    }
  });
  if (s.chimneyBox) {
    const [cx0, cx1, cy0, cy1, top] = s.chimneyBox, r = box([cx0, cy0, cx1, cy1]), foot = Math.min(...r.map((p) => zRoof(s, ...p))) - 0.2;
    s.chimneyTris = [...quad(...r.map((p) => [...p, top])), ...r.flatMap((p, i) => { const q = r[(i + 1) % 4]; return quad([...p, foot], [...q, foot], [...q, top], [...p, top]); })];
  }
}

// ---------- Farby z ortofota ----------
const F = site.fitOrtho, { data: photo, info } = await sharp(new URL("../data/raw/ortofoto_dom_5cm.jpg", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")).raw().toBuffer({ resolveWithObject: true });
function photoColor(s) {
  const rgb = [[], [], []];
  for (const f of s.faces.filter((q) => s.colorFrom.includes(q.plane.side))) {
    const [x0, y0, x1, y1] = s.outline;
    for (let x = x0 + 0.8; x < x1 - 0.8; x += 0.1) for (let y = y0 + 0.8; y < y1 - 0.8; y += 0.1) {
      if (!f.parts.some((p) => insideRing([x, y], p[0].slice(0, -1)))) continue;
      const [mx, my] = toMap([x, y]), px = Math.floor((mx - F.x0) * F.pxPerM), py = Math.floor((F.y1 - my) * F.pxPerM);
      if (px >= 0 && py >= 0 && px < info.width && py < info.height) rgb.forEach((l, k) => l.push(photo[(py * info.width + px) * info.channels + k]));
    }
  }
  return `#${rgb.map((l) => quantile(l, 0.5).toString(16).padStart(2, "0")).join("")}`;
}
const linear = (hex) => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return +(v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).toFixed(4); });
const darker = (hex, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("")}`;

// ---------- Tieň na zemi ----------
// Každá strešná plocha aj s priestorom pod ňou vrhá tieň: obal jej rohov na zemi a ich priemetov.
const sun = [...[SUN[0] * cos + SUN[1] * sin, -SUN[0] * sin + SUN[1] * cos].map((v) => v / SUN[2])];
function cast([x, y, z]) {
  let g = groundAt(x, y);
  for (let i = 0; i < 6; i++) g = groundAt(x - sun[0] * (z - g), y - sun[1] * (z - g));
  return [x - sun[0] * (z - g), y - sun[1] * (z - g)];
}
function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (list) => list.reduce((h, q) => {
    while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 0) h.pop();
    return [...h, q];
  }, []);
  return [...half(p).slice(0, -1), ...half(p.reverse()).slice(0, -1)];
}
const shadow = pc.union(...sections.flatMap((s) => s.faces.map((f) => [mm(hull([...f.poly, ...f.poly.map(([x, y]) => cast([x, y, zPlane(f.plane, x, y)]))]))])));

// ---------- GLB ----------
const bin = [], gltf = { asset: { version: "2.0", generator: "iMapa pozemku house_roofs.mjs" }, scene: 0, scenes: [{ name: "dom", nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [],
  extras: { kind: "imapa-roofs", version: 1, units: "m", up: "Y", modelAxes: "glTF X = model X (od ulice dozadu), glTF -Z = model Y (k SZ susedovi)", zFloorBpv: site.zFloorBpv, sun: SUN, shadow } };
let bytes = 0;
function material(hex) {
  let i = gltf.materials.findIndex((m) => m.name === hex);
  if (i < 0) i = gltf.materials.push({ name: hex, pbrMetallicRoughness: { baseColorFactor: [...linear(hex), 1], metallicFactor: 0, roughnessFactor: 0.9 } }) - 1;
  return i;
}
function primitive(tris, hex) {
  const pos = [], nor = [];
  for (const t of tris) {
    const [a, b, c] = t.map(([x, y, z]) => [x, z, -y]), u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], len = Math.hypot(...n);
    if (len < 1e-7) continue;
    for (const p of [a, b, c]) { pos.push(...p); nor.push(...n.map((v) => v / len)); }
  }
  const add = (list, extra = {}) => {
    const buf = Buffer.from(new Float32Array(list).buffer);
    gltf.bufferViews.push({ buffer: 0, byteOffset: bytes, byteLength: buf.length, target: 34962 });
    bin.push(buf); bytes += buf.length;
    return gltf.accessors.push({ bufferView: gltf.bufferViews.length - 1, componentType: 5126, count: list.length / 3, type: "VEC3", ...extra }) - 1;
  };
  const range = (pick) => [0, 1, 2].map((k) => Math.fround(pos.reduce((m, v, i) => (i % 3 === k ? pick(m, v) : m), pos[k])));
  return { attributes: { POSITION: add(pos, { min: range(Math.min), max: range(Math.max) }), NORMAL: add(nor) }, material: material(hex) };
}
for (const s of sections) {
  s.hex = s.color || photoColor(s);
  const primitives = [primitive(s.roof, s.hex), primitive(s.under, darker(s.hex, 0.72)), primitive(s.wallTris, s.wallColor || cfg.wallColor)];
  if (s.chimneyTris) primitives.push(primitive(s.chimneyTris, "#8c5a48"));
  gltf.meshes.push({ name: s.name, primitives });
  gltf.scenes[0].nodes.push(gltf.nodes.push({ name: s.name, mesh: gltf.meshes.length - 1, extras: { category: s.category } }) - 1);
}
gltf.buffers.push({ byteLength: bytes });
const text = Buffer.from(JSON.stringify(gltf)), json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
const u32 = (...v) => Buffer.from(new Uint32Array(v).buffer);
fs.writeFileSync(file("house.glb"), Buffer.concat([u32(0x46546c67, 2, 28 + json.length + bytes, json.length, 0x4e4f534a), json, u32(bytes, 0x004e4942), ...bin]));

// ---------- Pôdorys ----------
// Dom sú múry jeho častí. Zvyšok pôvodného obrysu z modelu je dvor a uloží sa zvlášť.
const plan = rd("house_step_footprint.geojson"), old = plan.features.find((f) => f.properties.category === "dom");
const house = pc.union(...sections.filter((s) => s.category === "dom").map((s) => [box(s.walls)])).map((p) => [p[0]]);
const outer = old.geometry.coordinates.map((p) => [mm(p[0].map(toLocal))]);
const yard = pc.difference(outer, house, ...sections.filter((s) => s.category !== "dom").map((s) => [box(s.outline)])).filter((p) => Math.abs(area(p[0].slice(0, -1))) > 5).map((p) => [p[0]]);
const feature = (properties, polys) => ({ type: "Feature", properties, geometry: { type: "MultiPolygon", coordinates: polys.map((p) => p.map((r) => r.map(toMap))) } });
const features = plan.features.flatMap((f) => (f !== old ? [f] : [
  feature({ category: "dom", source: "múry podľa DOM_2.stp a skenu LLS 2023 (±0,5 m)" }, house),
  ...(yard.length ? [feature({ category: "dvor", name: cfg.yardName, source: old.properties.source }, yard)] : [])]));
fs.writeFileSync(file("house_footprint.geojson"), JSON.stringify({ ...plan, features }));

// ---------- Porovnanie so skenom ----------
const report = (name, list) => {
  const abs = list.map(Math.abs), rms = Math.sqrt(list.reduce((a, v) => a + v * v, 0) / list.length);
  console.log(`${name.padEnd(16)} bodov ${String(list.length).padStart(5)}  medián ${quantile(abs, 0.5).toFixed(2)}  RMS ${rms.toFixed(2)}  95 % do ${quantile(abs, 0.95).toFixed(2)} m  do 0,15 m: ${Math.round((100 * abs.filter((v) => v < 0.15).length) / abs.length)} %`);
};
const inBox = (p, [x0, y0, x1, y1]) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1, all = [];
let skipped = 0;
for (const s of sections) {
  console.log(`${s.name}: okraje ${JSON.stringify(s.edge)}, ${s.planes.map((p) => `${p.side} odkvap ${p.eave.toFixed(2)} sklon ${((Math.atan(p.slope) * 180) / Math.PI).toFixed(0)}°`).join(", ")}, najvyššie ${Math.max(...s.roof.flat().map((p) => p[2])).toFixed(2)}, farba ${s.hex}${s.chimneyBox ? `, komín ${s.chimneyBox.map((v) => v.toFixed(2)).join(" ")}` : ""}`);
}
for (const s of sections) {
  const mine = [];
  for (const p of scan) {
    if (!inBox(p, s.outline) || Math.abs(surface(p[0], p[1]) - zRoof(s, p[0], p[1])) > 1e-6) continue;
    const d = p[2] - surface(p[0], p[1]);
    if (d < -1) { skipped++; continue; } // múr alebo zem pod okrajom strechy
    mine.push(d);
  }
  report(s.name, mine);
  all.push(...mine);
}
report("spolu", all);
console.log(`Vynechaných ${skipped} bodov viac ako 1 m pod strechou (múry a zem pri okraji).`);
console.log(`Obrys domu ${house.length} plocha, ${house.reduce((a, p) => a + Math.abs(area(p[0].slice(0, -1))), 0).toFixed(0)} m²; dvor ${yard.length} plocha, ${yard.reduce((a, p) => a + Math.abs(area(p[0].slice(0, -1))), 0).toFixed(0)} m²`);
console.log(`house.glb: ${gltf.accessors.filter((_, i) => i % 2 === 0).reduce((a, q) => a + q.count / 3, 0)} trojuholníkov, ${(fs.statSync(file("house.glb")).size / 1024).toFixed(0)} kB`);
