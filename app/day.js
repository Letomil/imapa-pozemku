// Zvolený deň záhradiek a jeho ovládanie: šípky, dátum a posúvatko. Spoločný pre stránku záhradky aj 3D pohľad.
import { toDay, toIso } from "./beds-calc.js";

// Miestny dátum, nie UTC: po polnoci by inak vyšiel včerajšok.
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10); };
const MONTHS = { 3: "apr", 6: "júl", 9: "okt" };
const REACH = 365; // koľko dní dozadu a dopredu siaha posúvatko

export class Day extends EventTarget {
  value = today();
  set(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(iso)) || iso === this.value) return;
    this.value = iso;
    this.dispatchEvent(new Event("change"));
  }
}

// "o 2 mesiace", "pred 5 dňami"
export function distance(iso) {
  const n = toDay(iso) - toDay(today()), a = Math.abs(n);
  if (!n) return "dnes";
  const [v, one, few, many, past1, past] = a < 45 ? [a, "deň", "dni", "dní", "dňom", "dňami"] : [Math.round(a / 30.44), "mesiac", "mesiace", "mesiacov", "mesiacom", "mesiacmi"];
  return n > 0 ? `o ${v} ${v === 1 ? one : v < 5 ? few : many}` : `pred ${v} ${v === 1 ? past1 : past}`;
}

// note: text pod dátumom, keď nie je dnešok.
export function createDayBar(el, day, { note = "" } = {}) {
  el.classList.add("daybar");
  el.innerHTML = `<div class="dayrow"><button type="button" class="prev" aria-label="O deň skôr">‹</button><input type="date" aria-label="Dátum" required>
      <button type="button" class="next" aria-label="O deň neskôr">›</button><button type="button" class="now">Dnes</button></div>
    <p class="daynote"></p><div class="slide"><input type="range" step="1" aria-label="Posun v čase"><div class="months" aria-hidden="true"></div></div>`;
  const $ = (s) => el.querySelector(s), date = $("[type=date]"), range = $("[type=range]");
  let from = null, to = null;

  function render() {
    const now = toDay(today()), at = toDay(day.value), a = Math.min(now - REACH, at - 30), b = Math.max(now + REACH, at + 30), other = at !== now;
    if ((a !== from || b !== to) && !sliding) {
      [from, to] = [a, b];
      Object.assign(range, { min: a, max: b });
      const marks = [];
      for (let d = new Date(toIso(a)); ;) {
        d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
        const t = d / 864e5;
        if (t > b) break;
        const m = d.getUTCMonth();
        if (!m || (MONTHS[m] && b - a < 1000)) marks.push([t, m ? MONTHS[m] : d.getUTCFullYear(), m ? "" : "year"]);
      }
      $(".months").innerHTML = `${marks.map(([t, s, c]) => `<i class="${c}" style="left:${(100 * (t - a)) / (b - a)}%">${s}</i>`).join("")}<b style="left:${(100 * (now - a)) / (b - a)}%"></b>`;
    }
    range.value = at;
    if (date.value !== day.value) date.value = day.value;
    el.classList.toggle("other", other);
    $(".now").disabled = !other;
    $(".daynote").textContent = other ? `${distance(day.value)}${note && ` · ${note}`}` : "dnes";
  }

  let sliding = false; // počas ťahania sa rozsah posúvatka nemení
  range.onpointerdown = () => (sliding = true);
  range.onpointerup = range.onpointercancel = range.onchange = () => { sliding = false; render(); };
  range.oninput = () => day.set(toIso(range.value));
  date.onchange = () => (date.value ? day.set(date.value) : render());
  $(".prev").onclick = () => day.set(toIso(toDay(day.value) - 1));
  $(".next").onclick = () => day.set(toIso(toDay(day.value) + 1));
  $(".now").onclick = () => day.set(today());
  day.addEventListener("change", render);
  render();
  return { render, remove() { day.removeEventListener("change", render); el.remove(); } };
}
