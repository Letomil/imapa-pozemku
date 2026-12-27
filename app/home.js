// Stránka domu: sledované veličiny (merače a dávky) a ich odpočty.
import { esc, num, fmtDate } from "./ui.js";
import { parseNum, readingsOf, consumption, conflict, doseRate, days } from "./home-calc.js";

// Miestny dátum, nie UTC: po polnoci by inak vyšiel včerajšok.
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10); };
const nice = (n) => num(Math.round(n * 100) / 100);
const input = (n) => (n == null ? "" : String(n).replace(".", ","));
const ago = (d) => { const n = days(d, today()); return n === 0 ? "dnes" : n === 1 ? "včera" : `pred ${n} dňami`; };

export function createHome(el, store) {
  let view = { page: "list" }; // list | detail | reading | quantity
  let failed = "";
  const $ = (s) => el.querySelector(s);
  const go = (v) => { view = v; render(); el.scrollTop = 0; };
  const editing = () => view.page === "reading" || view.page === "quantity";
  // Zmena z druhého telefónu nesmie prekresliť rozpísaný formulár.
  store.addEventListener("change", () => { if (!el.hidden && !editing()) render(); });

  let loading = null;
  const load = () => (loading ||= (async () => {
    failed = "";
    if (!el.hidden) render();
    try { await store.load(); } catch (e) { console.error(e); failed = e.message; }
    loading = null;
    if (!el.hidden && !editing()) render();
  })());

  function toggle(on) {
    if (on === !el.hidden) return;
    el.hidden = !on;
    if (!on) return;
    el.style.top = `${document.querySelector("#bar").offsetHeight}px`;
    view = { page: "list" };
    if (store.garden) { render(); store.refresh(); } else { render(); load(); }
  }

  const head = (title) => `<header><button type="button" class="back" aria-label="Späť">←</button><h1>${title}</h1></header>`;
  const bindBack = (fn) => ($(".back").onclick = fn);
  const title = (q) => `${esc(q.icon || "📊")} ${esc(q.name)}`;

  function summary(q, list) {
    const last = list.at(-1);
    if (!last) return "Zatiaľ bez zápisu";
    if (q.kind === "davka") {
      const rate = doseRate(list);
      return `Naposledy ${nice(last.value)} ${esc(q.unit)}, ${ago(last.date)}${rate ? `<br>Priemer ${nice(rate * 30)} ${esc(q.unit)} za 30 dní` : ""}`;
    }
    const c = consumption(list).at(-1);
    return `Stav ${nice(last.newStart ?? last.value)} ${esc(q.unit)}, ${fmtDate(last.date)}${c.perDay != null
      ? `<br>Od predošlého odpočtu ${nice(c.used)} ${esc(q.unit)}, ${nice(c.perDay)} na deň` : ""}`;
  }

  function render() {
    if (!store.garden) {
      el.innerHTML = `${head("Dom")}<p class="hint">${failed ? `Údaje o dome sa nenačítali: ${esc(failed)}` : "Načítavam…"}</p>
        ${failed ? `<button type="button" class="primary retry">Skúsiť znova</button>` : ""}`;
      bindBack(leave);
      if (failed) $(".retry").onclick = load;
      return;
    }
    ({ list: renderList, detail: renderDetail, reading: renderReading, quantity: renderQuantity })[view.page]();
  }

  const leave = () => { location.hash = ""; };

  function renderList() {
    const qs = store.garden.quantities.filter((q) => !q.voided);
    el.innerHTML = `${head("Dom")}
      ${qs.map((q) => `<article data-id="${q.id}">
        <button type="button" class="open"><strong>${title(q)}</strong><span>${summary(q, readingsOf(store.garden.readings, q.id))}</span></button>
        <button type="button" class="primary write">Zapísať</button></article>`).join("")}
      <button type="button" class="new">＋ Pridať veličinu</button>`;
    bindBack(leave);
    el.querySelectorAll("article").forEach((a) => {
      a.querySelector(".open").onclick = () => go({ page: "detail", q: a.dataset.id });
      a.querySelector(".write").onclick = () => go({ page: "reading", q: a.dataset.id, from: "list" });
    });
    $(".new").onclick = () => go({ page: "quantity" });
  }

  function renderDetail() {
    const q = store.get("quantities", view.q);
    if (!q || q.voided) { go({ page: "list" }); return; }
    const list = readingsOf(store.garden.readings, q.id), unit = esc(q.unit), dose = q.kind === "davka";
    const rows = (dose ? list.map((reading) => ({ reading })) : consumption(list)).reverse();
    el.innerHTML = `${head(title(q))}
      <p class="hint">${summary(q, list)}</p>
      <div class="buttons"><button type="button" class="settings">Upraviť veličinu</button><button type="button" class="primary write">Zapísať</button></div>
      ${rows.length ? `<ul>${rows.map(({ reading: r, used, days: n, perDay }) => `<li><button type="button" data-id="${r.id}">
        <span>${fmtDate(r.date)}</span><strong>${nice(r.value)} ${unit}</strong>
        <small>${[used != null && `spotreba ${nice(used)} ${unit} za ${n} dní${perDay != null ? `, ${nice(perDay)} na deň` : ""}`,
          r.newStart != null && `výmena merača, nový od ${nice(r.newStart)}`, r.note && esc(r.note)].filter(Boolean).join("<br>")}</small></button></li>`).join("")}</ul>
        <p class="hint">Ťuknutím na zápis ho opravíš.</p>` : ""}`;
    bindBack(() => go({ page: "list" }));
    $(".settings").onclick = () => go({ page: "quantity", q: q.id });
    $(".write").onclick = () => go({ page: "reading", q: q.id, from: "detail" });
    el.querySelectorAll("li button").forEach((b) => (b.onclick = () => go({ page: "reading", q: q.id, r: b.dataset.id, from: "detail" })));
  }

  function renderReading() {
    const q = store.get("quantities", view.q), r = view.r && store.get("readings", view.r), dose = q.kind === "davka";
    const back = () => go(view.from === "detail" ? { page: "detail", q: q.id } : { page: "list" });
    const last = readingsOf(store.garden.readings, q.id).at(-1);
    el.innerHTML = `${head(title(q))}
      <form novalidate>
        <label>Dátum <input name="date" type="date" max="${today()}" value="${r?.date || today()}"></label>
        <label>${dose ? "Pridané množstvo" : "Stav merača"} (${esc(q.unit)})
          <input name="value" inputmode="decimal" autocomplete="off" value="${input(r?.value)}"
            placeholder="${!r && last ? `naposledy ${nice(last.newStart ?? last.value)}` : ""}"></label>
        ${dose ? "" : `<label class="check"><input name="swap" type="checkbox"${r?.newStart != null ? " checked" : ""}> Merač bol vymenený</label>
        <label class="start">Začiatočný stav nového merača <input name="newStart" inputmode="decimal" autocomplete="off" value="${input(r?.newStart ?? 0)}"></label>
        <p class="hint start">Hore zapíš konečný stav starého merača.</p>`}
        <label>Poznámka <input name="note" autocomplete="off" value="${esc(r?.note)}"></label>
        <p class="error" role="alert"></p>
        <div class="buttons">${r ? `<button type="button" class="void">Zrušiť zápis</button>` : ""}<span></span><button type="submit" class="primary">Uložiť</button></div>
      </form>`;
    bindBack(back);
    const form = $("form"), fail = (s) => ($(".error").textContent = s);
    const swap = () => el.querySelectorAll(".start").forEach((x) => (x.hidden = !form.swap.checked));
    if (!dose) { swap(); form.swap.onchange = swap; }
    if (!r) form.value.focus();
    if (r) $(".void").onclick = () => {
      if (!confirm("Zrušiť tento zápis? Zo zoznamu zmizne, v súbore ostane v histórii.")) return;
      store.update("readings", r.id, { voided: true });
      back();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const date = form.date.value, value = parseNum(form.value.value), newStart = !dose && form.swap.checked ? parseNum(form.newStart.value) : undefined;
      if (!date || date > today()) return fail("Zadaj dátum, najneskôr dnešný.");
      if (Number.isNaN(value) || Number.isNaN(newStart)) return fail("Zadaj číslo, napríklad 12345,6.");
      if (dose && !value) return fail("Množstvo musí byť väčšie ako nula.");
      if (!dose) {
        const c = conflict(readingsOf(store.garden.readings, q.id),
          { id: r?.id, createdAt: r?.createdAt || new Date().toISOString(), quantityId: q.id, date, value, newStart });
        if (c?.prev) return fail(`Stav je nižší než ${nice(c.value)} z ${fmtDate(c.prev.date)}. Skontroluj číslo, alebo oprav starší zápis.`);
        if (c?.next) return fail(`Neskorší zápis z ${fmtDate(c.next.date)} má nižší stav (${nice(c.value)}). Skontroluj číslo a dátum.`);
      }
      const rec = { date, value, newStart, note: form.note.value.trim() || undefined };
      if (r) store.update("readings", r.id, rec);
      else store.add("readings", { quantityId: q.id, ...JSON.parse(JSON.stringify(rec)) });
      back();
    };
  }

  function renderQuantity() {
    const q = view.q && store.get("quantities", view.q);
    const used = q && readingsOf(store.garden.readings, q.id).length > 0;
    const back = () => go(q ? { page: "detail", q: q.id } : { page: "list" });
    el.innerHTML = `${head(q ? "Upraviť veličinu" : "Nová veličina")}
      <form novalidate>
        <label>Názov <input name="name" autocomplete="off" value="${esc(q?.name)}" placeholder="napr. Voda"></label>
        <div class="row"><label>Jednotka <input name="unit" autocomplete="off" value="${esc(q?.unit)}" placeholder="napr. m³"></label>
          <label>Ikona <input name="icon" autocomplete="off" value="${esc(q?.icon)}" placeholder="💧"></label></div>
        <label>Čo sa zapisuje <select name="kind"${used ? " disabled" : ""}>
          <option value="pocitadlo">Stav merača, spotreba sa dopočíta</option>
          <option value="davka"${q?.kind === "davka" ? " selected" : ""}>Pridané množstvo, napr. dosypanie</option></select></label>
        <p class="error" role="alert"></p>
        <div class="buttons">${q ? `<button type="button" class="void">Skryť veličinu</button>` : ""}<span></span><button type="submit" class="primary">Uložiť</button></div>
      </form>`;
    bindBack(back);
    const form = $("form"), val = (n) => form.elements[n].value.trim();
    if (q) $(".void").onclick = () => {
      if (!confirm(`Skryť veličinu ${q.name}? Zápisy ostanú uložené v súbore.`)) return;
      store.update("quantities", q.id, { voided: true });
      go({ page: "list" });
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!val("name") || !val("unit")) { $(".error").textContent = "Vyplň názov aj jednotku."; return; }
      const rec = { name: val("name"), unit: val("unit"), kind: form.elements.kind.value };
      if (q) store.update("quantities", q.id, { ...rec, icon: val("icon") });
      else store.add("quantities", val("icon") ? { ...rec, icon: val("icon") } : rec);
      back();
    };
  }

  return { toggle, load };
}
