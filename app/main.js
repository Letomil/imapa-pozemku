// Štart appky: prihlásenie, načítanie dát, prepojenie mapy, karty a ukladania.
import { signIn, DriveSource } from "./drive.js";
import { LocalSource } from "./local.js";
import { Store } from "./store.js";
import { createMap } from "./map.js";
import { createSheet } from "./ui.js";
import { STATUS } from "./config.js";

const $ = (s) => document.querySelector(s);
const demo = new URLSearchParams(location.search).has("demo");
const source = demo ? new LocalSource() : new DriveSource();
const store = new Store(source);
const mapView = createMap($("#map"));
window.imapa = { map: mapView.map, store };
const sheet = createSheet($("#sheet"), store, () => mapView.select(null));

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
  else sheet.showFeature(hit.id);
});

async function start() {
  $("#login").hidden = true;
  $("#msg").textContent = "Načítavam…";
  try {
    await source.open();
    await store.load();
    $("#who").textContent = source.user + (demo ? " (ukážka)" : "");
    const site = store.garden.site;
    const [parcels, house] = await Promise.all([source.loadJson(site.parcels.file), source.loadJson(site.house.footprint)]);
    mapView.setParcels(parcels);
    mapView.setHouse(house);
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
