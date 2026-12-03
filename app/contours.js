// Vrstevnice z mriežky terénu (marching squares). Vstup: body [x, y, z] v S-JTSK s krokom step.
import { toLngLat } from "./geo.js";

export function contours(terrain, interval = 1, major = 5) {
  const { points } = terrain, step = terrain.step_m;
  const x0 = Math.min(...points.map((p) => p[0])), y0 = Math.min(...points.map((p) => p[1]));
  const grid = new Map(points.map(([x, y, z]) => [`${Math.round((x - x0) / step)},${Math.round((y - y0) / step)}`, z]));
  const at = (i, j) => grid.get(`${i},${j}`);
  const xy = (i, j) => [x0 + i * step, y0 + j * step];
  const zs = points.map((p) => p[2]);
  const zmin = Math.ceil(Math.min(...zs) / interval) * interval, zmax = Math.max(...zs);
  const features = [];

  for (const key of grid.keys()) {
    const [i, j] = key.split(",").map(Number);
    // rohy bunky: 0 (i,j), 1 (i+1,j), 2 (i+1,j+1), 3 (i,j+1)
    const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
    const v = c.map(([a, b]) => at(a, b));
    if (v.some((z) => z === undefined)) continue;
    const lo = Math.min(...v), hi = Math.max(...v);
    for (let L = Math.ceil(lo / interval) * interval; L <= hi && L <= zmax; L += interval) {
      if (L < zmin) continue;
      const lv = L + 1e-6;
      const cross = [];
      for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0]]) {
        if ((v[a] - lv) * (v[b] - lv) < 0) {
          const t = (lv - v[a]) / (v[b] - v[a]);
          const pa = xy(...c[a]), pb = xy(...c[b]);
          cross.push([pa[0] + t * (pb[0] - pa[0]), pa[1] + t * (pb[1] - pa[1])]);
        }
      }
      const segs = cross.length === 2 ? [[cross[0], cross[1]]]
        : cross.length === 4 ? ((v[0] + v[1] + v[2] + v[3]) / 4 > lv ? [[cross[0], cross[3]], [cross[1], cross[2]]] : [[cross[0], cross[1]], [cross[2], cross[3]]])
        : [];
      for (const s of segs) features.push({ type: "Feature", properties: { z: Math.round(L), major: Math.round(L) % major === 0 },
        geometry: { type: "LineString", coordinates: s.map(toLngLat) } });
    }
  }
  return { type: "FeatureCollection", features };
}
