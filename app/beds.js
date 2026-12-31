// Stránka záhradky: plán s políčkami, zvolený deň, spoločné zápisy, karta rastliny, denník a nastavenie.
import { esc, num, fmtDate } from "./ui.js";
import { parseNum } from "./home-calc.js";
import { EVENTS, REASONS, SHAPES, LIVES, FRUIT_COLORS, CELL_SIZES, DEFAULT_CELL, BED_TYPES } from "./beds-data.js";
import { defaultFrame, outline, makeGrid, mergeAreas, bedModel, aliveOn, sameKind, touches, placeHistory, journal, growth, ripeOn, toDay } from "./beds-calc.js";
import { createDayBar, today, distance } from "./day.js";
import { createPlan } from "./bed-plan.js";
import { createLayer, goTo } from "./back.js";

const PLANT_ONLY = ["zber", "vyska", "koniec"]; // zápisy, ktoré nemajú zmysel pre prázdne políčko
const cm = (m) => String(Math.round(m * 100));
const cropText = (c, variety) => `${c.icon ? `${esc(c.icon)} ` : ""}${esc(c.name)}${variety ? ` ${esc(variety)}` : ""}`;

export const bedFeatures = (garden) => garden.features.filter((f) => f.type in BED_TYPES && !f.voided && !f.validTo);
// Osi a nastavenie záhradky. Kým v nej nie je zápis, odvodia sa z obrysu.
export const bedFrame = (feature, data) => data.beds.find((b) => b.id === feature.id) || { ...defaultFrame(feature.geometry), cell_m: DEFAULT_CELL };

// mapStore: garden.json (obrys a názov), store: zahradky.json, mapUp(): azimut, ktorý je na mape hore.
export function createBeds(el, { store, mapStore, day, mapUp, on3d }) {
  let bedId = null, failed = "", loading = null, plan = null, model = null, alive = [], grid = null, gridKey = "", rings = [], saved = null;
  const selected = new Set(), $ = (s, root = el) => root.querySelector(s), all = (s, root = el) => [...root.querySelectorAll(s)];
  const feature = () => bedId && mapStore.garden.features.find((f) => f.id === bedId);

  const load = () => (loading ||= (async () => {
    failed = "";
    try { await store.load(); } catch (e) { console.error(e); failed = e.message; }
    loading = null;
    if (!el.hidden) build();
  })());

  store.addEventListener("change", () => { if (!el.hidden && plan) refresh(); });
  mapStore.addEventListener("change", () => { if (!el.hidden && plan && feature()) { $("h1").textContent = title(); renderTabs(); refresh(); } });
  day.addEventListener("change", () => { if (!el.hidden && plan) { saved = null; refresh(); } });

  // id: záhradka; null: zoznam, alebo rovno jediná záhradka
  function toggle(on, id = null) {
    if (!on) { if (!el.hidden) { el.hidden = true; closePanel(); teardown(); } return; }
    const list = bedFeatures(mapStore.garden), next = list.some((f) => f.id === id) ? id : list.length === 1 ? list[0].id : null;
    if (!el.hidden && next === bedId) return;
    if (el.hidden) day.set(today()); // vždy sa otvorí na dnešku, aby sa nezapisovalo k zabudnutému dátumu
    el.hidden = false;
    bedId = next;
    selected.clear();
    saved = null;
    build();
    if (store.garden) store.refresh(); else load();
  }

  let dayBar = null;
  function teardown() { dayBar?.remove(); dayBar = null; plan = null; bedId = null; }
  const nameOf = (f) => f.name || BED_TYPES[f.type].name, title = () => nameOf(feature());
  // Pri viacerých plánoch sa medzi nimi prepína hore. Prepnutie nepribudne v histórii, späť ide rovno preč.
  function renderTabs() {
    const list = bedFeatures(mapStore.garden), box = $(".tabs");
    box.hidden = list.length < 2;
    box.innerHTML = list.map((f) => `<button type="button" data-id="${f.id}"${f.id === bedId ? ' class="on" aria-current="page"' : ""}>${BED_TYPES[f.type].icon} ${esc(nameOf(f))}</button>`).join("");
    all("button", box).forEach((b) => (b.onclick = () => goTo(`zahradka/${b.dataset.id}`, { replace: true })));
  }
  const leave = () => { location.hash = ""; };

  function build() {
    dayBar?.remove();
    dayBar = plan = null;
    gridKey = "";
    const head = (text, extra = "") => `<header><button type="button" class="back" aria-label="Späť na mapu">←</button><h1>${esc(text)}</h1>${extra}</header>`;
    if (!store.garden || !bedId) {
      const list = bedFeatures(mapStore.garden);
      el.innerHTML = head("Záhradky") + "<br>" + (failed ? `<p class="hint">Záhradka sa nenačítala: ${esc(failed)}</p><button type="button" class="primary retry">Skúsiť znova</button>`
        : !store.garden ? `<p class="hint">Načítavam…</p>` : `<div class="list">${list.map((f) => `<button type="button" data-id="${f.id}">${BED_TYPES[f.type].icon} ${esc(nameOf(f))}</button>`).join("") || `<p class="hint">Na mape zatiaľ nie je žiadna záhradka.</p>`}</div>`);
      $(".back").onclick = leave;
      if (failed) $(".retry").onclick = load;
      all("[data-id]").forEach((b) => (b.onclick = () => (location.hash = `zahradka/${b.dataset.id}`)));
      return;
    }
    el.innerHTML = `${head(title(), `<button type="button" class="gear" aria-label="Nastavenie záhradky">⚙️</button>`)}
      <nav class="tabs" aria-label="Plány"></nav>
      <div class="day"></div>
      <div class="plan"><canvas aria-label="Plán záhradky, ťuknutím vyberieš políčko"></canvas><div class="zoom"><button type="button" class="in" aria-label="Priblížiť">＋</button><button type="button" class="out" aria-label="Oddialiť">－</button></div></div>
      <div class="dock"><div class="info" role="status"></div><div class="chips"></div><div class="actions"></div></div>
      <div class="back-drop" hidden></div><section class="panel" role="dialog" aria-modal="true" hidden></section>`;
    $(".back").onclick = leave;
    renderTabs();
    $(".gear").onclick = showSettings;
    $(".back-drop").onclick = closePanel;
    dayBar = createDayBar($(".day"), day, { note: "zápis pôjde k tomuto dátumu" });
    plan = createPlan($("canvas"), { onSelect(ids, on) { for (const id of ids) if (on) selected.add(id); else selected.delete(id); saved = null; refresh(); } });
    $(".in").onclick = () => { plan.zoomBy(1.6); renderDock(); };
    $(".out").onclick = () => { plan.zoomBy(1 / 1.6); renderDock(); };
    refresh();
  }

  function refresh() {
    const f = feature();
    if (!f) { leave(); return; }
    const frame = bedFrame(f, store.garden), key = JSON.stringify([f.geometry, frame.origin, frame.rotationDeg, frame.cell_m]);
    if (key !== gridKey) { gridKey = key; rings = outline(f.geometry, frame); grid = makeGrid(rings, frame.cell_m); }
    model = bedModel(store.garden, bedId);
    alive = model.plants.filter((p) => aliveOn(p, day.value));
    // Čo v tento deň alebo v tejto mriežke nie je, z výberu vypadne.
    const live = new Set(alive.map((p) => p.id));
    for (const id of [...selected]) {
      const cell = id.startsWith("cell:") && grid.byKey.get(id.slice(5));
      if (cell ? alive.some((p) => touches(cell, p)) : !live.has(id)) selected.delete(id);
    }
    plan.show({ grid, rings, alive, selected, date: day.value }, frame.rotationDeg, mapUp());
    renderDock();
  }

  // ---------- Spodný pás: výber a akcie ----------
  const pickedPlants = () => alive.filter((p) => selected.has(p.id));
  const pickedCells = () => [...selected].filter((id) => id.startsWith("cell:")).map((id) => grid.byKey.get(id.slice(5)));
  const select = (ids) => { selected.clear(); ids.forEach((id) => selected.add(id)); saved = null; refresh(); };
  const tally = (plants) => { const m = new Map(); for (const p of plants) m.set(p.crop, (m.get(p.crop) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const describe = (plants, cells = 0) => [...tally(plants).map(([c, n]) => `${cropText(c)} ${n}×`), cells && `voľné políčka ${cells}×`].filter(Boolean).join(", ");
  const free = () => grid.cells.filter((c) => !alive.some((p) => touches(c, p)));

  function renderDock() {
    const plants = pickedPlants(), cells = pickedCells(), info = $(".info"), chips = $(".chips"), actions = $(".actions");
    const chip = (text, ids, on = false) => ({ text, ids, on });
    let list = [];
    if (!selected.size) {
      info.innerHTML = saved ? `<span>✅ ${saved.text}</span>${saved.ids ? `<button type="button" class="undo">Vrátiť späť</button>` : ""}` : `<span>${plan.zoomed ? "Jedným prstom vyberáš, dvoma plán posúvaš." : "Ťukni na políčka, prstom potiahni cez viac naraz."}</span>`;
      if (saved?.ids) $(".undo").onclick = undo;
      list = [chip("Vybrať všetko", [...alive.map((p) => p.id), ...free().map((c) => `cell:${c.key}`)]), ...tally(alive).map(([c, n]) => chip(`${cropText(c)} ${n}`, sameKind(alive, c.id)))];
      actions.innerHTML = `<button type="button" class="log">📋<small>Zápisy</small></button><button type="button" class="d3">🏡<small>Pozrieť v 3D</small></button>`;
      $(".log").onclick = showJournal;
      $(".d3").onclick = () => on3d(bedId);
    } else {
      const one = plants.length === 1 && !cells.length && plants[0];
      info.innerHTML = `<span>${one ? `<b>${cropText(one.crop, one.variety)}</b> <small>${facts(one)}</small>` : `<b>${describe(plants, cells.length)}</b>`}</span><button type="button" class="clear">Zrušiť výber</button>`;
      $(".clear").onclick = () => select([]);
      const kinds = tally(plants);
      if (kinds.length === 1 && !cells.length) { // tá istá plodina: všetky alebo len jedna odroda
        const [[crop, n]] = kinds, every = sameKind(alive, crop.id), names = [...new Set(alive.filter((p) => p.cropId === crop.id).map((p) => p.variety || ""))].sort();
        if (every.length > 1) list.push(chip(`Všetky ${cropText(crop)} ${every.length}`, every, n === every.length));
        if (names.length > 1) for (const v of names) { const ids = sameKind(alive, crop.id, v); list.push(chip(`${esc(v) || "bez odrody"} ${ids.length}`, ids, n === ids.length && ids.every((id) => selected.has(id)))); }
      } else if (cells.length && !plants.length) list.push(chip(`Všetky voľné ${free().length}`, free().map((c) => `cell:${c.key}`), cells.length === free().length));
      const keys = !plants.length ? ["plant", "rylovanie", "hnojenie", "poznamka"] : cells.length ? ["plant", "zber", "hnojenie", "poznamka"] : ["zber", "okopanie", "hnojenie", "poznamka"];
      actions.innerHTML = keys.map((k) => (k === "plant" ? `<button type="button" class="primary" data-act="plant">🌱<small>Zasadiť</small></button>`
        : `<button type="button" data-act="${k}">${EVENTS[k].icon}<small>${EVENTS[k].action}</small></button>`)).join("") + `<button type="button" data-act="more">⋯<small>Viac</small></button>`;
      all("[data-act]", actions).forEach((b) => (b.onclick = () => act(b.dataset.act, keys)));
    }
    chips.innerHTML = list.map((c, i) => `<button type="button" data-i="${i}"${c.on ? ' class="on"' : ""}>${c.text}</button>`).join("");
    all("button", chips).forEach((b) => (b.onclick = () => select(list[b.dataset.i].ids)));
  }

  function act(key, shown = []) {
    if (key === "plant") showPlanting();
    else if (key === "more") showMore(shown);
    else showEvent({ type: key });
  }

  function facts(p, date = day.value) {
    const g = growth(p, toDay(date)), age = toDay(date) - toDay(p.plantedOn), ripe = ripeOn(p);
    return [`${age}. deň`, g.dry > 0.5 ? "už asi uschnutá" : `asi ${cm(g.h)} cm`, ripe && g.dry <= 0.5 && (ripe <= date ? "zrelá" : `zrelá asi ${fmtDate(ripe)}`)].filter(Boolean).join(", ");
  }

  // ---------- Panel ----------
  const layer = createLayer(() => { if ($(".panel")) { $(".panel").hidden = $(".back-drop").hidden = true; $(".panel").innerHTML = ""; } }), closePanel = layer.close;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanel(); });

  function panel(heading, html, { back } = {}) {
    layer.open();
    const box = $(".panel");
    box.innerHTML = `<header>${back ? `<button type="button" class="pback" aria-label="Späť">←</button>` : ""}<h2>${heading}</h2><button type="button" class="x" aria-label="Zavrieť">×</button></header>${html}`;
    box.hidden = $(".back-drop").hidden = false;
    box.scrollTop = 0;
    $(".x", box).onclick = closePanel;
    if (back) $(".pback", box).onclick = back;
    return box;
  }

  const DATE = (value) => `<label class="date">Dátum <span><input name="date" type="date" value="${value}" required><em></em></span></label>`;
  const NOTE = (value, label = "Poznámka, nepovinná") => `<label>${label} <textarea name="note" rows="2">${esc(value)}</textarea></label>`;
  const BUTTONS = (text, extra = "") => `<p class="error" role="alert"></p><div class="buttons">${extra}<button type="submit" class="primary" data-text="${text}">${text}</button></div>`;
  // Iný než dnešný deň je na formulári oranžový a je aj na tlačidle.
  function bindDate(box) {
    const input = $("[name=date]", box), submit = $("[type=submit]", box), show = () => {
      const other = input.value && input.value !== today();
      $(".date", box).classList.toggle("other", other);
      $(".date em", box).textContent = input.value ? distance(input.value) : "";
      submit.textContent = submit.dataset.text + (other ? ` k ${fmtDate(input.value)}` : "");
    };
    input.oninput = show;
    show();
  }
  const fail = (box, text) => { $(".error", box).textContent = text; };
  const note = (box) => $("[name=note]", box).value.trim() || undefined;
  const clean = (o) => JSON.parse(JSON.stringify(o));

  // Prvý zápis uloží aj osi záhradky, aby sa poloha rastlín viazala na ne.
  function write(fn) {
    return store.batch(() => {
      if (!store.garden.beds.some((b) => b.id === bedId)) store.add("beds", { id: bedId, ...bedFrame(feature(), store.garden) });
      return fn();
    });
  }
  function done(text, records) {
    selected.clear();
    saved = { text, ids: records };
    closePanel();
    refresh();
  }
  function undo() {
    const { ids } = saved;
    store.batch(() => ids.forEach(([col, id]) => store.update(col, id, { voided: true })));
    saved = { text: "Zápis je vrátený späť." };
    refresh();
  }

  // ---------- Zápis ----------
  // edit: existujúci zápis z denníka, inak nový pre aktuálny výber
  function showEvent({ type, edit, back }) {
    const t = EVENTS[type], plants = edit ? (edit.plantIds || []).map((id) => model.byId.get(id)).filter(Boolean) : pickedPlants(), cells = edit ? [] : pickedCells();
    const use = PLANT_ONLY.includes(type) ? 0 : cells.length, stay = plants.filter((p) => p.crop.life === "trvalka"), end = edit ? !!edit.ends : stay.length < plants.length;
    const radio = (name, value, text, on) => `<label class="pick"><input type="radio" name="${name}" value="${value}"${on ? " checked" : ""}><span>${text}</span></label>`;
    const box = panel(`${t.icon} ${edit ? t.name : t.action}`, `<p class="what">${describe(plants, use) || "Vybraná plocha"}</p><form novalidate>
      ${type === "zber" ? `<div class="picks">${radio("ends", "1", "Posledný zber<small>miesto sa uvoľní</small>", end)}${radio("ends", "", "Len časť<small>rastlina rastie ďalej</small>", !end)}</div>` : ""}
      ${type === "zber" && !edit && stay.length && end ? `<p class="hint">Trvalky vo výbere (${stay.length}) ostanú rásť.</p>` : ""}
      ${type === "koniec" ? `<div class="picks">${Object.entries(REASONS).map(([k, v]) => radio("reason", k, v, k === (edit?.reason || "vyhynula"))).join("")}</div>` : ""}
      ${type === "vyska" ? `<label>Výška v cm <input name="height" inputmode="decimal" autocomplete="off" value="${edit ? cm(edit.height_m) : ""}"></label><p class="hint">Podľa nej sa opraví odhad rastu.</p>` : ""}
      ${type === "rylovanie" && plants.length ? `<label class="check"><input type="checkbox" name="dig"${edit?.ends ? " checked" : ""}> Rastliny tým končia, miesto je voľné</label>` : ""}
      ${DATE(edit?.date || day.value)}${NOTE(edit?.note, type === "poznamka" ? "Poznámka" : undefined)}
      ${BUTTONS("Uložiť", edit ? `<button type="button" class="void">Zrušiť zápis</button>` : "")}</form>`, { back });
    bindDate(box);
    const form = $("form", box);
    if (type === "poznamka" && !edit) form.note.focus();
    if (type === "vyska" && !edit) form.height.focus();
    if (edit) $(".void", box).onclick = () => {
      if (!confirm("Zrušiť tento zápis? Ak ukončil rastliny, vrátia sa na plán.")) return;
      store.update("events", edit.id, { voided: true });
      done("Zápis je zrušený.");
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const date = form.date.value, late = plants.map((p) => p.plantedOn).sort().at(-1), text = note(box);
      if (!date) return fail(box, "Zadaj dátum.");
      if (late && date < late) return fail(box, `Rastlina bola zasadená až ${fmtDate(late)}. Zmeň dátum.`);
      if (type === "poznamka" && !text) return fail(box, "Napíš poznámku.");
      const height = type === "vyska" ? parseNum(form.height.value) / 100 : undefined;
      if (type === "vyska" && !(height > 0 && height < 10)) return fail(box, "Zadaj výšku v centimetroch, napríklad 80.");
      const ends = type === "koniec" || (type === "zber" && form.ends.value === "1") || (type === "rylovanie" && !!form.dig?.checked) || undefined;
      const rec = { date, ends, note: text, reason: type === "koniec" ? form.reason.value : undefined, height_m: height };
      if (edit) { store.update("events", edit.id, rec); done("Zápis je opravený."); return; }
      // Pri rýľovaní sa pamätá celá plocha, aj pod rastlinami. Inak plocha len pre prázdne políčka.
      const areas = use || type === "rylovanie" ? mergeAreas(type === "rylovanie" ? grid.cells.filter((c) => cells.includes(c) || plants.some((p) => touches(c, p))) : cells) : undefined;
      const save = (list, extra) => store.add("events", clean({ bedId, type, ...rec, plantIds: list.length ? list.map((p) => p.id) : undefined, areas, ...extra }));
      // Posledný zber trvalky neukončí, ak je vybraná spolu s inými.
      const keep = ends && type !== "koniec" && stay.length < plants.length ? stay : [];
      const made = write(() => [save(plants.filter((p) => !keep.includes(p))), ...(keep.length ? [save(keep, { ends: undefined, areas: undefined })] : [])]);
      done(`${t.name}: ${describe(plants, use)}`, made.map((r) => ["events", r.id]));
    };
  }

  function showMore(shown) {
    const plants = pickedPlants(), cells = pickedCells(), one = plants.length + cells.length === 1, rest = Object.keys(EVENTS).filter((k) => !shown.includes(k) && (plants.length || !PLANT_ONLY.includes(k)));
    const box = panel(describe(plants, cells.length), `<div class="menu">${one ? `<button type="button" data-k="card">🔎 ${plants.length ? "Karta rastliny a oprava" : "Čo tu bolo"}</button>` : ""}
      ${rest.map((k) => `<button type="button" data-k="${k}">${EVENTS[k].icon} ${k === "koniec" ? "Vyhynula alebo skončila" : k === "vyska" ? "Zapísať odmeranú výšku" : EVENTS[k].action}</button>`).join("")}</div>
      ${one ? "" : `<p class="hint">Kartu rastliny a jej históriu uvidíš, keď vyberieš len jednu.</p>`}`);
    all("[data-k]", box).forEach((b) => (b.onclick = () => {
      if (b.dataset.k !== "card") showEvent({ type: b.dataset.k });
      else if (plants.length) showPlant(plants[0].id); else showPlace(cells[0]);
    }));
  }

  // ---------- Výsadba ----------
  const varieties = (cropId) => { const m = new Map(); for (const p of store.garden.plantings) if (!p.voided && p.cropId === cropId && p.variety) m.set(p.variety, p.createdAt); return [...m].sort((a, b) => b[1].localeCompare(a[1])).map(([v]) => v); };
  const VARIETY = (value) => `<label>Odroda, nepovinná <input name="variety" autocomplete="off" value="${esc(value)}"></label><div class="chips used"></div>`;
  function bindVariety(box, cropId) {
    const input = $("[name=variety]", box), used = $(".used", box);
    used.innerHTML = varieties(cropId).slice(0, 8).map((v) => `<button type="button">${esc(v)}</button>`).join("");
    all("button", used).forEach((b) => (b.onclick = () => { input.value = b.textContent; }));
  }
  function cropsByUse() {
    const last = new Map();
    for (const p of store.garden.plantings) if (!p.voided && !(last.get(p.cropId) > p.createdAt)) last.set(p.cropId, p.createdAt);
    return store.garden.crops.filter((c) => !c.voided).sort((a, b) => (last.get(b.id) || "").localeCompare(last.get(a.id) || "") || a.name.localeCompare(b.name, "sk"));
  }

  function showPlanting(chosen) {
    const cells = pickedCells(), crops = cropsByUse();
    let crop = chosen && crops.find((c) => c.id === chosen);
    const box = panel(`🌱 Zasadiť na ${cells.length === 1 ? "1 políčko" : `${cells.length} políčok`.replace(/^([234]) políčok/, "$1 políčka")}`, `<form novalidate><div class="crops">
      ${crops.map((c) => `<button type="button" data-id="${c.id}">${esc(c.icon || "🌱")}<small>${esc(c.name)}</small></button>`).join("")}<button type="button" class="newcrop">＋<small>Iná plodina</small></button></div>
      ${VARIETY("")}${DATE(day.value)}${NOTE("")}<p class="hint later"></p>${BUTTONS("Zasadiť")}</form>`);
    bindDate(box);
    const form = $("form", box), later = () => {
      const ahead = model.plants.filter((p) => p.plantedOn > form.date.value && cells.some((c) => touches(c, p))).map((p) => p.plantedOn).sort();
      $(".later", box).textContent = [crop?.perCell && "Táto plodina sa zapíše po políčkach, nie po kusoch.", ahead.length && `Pozor, na časti miesta je od ${fmtDate(ahead[0])} zapísaná iná výsadba.`].filter(Boolean).join(" ");
    };
    const pick = (c) => { crop = c; all(".crops [data-id]", box).forEach((b) => b.classList.toggle("on", b.dataset.id === c?.id)); if (c) bindVariety(box, c.id); fail(box, ""); later(); };
    all(".crops [data-id]", box).forEach((b) => (b.onclick = () => pick(crops.find((c) => c.id === b.dataset.id))));
    $(".newcrop", box).onclick = () => showCrop(null, (id) => showPlanting(id || crop?.id));
    form.date.addEventListener("input", later);
    pick(crop);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!crop) return fail(box, "Vyber, čo sadíš.");
      if (!form.date.value) return fail(box, "Zadaj dátum.");
      const fields = clean({ bedId, cropId: crop.id, variety: form.variety.value.trim() || undefined, plantedOn: form.date.value, note: note(box) });
      const made = write(() => cells.map(({ x, y, w, h }) => store.add("plantings", { ...fields, x, y, w, h })));
      done(`Zasadené: ${cropText(crop, fields.variety)} ${made.length}×`, made.map((r) => ["plantings", r.id]));
    };
  }

  // Oprava jednej rastliny alebo celej naraz zapísanej výsadby.
  function plantingForm(plants, text) {
    const p = plants[0], crops = store.garden.crops.filter((c) => !c.voided || c.id === p.cropId).sort((a, b) => a.name.localeCompare(b.name, "sk"));
    return { html: `<form novalidate><label>Plodina <select name="crop">${crops.map((c) => `<option value="${c.id}"${c.id === p.cropId ? " selected" : ""}>${cropText(c)}</option>`).join("")}</select></label>
        ${VARIETY(p.variety)}${DATE(p.plantedOn)}${NOTE(p.note)}${BUTTONS("Uložiť opravu", `<button type="button" class="void">${text}</button>`)}</form>`,
      bind(box) {
        const form = $("form", box);
        $(".date", box).firstChild.textContent = "Dátum výsadby ";
        const label = $("[type=submit]", box);
        $("[name=date]", box).oninput = () => { $(".date em", box).textContent = form.date.value ? distance(form.date.value) : ""; };
        $("[name=date]", box).oninput();
        label.textContent = label.dataset.text;
        bindVariety(box, p.cropId);
        form.crop.onchange = () => bindVariety(box, form.crop.value);
        form.onsubmit = (e) => {
          e.preventDefault();
          const first = plants.flatMap((q) => q.events.map((v) => v.date)).sort()[0];
          if (!form.date.value) return fail(box, "Zadaj dátum výsadby.");
          if (first && form.date.value > first) return fail(box, `Prvý zápis k rastline je z ${fmtDate(first)}, výsadba nemôže byť neskôr.`);
          const patch = { cropId: form.crop.value, variety: form.variety.value.trim(), plantedOn: form.date.value, note: note(box) };
          store.batch(() => plants.forEach((q) => store.update("plantings", q.id, patch)));
          done("Oprava je uložená.");
        };
        $(".void", box).onclick = () => {
          if (!confirm(plants.length > 1 ? `Zrušiť celú výsadbu (${plants.length}×)? Použi to len pri omyle, na zber slúži Zozbierať.` : "Zrušiť túto rastlinu? Použi to len pri omyle, na zber slúži Zozbierať.")) return;
          store.batch(() => plants.forEach((q) => store.update("plantings", q.id, { voided: true })));
          done("Výsadba je zrušená.", undefined);
        };
      } };
  }

  // ---------- Karta rastliny a história miesta ----------
  function eventRow(e) {
    const t = EVENTS[e.type], plants = (e.plantIds || []).map((id) => model.byId.get(id)).filter(Boolean);
    const extra = [e.height_m && `${cm(e.height_m)} cm`, e.type === "zber" && !e.ends && "priebežný", e.type === "koniec" && REASONS[e.reason]].filter(Boolean).join(", ");
    return `<button type="button" data-event="${e.id}"><span>${fmtDate(e.date)}</span><strong>${t.icon} ${t.name}${extra ? `, ${extra}` : ""}</strong><small>${[describe(plants) || (e.areas ? "plocha" : ""), e.note && esc(e.note)].filter(Boolean).join("<br>")}</small></button>`;
  }
  const plantRow = (plants) => { const p = plants[0]; return `<button type="button" data-plants="${plants.map((q) => q.id).join()}"><span>${fmtDate(p.plantedOn)}</span><strong>🌱 Výsadba</strong><small>${cropText(p.crop, p.variety)} ${plants.length}×${p.end ? `, do ${fmtDate(p.end.date)}` : ""}${p.note ? `<br>${esc(p.note)}` : ""}</small></button>`; };
  function bindRows(box, back) {
    all("[data-event]", box).forEach((b) => (b.onclick = () => { const e = store.get("events", b.dataset.event); showEvent({ type: e.type, edit: e, back }); }));
    all("[data-plants]", box).forEach((b) => (b.onclick = () => {
      const list = b.dataset.plants.split(",").map((id) => model.byId.get(id)).filter(Boolean);
      if (list.length === 1) showPlant(list[0].id, back);
      else if (list.length) { const f = plantingForm(list, "Zrušiť výsadbu"), p = panel(`🌱 Výsadba ${cropText(list[0].crop)} ${list.length}×`, f.html, { back }); f.bind(p); }
    }));
  }

  function showPlant(id, back) {
    const p = model.byId.get(id), here = placeHistory(model, p), others = here.plants.filter((q) => q.id !== id), f = plantingForm([p], "Zrušiť ako omyl"), self = () => showPlant(id, back);
    const box = panel(cropText(p.crop, p.variety), `<p class="what">${aliveOn(p, day.value) ? facts(p) : p.end ? `Rástla do ${fmtDate(p.end.date)}` : ""}</p>${f.html}
      <h3>Zápisy</h3><div class="rows">${p.events.length ? [...p.events].reverse().map(eventRow).join("") : `<p class="hint">Zatiaľ bez zápisu.</p>`}</div>
      ${others.length ? `<h3>Na tom istom mieste</h3><div class="rows">${others.map((q) => plantRow([q])).join("")}</div>` : ""}`, { back });
    f.bind(box);
    bindRows(box, self);
  }

  function showPlace(cell) {
    const h = placeHistory(model, cell), rows = [...h.plants.map((p) => ({ date: p.plantedOn, html: plantRow([p]) })), ...h.events.map((e) => ({ date: e.date, html: eventRow(e) }))].sort((a, b) => b.date.localeCompare(a.date));
    bindRows(panel("🔎 Čo tu bolo", `<div class="rows">${rows.map((r) => r.html).join("") || `<p class="hint">Na tomto mieste zatiaľ nič nebolo.</p>`}</div>`), () => showPlace(cell));
  }

  function showJournal() {
    const rows = journal(model), limit = 150;
    bindRows(panel("📋 Zápisy", `<div class="rows">${rows.slice(0, limit).map((r) => (r.kind === "event" ? eventRow(r.event) : plantRow(r.plants))).join("") || `<p class="hint">Zatiaľ nič.</p>`}</div>
      ${rows.length > limit ? `<p class="hint">Zobrazených je posledných ${limit} zápisov.</p>` : rows.length ? `<p class="hint">Ťuknutím zápis opravíš alebo zrušíš.</p>` : ""}`), showJournal);
  }

  // ---------- Nastavenie a plodiny ----------
  function showSettings() {
    const frame = bedFrame(feature(), store.garden);
    const box = panel("⚙️ Nastavenie", `<form novalidate><label>Názov <span class="inline"><input name="name" autocomplete="off" value="${esc(title())}"><button type="submit" class="primary">Uložiť</button></span></label></form>
      <h3>Veľkosť políčka</h3><div class="sizes">${CELL_SIZES.map((s) => { const g = makeGrid(rings, s); return `<button type="button" data-s="${s}"${s === frame.cell_m ? ' class="on"' : ""}>${cm(s)} cm<small>${g.cells.length} políčok</small></button>`; }).join("")}</div>
      <p class="hint">Rastliny a staré zápisy ostanú na svojom mieste, mení sa len mriežka na ťukanie.</p>
      <h3>Plodiny</h3><div class="menu crop-list">${cropsByUse().map((c) => `<button type="button" data-c="${c.id}">${cropText(c)}</button>`).join("")}<button type="button" class="newcrop">＋ Pridať plodinu</button></div>`);
    $("form", box).onsubmit = (e) => {
      e.preventDefault();
      const name = e.target.elements.name.value.trim();
      if (name && name !== feature().name) mapStore.update("features", bedId, { name });
      closePanel();
    };
    all("[data-s]", box).forEach((b) => (b.onclick = () => {
      const cell_m = Number(b.dataset.s);
      selected.clear();
      write(() => store.update("beds", bedId, { cell_m }));
      showSettings();
    }));
    all("[data-c]", box).forEach((b) => (b.onclick = () => showCrop(b.dataset.c, showSettings)));
    $(".newcrop", box).onclick = () => showCrop(null, showSettings);
  }

  // Nová plodina potrebuje len názov a tvar, zvyšok má predvolené hodnoty podľa tvaru.
  function showCrop(id, back) {
    const c = id && store.get("crops", id);
    let shape = c?.shape || "trs", fruit = c?.fruitColor || "";
    const box = panel(c ? `Plodina ${cropText(c)}` : "Nová plodina", `<form novalidate>
      <div class="row"><label class="wide">Názov <input name="name" autocomplete="off" value="${esc(c?.name)}"></label><label>Obrázok <input name="icon" autocomplete="off" value="${esc(c?.icon)}" placeholder="🌱"></label></div>
      <div class="field">Ako rastie<div class="crops shapes">${Object.entries(SHAPES).map(([k, s]) => `<button type="button" data-shape="${k}"><b>${s.name}</b><small>${s.hint}</small></button>`).join("")}</div></div>
      <details${c ? " open" : ""}><summary>Podrobnosti pre odhad rastu</summary>
        <div class="row"><label>Výška v cm <input name="height" inputmode="decimal" autocomplete="off"></label><label>Šírka v cm <input name="spread" inputmode="decimal" autocomplete="off"></label><label>Dní do zberu <input name="days" inputmode="numeric" autocomplete="off"></label></div>
        <label>Ako dlho žije <select name="life">${Object.entries(LIVES).map(([k, v]) => `<option value="${k}"${k === c?.life ? " selected" : ""}>${v}</option>`).join("")}</select></label>
        <label class="check"><input type="checkbox" name="perCell"> Drobná, zapisuje sa po políčkach</label>
        <div class="field">Farba plodov<div class="colors"><button type="button" data-color="">bez</button>${[...new Set([...FRUIT_COLORS, ...(fruit ? [fruit] : [])])].map((f) => `<button type="button" data-color="${f}" style="background:${f}" aria-label="farba ${f}"></button>`).join("")}</div></div></details>
      ${BUTTONS("Uložiť plodinu", c ? `<button type="button" class="void">Skryť plodinu</button>` : "")}</form>`, { back: () => back() });
    const form = $("form", box), fill = (v) => { form.height.value = cm(v.height_m); form.spread.value = cm(v.spread_m); form.days.value = v.days; form.perCell.checked = !!v.perCell; };
    const mark = () => { all("[data-shape]", box).forEach((b) => b.classList.toggle("on", b.dataset.shape === shape)); all("[data-color]", box).forEach((b) => b.classList.toggle("on", b.dataset.color === fruit)); };
    fill(c || SHAPES[shape]);
    mark();
    if (!c) form.elements.name.focus();
    all("[data-shape]", box).forEach((b) => (b.onclick = () => { shape = b.dataset.shape; if (!c) fill(SHAPES[shape]); mark(); }));
    all("[data-color]", box).forEach((b) => (b.onclick = () => { fruit = b.dataset.color; mark(); }));
    if (c) $(".void", box).onclick = () => { if (confirm(`Skryť plodinu ${c.name} z ponuky? Staré zápisy ostanú.`)) { store.update("crops", id, { voided: true }); back(); } };
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = form.elements.name.value.trim(), [height_m, spread_m, days] = [parseNum(form.height.value) / 100, parseNum(form.spread.value) / 100, Math.round(parseNum(form.days.value))];
      if (!name) return fail(box, "Napíš názov plodiny.");
      if (store.garden.crops.some((q) => !q.voided && q.id !== id && q.name.toLowerCase() === name.toLowerCase())) return fail(box, `Plodina ${name} už v zozname je.`);
      if (!(height_m > 0 && height_m <= 5 && spread_m > 0 && spread_m <= 5 && days >= 5 && days <= 400)) return fail(box, "Skontroluj výšku, šírku a dni v podrobnostiach.");
      const rec = { name, icon: form.icon.value.trim() || undefined, shape, height_m, spread_m, days, life: form.life.value, perCell: form.perCell.checked || undefined, fruitColor: fruit || undefined };
      if (c) store.update("crops", id, rec);
      const made = c || store.add("crops", clean(rec));
      back(made.id);
    };
  }

  return { toggle, load, select, get plan() { return plan; } };
}
