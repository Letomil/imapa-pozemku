// Model domu so skutočným tvarom striech z laserového skenu: niekoľko rovných plôch namiesto siete bodov.
// Vstupy: data/house_roofs.json (časti domu, múry, strany, ku ktorým strecha klesá, farby, okná, dvere, dlažba, terasa, záhradka, schody, drevené konštrukcie, fóliovník, úpravy terénu), data/lls_plot_points.json (trieda 6 = budovy),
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

for (const s of sections) s.hex = s.color || photoColor(s);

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

// Farebné plochy časti domu: farba → trojuholníky.
const paint = (s, hex, tris) => s.paint.set(hex, [...(s.paint.get(hex) || []), ...tris]);
const styleOf = (s) => ({ ...cfg.style, ...s.style });

// Múr po obdĺžnikoch: vynechá otvory, pod sokelTop použije farbu sokla. u ide po dĺžke múru, at(u, z, hĺbka) vráti bod.
function wallGrid(s, at, len, low, top, openings, st) {
  const us = [0, len, ...openings.flatMap((o) => [o.u0, o.u1])], zs = [low, top, ...openings.flatMap((o) => [o.z0, o.z1])];
  if (st.plinthTop > low && st.plinthTop < top) zs.push(st.plinthTop);
  const uniq = (l) => [...new Set(l)].sort((a, b) => a - b), U = uniq(us), Z = uniq(zs);
  for (let i = 0; i + 1 < U.length; i++) for (let k = 0; k + 1 < Z.length; k++) {
    const u = (U[i] + U[i + 1]) / 2, z = (Z[k] + Z[k + 1]) / 2;
    if (openings.some((o) => u > o.u0 && u < o.u1 && z > o.z0 && z < o.z1)) continue;
    paint(s, z < st.plinthTop ? st.plinth : st.wall, quad(at(U[i], Z[k]), at(U[i + 1], Z[k]), at(U[i + 1], Z[k + 1]), at(U[i], Z[k + 1])));
  }
}

// Otvor: ostenie, parapet a vo výklenku výplň z plôch vedľa seba (rám, sklo, krídlo dverí), aby sa nič neprekrývalo.
function opening(s, at, o, st) {
  const kind = cfg.openingKinds[o.kind], d = kind.depth ?? 0.14, { u0, u1, z0, z1 } = o;
  const flat = (a, b, c, e, hex) => { if (b - a > 1e-4 && e - c > 1e-4) paint(s, hex, quad(at(a, c, d), at(b, c, d), at(b, e, d), at(a, e, d))); };
  paint(s, st.wall, [...quad(at(u0, z0), at(u0, z0, d), at(u0, z1, d), at(u0, z1)), ...quad(at(u1, z0, d), at(u1, z0), at(u1, z1), at(u1, z1, d)), ...quad(at(u0, z1, d), at(u1, z1, d), at(u1, z1), at(u0, z1))]);
  paint(s, kind.sill || st.wall, quad(at(u0, z0), at(u1, z0), at(u1, z0, d), at(u0, z0, d)));
  const f = kind.frameWidth ?? 0.09, a = u0 + f, b = u1 - f, c = kind.leaf ? z0 : z0 + f, e = z1 - f;
  flat(u0, a, z0, z1, kind.frame); flat(b, u1, z0, z1, kind.frame); flat(a, b, z0, c, kind.frame); flat(a, b, e, z1, kind.frame);
  if (kind.leaf) { // dvere: krídlo so zvislým sklom alebo s nadsvetlíkom
    const m = (a + b) / 2, w = kind.strip || 0, h = e - (kind.transom || 0);
    flat(a, m - w / 2, c, h, kind.leaf); flat(m - w / 2, m + w / 2, c, h, kind.glass); flat(m + w / 2, b, c, h, kind.leaf); flat(a, b, h, e, kind.glass);
    return;
  }
  const n = o.panes || 1, w = (b - a - (n - 1) * f) / n;
  for (let i = 0; i < n; i++) {
    const p = a + i * (w + f);
    flat(p, p + w, c, e, kind.glass);
    if (i) flat(p - f, p, c, e, kind.frame);
  }
}

for (const s of sections) {
  s.paint = new Map();
  const roof = (s.roof = []), [x0, y0, x1, y1] = s.outline, st = styleOf(s);
  for (const { plane, parts } of s.faces) for (const part of parts) {
    if (part.length > 1) throw new Error(`Diera v streche (${s.name}) nie je podporovaná`);
    const up = ([x, y], dz = 0) => [x, y, zPlane(plane, x, y) + dz], ring = area(part[0].slice(0, -1)) > 0 ? part[0] : [...part[0]].reverse();
    for (const t of triangulate(ring)) { roof.push(t.map((p) => up(p))); paint(s, st.soffit, [[...t].reverse().map((p) => up(p, -THICK))]); }
    for (let i = 0; i + 1 < ring.length; i++) { // čelo strechy na jej vonkajšom okraji, po odkvape žľab
      const a = ring[i], b = ring[i + 1], on = (k, v) => Math.abs(a[k] - v) < 0.002 && Math.abs(b[k] - v) < 0.002;
      const side = on(0, x0) ? "-x" : on(0, x1) ? "+x" : on(1, y0) ? "-y" : on(1, y1) ? "+y" : null;
      if (side) paint(s, st.gutter && (s.gutters || s.slopes).includes(side) ? st.gutter : st.fascia || darker(s.hex, 0.72), quad(up(a, -THICK), up(b, -THICK), up(b), up(a)));
    }
  }
  // Múry: od zeme po spodok strechy, na štíte zalomené podľa hrebeňa. Súradnice otvorov sú po osi múru.
  const base = box(s.walls), low = Math.min(...base.map((p) => groundAt(...p))) - DIG, WALLS = ["-y", "+x", "+y", "-x"];
  base.forEach((a, i) => {
    const b = base[(i + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), dir = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], axis = i % 2, sign = dir[axis];
    const xy = (u) => [a[0] + dir[0] * u, a[1] + dir[1] * u], at = (u, z, d = 0) => { const p = xy(u); return [p[0] - dir[1] * d, p[1] + dir[0] * d, z]; };
    const topAt = (u) => zRoof(s, ...xy(u)) - THICK / 2, cuts = [0, len];
    s.planes.forEach((p, k) => s.planes.slice(k + 1).forEach((q) => { const d = minus(p, q), u = d.a * a[0] + d.b * a[1] + d.c, v = d.a * b[0] + d.b * b[1] + d.c; if (u * v < 0) cuts.push((len * u) / (u - v)); }));
    cuts.sort((p, q) => p - q);
    const flat = Math.min(...cuts.map(topAt)), openings = (s.openings || []).filter((o) => o.wall === WALLS[i]).map((o) => {
      const u = [o.from, o.to].map((v) => (v - a[axis]) * sign).sort((p, q) => p - q), r = { ...o, u0: u[0], u1: u[1], z0: o.z[0], z1: o.z[1] };
      if (r.u0 < 0 || r.u1 > len || r.z1 > flat) throw new Error(`Otvor mimo múru: ${s.name} ${JSON.stringify(o)} (najvyššie ${flat.toFixed(2)})`);
      return r;
    });
    const wallStyle = { ...st, ...(s.wallAt?.[WALLS[i]] && { wall: s.wallAt[WALLS[i]] }), ...(s.plinthTopAt?.[WALLS[i]] !== undefined && { plinthTop: s.plinthTopAt[WALLS[i]] }) };
    wallGrid(s, at, len, low, flat, openings, wallStyle);
    for (const o of openings) opening(s, at, o, wallStyle);
    for (let k = 0; k + 1 < cuts.length; k++) { // štít nad vodorovnou časťou
      const p = cuts[k], q = cuts[k + 1];
      if (q - p > 1e-4) paint(s, wallStyle.wall, quad(at(p, flat), at(q, flat), at(q, topAt(q)), at(p, topAt(p))));
    }
    for (const o of (s.pipes || []).filter((o) => o.wall === WALLS[i])) { // zvod: hranol pred múrom
      const u = (o.at - a[axis]) * sign, p = u - 0.05, q = u + 0.05, d = -0.1, z = topAt(u);
      paint(s, st.gutter, [...quad(at(p, low, d), at(q, low, d), at(q, z, d), at(p, z, d)), ...quad(at(p, low), at(p, low, d), at(p, z, d), at(p, z)), ...quad(at(q, low, d), at(q, low), at(q, z), at(q, z, d))]);
    }
  });
  if (s.chimneyBox) {
    const [cx0, cx1, cy0, cy1, top] = s.chimneyBox, r = box([cx0, cy0, cx1, cy1]), foot = Math.min(...r.map((p) => zRoof(s, ...p))) - 0.2, mid = foot + (top - foot) * 0.6;
    const sides = (z0, z1) => r.flatMap((p, i) => { const q = r[(i + 1) % 4]; return quad([...p, z0], [...q, z0], [...q, z1], [...p, z1]); });
    paint(s, st.chimneyBrick, sides(foot, mid));
    paint(s, st.chimney, [...sides(mid, top), ...quad(...r.map((p) => [...p, top]))]);
  }
  paint(s, s.hex, roof);
}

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

// ---------- Okolie domu ----------
// Terasa, záhradka, schody, drevené konštrukcie a fóliovník. Nie sú v obryse domu ani v porovnaní so skenom.
// Časť s pass neprekáža klikaniu (klik ide na to, čo je za ňou). Časť s alpha je priesvitná a v GLB je v druhej scéne, ktorú staršia appka nečíta.
const prism = ([x0, y0, x1, y1], low, top) => [...quad(...box([x0, y0, x1, y1]).map((p) => [...p, top])), ...box([x0, y0, x1, y1]).flatMap((p, i, r) => { const q = r[(i + 1) % 4]; return quad([...p, low], [...q, low], [...q, top], [...p, top]); })];
const tone = (p, i, j) => p.colors[(p.mix ? Math.imul(i * 31 + j * 17 + 7, 2654435761) >>> 16 : i + j) % p.colors.length]; // mix: rozhádzané farby, vždy rovnako
const BUILD = {
  garden(s) {
    const [x0, y0, x1, y1] = s.rect, t = s.thick, { low, top, soil } = s, c = s.colors;
    for (const r of [[x0, y0, x0 + t, y1], [x1 - t, y0, x1, y1], [x0 + t, y0, x1 - t, y0 + t], [x0 + t, y1 - t, x1 - t, y1]]) paint(s, c.wall, prism(r, low, top));
    const bed = (part, from, to, z) => paint(part, c.soil, quad(...box([from, y0 + t, to, y1 - t]).map((p) => [...p, z])));
    bed(s, x0 + t, s.next?.x ?? x1 - t, soil);
    if (s.next) { // za čiarou x je v tom istom múriku druhá hlina s vlastnou kategóriou (fóliovník)
      s.extra = [{ name: s.next.name, category: s.next.category, soilTop: s.next.soil, paint: new Map() }];
      bed(s.extra[0], s.next.x, x1 - t, s.next.soil);
    }
    s.soilTop = soil;
    if (!s.rows) return;
    const n = s.rows.count, step = (y1 - y0 - 2 * t) / n, w = s.rows.width / 2, a = x0 + t + 0.3, b = s.rows.to ?? x1 - t - 0.3, h = soil + s.rows.height;
    const rows = { name: `${s.name} riadky`, category: s.category, isDecor: true, paint: new Map() }; // ozdoba, ktorú appka skryje, keď má záhradka záznam
    s.extra = [...(s.extra || []), rows];
    for (let i = 0; i < n; i++) { // riadok: nízky hrebeň so skosenými koncami
      const y = y0 + t + step * (i + 0.5), [A, B, C, D] = [[a, y - w, soil], [b, y - w, soil], [b, y + w, soil], [a, y + w, soil]], [E, F, G, H] = [[a + w, y - w / 2, h], [b - w, y - w / 2, h], [b - w, y + w / 2, h], [a + w, y + w / 2, h]];
      paint(rows, c.rows[i % c.rows.length], [...quad(E, F, G, H), ...quad(A, B, F, E), ...quad(B, C, G, F), ...quad(C, D, H, G), ...quad(D, A, E, H)]);
    }
  },
  stairs(s) { // stúpajú v smere +x
    const [x0, y0, x1, y1] = s.rect, run = (x1 - x0) / s.steps, rise = (s.top - s.bottom) / s.steps;
    for (let i = 0; i < s.steps; i++) {
      const z = s.bottom + rise * (i + 1), a = x0 + run * i, under = i ? z - rise : s.low, r = box([a, y0, x1, y1]);
      paint(s, s.colors.top, quad(...box([a, y0, a + run, y1]).map((p) => [...p, z])));
      paint(s, s.colors.side, r.flatMap((p, k) => { const q = r[(k + 1) % 4]; return quad([...p, under], [...q, under], [...q, z], [...p, z]); }));
    }
  },
  parts(s) { for (const q of s.items) for (const k of Object.keys(ITEM)) if (q[k]) ITEM[k](s, q); },
  tiles(s) { // vodorovná plocha z dlaždíc, tieň domu je priamo vo farbe
    const region = pc.difference(pc.union(...s.areas.map((a) => [mm(box(a))])), ...(s.holes || []).map((a) => [mm(box(a))])), [w, h] = s.tile;
    const [x0, y0, x1, y1] = [0, 1].map((k) => Math.min(...s.areas.map((a) => a[k]))).concat([2, 3].map((k) => Math.max(...s.areas.map((a) => a[k]))));
    for (let i = 0, x = x0; x < x1 - 1e-6; i++, x += w) for (let j = 0, y = y0; y < y1 - 1e-6; j++, y += h) {
      const hex = tone(s, i, j), tile = pc.intersection([mm(box([x, y, x + w, y + h]))], region);
      if (!tile.length) continue;
      for (const [polys, color] of [[pc.difference(tile, shadow), hex], [pc.intersection(tile, shadow), darker(hex, s.shade)]])
        for (const p of polys) if (Math.abs(area(p[0])) > 1e-4) paint(s, color, triangulate(p[0]).map((t) => t.map((q) => [...q, s.z])));
    }
  },
  greenhouse(s) { // rezy v smere x, v každom čiara [y, z] od zeme cez oblúk po zem; prvý rez je čelo s dverami
    const rib = { name: `${s.name} kostra`, category: s.category, pass: true, paint: new Map() }, c = s.colors, S = s.sections, wide = s.rib / 2;
    s.extra = [rib];
    S.slice(1).forEach((q, k) => { const p = S[k]; for (let i = 0; i + 1 < p.line.length; i++) paint(s, c.foil, quad([p.x, ...p.line[i]], [p.x, ...p.line[i + 1]], [q.x, ...q.line[i + 1]], [q.x, ...q.line[i]])); });
    const front = S[0].x, face = S[0].line, d = s.door;
    paint(s, c.foil, triangulate(mm([...face, face[0]])).map((t) => t.map(([y, z]) => [front, y, z])));
    for (const { x, line } of S) for (let i = 0; i + 1 < line.length; i++) { // oblúky, o kúsok nad fóliou
      const [a, b] = [line[i], line[i + 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]), o = [-(b[1] - a[1]) / len * 0.015, ((b[0] - a[0]) / len) * 0.015], P = (q, e) => [x + e, q[0] + o[0], q[1] + o[1]];
      paint(rib, c.rib, quad(P(a, -wide), P(a, wide), P(b, wide), P(b, -wide)));
    }
    const top = (y) => { for (let i = 0; i + 1 < face.length; i++) { const [a, b] = [face[i], face[i + 1]]; if (b[0] - a[0] > 1e-6 && y >= a[0] && y <= b[0]) return a[1] + ((b[1] - a[1]) * (y - a[0])) / (b[0] - a[0]); } return face[0][1]; };
    const bar = (y0, z0, y1, z1, hex) => paint(rib, hex, quad([front - 0.02, y1, z0], [front - 0.02, y0, z0], [front - 0.02, y0, z1], [front - 0.02, y1, z1]));
    const low = face[0][1], [f0, f1] = [face[0][0], face.at(-1)[0]], w = s.mesh.width;
    for (let y = f0 + s.mesh.step; y < f1 - 0.1; y += s.mesh.step) if (y < d.y[0] || y > d.y[1]) bar(y, low, y + w, top(y), c.rib);
    for (let z = low + s.mesh.step; z < Math.min(...face.slice(1, -1).map((p) => p[1])); z += s.mesh.step) bar(f0, z, f1, z + w, c.rib);
    for (const y of [d.y[0], d.y[1] - d.frame]) bar(y, low, y + d.frame, d.top, c.door);
    bar(d.y[0], d.top - d.frame, d.y[1], d.top, c.door);
  },
};

// Hranol od bodu a po bod b: w je šírka do strany, h výška. ends: aj čelá.
function beam(a, b, w, h, ends = true) {
  const d = b.map((v, i) => v - a[i]), len = Math.hypot(...d), n = d.map((v) => v / len), upright = Math.abs(n[2]) > 0.999, flat = Math.hypot(n[0], n[1]);
  const side = upright ? [1, 0, 0] : [n[1] / flat, -n[0] / flat, 0], up = upright ? [0, Math.sign(n[2]), 0] : [side[1] * n[2] - side[2] * n[1], side[2] * n[0] - side[0] * n[2], side[0] * n[1] - side[1] * n[0]];
  const at = (p, i, k) => p.map((v, m) => v + side[m] * i * (w / 2) + up[m] * k * (h / 2)), ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const out = ring.flatMap(([i, k], m) => { const [p, q] = ring[(m + 1) % 4]; return quad(at(a, i, k), at(a, p, q), at(b, p, q), at(b, i, k)); });
  if (ends) out.push(...quad(...ring.map((q) => at(b, ...q))), ...quad(...[...ring].reverse().map((q) => at(a, ...q))));
  const [p, q, r] = out[0], mid = (k) => (a[k] + b[k]) / 2, u = q.map((v, i) => v - p[i]), v = r.map((e, i) => e - p[i]); // plochy majú smerovať von
  const out0 = (u[1] * v[2] - u[2] * v[1]) * (p[0] - mid(0)) + (u[2] * v[0] - u[0] * v[2]) * (p[1] - mid(1)) + (u[0] * v[1] - u[1] * v[0]) * (p[2] - mid(2));
  return out0 < 0 ? out.map((t) => [...t].reverse()) : out;
}
const DIR = { "+x": [1, 0], "-x": [-1, 0], "+y": [0, 1], "-y": [0, -1] };
const ITEM = {
  box(s, { box: [x0, y0, z0, x1, y1, z1], color, top }) { // kváder bez spodku, vrch môže mať inú farbu
    const [a, b, ...sides] = prism([x0, y0, x1, y1], z0, z1);
    paint(s, top || color, [a, b]); paint(s, color, sides);
  },
  beam(s, { beam: [a, b], size: [w, h], color }) { paint(s, color, beam(a, b, w, h)); },
  posts(s, { posts, z: [z0, z1], size, color, braces = [], reach, brace, lift = {} }) { // stĺpy so šikmými vzperami do trámov, lift: o koľko je trám v danom smere vyššie
    for (const [x, y] of posts) {
      paint(s, color, beam([x, y, z0], [x, y, z1], size, size, false));
      for (const k of braces) { const [dx, dy] = DIR[k], e = size / 2 - 0.02, up = lift[k] || 0; paint(s, color, beam([x + dx * e, y + dy * e, z1 - reach], [x + dx * reach, y + dy * reach, z1 + up], brace, brace, false)); }
    }
  },
  quad(s, { quad: q, color }) { paint(s, color, quad(...q)); },
  cone(s, { cone: [x, y, z0, z1, r0, r1], n = 7, color, cap }) { // zrezaný ihlan, cap: farba vrchu
    const p = (i, r, z) => { const a = (i * 2 * Math.PI) / n; return [x + r * Math.cos(a), y + r * Math.sin(a), z]; };
    for (let i = 0; i < n; i++) {
      paint(s, color, r1 ? quad(p(i, r0, z0), p(i + 1, r0, z0), p(i + 1, r1, z1), p(i, r1, z1)) : [[p(i, r0, z0), p(i + 1, r0, z0), [x, y, z1]]]);
      if (cap) paint(s, cap, [[p(i, r1, z1), p(i + 1, r1, z1), [x, y, z1]]]);
    }
  },
};
const around = (cfg.around || []).map((c) => { const s = { ...c, paint: new Map() }; BUILD[c.type](s); return s; }).flatMap((s) => [s, ...(s.extra || [])]);

// ---------- Dlažba ----------
// Dlaždice vo vnútri obrysu, zoskupené podľa farby. Kreslí sa len v 3D pohľade ako plocha na teréne.
const paving = (cfg.paving || []).flatMap((p) => {
  const tones = new Map(), area2 = [box(p.area)], [w, h] = p.tile, put = (hex, r) => tones.set(hex, [...(tones.get(hex) || []), ...pc.intersection([mm(r)], area2)]);
  const holes = sections.map((s) => [box(s.walls)]);
  for (let i = 0, x = p.area[0]; x < p.area[2]; i++, x += w) for (let j = 0, y = p.area[1]; y < p.area[3]; j++, y += h) put(tone(p, i, j), box([x, y, x + w, y + h]));
  return [...tones].map(([color, polys]) => ({ name: p.name, color, polys: pc.difference(polys, ...holes) }));
});

// ---------- GLB ----------
const bin = [], gltf = { asset: { version: "2.0", generator: "iMapa pozemku house_roofs.mjs" }, scene: 0, scenes: [{ name: "dom", nodes: [] }, { name: "priesvitné", nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [],
  extras: { kind: "imapa-roofs", version: 1, units: "m", up: "Y", modelAxes: "glTF X = model X (od ulice dozadu), glTF -Z = model Y (k SZ susedovi)", zFloorBpv: site.zFloorBpv, sun: SUN, shadow, paving, ground: (cfg.ground || []).map((g) => ({ ring: box(g.area), ...(g.z !== undefined && { z: g.z }) })) } };
let bytes = 0;
function material(hex, alpha = 1) {
  const name = alpha < 1 ? `${hex} ${alpha}` : hex;
  let i = gltf.materials.findIndex((m) => m.name === name);
  if (i < 0) i = gltf.materials.push({ name, ...(alpha < 1 && { alphaMode: "BLEND", doubleSided: true }), pbrMetallicRoughness: { baseColorFactor: [...linear(hex), alpha], metallicFactor: 0, roughnessFactor: 0.9 } }) - 1;
  return i;
}
function primitive(tris, hex, alpha) {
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
  return { attributes: { POSITION: add(pos, { min: range(Math.min), max: range(Math.max) }), NORMAL: add(nor) }, material: material(hex, alpha) };
}
for (const s of [...sections, ...around]) {
  const primitives = [...s.paint].map(([hex, tris]) => primitive(tris, hex, s.alpha));
  gltf.meshes.push({ name: s.name, primitives });
  gltf.scenes[s.alpha < 1 ? 1 : 0].nodes.push(gltf.nodes.push({ name: s.name, mesh: gltf.meshes.length - 1, extras: { category: s.category, ...(s.isDecor && { decor: true }), ...(s.pass && { pass: true }), ...(s.soilTop !== undefined && { soil: s.soilTop }) } }) - 1);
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
