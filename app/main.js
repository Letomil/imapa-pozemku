// Štart appky: prihlásenie, načítanie dát, prepojenie mapy, karty a ukladania.
import { signIn, DriveSource } from "./drive.js";
import { LocalSource } from "./local.js";
import { Store } from "./store.js";
import { createMap, ButtonControl } from "./map.js";
import { contours } from "./contours.js";
import { editBoundary, knOutline } from "./edit.js";
import { createSheet } from "./ui.js";
import { startMeasure } from "./measure.js";
import { terrainZ } from "./survey.js";
import { STATUS, CONFIG } from "./config.js";

const $ = (s) => document.querySelector(s);
const demo = new URLSearchParams(location.search).has("demo");
const source = demo ? new LocalSource() : new DriveSource();
const store = new Store(source);
const mapView = createMap($("#map"));
window.imapa = { map: mapView.map, store };
const sheet = createSheet($("#sheet"), store, () => mapView.select(null), { onMeasure: (id) => measure("plant", id) });
let zAt = null;

// Zameranie: nový strom, nový referenčný bod alebo nová poloha existujúceho stromu.
function measure(what, plantId) {
  if (!store.garden || mapView.map._editing) return;
  sheet.close();
  menu.hidden = true;
  startMeasure({ map: mapView.map, store, zAt, onDone: ({ what, id }) => {
    if (what === "plant") { mapView.select(id); sheet.showPlant(id); }
  } }, { what, plantId });
}

$("#legend").innerHTML = Object.values(STATUS).map((s) => `<span><i style="background:${s.color}"></i>${s.name.split(" ")[0]}</span>`).join("");

const STATE_TEXT = { ok: "Uložené", pending: "Čaká na uloženie", saving: "Ukladám…", error: "Neuložené", auth: "Prihlásiť znova" };
function renderStatus() {
  const n = store.pendingCount();
  const b = $("#status");
  b.className = `status ${store.state}`;
  b.textContent = STATE_TEXT[store.state] + (n && store.state !== "ok" ? ` (${n})` : "");
  b.title = store.message;
}
store.addEventListener("status", renderStatus);
store.addEventListener("change", () => mapView.setGarden(store.garden));

$("#status").onclick = async () => {
  if (store.state === "auth") { await signIn(); store.save(); }
  else if (store.state === "error") store.save();
  else if (store.message) alert(store.message);
};

mapView.onPick((hit) => {
  if (!hit) { sheet.close(); return; }
  mapView.select(hit.kind === "plant" ? hit.id : null);
  if (hit.kind === "plant") sheet.showPlant(hit.id);
  else if (hit.kind === "ref") sheet.showRef(hit.id);
  else sheet.showFeature(hit.id);
});

// Menu vrstiev: podklad, hranice KN, úprava hranice pozemku.
let parcels = null;
const menu = $("#layers");
function openMenu() {
  menu.innerHTML = `<h3>Podklad</h3>${Object.entries(CONFIG.bases).map(([id, b]) =>
    `<label><input type="radio" name="base" value="${id}"${mapView.base === id ? " checked" : ""}> ${b.name}</label>`).join("")}
    <h3>Zobraziť</h3><label><input type="checkbox" name="kn"${mapView.kn ? " checked" : ""}> Hranice z katastra (žltá)</label>
    <button type="button" class="edit">Upraviť hranicu pozemku</button>`;
  menu.hidden = false;
  menu.querySelectorAll("[name=base]").forEach((r) => (r.onchange = () => mapView.setBase(r.value)));
  menu.querySelector("[name=kn]").onchange = (e) => mapView.setKn(e.target.checked);
  menu.querySelector(".edit").onclick = () => { menu.hidden = true; startBoundaryEdit(); };
}
mapView.map.addControl(new ButtonControl("◧", "Vrstvy a podklad", () => (menu.hidden ? openMenu() : (menu.hidden = true))), "top-right");
function openAdd() {
  menu.innerHTML = `<h3>Pridať a zamerať</h3>
    <button type="button" data-what="plant">🌳 Nový strom</button>
    <button type="button" data-what="ref">📍 Nový referenčný bod</button>
    <p class="hint">Polohu existujúceho stromu zameriaš z jeho karty. Referenčné body (stĺpiky, kolíky) sú fialové.</p>`;
  menu.hidden = false;
  menu.querySelectorAll("[data-what]").forEach((b) => (b.onclick = () => measure(b.dataset.what)));
}
mapView.map.addControl(new ButtonControl("＋", "Pridať a zamerať", () => (menu.hidden ? openAdd() : (menu.hidden = true))), "top-right");
mapView.map.on("click", () => (menu.hidden = true));

function startBoundaryEdit() {
  if (!store.garden || !parcels) return;
  sheet.close();
  const plot = store.garden.features.find((f) => f.type === "plot" && !f.voided && !f.validTo);
  const ring = plot ? plot.geometry.coordinates[0].slice(0, -1) : knOutline(parcels);
  editBoundary(mapView.map, ring, {
    onSave: (geometry) => {
      const patch = { geometry, source: "ortofoto", accuracy_m: 0.5 };
      if (plot) store.update("features", plot.id, patch);
      else store.add("features", { type: "plot", name: "Hranica pozemku", validFrom: new Date().toISOString().slice(0, 10), ...patch });
      mapView.setKn(false);
    },
  });
}

async function start() {
  $("#login").hidden = true;
  $("#msg").textContent = "Načítavam…";
  try {
    await source.open();
    await store.load();
    $("#who").textContent = source.user + (demo ? " (ukážka)" : "");
    const site = store.garden.site;
    const [kn, house] = await Promise.all([source.loadJson(site.parcels.file), source.loadJson(site.house.footprint)]);
    parcels = kn;
    mapView.setParcels(kn);
    mapView.setHouse(house);
    source.loadJson(site.terrain.file).then((t) => { mapView.setContours(contours(t)); zAt = terrainZ(t); }).catch((e) => console.warn("Terén", e));
    $("#msg").textContent = "";
  } catch (e) {
    console.error(e);
    $("#msg").textContent = e.message;
    if (!demo) $("#login").hidden = false;
  }
}

if (demo) start();
else $("#login").onclick = async () => {
  try { await signIn(); await start(); } catch (e) { $("#msg").textContent = e.message; }
};

document.addEventListener("visibilitychange", () => { if (!document.hidden && store.garden) store.refresh(); });
window.addEventListener("online", () => store.save());
window.addEventListener("beforeunload", (e) => { if (store.pendingCount()) e.preventDefault(); });
