// Dom v 3D pohľade: číta house.glb, ktorý pripravil tools/house_roofs.mjs (rovné strešné plochy, múry, tieň).
// Načíta sa len s view3d.js. Iný alebo poškodený súbor odmietne, view3d.js vtedy nakreslí jednoduchý hranol.
import { SUN } from "./config.js";
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js";

// Vráti { parts: [{ category, decor, soil, meshes: [{ color, pos, nor }], through }], shadow, paving: [{ color, polys }],
// ground: [{ ring, z }] }. decor: ozdobné riadky záhradky, soil: výška hliny v nej. through: siete ako v meshes, ktoré sa len kreslia a klik ide na to, čo je za nimi (trámy nad záhradkou, fólie). ground: kde model nahrádza terén, bez z sa terén dopočíta z okolia. Body sú v S-JTSK v metroch, výšky v Bpv.
export function readHouse(buffer, { originSJTSK: [ox, oy], rotationDeg, zFloorBpv }) {
  const head = new DataView(buffer);
  if (buffer.byteLength < 28 || head.getUint32(0, true) !== 0x46546c67) throw new Error("house.glb nie je GLB");
  const size = head.getUint32(12, true), g = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size)));
  if (g.extras?.kind !== "imapa-roofs" || g.extras.version !== 1) throw new Error("house.glb je starý model bez striech");
  const th = (rotationDeg * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th);
  const read = (i, move) => {
    const a = g.accessors[i], src = new Float32Array(buffer.slice(28 + size + g.bufferViews[a.bufferView].byteOffset, 28 + size + g.bufferViews[a.bufferView].byteOffset + a.count * 12)), out = [];
    for (let k = 0; k < src.length; k += 3) { // glTF: Y hore, -Z = +Y modelu
      const x = src[k], y = -src[k + 2], z = src[k + 1];
      out.push([x * cos - y * sin + (move ? ox : 0), x * sin + y * cos + (move ? oy : 0), z + (move ? zFloorBpv : 0)]);
    }
    return out;
  };
  const parts = g.scenes.flatMap((scene) => scene.nodes).map((i) => g.nodes[i]).map((n) => { // priesvitné časti sú v druhej scéne
    const list = g.meshes[n.mesh].primitives.map((p) => ({ color: g.materials[p.material].pbrMetallicRoughness.baseColorFactor, pos: read(p.attributes.POSITION, true), nor: read(p.attributes.NORMAL, false) }));
    return { category: n.extras.category, decor: !!n.extras.decor, soil: n.extras.soil === undefined ? null : n.extras.soil + zFloorBpv, meshes: n.extras.pass ? [] : list, through: n.extras.pass ? list : [] };
  });
  const toMap = ([x, y]) => [ox + x * cos - y * sin, oy + x * sin + y * cos];
  const polys = (list) => list.map((poly) => poly.map((ring) => ring.map(toMap)));
  return { parts, shadow: polys(g.extras.shadow), paving: (g.extras.paving || []).map((p) => ({ color: p.color, polys: polys(p.polys) })),
    ground: (g.extras.ground || []).map((q) => ({ ring: q.ring.map(toMap), z: q.z === undefined ? null : q.z + zFloorBpv })) };
}

// Svetlo na rovnej ploche podľa jej smeru: slnko, obloha zhora a teplý odraz od dvora. Svetlá pre stromy sfarbovali múry do zelena.
const sunLen = Math.hypot(...SUN);
function light([x, y, z]) {
  const s = (x * SUN[0] + y * SUN[1] + z * SUN[2]) / sunLen, k = 0.5 + 0.12 * z + 0.06 * s + 0.62 * Math.max(s, 0);
  return s > 0 ? [k * 1.03, k, k * 0.95] : [k, k * 0.98, k * 0.97];
}

// Jedna sieť s farbami vo vrcholoch: celý dom je jedno kreslenie, priesvitné plochy (fólie, strieška) sú druhé. origin: stred scény v S-JTSK, base: nulová výška mapy.
export function houseMesh({ parts }, origin, base) {
  const all = parts.flatMap((q) => [...q.meshes, ...q.through]), solid = all.filter((m) => m.color[3] === 1), clear = all.filter((m) => m.color[3] < 1);
  const build = (list, options) => {
    const pos = [], col = [], size = options.transparent ? 4 : 3;
    for (const { color, pos: p, nor: n } of list) p.forEach(([x, y, z], i) => {
      pos.push(x - origin[0], y - origin[1], z - base);
      col.push(...light(n[i]).map((k, j) => color[j] * k), ...(size === 4 ? [color[3]] : []));
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, size));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, ...options }));
    mesh.frustumCulled = false;
    return mesh;
  };
  const mesh = build(solid, {});
  if (clear.length) mesh.add(build(clear, { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  return mesh;
}
