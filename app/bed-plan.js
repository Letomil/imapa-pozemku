// Plán záhradky zhora na plátne. Ťuknutie vyberie políčko, ťahanie obdĺžnik políčok, dva prsty plán priblížia a posunú.
import { cellAt, itemsAt, growth, toDay } from "./beds-calc.js";
import { SHAPES } from "./beds-data.js";

const PAD = 5, SLOP = 9, SIDE = 46; // okraj, najmenší pohyb, ktorý už je ťahanie, a miesto pre tlačidlá vpravo, v bodoch obrazovky
const UPS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

// onSelect(ids, on): pridať alebo ubrať z výberu.
export function createPlan(canvas, { onSelect }) {
  const ctx = canvas.getContext("2d");
  let scene = null, up = UPS[0], fit = null, view = { s: 1, x: 0, y: 0 }, size = [0, 0], drag = null, pinch = null;
  const touches = new Map();

  // Miestne osi (m) ↔ otočené osi plánu (m): vpravo a dole.
  const spin = (x, y) => [x * up[1] - y * up[0], -(x * up[0] + y * up[1])];
  const toScreen = (x, y) => { const [a, b] = spin(x, y); return [view.x + a * view.s, view.y + b * view.s]; };
  const toBed = (px, py) => { const a = (px - view.x) / view.s, b = -(py - view.y) / view.s; return [a * up[1] + b * up[0], b * up[1] - a * up[0]]; };
  const box = (r) => { const [ax, ay] = toScreen(r.x - r.w / 2, r.y - r.h / 2), [bx, by] = toScreen(r.x + r.w / 2, r.y + r.h / 2); return [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)]; };

  function layout(reset) {
    const { clientWidth: w, clientHeight: h } = canvas, dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (!scene || !w || !h) return;
    if (w !== size[0] || h !== size[1] || canvas.width !== Math.round(w * dpr)) { size = [w, h]; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); reset = true; }
    if (reset || !fit) {
      const g = scene.grid, pts = [[g.x0, g.y0], [g.x1, g.y1]].map((p) => spin(...p)), [x0, x1] = [0, 1].map((k) => Math[k ? "max" : "min"](pts[0][0], pts[1][0])), [y0, y1] = [0, 1].map((k) => Math[k ? "max" : "min"](pts[0][1], pts[1][1]));
      const scale = (width) => Math.min((width - 2 * PAD) / (x1 - x0), (h - 2 * PAD) / (y1 - y0));
      // Široká záhradka nechá pás vpravo voľný, aby tlačidlá priblíženia nezakryli políčka.
      const wide = w - (x1 - x0) * scale(w) < 2 * SIDE + 2 * PAD, room = wide ? w - SIDE : w, s = scale(room);
      fit = { room, s, x: (room - (x0 + x1) * s) / 2, y: (h - (y0 + y1) * s) / 2, x0, x1, y0, y1 };
      view = { s: fit.s, x: fit.x, y: fit.y };
    }
    draw();
  }

  // Priblíženie okolo bodu; plán sa nedá odtiahnuť mimo plátna.
  function zoom(s, px, py, from = view, qx = px, qy = py) {
    s = Math.min(Math.max(s, fit.s), fit.s * 6);
    const hold = (v, lo, hi, len) => ((hi - lo) * s <= len ? (len - (lo + hi) * s) / 2 : Math.min(Math.max(v, len - PAD - hi * s), PAD - lo * s));
    view = { s, x: hold(px - ((qx - from.x) / from.s) * s, fit.x0, fit.x1, view.s > fit.s || s > fit.s ? size[0] - SIDE : fit.room), y: hold(py - ((qy - from.y) / from.s) * s, fit.y0, fit.y1, size[1]) };
    draw();
  }

  function draw() {
    const { grid, rings, alive, selected, date } = scene, dpr = canvas.width / size[0], t = toDay(date);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ...size);
    ctx.beginPath();
    for (const r of rings) { r.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...toScreen(...p))); ctx.closePath(); }
    ctx.fillStyle = "#8a6a50"; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = "#5d4636"; ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = "rgba(255,255,255,.28)";
    for (const c of grid.cells) { const [x, y, w, h] = box(c); ctx.strokeRect(x + 0.5, y + 0.5, w, h); }

    // rozrast rastlín pod ikonami, orezaný obrysom záhradky
    const plants = alive.map((p) => ({ p, g: growth(p, t), color: p.crop.leafColor || SHAPES[p.crop.shape].leafColor }));
    ctx.save(); ctx.clip();
    for (const { p, g, color } of plants) {
      if (p.crop.perCell) continue;
      const [x, y] = toScreen(p.x, p.y);
      ctx.globalAlpha = 0.5; ctx.fillStyle = g.dry > 0.5 ? "#a58a5c" : color;
      ctx.beginPath(); ctx.arc(x, y, Math.max((g.spread / 2) * view.s, 2), 0, 7); ctx.fill();
    }
    ctx.restore();
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const { p, g, color } of plants) {
      const [x, y, w, h] = box(p), m = Math.min(w, h), on = selected.has(p.id), inset = Math.min(2, m * 0.08);
      ctx.fillStyle = on ? "#fff59d" : g.dry > 0.5 ? "#e6dbc3" : "#eef6e2";
      ctx.beginPath(); ctx.roundRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset, m * 0.2); ctx.fill();
      ctx.lineWidth = on ? 3 : 1.5; ctx.strokeStyle = on ? "#e65100" : color; ctx.stroke();
      const label = m >= 30, icon = p.crop.icon, fs = m * (label ? 0.46 : 0.62);
      ctx.fillStyle = "#212121";
      if (icon) { ctx.font = `${fs}px system-ui, sans-serif`; ctx.fillText(icon, x + w / 2, y + h * (label ? 0.4 : 0.54)); }
      if (label || !icon) { ctx.font = `600 ${Math.min(m * (icon ? 0.25 : 0.36), 15)}px system-ui, sans-serif`; ctx.fillText(p.crop.name.slice(0, w > 60 ? 9 : 5), x + w / 2, y + h * (icon ? 0.79 : 0.52), w - 5); }
      if (g.ripe > 0.9 && p.crop.life !== "trvalka" && g.dry < 0.5) { ctx.fillStyle = "#e65100"; ctx.beginPath(); ctx.arc(x + w - m * 0.16, y + m * 0.16, Math.max(m * 0.09, 2.5), 0, 7); ctx.fill(); }
    }
    for (const c of grid.cells) if (selected.has(`cell:${c.key}`)) {
      const [x, y, w, h] = box(c);
      ctx.fillStyle = "rgba(255,245,157,.75)"; ctx.fillRect(x + 1, y + 1, w - 1, h - 1);
      ctx.lineWidth = 2.5; ctx.strokeStyle = "#e65100"; ctx.strokeRect(x + 1.5, y + 1.5, w - 2, h - 2);
    }
    if (drag?.moved) {
      const list = dragCells().map(box), [x, y] = [0, 1].map((k) => Math.min(...list.map((b) => b[k]))), [x1, y1] = [0, 1].map((k) => Math.max(...list.map((b) => b[k] + b[k + 2])));
      ctx.fillStyle = drag.on ? "rgba(255,193,7,.35)" : "rgba(120,120,120,.4)"; ctx.fillRect(x, y, x1 - x, y1 - y);
      ctx.lineWidth = 2.5; ctx.setLineDash([7, 4]); ctx.strokeStyle = "#fff"; ctx.strokeRect(x, y, x1 - x, y1 - y); ctx.setLineDash([]);
    }
  }

  // ---------- Prsty a myš ----------
  const at = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const nearest = ([px, py]) => {
    const [x, y] = toBed(px, py), g = scene.grid;
    const i = Math.min(Math.max(Math.floor((x - g.x0) / g.dx), 0), g.nx - 1), j = Math.min(Math.max(Math.floor((y - g.y0) / g.dy), 0), g.ny - 1);
    return { i, j };
  };
  const cellOf = ([px, py]) => { const g = scene.grid, [x, y] = toBed(px, py); return cellAt(g, x, y); };
  const dragCells = () => {
    const { a, b } = drag;
    return scene.grid.cells.filter((c) => c.i >= Math.min(a.i, b.i) && c.i <= Math.max(a.i, b.i) && c.j >= Math.min(a.j, b.j) && c.j <= Math.max(a.j, b.j));
  };
  const items = (cells) => [...new Set(cells.flatMap((c) => itemsAt(c, scene.alive)))];
  const span = () => { const [p, q] = [...touches.values()]; return { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, d: Math.hypot(p[0] - q[0], p[1] - q[1]) || 1 }; };

  canvas.onpointerdown = (e) => {
    if (!scene || e.button > 0) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* prst už je preč */ }
    touches.set(e.pointerId, at(e));
    if (touches.size === 2) { drag = null; pinch = { ...span(), from: view }; draw(); return; }
    if (touches.size > 2 || pinch) return;
    const p = at(e), cell = cellOf(p);
    // Ťahanie sa dá začať aj tesne vedľa záhradky, ťuknutie musí trafiť políčko.
    drag = { p, cell, a: nearest(p), b: nearest(p), moved: false, on: cell ? !items([cell]).every((id) => scene.selected.has(id)) : true };
  };
  canvas.onpointermove = (e) => {
    if (!touches.has(e.pointerId)) return;
    const p = at(e);
    touches.set(e.pointerId, p);
    if (pinch) { if (touches.size === 2) { const q = span(); zoom((pinch.from.s * q.d) / pinch.d, q.x, q.y, pinch.from, pinch.x, pinch.y); } return; }
    if (!drag) return;
    if (!drag.moved && Math.hypot(p[0] - drag.p[0], p[1] - drag.p[1]) > SLOP) drag.moved = true;
    if (drag.moved) { drag.b = nearest(p); draw(); }
  };
  const lift = (e, done) => {
    if (!touches.delete(e.pointerId)) return;
    if (pinch) { if (!touches.size) pinch = null; return; }
    if (!drag) return;
    const d = drag, cells = d.moved ? dragCells() : d.cell ? [d.cell] : [];
    drag = null;
    if (done && cells.length) onSelect(items(cells), d.on); else draw();
  };
  canvas.onpointerup = (e) => lift(e, true);
  canvas.onpointercancel = (e) => lift(e, false);
  canvas.oncontextmenu = (e) => e.preventDefault(); // dlhé podržanie prsta
  canvas.addEventListener("wheel", (e) => { if (!scene) return; e.preventDefault(); zoom(view.s * 1.0015 ** -e.deltaY, ...at(e)); }, { passive: false });
  new ResizeObserver(() => layout()).observe(canvas);

  return {
    // scene: { grid, rings, alive, selected, date }; bearing: uhol osi x záhradky v stupňoch, mapUp: smer mapy hore (azimut)
    show(next, rotationDeg, mapUp) {
      const changed = !scene || scene.grid !== next.grid, a = ((90 - mapUp - rotationDeg) * Math.PI) / 180;
      scene = next;
      up = UPS.reduce((b, u) => (u[0] * Math.cos(a) + u[1] * Math.sin(a) > b[0] * Math.cos(a) + b[1] * Math.sin(a) + 1e-9 ? u : b));
      layout(changed);
    },
    zoomBy(k) { if (fit) zoom(view.s * k, size[0] / 2, size[1] / 2); },
    get zoomed() { return fit && view.s > fit.s * 1.01; },
    // Stred políčka na obrazovke, pre skúšky.
    screenOf(x, y) { const b = canvas.getBoundingClientRect(), p = toScreen(x, y); return [b.left + p[0], b.top + p[1]]; },
  };
}
