// Poloha bodu z dvoch šikmých vzdialeností (laser) s opravou na sklon terénu.
// S-JTSK (EPSG:5514) v appke: x rastie na východ, y na sever, takže „vľavo“ od A→B je kladná normála (-uy, ux).
// Predpoklad: laser sa drží v rovnakej výške nad zemou na oboch koncoch, výškový rozdiel teda dáva terén.

const horiz = (d, dz) => Math.sqrt(Math.max(d * d - dz * dz, 0));

// Priesečníky kružníc so stredmi A, B a polomermi rA, rB. gap > 0: kružnice sa minú (vráti najbližší bod).
export function intersect(A, B, rA, rB) {
  const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
  if (d < 0.01) return null;
  const ux = dx / d, uy = dy / d;
  let gap = 0;
  if (d > rA + rB) gap = d - rA - rB;
  else if (d < Math.abs(rA - rB)) gap = Math.abs(rA - rB) - d;
  const a = (rA * rA - rB * rB + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(rA * rA - a * a, 0));
  const mx = A.x + a * ux, my = A.y + a * uy;
  return { d, gap, points: [{ x: mx - h * uy, y: my + h * ux }, { x: mx + h * uy, y: my - h * ux }] };
}

// A, B, C: {x, y, z}. dA, dB, dC: šikmé vzdialenosti z lasera. zAt(x, y): výška terénu alebo null.
// Vráti dve možnosti (vľavo, vpravo od A→B) s výškou, uhlom pretnutia a odchýlkou kontroly.
export function solve({ A, B, dA, dB, C, dC, zAt }) {
  return ["vlavo", "vpravo"].map((side, k) => {
    let rA = dA, rB = dB, res = intersect(A, B, rA, rB);
    if (!res) return null;
    for (let it = 0; it < 4; it++) {
      const p = res.points[k], zp = zAt?.(p.x, p.y);
      if (zp == null || A.z == null || B.z == null) break;
      rA = horiz(dA, zp - A.z);
      rB = horiz(dB, zp - B.z);
      res = intersect(A, B, rA, rB);
    }
    const p = res.points[k], z = zAt?.(p.x, p.y) ?? null;
    const va = [A.x - p.x, A.y - p.y], vb = [B.x - p.x, B.y - p.y];
    const cos = (va[0] * vb[0] + va[1] * vb[1]) / (Math.hypot(...va) * Math.hypot(...vb) || 1);
    const angle = (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
    let residual = null;
    if (C && dC) residual = Math.hypot(p.x - C.x, p.y - C.y, z != null && C.z != null ? z - C.z : 0) - dC;
    return { x: p.x, y: p.y, z, side, angle, residual, gap: res.gap, rA, rB };
  });
}

// Odhad presnosti v metroch: chyba merania ~5 cm, rastie pri ostrom uhle pretnutia, plus odchýlka kontroly.
export function accuracy(c) {
  const s = Math.max(Math.sin((c.angle * Math.PI) / 180), 0.05);
  return Math.round(Math.max(0.1, 0.05 / s + Math.abs(c.residual || 0) + c.gap) * 100) / 100;
}

// Výška terénu bilineárne z mriežky DMR (body [x, y, z] s krokom step_m).
export function terrainZ(terrain) {
  const { points } = terrain, step = terrain.step_m;
  const x0 = Math.min(...points.map((p) => p[0])), y0 = Math.min(...points.map((p) => p[1]));
  const grid = new Map(points.map(([x, y, z]) => [`${Math.round((x - x0) / step)},${Math.round((y - y0) / step)}`, z]));
  return (x, y) => {
    const fi = (x - x0) / step, fj = (y - y0) / step, i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j;
    const c = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]].map(([a, b]) => grid.get(`${a},${b}`));
    if (c.every((z) => z !== undefined))
      return c[0] * (1 - u) * (1 - v) + c[1] * u * (1 - v) + c[2] * (1 - u) * v + c[3] * u * v;
    const near = grid.get(`${Math.round(fi)},${Math.round(fj)}`);
    return near ?? null;
  };
}
