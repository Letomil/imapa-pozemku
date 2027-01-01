// Malé grafy na stránke Dom: stĺpce alebo čiara v SVG, ťuknutie na obdobie vypíše pod graf podrobnosti.
import { esc, num } from "./ui.js";

const FULL = "#2e7d32", SOFT = "#a5c39a", NOTE = "#e65100", W = 326;
export const swatch = (soft, text) => `<span><i style="background:${soft ? SOFT : FULL}"></i>${esc(text)}</span>`;
export const noteKey = `<span><i class="dot" style="background:${NOTE}"></i>poznámka</span>`;

// Okrúhly krok osi, aby vyšli dve až štyri čiary.
function niceStep(max) {
  const p = 10 ** Math.floor(Math.log10(max / 2)), k = max / 2 / p;
  return (k >= 5 ? 5 : k >= 2 ? 2 : 1) * p;
}

// items: [{ x, x2, v | pair: [vlani, teraz], t, soft, note, info }]; v undefined nechá miesto prázdne.
// opts: title, sub, line, ticks, ref: { v, t }, legend (HTML), pick (index), onPick(index), action: { text, when(index), run(index) }
export function chart(items, { title, sub = "", line, ticks, ref, legend = "", pick, onPick, action, height = 116 }) {
  const values = items.flatMap((i) => i.pair || [i.v]).filter((v) => v != null), max = Math.max(...values, ref?.v || 0) * 1.02 || 1;
  const top = ref || line ? 28 : 22, base = top + height, x0 = ticks ? 8 + 7 * num(Math.round(max)).length : 0, band = (W - x0) / items.length;
  const y = (v) => base - v / max * height, mid = (i) => x0 + band * (i + .5);
  const text = (x, at, s, size = 12, anchor = "middle", color = "#555") => `<text x="${x}" y="${at}" text-anchor="${anchor}" font-size="${size}" fill="${color}">${esc(s)}</text>`;
  const bar = (x, w, v, color) => {
    const h = base - y(v), r = Math.min(4, h / 2);
    return h > 0 ? `<path fill="${color}" d="M${x - w / 2} ${base}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${base}z"/>` : "";
  };
  let svg = "";
  if (ticks) for (let t = niceStep(max), step = t; t <= max; t += step)
    svg += `<line x1="${x0}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="#e8ebe5"/>${text(x0 - 5, y(t) + 4, num(t), 11, "end", "#666")}`;
  svg += `<line x1="${x0}" x2="${W}" y1="${base}" y2="${base}" stroke="#cfd4cb"/>`;
  if (line) svg += `<polyline fill="none" stroke="${FULL}" stroke-width="2" stroke-linejoin="round" points="${items.map((p, i) => p.v == null ? "" : `${mid(i)},${y(p.v)}`).join(" ")}"/>`;
  items.forEach((p, i) => {
    const x = mid(i), size = Math.min(12, (band - 2) / Math.max(1, (p.t || "").length) / .56);
    let mark = "";
    if (p.pair) { const w = Math.min(10, band / 2 - 2); p.pair.forEach((v, k) => { if (v != null) mark += bar(x + (k ? 1 : -1) * (w / 2 + 1), w, v, k ? FULL : SOFT); }); }
    else if (p.v != null) mark = (line ? `<circle cx="${x}" cy="${y(p.v)}" r="4.5" fill="${FULL}" stroke="#fff" stroke-width="2"/>` : bar(x, Math.min(24, band - 8), p.v, p.soft ? SOFT : FULL))
      + (p.t ? text(x, y(p.v) - (line ? 10 : 5), p.t, size, "middle", "#212121") : "");
    svg += `<g class="band" data-i="${i}"><rect tabindex="0" role="button" aria-label="${esc(p.info)}" x="${x0 + band * i}" y="0" width="${band}" height="${base + 34}"/>
      <g pointer-events="none">${mark}${text(x, base + 15, p.x)}${p.note ? `<circle class="note" cx="${x + 17}" cy="${base + 7}" r="3" fill="${NOTE}"/>` : ""}${p.x2 ? text(x, base + 28, p.x2, 11, "middle", "#666") : ""}</g></g>`;
  });
  if (ref) svg += `<line x1="${x0}" x2="${W}" y1="${y(ref.v)}" y2="${y(ref.v)}" stroke="#555" stroke-width="1.5" stroke-dasharray="6 4"/>${text(W, 14, ref.t, 12, "end", "#333")}`;
  const el = document.createElement("section");
  el.className = "card";
  el.innerHTML = `<h3>${esc(title)}</h3><p class="sub">${esc(sub)}</p><svg viewBox="0 0 ${W} ${base + 34}">${svg}</svg>${legend ? `<p class="key">${legend}</p>` : ""}
    <div class="pick"><span aria-live="polite"></span>${action ? `<button type="button">${esc(action.text)}</button>` : ""}</div>`;
  let on = -1;
  el.select = (i) => {
    if (!items[i]) return;
    on = i;
    el.querySelectorAll(".band").forEach((b, k) => b.classList.toggle("on", k === i));
    el.querySelector(".pick span").textContent = items[i].info.replace(/(\d) (?=[€\p{L}])/gu, "$1\u00a0"); // číslo sa neodtrhne od jednotky
    if (action) el.querySelector(".pick button").hidden = !action.when(i);
  };
  el.querySelectorAll(".band").forEach((b, i) => {
    const choose = () => { if (on !== i) { el.select(i); onPick?.(i); } };
    b.onclick = choose;
    b.firstElementChild.onfocus = choose;
  });
  if (action) el.querySelector(".pick button").onclick = () => action.run(on);
  el.select(pick ?? items.length - 1);
  return el;
}
