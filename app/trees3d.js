// Stromy v 3D pohľade: zaoblené koruny kreslené cez three.js ako vlastná vrstva MapLibre. V tej istej scéne je aj dom (house3d.js).
// Miestne osi scény: x, y ako S-JTSK v metroch od stredu pozemku, z hore. Načíta sa len s view3d.js.
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js";
import { SUN } from "./config.js";
import { toLngLat } from "./geo.js";


// Farba koruny podľa latinského mena druhu, inak bežná zelená.
const GREENS = { malus: "#7c9f42", pyrus: "#5f8f4a", "prunus domestica": "#5f8f55", "prunus avium": "#5b8a3a", "prunus cerasus": "#6b9445",
  "prunus armeniaca": "#86a84a", "prunus persica": "#8bab52", juglans: "#668f3a", ribes: "#7dab4b", rubus: "#6fa055", vitis: "#8db14f" };
const green = (latin = "") => { const l = latin.toLowerCase(); return GREENS[l] || GREENS[l.split(" ")[0]] || "#6c9640"; };

const FROM = { gulata: 0.25, kuzel: 0.16, ker: 0.02, palmeta: 0.2 }; // kde koruna začína (podiel výšky)

// Náhoda daná id stromu, aby strom vyzeral pri každom prekreslení rovnako.
export function random(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x6d2b79f5 | 0; return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
}

// Guľôčky koruny v jednotkovej guli/kuželi: [x, y, z, polomer], z od -1 do 1.
function crownBlobs(shape, rnd) {
  const out = [], turn = rnd() * 6.283;
  if (shape === "kuzel") {
    // poschodia, ktoré sa nahor zužujú a prekrývajú
    for (let i = 0; i < 6; i++) {
      const w = 1 - i * 0.155, z = -0.68 + i * 0.29, n = i < 4 ? 4 : i < 5 ? 3 : 0;
      out.push([0, 0, z, w * 0.62]);
      for (let k = 0; k < n; k++) { const a = turn + i * 0.8 + (k * 6.283) / n, e = w * (0.42 + 0.08 * rnd()); out.push([Math.cos(a) * (w - e), Math.sin(a) * (w - e), z - 0.05 + 0.1 * rnd(), e]); }
    }
    return out;
  }
  out.push([0, 0, 0, 0.72]);
  for (let i = 0, n = 12; i < n; i++) {
    const z = 1 - (2 * i + 1) / n, q = Math.sqrt(1 - z * z), a = turn + i * 2.39996 + 0.5 * rnd(), e = 0.38 + 0.13 * rnd(), d = 1 - e;
    out.push([q * Math.cos(a) * d, q * Math.sin(a) * d, z * d, e]);
  }
  return out;
}

// Strom: blobs (koruna) a limbs (kmeň, konáre), oboje v metroch od päty stromu.
export function treeModel(p, species) {
  const size = p.sizes?.at(-1), h = size?.height_m || species?.typicalHeight_m || 3;
  const r = (size?.crown_m || species?.typicalCrown_m || 2) / 2, { x, y } = p.position;
  const rnd = random(p.id || `${x},${y}`), tr = Math.max(0.07, h * 0.022), shape = species?.shape3d in FROM ? species.shape3d : "gulata";
  const tree = { id: p.id, x, y, h, r, blobs: [], limbs: [], color: green(species?.latin) };
  const limb = (a, b, ra, rb) => tree.limbs.push({ a, b, ra, rb });
  if (p.status === "vyrubany") { limb([0, 0, -0.5], [0, 0, 0.4], Math.max(tr, 0.2), Math.max(tr, 0.2)); return { ...tree, r: 0.3, h: 0.4 }; } // len peň
  const from = h * FROM[shape], half = (h - from) / 2, cone = shape === "kuzel", fork = from * 1.15 + 0.1;
  limb([0, 0, -0.5], [0, 0, cone ? h * 0.8 : fork], tr * 1.25, tr * (cone ? 0.35 : 0.85));
  const dead = p.status === "uhynuty"; // uhynutý strom je holý
  if (!cone) for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + 0.6 * rnd(), k = dead ? 0.8 : 0.55;
    limb([0, 0, fork * 0.93], [Math.cos(a) * r * k, Math.sin(a) * r * k, h * ((dead ? 0.7 : 0.5) + 0.25 * rnd())], tr * 0.6, tr * 0.2);
  }
  if (!dead) for (const [bx, by, bz, e] of crownBlobs(shape, rnd))
    tree.blobs.push({ x: bx * r, y: by * r, z: from + half + bz * half, r: e * r, rz: e * half, turn: rnd() * 6.283, light: (0.9 + 0.13 * bz) * (0.93 + 0.14 * rnd()) });
  return tree;
}

// Podrobnosť guľôčok podľa ich polomeru na obrazovke (px bodov displeja a viac): delenie dvadsaťstenu a zväčšenie,
// ktoré vyrovná, že guľa z menej plôšok je o kúsok menšia. Trojuholníkov je 320, 180 a 80.
const DETAIL = [{ px: 40, split: 3, grow: 1 }, { px: 20, split: 2, grow: 1.015 }, { px: 0, split: 1, grow: 1.05 }], HIDDEN = -1;

// Hrboľatá guľa so spoločnými vrcholmi: 162 namiesto 960, na telefóne je to veľká úspora. Plôšky tieňuje flatShading.
function blobGeometry({ split, grow }) {
  const src = new THREE.IcosahedronGeometry(1, split).attributes.position, pos = [], index = [], seen = new Map();
  for (let i = 0; i < src.count; i++) {
    const x = src.getX(i), y = src.getY(i), z = src.getZ(i), key = [x, y, z].map((v) => Math.round(v * 1e4)).join();
    if (!seen.has(key)) {
      const n = grow * (1 + 0.06 * Math.sin(x * 7 + 1) * Math.sin(y * 6) + 0.05 * Math.sin(z * 8 + y * 3));
      seen.set(key, pos.length / 3);
      pos.push(x * n, y * n, z * n);
    }
    index.push(seen.get(key));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// origin: stred scény v S-JTSK. zAt: výška terénu v mape (od rovnakej nuly ako terén MapLibre).
export function createTreeLayer(id, origin, zAt) {
  const scene = new THREE.Scene(), camera = new THREE.Camera();
  const sky = new THREE.HemisphereLight("#f2f8ff", "#5d6b3c", 1.9), sun = new THREE.DirectionalLight("#fff3d6", 2.4);
  sky.position.set(0, 0, 1);
  sun.position.set(...SUN);
  scene.add(sky, sun);
  const spheres = DETAIL.map(blobGeometry), leaf = new THREE.MeshLambertMaterial({ flatShading: true }), bark = new THREE.MeshLambertMaterial({ color: "#6b5443" });
  let meshes = [], crowns = [], sorted = [], renderer = null, map = null;

  // Miestne metre → Mercator (0..1). Na malom území stačí lineárny prevod.
  const merc = (dx, dy) => maplibregl.MercatorCoordinate.fromLngLat(toLngLat([origin[0] + dx, origin[1] + dy]));
  const o = merc(0, 0), ex = merc(100, 0), ey = merc(0, 100);

  function setTrees(trees) {
    for (const m of meshes) { scene.remove(m); m.dispose(); m.userData.own?.dispose(); }
    const count = trees.reduce((n, t) => n + t.blobs.length, 0), limbs = trees.flatMap((t) => t.limbs.map((l) => ({ t, l })));
    const wood = new THREE.BufferGeometry();
    const at = new THREE.Object3D(), color = new THREE.Color(), ground = new Map(trees.map((t) => [t, zAt(t.x, t.y)]));
    crowns = spheres.map((g) => {
      const mesh = new THREE.InstancedMesh(g, leaf, count);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
      mesh.count = 0;
      return mesh;
    });
    // Guľôčky každého stromu sa pripravia raz, do sietí podľa podrobnosti ich rozdelí sortCrowns().
    sorted = trees.filter((t) => t.blobs.length).map((t) => {
      const n = t.blobs.length, matrix = new Float32Array(n * 16), tint = new Float32Array(n * 3), z = ground.get(t);
      t.blobs.forEach((b, i) => {
        at.position.set(t.x - origin[0] + b.x, t.y - origin[1] + b.y, z + b.z);
        at.rotation.set(0, 0, b.turn);
        at.scale.set(b.r, b.r, b.rz);
        at.updateMatrix();
        at.matrix.toArray(matrix, i * 16);
        color.set(t.color).multiplyScalar(b.light).toArray(tint, i * 3);
      });
      return { n, matrix, tint, level: null, blob: Math.max(...t.blobs.map((b) => Math.max(b.r, b.rz))),
        center: new THREE.Vector3(t.x - origin[0], t.y - origin[1], z + t.h / 2), radius: Math.hypot(t.r, t.h / 2) };
    });
    // kmene a konáre: šesťboké zrezané kužele v jednej sieti
    const pos = [], up = new THREE.Vector3(0, 0, 1);
    for (const { t, l } of limbs) {
      const A = new THREE.Vector3(...l.a), B = new THREE.Vector3(...l.b), q = new THREE.Quaternion().setFromUnitVectors(up, B.clone().sub(A).normalize());
      const base = new THREE.Vector3(t.x - origin[0], t.y - origin[1], ground.get(t));
      const ring = (c, r) => Array.from({ length: 6 }, (_, k) => new THREE.Vector3(Math.cos(k * 1.0472) * r, Math.sin(k * 1.0472) * r, 0).applyQuaternion(q).add(c).add(base));
      const a = ring(A, l.ra), b = ring(B, l.rb), top = B.clone().add(base);
      for (let k = 0; k < 6; k++) { const n = (k + 1) % 6; for (const v of [a[k], a[n], b[n], a[k], b[n], b[k], b[k], b[n], top]) pos.push(v.x, v.y, v.z); }
    }
    wood.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    wood.computeVertexNormals();
    const trunks = new THREE.Mesh(wood, bark);
    trunks.dispose = () => {};
    trunks.userData.own = wood;
    meshes = [...crowns, trunks];
    for (const m of meshes) { m.frustumCulled = false; scene.add(m); }
    map?.triggerRepaint();
  }

  // Pred snímkou: strom mimo obrazu sa nekreslí, vzdialený má jednoduchšie guľôčky. Siete sa prepíšu, len keď sa niečo zmenilo.
  // Hranice majú rezervu, aby strom na rozhraní nepreskakoval tam a späť.
  const frustum = new THREE.Frustum(), ball = new THREE.Sphere();
  function sortCrowns(height) {
    const e = camera.projectionMatrix.elements, t = map.transform, perM = (t.cameraToCenterDistance * t._pixelPerMeter * height) / t.height;
    let changed = false;
    frustum.setFromProjectionMatrix(camera.projectionMatrix);
    for (const s of sorted) {
      const { x, y, z } = s.center, far = e[3] * x + e[7] * y + e[11] * z + e[15], px = far > 0 ? (perM * s.blob) / far : Infinity;
      ball.center.copy(s.center);
      ball.radius = s.radius * (s.level === HIDDEN ? 1.2 : 1.6);
      let level = HIDDEN;
      if (frustum.intersectsSphere(ball)) {
        level = DETAIL.findIndex((d) => px >= d.px);
        if (s.level >= 0 && level > s.level && px > DETAIL[level - 1].px * 0.85) level--;
      }
      if (level !== s.level) { s.level = level; changed = true; }
    }
    if (!changed) return;
    crowns.forEach(({ instanceMatrix, instanceColor }, level) => {
      let n = 0;
      for (const s of sorted) if (s.level === level) { instanceMatrix.array.set(s.matrix, n * 16); instanceColor.array.set(s.tint, n * 3); n += s.n; }
      crowns[level].count = n;
      for (const a of [instanceMatrix, instanceColor]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
    });
  }

  return {
    setTrees,
    add(object) { scene.add(object); map?.triggerRepaint(); },
    drop(object) { scene.remove(object); },
    repaint() { map?.triggerRepaint(); },
    layer: {
      id, type: "custom", renderingMode: "3d",
      onAdd(m, gl) {
        map = m;
        renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl });
        renderer.autoClear = false;
      },
      onRemove() { renderer.dispose(); renderer = null; map = null; },
      render(gl, _, { modelViewProjectionMatrix: mvp }) {
        const w = map.transform.worldSize, k = w / 100;
        const local = new THREE.Matrix4().set((ex.x - o.x) * k, (ey.x - o.x) * k, 0, o.x * w, (ex.y - o.y) * k, (ey.y - o.y) * k, 0, o.y * w, 0, 0, 1, 0, 0, 0, 0, 1);
        camera.projectionMatrix.fromArray(mvp).multiply(local);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        sortCrowns(gl.drawingBufferHeight);
        renderer.resetState();
        renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        renderer.render(scene, camera);
      },
    },
  };
}
