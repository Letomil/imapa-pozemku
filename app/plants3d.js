// Rastliny záhradky v 3D pohľade: listy, plody a stonky v scéne stromov (trees3d.js). Načíta sa len s view3d.js.
// Kód pozná štyri tvary (vysoka, trs, plaziva, nizka), veľkosť a farby sú z plodiny a rast z beds-calc.js.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js";
import { random } from "./trees3d.js";
import { growth, toDay } from "./beds-calc.js";
import { SHAPES } from "./beds-data.js";

const DRY = new THREE.Color("#a08352"), UNRIPE = new THREE.Color("#8db64f"), STEM = new THREE.Color("#7f9a4b"), UP = new THREE.Vector3(0, 0, 1);
const MAX_TUFTS = 9; // najviac trsov drobnej plodiny na políčko

// Čo sa pri jednej rastline nemení: rozmiestnenie listov a plodov v jednotkovej veľkosti, vždy rovnaké podľa jej id.
function skeleton(p) {
  const rnd = random(p.id), turn = rnd() * 6.283, { crop } = p, shape = crop.shape in SHAPES ? crop.shape : "trs", s = { shape, turn, leaves: [], fruits: [], runners: [], tufts: [] };
  const around = (a, r, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
  if (shape === "vysoka") { // stonka s listami v závitnici, hore užšia
    for (let i = 0, n = 20; i < n; i++) { const q = i / (n - 1), a = turn + i * 2.4, r = 0.6 - 0.3 * q; s.leaves.push({ at: around(a, r, 0.14 + 0.84 * q), a, tilt: 0.45 + 0.3 * rnd(), size: 0.74 - 0.3 * q, light: 0.82 + 0.26 * q + 0.1 * rnd() }); }
    for (let i = 0; i < 7; i++) s.fruits.push({ at: around(turn + 1 + i * 2.4, 0.74 - 0.03 * i, 0.2 + 0.09 * i), late: 0.045 * i });
  } else if (shape === "trs") { // polguľa z listov
    for (let i = 0, n = 15; i < n; i++) { const q = i / (n - 1), a = turn + i * 2.4, r = 0.72 * Math.sqrt(1 - q * q * 0.95); s.leaves.push({ at: around(a, r, 0.24 + 0.62 * q), a, tilt: 0.75 - 0.6 * q + 0.2 * rnd(), size: 0.55 - 0.12 * q, light: 0.84 + 0.22 * q + 0.1 * rnd() }); }
    for (let i = 0; i < 4; i++) s.fruits.push({ at: around(turn + 0.7 + i * 1.7, 0.86, 0.3 + 0.1 * (i % 3)), late: 0.06 * i });
  } else if (shape === "plaziva") { // úponky po zemi, na nich veľké listy na stopkách
    for (let k = 0; k < 5; k++) {
      const a = turn + k * 1.257 + 0.5 * (rnd() - 0.5), bend = 0.9 * (rnd() - 0.5), run = [];
      for (let i = 0; i < 7; i++) run.push({ f: (i + 0.6) / 7, side: i % 2 ? 1 : -1, spin: rnd() * 6.283, size: 0.8 + 0.35 * rnd(), light: 0.84 + 0.28 * rnd(), high: 0.6 + 0.4 * rnd() });
      s.runners.push({ a, bend, reach: 0.75 + 0.25 * rnd(), leaves: run, fruit: k < 3 ? { f: 0.5 + 0.13 * k, late: 0.08 * k } : null });
    }
  } else { // trsy úzkych listov rozložené po políčku
    const step = Math.max(crop.spread_m, 0.08), nx = crop.perCell ? Math.min(3, Math.max(1, Math.round(p.w / step))) : 1, ny = crop.perCell ? Math.min(3, Math.max(1, Math.round(p.h / step))) : 1;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny && s.tufts.length < MAX_TUFTS; j++) s.tufts.push({ x: ((i + 0.5) / nx - 0.5) * p.w + 0.03 * (rnd() - 0.5), y: ((j + 0.5) / ny - 0.5) * p.h + 0.03 * (rnd() - 0.5), size: 0.85 + 0.3 * rnd(),
      blades: Array.from({ length: 5 }, (_, k) => ({ a: rnd() * 1 + k * 1.257, lean: k ? 0.32 + 0.3 * rnd() : 0.08, len: 0.8 + 0.25 * rnd(), light: 0.86 + 0.28 * rnd() })) });
  }
  return s;
}

export function createPlants(layer) {
  const leafG = new THREE.IcosahedronGeometry(1, 1), fruitG = new THREE.IcosahedronGeometry(1, 2), stemG = new THREE.CylinderGeometry(0.7, 1, 1, 5, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const leafM = new THREE.MeshLambertMaterial({ flatShading: true }), fruitM = new THREE.MeshLambertMaterial(), stemM = new THREE.MeshLambertMaterial();
  const kinds = { leaf: { g: leafG, m: leafM }, fruit: { g: fruitG, m: fruitM }, stem: { g: stemG, m: stemM } };
  const at = new THREE.Object3D(), color = new THREE.Color(), v = new THREE.Vector3(), cache = new Map();
  let beds = [], spheres = [];

  function put(kind, x, y, z, sx, sy, sz, quat, hue, light = 1) {
    const k = kinds[kind];
    if (!k.mesh || k.n >= k.mesh.instanceMatrix.count) grow(k);
    at.position.set(x, y, z); at.scale.set(sx, sy, sz); at.quaternion.copy(quat); at.updateMatrix();
    k.mesh.setMatrixAt(k.n, at.matrix);
    k.mesh.setColorAt(k.n++, color.copy(hue).multiplyScalar(light));
  }
  function grow(k) {
    const old = k.mesh, size = Math.max(256, 2 * (old?.instanceMatrix.count || 0)), mesh = new THREE.InstancedMesh(k.g, k.m, size);
    mesh.setColorAt(0, color.set("#fff"));
    if (old) { mesh.instanceMatrix.array.set(old.instanceMatrix.array); mesh.instanceColor.array.set(old.instanceColor.array); layer.drop(old); old.dispose(); }
    mesh.frustumCulled = false;
    k.mesh = mesh;
    layer.add(mesh);
  }
  const euler = new THREE.Euler(0, 0, 0, "ZYX"), quat = new THREE.Quaternion();
  const facing = (a, tilt) => quat.setFromEuler(euler.set(0, tilt, a)); // list otočený do strany a, naklonený nadol
  const flat = new THREE.Quaternion();
  function stem(a, b, r, hue, light) { v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = v.length(); if (len < 1e-3) return; put("stem", ...a, r, r, len, quat.setFromUnitVectors(UP, v.divideScalar(len)), hue, light); }

  // bed: { toScene(x, y), z(x, y), inside(x, y), turn } prevádza osi záhradky do scény.
  function drawPlant(bed, p, t) {
    const g = growth(p, t), { crop } = p, s = cache.get(p.id) || cache.set(p.id, skeleton(p)).get(p.id);
    const [x, y] = bed.toScene(p.x, p.y), z = bed.z(p.x, p.y), h = Math.max(g.h, 0.015), r = Math.max(g.spread / 2, 0.012);
    const leaf = new THREE.Color(crop.leafColor || SHAPES[s.shape].leafColor).lerp(DRY, g.dry), green = STEM.clone().lerp(DRY, g.dry);
    const ripe = crop.fruitColor && new THREE.Color(crop.fruitColor), size = (crop.fruit_m || 0.07) / 2;
    const fruit = (fx, fy, fz, late, wide = 1) => {
      const k = Math.min(Math.max((g.fruit - late) / (1 - late), 0), 1), q = size * k;
      if (!ripe || k < 0.05 || g.dry > 0.95) return;
      put("fruit", fx, fy, Math.max(fz - q, z + q * 0.7), q * wide, q * wide, q, flat, UNRIPE.clone().lerp(ripe, Math.max(0, Math.min(1, g.ripe * 1.3 - late * 2))));
    };
    if (s.shape === "vysoka" || s.shape === "trs") {
      const tall = s.shape === "vysoka";
      stem([x, y, z - 0.02], [x, y, z + h * (tall ? 0.96 : 0.55)], Math.max(0.004, h * 0.011), green);
      for (const l of s.leaves) {
        const e = l.size * r, lx = x + l.at[0] * r, ly = y + l.at[1] * r, lz = z + l.at[2] * h - 0.15 * h * g.dry;
        put("leaf", lx, ly, lz, e, e * 0.72, Math.max(e * 0.3, 0.003), facing(l.a, l.tilt + 0.5 * g.dry), leaf, l.light);
        if (tall && r > 0.08) stem([x, y, lz - 0.02], [lx, ly, lz], 0.005, green, 0.9);
      }
      for (const f of s.fruits) fruit(x + f.at[0] * r, y + f.at[1] * r, z + f.at[2] * h, f.late);
    } else if (s.shape === "plaziva") {
      const top = Math.max(h, 0.02), e = Math.min(0.17, 0.03 + r * 0.15);
      for (const run of s.runners) {
        const point = (f) => { const a = run.a + run.bend * f, d = r * run.reach * f; return [p.x + Math.cos(a) * d, p.y + Math.sin(a) * d]; };
        let last = [x, y, z + 0.02], end = 1;
        for (let i = 1; i <= 10; i++) if (!bed.inside(...point(i / 10))) { end = (i - 1) / 10; break; } // úponok neprerastie múrik
        for (const l of run.leaves) {
          const f = l.f * end, [bx, by] = point(f), [px, py] = bed.toScene(bx, by), a = run.a + run.bend * f + bed.turn, off = e * 0.75 * l.side, k = Math.min(1, 1.35 - 0.6 * l.f) * l.size * e;
          const lx = px - Math.sin(a) * off, ly = py + Math.cos(a) * off, lz = z + top * l.high * (0.55 + 0.45 * (1 - l.f)) * (1 - 0.5 * g.dry), next = [px, py, z + 0.02];
          stem(last, next, Math.max(0.004, 0.009 * g.k), green);
          stem(next, [lx, ly, lz], 0.005, green);
          put("leaf", lx, ly, lz, k, k * 0.92, Math.max(k * 0.22, 0.003), facing(l.spin, 0.28), leaf, l.light);
          last = next;
        }
        if (run.fruit) { const [fx, fy] = bed.toScene(...point(run.fruit.f * end)); fruit(fx, fy, z + size * 1.5, run.fruit.late, 1.15); }
      }
    } else for (const q of s.tufts) {
      const [tx, ty] = bed.toScene(p.x + q.x, p.y + q.y), len = h * q.size;
      for (const b of q.blades) {
        const l = len * b.len, lean = b.lean + 0.9 * g.dry, a = b.a + s.turn, w = Math.max(0.003, Math.min(0.022, l * 0.07) * (crop.height_m < 0.2 ? 2.2 : 1));
        put("leaf", tx + (Math.cos(a) * Math.sin(lean) * l) / 2, ty + (Math.sin(a) * Math.sin(lean) * l) / 2, z + (Math.cos(lean) * l) / 2, w, w * 0.6, l / 2, facing(a, lean), leaf, b.light);
      }
      if (ripe) fruit(tx, ty, z + size * 1.2, 0);
    }
    spheres.push({ x, y, z: z + h / 2, r: Math.max(h / 2, Math.min(r, 0.5)), bed: bed.id });
  }

  function draw(t) {
    for (const k of Object.values(kinds)) k.n = 0;
    spheres = [];
    for (const bed of beds) for (const p of bed.plants) if (toDay(p.plantedOn) <= t && (!p.end || t < toDay(p.end.date))) drawPlant(bed, p, t);
    for (const k of Object.values(kinds)) if (k.mesh) { k.mesh.count = k.n; k.mesh.instanceMatrix.needsUpdate = k.mesh.instanceColor.needsUpdate = true; }
    layer.repaint();
  }

  // Rast sa plynulo prehrá od zobrazeného dňa po zvolený. Keď dobehne, nič sa už neprekresľuje.
  let shown = null, target = null, frame = 0, before = 0;
  function step(now) {
    const dt = Math.min(now - before, 100), gap = target - shown;
    before = now;
    shown = Math.abs(gap) < 0.4 ? target : shown + gap * (1 - Math.exp(-dt / 220));
    draw(shown);
    frame = shown === target ? 0 : requestAnimationFrame(step);
  }
  return {
    get spheres() { return spheres; },
    get moving() { return !!frame; },
    setBeds(list) { beds = list; cache.clear(); if (shown !== null) draw(shown); },
    show(day, instantly) {
      target = day;
      if (shown === null || instantly) { cancelAnimationFrame(frame); frame = 0; shown = day; draw(day); } else if (!frame && shown !== target) { before = performance.now(); frame = requestAnimationFrame(step); }
    },
    stop() { cancelAnimationFrame(frame); frame = 0; shown = null; },
  };
}
