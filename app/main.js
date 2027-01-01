// Štart appky: prihlásenie, načítanie dát, prepojenie mapy, karty a ukladania.
import { signIn, DriveSource, DriveFile } from "./drive.js";
import { LocalSource, LocalFile } from "./local.js";
import { Store } from "./store.js";
import { createMap, ButtonControl } from "./map.js";
import { contours } from "./contours.js";
import { editBoundary, knOutline } from "./edit.js";
import { createSheet } from "./ui.js";
import { startMeasure } from "./measure.js";
import { terrainZ } from "./survey.js";
import { createHome } from "./home.js";
import { emptyHome } from "./home-data.js";
import { createBeds, bedFeatures } from "./beds.js";
import { emptyBeds, BED_COLS, BED_TYPES } from "./beds-data.js";
import { Day } from "./day.js";
import { createLayer, closeLayers, goTo, unsaved } from "./back.js";
import { toLngLat } from "./geo.js";
import { STATUS, CONFIG } from "./config.js";

const $ = (s) => document.querySelector(s);
const demo = new URLSearchParams(location.search).has("demo");
const source = demo ? new LocalSource() : new DriveSource();
const store = new Store(source);
const homeStore = new Store(demo ? new LocalFile(CONFIG.homeFile, emptyHome) : new DriveFile(source, CONFIG.homeFile, emptyHome), ["quantities", "readings", "bills"]);
const bedStore = new Store(demo ? new LocalFile(CONFIG.bedsFile, emptyBeds, true) : new DriveFile(source, CONFIG.bedsFile, emptyBeds), BED_COLS);
const stores = [store, homeStore, bedStore];
const mapView = createMap($("#map"));
window.imapa = { map: mapView.map, store, homeStore, bedStore, get beds() { return beds; } };
const sheet = createSheet($("#sheet"), store, () => mapView.select(null), { onMeasure: (id) => measure("plant", id) });
let zAt = null;

// Zameranie: nový strom, nový referenčný bod alebo nová poloha existujúceho stromu.
function measure(what, plantId) {
  if (!store.garden || mapView.map._editing) return;
  if (!closeLayers()) return;
  startMeasure({ map: mapView.map, store, zAt, onDone: ({ what, id }) => {
    if (what === "plant") { mapView.select(id); sheet.showPlant(id); }
  } }, { what, plantId });
}

$("#legend").innerHTML = Object.values(STATUS).map((s) => `<span><i style="background:${s.color}"></i>${s.name.split(" ")[0]}</span>`).join("");

const STATE_TEXT = { ok: "Uložené", pending: "Čaká na uloženie", saving: "Ukladám…", error: "Neuložené", auth: "Prihlásiť znova" };
// Spoločný stav všetkých súborov: ukáže sa ten horší.
const worst = () => ["auth", "error", "saving", "pending"].map((s) => stores.find((x) => x.state === s)).find(Boolean) || store;
function renderStatus() {
  const { state, message } = worst(), n = stores.reduce((sum, s) => sum + s.pendingCount(), 0);
  const b = $("#status");
  b.className = `status ${state}`;
  b.textContent = STATE_TEXT[state] + (n && state !== "ok" ? ` (${n})` : "");
  b.title = message;
}
for (const s of stores) s.addEventListener("status", renderStatus);
store.addEventListener("change", () => { mapView.setGarden(store.garden); $("#beds-open").hidden = !bedFeatures(store.garden).length; });

const saveAll = () => stores.forEach((s) => s.garden && s.save());
$("#status").onclick = async () => {
  const { state, message } = worst();
  if (state === "auth") { await signIn(); stores.forEach((s) => s.garden && (s.pendingCount() ? s.save() : s.load())); }
  else if (state === "error") saveAll();
  else if (message) alert(message);
};

// Stránka domu má vlastnú adresu #dom, aby ju zatvorilo aj tlačidlo Späť v telefóne.
const home = createHome($("#home"), homeStore);
const showHome = () => goTo("dom");
// Záhradka aj fóliovník majú adresu #zahradka/<id>, bez id sa otvorí jediný plán alebo zoznam.
const day = new Day(), beds = createBeds($("#beds"), { store: bedStore, mapStore: store, day, mapUp: () => mapView.homeBearing, on3d: showBed3d });
const showBed = (id) => goTo(`zahradka${id ? `/${id}` : ""}`);
const route = () => {
  const [page, id] = location.hash.slice(1).split("/"), on = !!store.garden && ["dom", "zahradka"].includes(page);
  home.toggle(on && page === "dom");
  beds.toggle(on && page === "zahradka", id);
};
$("#home-open").onclick = showHome;
$("#beds-open").onclick = () => showBed();
window.addEventListener("hashchange", route);

mapView.onPick((hit) => {
  if (!sheet.tryClose() || !hit) return;
  mapView.select(hit.kind === "plant" ? hit.id : null);
  if (hit.kind === "house") showHome();
  else if (hit.kind === "plant") sheet.showPlant(hit.id);
  else if (hit.kind === "ref") sheet.showRef(hit.id);
  else if (store.get("features", hit.id).type in BED_TYPES) showBed(hit.id);
  else sheet.showFeature(hit.id);
});

// 3D pohľad (skúška): kód sa načíta až pri prvom zapnutí, voľba sa nepamätá.
let want3d = false, view3d = null;
async function set3d(on) {
  want3d = on;
  try {
    await mapView.ready;
    if (on) { const { createView3d } = await import("./view3d.js"); view3d ||= createView3d({ mapView, store, source, terrain, footprint, bedStore, day }); await view3d.prepare(); }
    view3d?.toggle(want3d);
  } catch (e) { console.error(e); want3d = false; alert(`3D pohľad sa nepodarilo zapnúť (${e.message}).`); }
}

// Zo stránky záhradky: zapne 3D a priblíži na ňu.
async function showBed3d(id) {
  location.hash = "";
  const ring = store.get("features", id).geometry.coordinates.flat(store.get("features", id).geometry.type === "Polygon" ? 1 : 2), mid = [0, 1].map((k) => (Math.min(...ring.map((p) => p[k])) + Math.max(...ring.map((p) => p[k]))) / 2);
  const view = { center: toLngLat(mid), zoom: 21.1 };
  if (view3d?.on) mapView.map.easeTo({ ...view, duration: 900, freezeElevation: true });
  else if (terrain) { mapView.map.jumpTo(view); await set3d(true); }
}

// Menu vrstiev: podklad, hranice KN, úprava hranice pozemku.
let parcels = null, terrain = null, footprint = null;
const menu = $("#layers"), menuLayer = createLayer(() => { menu.hidden = true; });
const showMenu = () => { menu.hidden = false; menuLayer.open(); };
function openMenu() {
  menu.innerHTML = `<h3>Podklad</h3>${Object.entries(CONFIG.bases).map(([id, b]) =>
    `<label><input type="radio" name="base" value="${id}"${mapView.base === id ? " checked" : ""}> ${b.name}</label>`).join("")}
    <h3>Zobraziť</h3><label><input type="checkbox" name="kn"${mapView.kn ? " checked" : ""}> Hranice z katastra (žltá)</label>
    <label><input type="checkbox" name="d3"${want3d ? " checked" : ""}${terrain ? "" : " disabled"}> 3D pohľad (skúška)</label>
    <button type="button" class="edit">Upraviť hranicu pozemku</button>`;
  showMenu();
  menu.querySelectorAll("[name=base]").forEach((r) => (r.onchange = () => mapView.setBase(r.value)));
  menu.querySelector("[name=kn]").onchange = (e) => mapView.setKn(e.target.checked);
  menu.querySelector("[name=d3]").onchange = (e) => set3d(e.target.checked);
  menu.querySelector(".edit").onclick = startBoundaryEdit;
}
mapView.map.addControl(new ButtonControl("◧", "Vrstvy a podklad", () => (menu.hidden ? openMenu() : menuLayer.close())), "top-right");
function openAdd() {
  menu.innerHTML = `<h3>Pridať a zamerať</h3>
    <button type="button" data-what="plant">🌳 Nový strom</button>
    <button type="button" data-what="ref">📍 Nový referenčný bod</button>
    <p class="hint">Polohu existujúceho stromu zameriaš z jeho karty. Referenčné body (stĺpiky, kolíky) sú fialové.</p>`;
  showMenu();
  menu.querySelectorAll("[data-what]").forEach((b) => (b.onclick = () => measure(b.dataset.what)));
}
mapView.map.addControl(new ButtonControl("＋", "Pridať a zamerať", () => (menu.hidden ? openAdd() : menuLayer.close())), "top-right");
mapView.map.on("click", menuLayer.close);

function startBoundaryEdit() {
  if (!store.garden || !parcels || !closeLayers()) return;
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
    footprint = house;
    mapView.setParcels(kn);
    mapView.setHouse(house);
    source.loadJson(site.terrain.file).then((t) => { terrain = t; mapView.setContours(contours(t)); zAt = terrainZ(t); }).catch((e) => console.warn("Terén", e));
    $("#msg").textContent = "";
    $("#home-open").hidden = false;
    beds.load();
    home.load(); // na pozadí, aby sa dopísali aj zápisy odložené v telefóne
    route();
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

document.addEventListener("visibilitychange", () => { if (!document.hidden) stores.forEach((s) => s.garden && s.refresh()); });
window.addEventListener("online", saveAll);
window.addEventListener("beforeunload", (e) => { if (unsaved() || stores.some((s) => s.pendingCount())) e.preventDefault(); });
