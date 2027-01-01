// Stránka domu: sledované veličiny (merače a dávky), ich odpočty, faktúry a grafy.
import { esc, num, fmtDate } from "./ui.js";
import { parseNum, readingsOf, consumption, conflict, doseRate, days, addDays, billsOf, overlap, usedBetween, periods, unitPrice, months, compareYears, billReading, BILL_NOTE } from "./home-calc.js";
import { chart, swatch, noteKey } from "./home-charts.js";
import { createLayer, goToMap } from "./back.js";

// Miestny dátum, nie UTC: po polnoci by inak vyšiel včerajšok.
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10); };
const MONTHS = ["január", "február", "marec", "apríl", "máj", "jún", "júl", "august", "september", "október", "november", "december"];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const fixed = (n, d = 0) => n.toLocaleString("sk", { minimumFractionDigits: d, maximumFractionDigits: d });
const whole = (n) => fixed(n, n < 10 && n % 1 ? 1 : 0);
const nice = (n) => num(Math.round(n * 100) / 100);
const input = (n) => (n == null ? "" : String(n).replace(".", ","));
const ago = (d) => { const n = days(d, today()); return n === 0 ? "dnes" : n === 1 ? "včera" : `pred ${n} dňami`; };

export function createHome(el, store) {
  let view = { page: "list" }; // list | detail | reading | quantity | bill
  let tab = "roky", year = null, picked = null, billsOpen = false; // čo je v detaile práve zvolené
  let failed = "";
  const $ = (s) => el.querySelector(s);
  const go = (v) => { view = v; render(); el.scrollTop = 0; };
  const editing = () => ["reading", "quantity", "bill"].includes(view.page);

  // Detail a formulár sú vrstvy, aby ich tlačidlo Späť v telefóne zatváralo po jednej a na rozpísaný formulár sa opýtalo.
  let before = null, scroll = 0;
  const content = () => { const f = $("form"); return f && new URLSearchParams(new FormData(f)).toString(); };
  const detailLayer = createLayer(() => go({ page: "list" }));
  const formLayer = createLayer(() => { go(detailLayer.isOpen ? { page: "detail", q: view.q } : { page: "list" }); el.scrollTop = scroll; },
    { dirty: () => content() !== before, ask: "Zahodiť rozpísaný zápis?" });
  function openDetail(q) { tab = "roky"; year = picked = null; billsOpen = false; go({ page: "detail", q }); detailLayer.open(); }
  function openForm(v) { scroll = el.scrollTop; go(v); before = content(); formLayer.open(); }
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
    if (!on) { formLayer.close(); detailLayer.close(); return; }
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
      bindBack(goToMap);
      if (failed) $(".retry").onclick = load;
      return;
    }
    ({ list: renderList, detail: renderDetail, reading: renderReading, quantity: renderQuantity, bill: renderBill })[view.page]();
  }


  const billsFor = (q) => billsOf(store.garden.bills, q.id);
  const meter = (q) => q.kind !== "davka";

  // Posledné celé obdobie podľa faktúr, do zoznamu a súčtu.
  const lastYear = (q) => meter(q) ? periods(billsFor(q), readingsOf(store.garden.readings, q.id)).findLast((p) => p.full) : undefined;

  function renderList() {
    const qs = store.garden.quantities.filter((q) => !q.voided).map((q) => ({ q, last: lastYear(q) }));
    const paid = qs.filter((x) => x.last), sum = paid.reduce((s, x) => s + x.last.amount, 0), most = paid.toSorted((a, b) => b.last.amount - a.last.amount)[0];
    el.innerHTML = `${head("Dom")}
      ${paid.length ? `<section class="card"><p class="sub">${esc(paid.map((x) => x.q.name).join(", "))}: posledné ročné faktúry</p><div class="big">${fixed(sum)} € za rok</div>
        <p class="sub">priemerne ${fixed(sum / 12)} € na mesiac${paid.length > 1 && sum ? `, z toho ${esc(most.q.name.toLowerCase())} ${fixed(most.last.amount / sum * 100)} %` : ""}</p></section>` : ""}
      ${qs.map(({ q, last }) => `<article data-id="${q.id}">
        <button type="button" class="open"><strong>${title(q)}</strong><span>${summary(q, readingsOf(store.garden.readings, q.id))}${last
          ? `<br><b>Rok ${last.year}: ${last.used != null ? `${whole(last.used)} ${esc(q.unit)}, ` : ""}${fixed(last.amount)} €</b>` : ""}</span></button>
        <button type="button" class="primary write">Zapísať</button></article>`).join("")}
      <button type="button" class="new">＋ Pridať veličinu</button>`;
    bindBack(goToMap);
    el.querySelectorAll("article").forEach((a) => {
      a.querySelector(".open").onclick = () => openDetail(a.dataset.id);
      a.querySelector(".write").onclick = () => openForm({ page: "reading", q: a.dataset.id });
    });
    $(".new").onclick = () => openForm({ page: "quantity" });
  }

  function renderDetail() {
    const q = store.get("quantities", view.q);
    if (!q || q.voided) { detailLayer.close(); return; }
    const list = readingsOf(store.garden.readings, q.id), unit = esc(q.unit), dose = !meter(q), bills = dose ? [] : billsFor(q);
    const rows = (dose ? list.map((reading) => ({ reading })) : consumption(list)).reverse();
    const ps = periods(bills, list), empty = !list.length && !bills.length;
    el.innerHTML = `${head(title(q))}
      ${empty ? `<section class="card"><h3>Zatiaľ bez zápisu</h3><p class="sub">${dose
        ? `Pri dosypaní zapíš, koľko ${unit} sa pridalo. Po druhom zápise tu bude priemerná spotreba, po treťom graf.`
        : "Zapíš stav merača. Po druhom zápise tu bude spotreba, pri odpise každý mesiac aj graf. Roky a náklady sa ukážu po zapísaní faktúry."}</p></section>` : `<p class="hint">${summary(q, list)}</p>`}
      <div class="buttons">${dose ? "" : `<button type="button" class="bill">Zapísať faktúru</button>`}<button type="button" class="primary write">Zapísať</button></div>
      ${dose || empty ? "" : `<div class="seg"><button type="button" data-tab="roky">Roky</button><button type="button" data-tab="mesiace">Mesiace</button></div>`}
      <div class="charts"></div>
      ${bills.length ? `<details${billsOpen ? " open" : ""}><summary>Faktúry a čísla (${bills.length})</summary><ul>${ps.filter((p) => p.bill).reverse().map((p) => `<li><button type="button" data-bill="${p.bill.id}">
        <span>${fmtDate(p.from)} – ${fmtDate(p.to)}</span><strong>${fixed(p.amount, 2)} €</strong>
        <small>${[p.used != null && `${nice(p.used)} ${unit}`, `${p.days} dní`, p.energy && `${nice(p.energy)} kWh`].filter(Boolean).join(", ")}${p.note ? `<br>${esc(p.note)}` : ""}</small></button></li>`).join("")}</ul>
        <p class="hint">Ťuknutím na faktúru ju opravíš.</p></details>` : ""}
      ${rows.length ? `<h2>${dose ? "Zápisy" : "Odpočty"}</h2><ul>${rows.map(({ reading: r, used, days: n, perDay }) => `<li><button type="button" data-id="${r.id}">
        <span>${fmtDate(r.date)}</span><strong>${nice(r.value)} ${unit}</strong>
        <small>${[used != null && `spotreba ${nice(used)} ${unit} za ${n} dní${perDay != null ? `, ${nice(perDay)} na deň` : ""}`,
          r.newStart != null && `výmena merača, nový od ${nice(r.newStart)}`, r.note && esc(r.note)].filter(Boolean).join("<br>")}</small></button></li>`).join("")}</ul>
        <p class="hint">Ťuknutím na zápis ho opravíš.</p>` : ""}
      <button type="button" class="settings">Upraviť veličinu</button>`;
    bindBack(detailLayer.tryClose);
    const box = $(".charts"), form = (page, extra = {}) => openForm({ page, q: q.id, ...extra });
    $(".settings").onclick = () => form("quantity");
    $(".write").onclick = () => form("reading");
    el.querySelectorAll("li [data-id]").forEach((b) => (b.onclick = () => form("reading", { r: b.dataset.id })));
    if (dose) { if (list.length > 2) box.append(doseChart(q, list)); return; }
    $(".bill").onclick = () => form("bill");
    el.querySelectorAll("[data-bill]").forEach((b) => (b.onclick = () => form("bill", { b: b.dataset.bill })));
    if ($("details")) $("details").ontoggle = (e) => (billsOpen = e.target.open);
    if (empty) return;
    el.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; show(); }));
    function show() {
      el.querySelectorAll("[data-tab]").forEach((b) => { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-pressed", b.dataset.tab === tab); });
      box.replaceChildren(...(tab === "roky" ? yearCharts(q, ps, (b) => form("bill", { b })) : monthChart(q, ps, list, show)));
    }
    show();
  }

  const hint = (text) => { const p = document.createElement("p"); p.className = "hint"; p.textContent = text; return p; };

  // Tri grafy pod sebou s rovnakými obdobiami: spotreba, náklady, cena.
  function yearCharts(q, all, edit) {
    if (!all.length) return [hint("Roky a náklady sa ukážu po zapísaní prvej faktúry.")];
    const ps = all.slice(-9), when = (p) => `${fmtDate(p.from)} – ${fmtDate(p.to)}`, note = (p) => p.note ? ` Poznámka: ${p.note}` : "";
    const short = (p) => p.running ? "zatiaľ" : p.full ? "" : `${p.days} dní`;
    const cols = (f) => ps.map((p) => ({ x: p.year, x2: short(p), soft: !p.full, note: !!p.note, ...f(p) }));
    const legend = [swatch(false, "celé obdobie"), ps.some((p) => !p.full) && swatch(true, "neúplné alebo odhad"), ps.some((p) => p.note) && noteKey].filter(Boolean).join("");
    let pick = ps.findIndex((p) => p.from === picked);
    if (pick < 0) pick = ps.findLastIndex((p) => p.full);
    if (pick < 0) pick = ps.length - 1;
    const charts = [], onPick = (i) => { picked = ps[i].from; charts.forEach((c) => c.select(i)); }, opts = { legend, pick, onPick };

    if (ps.some((p) => p.used != null)) charts.push(chart(cols((p) => ({ v: p.used, t: p.used != null ? whole(p.used) : "",
      info: `${when(p)}${p.running ? " (zatiaľ)" : ""}: ${p.used != null ? `${nice(p.used)} ${q.unit}, ${nice(p.used / p.days)} na deň` : "spotreba sa nedá určiť, chýba odpočet"}.${note(p)}` })),
      { ...opts, title: "Spotreba", sub: `${q.unit} za obdobie faktúry` }));
    charts.push(chart(cols((p) => ({ x2: p.running ? "odhad" : short(p), v: p.amount, t: p.amount != null ? fixed(p.amount) : "",
      info: `${when(p)}: ${p.amount == null ? "náklady sa nedajú odhadnúť" : p.running ? `odhad ${fixed(p.amount)} € podľa ceny z poslednej faktúry` : `${fixed(p.amount, 2)} €, ${fixed(p.amount / p.days * 365 / 12)} € na mesiac`}.${note(p)}` })),
      { ...opts, title: "Náklady", sub: "€ s DPH za obdobie faktúry", action: { text: "Opraviť faktúru", when: (i) => !!ps[i].bill, run: (i) => edit(ps[i].bill.id) } }));

    // Cena len za celé obdobia. Plyn v kWh, ak ju majú všetky faktúry, inak za jednotku merača.
    const good = ps.filter((p) => p.full && p.used > 0), kwh = q.unit !== "kWh" && good.every((p) => p.energy > 0);
    const price = (p) => good.includes(p) ? p.amount / (kwh ? p.energy : p.used) : undefined;
    if (good.length) {
      const cents = good.every((p) => price(p) < 1), k = cents ? 100 : 1, per = kwh ? "kWh" : q.unit;
      charts.push(chart(ps.map((p) => ({ x: p.year, note: !!p.note, v: price(p) && price(p) * k, t: price(p) ? fixed(price(p) * k, cents ? 1 : 2) : "",
        info: `${when(p)}: ${price(p) ? `${fixed(price(p) * k, 2)} ${cents ? "centa" : "€"} za ${per}${kwh ? `, ${fixed(p.amount / p.used, 2)} € za ${q.unit}` : ""}` : "za neúplné obdobie sa cena neráta"}.${note(p)}` })),
        { ...opts, legend: ps.some((p) => p.note) ? noteKey : "", line: true, height: 86, title: `Cena za ${per}`, sub: `${cents ? "centy" : "€"} s DPH, aj s mesačnými poplatkami` }));
    }
    return charts;
  }

  function monthChart(q, ps, list, again) {
    const all = months(list), years = [...new Set(Object.keys(all).map((k) => +k.slice(0, 4)))], u = q.unit;
    if (!years.length) return [hint("Mesiace sa ukážu, keď budú odpočty asi raz za mesiac. Staré ročné odpočty sa na mesiace nerozpočítavajú.")];
    const y = years.includes(year) ? year : years.at(-1), key = (i, yy = y) => `${yy}-${String(i + 1).padStart(2, "0")}`;
    const last = Object.keys(all).some((k) => k.startsWith(y - 1)), rate = unitPrice(ps), out = [];
    const name = (k) => MONTHS[+k.slice(5) - 1];
    const say = (i, yy) => {
      const k = key(i, yy), m = all[k];
      if (!m) return `${MONTHS[i]} ${yy}: bez údajov`;
      const g = m.group?.length > 1 && m.group;
      const money = rate ? `, odhad ${fixed((g ? g.reduce((s, x) => s + all[x].used, 0) : m.used) * rate)} €` : "";
      if (g) return `${g.map(name).join(" + ")} spolu asi ${whole(g.reduce((s, x) => s + all[x].used, 0))} ${u}${money}. Chýba medzi nimi odpočet, stĺpce sú priemer`;
      return `${MONTHS[i]} ${yy}: ${m.estimate ? "asi " : ""}${whole(m.used)} ${u}${money}${m.known < m.days && m.estimate ? ` (dopočítané z ${m.known} dní)` : ""}`;
    };
    const c = last && compareYears(all, y);
    if (c) {
      const diff = Math.round((c.now / c.before - 1) * 100), ms = c.months.map((m) => MONTHS[m - 1]), run = +c.months.at(-1) - +c.months[0] === ms.length - 1;
      const box = document.createElement("section");
      box.className = "card";
      box.innerHTML = `<p class="sub">${cap(ms.length === 1 ? ms[0] : run ? `${ms[0]} až ${ms.at(-1)}` : ms.join(", "))} ${y}</p><div class="big">${c.estimate ? "asi " : ""}${whole(c.now)} ${esc(u)}</div>
        <p class="sub">${!c.before ? "" : diff ? `o ${Math.abs(diff)} % ${diff < 0 ? "menej" : "viac"} ako` : "rovnako ako"} v tom istom čase roku ${y - 1} (${whole(c.before)} ${esc(u)})</p>`;
      out.push(box);
    }
    // Priemer posledného celého roka pomôže, kým nie je s čím porovnať. Pri plyne (faktúra má aj kWh) by v zime aj v lete klamal.
    const full = ps.findLast((p) => p.full && p.used > 0), avg = !last && full && !full.energy && full.used / full.days * 365 / 12;
    const items = MONTHS.map((m, i) => {
      const now = all[key(i)], old = all[key(i, y - 1)];
      return { x: m[0].toUpperCase(), x2: now?.estimate ? "≈" : "", ...(last ? { pair: [old?.used, now?.used] } : { v: now?.used, soft: now?.estimate }), info: `${cap(say(i, y))}.${last ? ` ${cap(say(i, y - 1))}.` : ""}` };
    });
    const card = chart(items, { title: `Spotreba po mesiacoch ${y}`, sub: u, ticks: true, height: 130, pick: items.findLastIndex((_, i) => all[key(i)]),
      ref: avg ? { v: avg, t: `priemer ${full.year}: ${whole(avg)} na mesiac` } : undefined,
      legend: [last && swatch(true, `${y - 1}`) + swatch(false, `${y}`), !last && items.some((i) => i.soft) && swatch(false, "z odpočtov") + swatch(true, "odhad"), last && items.some((i) => i.x2) && "<span>≈ odhad</span>"].filter(Boolean).join("") });
    if (years.length > 1) {
      const nav = document.createElement("div"), at = years.indexOf(y);
      nav.className = "years";
      nav.innerHTML = `<button type="button" aria-label="Starší rok"${at ? "" : " disabled"}>‹</button><b>${y}</b><button type="button" aria-label="Novší rok"${at < years.length - 1 ? "" : " disabled"}>›</button>`;
      const [a, b] = nav.querySelectorAll("button");
      a.onclick = () => { year = years[at - 1]; again(); };
      b.onclick = () => { year = years[at + 1]; again(); };
      out.unshift(nav);
    }
    out.push(card, hint(`Medzi dvoma odpočtami sa spotreba delí rovnomerne na dni.${rate ? " Sumy sú odhad podľa ceny z poslednej faktúry." : ""}`));
    return out;
  }

  const doseChart = (q, list) => chart(list.slice(-8).map((r) => ({ x: r.date.split("-").slice(1).reverse().map((n) => `${+n}.`).join(" "), x2: r.date.slice(0, 4), v: r.value, t: nice(r.value),
    info: `${fmtDate(r.date)}: ${nice(r.value)} ${q.unit}${r.note ? `. Poznámka: ${r.note}` : ""}` })), { title: "Pridané množstvo", sub: `${q.unit} pri každom zápise` });

  function renderReading() {
    const q = store.get("quantities", view.q), r = view.r && store.get("readings", view.r), dose = q.kind === "davka";
    const back = formLayer.close;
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
    bindBack(formLayer.tryClose);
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
    const back = formLayer.close;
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
    bindBack(formLayer.tryClose);
    const form = $("form"), val = (n) => form.elements[n].value.trim();
    if (q) $(".void").onclick = () => {
      if (!confirm(`Skryť veličinu ${q.name}? Zápisy ostanú uložené v súbore.`)) return;
      store.update("quantities", q.id, { voided: true });
      back();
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

  function renderBill() {
    const q = store.get("quantities", view.q), b = view.b && store.get("bills", view.b), bills = billsFor(q), list = readingsOf(store.garden.readings, q.id);
    const last = bills.at(-1), state = b && list.findLast((r) => r.date === b.to), from = b?.from || (last ? addDays(last.to, 1) : list[0]?.date) || "";
    el.innerHTML = `${head(`${title(q)}: faktúra`)}
      <form novalidate>
        <div class="row"><label>Obdobie od <input name="from" type="date" max="${today()}" value="${from}"></label>
          <label>do <input name="to" type="date" max="${today()}" value="${b?.to || ""}"></label></div>
        <label>Suma s DPH spolu (€), nie nedoplatok <input name="amount" inputmode="decimal" autocomplete="off" value="${input(b?.amount)}"></label>
        <label>Konečný stav merača (${esc(q.unit)}) <input name="value" inputmode="decimal" autocomplete="off" value="${input(state?.value)}"></label>
        ${q.unit === "kWh" ? "" : `<label>Dodaná energia (kWh), ak je na faktúre <input name="energy" inputmode="decimal" autocomplete="off" value="${input(b?.energy)}"></label>`}
        <label>Poznámka <input name="note" autocomplete="off" value="${esc(b?.note)}"></label>
        <p class="hint">Stav sa uloží aj ako odpočet, druhýkrát ho nezapisuj.</p>
        <p class="error" role="alert"></p>
        <div class="buttons">${b ? `<button type="button" class="void">Zrušiť faktúru</button>` : ""}<span></span><button type="submit" class="primary">Uložiť</button></div>
      </form>`;
    bindBack(formLayer.tryClose);
    const form = $("form"), fail = (s) => ($(".error").textContent = s);
    if (b) $(".void").onclick = () => {
      if (!confirm("Zrušiť túto faktúru? Z grafov zmizne, v súbore ostane v histórii. Odpočet ostane zapísaný.")) return;
      store.update("bills", b.id, { voided: true });
      formLayer.close();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const val = (n) => form.elements[n]?.value.trim() || "", from = val("from"), to = val("to"), amount = parseNum(val("amount"));
      const value = val("value") ? parseNum(val("value")) : undefined, energy = val("energy") ? parseNum(val("energy")) : undefined;
      if (!from || !to || to > today()) return fail("Zadaj začiatok aj koniec obdobia, najneskôr dnešný deň.");
      if (from > to) return fail("Koniec obdobia je pred začiatkom.");
      if ([amount, value, energy].some(Number.isNaN)) return fail("Sumu a ostatné údaje zadaj ako číslo, napríklad 1234,56.");
      // Údaje mohli medzitým pribudnúť z druhého telefónu, kontroluje sa aktuálny stav.
      const now = readingsOf(store.garden.readings, q.id), other = overlap(billsFor(q), { id: b?.id, from, to });
      if (other) return fail(`Obdobie sa prekrýva s faktúrou ${fmtDate(other.from)} – ${fmtDate(other.to)}.`);
      const step = value == null ? {} : billReading(now, { to, value }, b);
      if (step.same) return fail(`K ${fmtDate(to)} už je zapísaný stav ${nice(step.same.value)}. Skontroluj číslo, alebo najprv oprav ten odpočet.`);
      if (step.prev) return fail(`Stav je nižší než ${nice(step.value)} z ${fmtDate(step.prev.date)}. Skontroluj číslo, alebo oprav starší zápis.`);
      if (step.next) return fail(`Neskorší zápis z ${fmtDate(step.next.date)} má nižší stav (${nice(step.value)}). Skontroluj číslo a dátum.`);
      if (value == null && usedBetween(now, from, to) == null) return fail("Zapíš aj konečný stav merača, inak sa spotreba nedá určiť.");
      store.batch(() => {
        if (step.add) store.add("readings", { quantityId: q.id, ...step.add, note: BILL_NOTE });
        if (step.update) store.update("readings", step.update.id, step.patch);
        const rec = { from, to, amount, energy, used: usedBetween(readingsOf(store.garden.readings, q.id), from, to), note: val("note") || undefined };
        if (b) store.update("bills", b.id, rec);
        else store.add("bills", { quantityId: q.id, ...JSON.parse(JSON.stringify(rec)) });
      });
      formLayer.close();
    };
  }

  return { toggle, load };
}
