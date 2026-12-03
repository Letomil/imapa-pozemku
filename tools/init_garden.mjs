// Vytvorí prvý garden.json z podkladov fázy 0 (model domu, kandidáti na stromy) a prázdny denník.
// Použitie: node init_garden.mjs  → data/garden.json, data/log/<rok>.json
// Nespúšťať znova na živé dáta: prepisuje garden.json.
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const root = new URL("../", import.meta.url);
const rd = (p) => JSON.parse(fs.readFileSync(new URL(p, root)));
const site = rd("data/site.local.json"), georef = rd("data/georef.json");
const footprint = rd("data/house_footprint.geojson"), trees = rd("data/tree_candidates.geojson");
const kn = rd("data/raw/parcely_kn.geojson");

const now = new Date().toISOString(), today = now.slice(0, 10), BY = "import";
const meta = () => ({ id: randomUUID(), createdAt: now, createdBy: BY, updatedAt: now, updatedBy: BY });
const th = georef.rotationDeg * Math.PI / 180, [ox, oy] = georef.originSJTSK;
const m2s = (x, y) => [+(ox + (x * Math.cos(th) - y * Math.sin(th)) / 1000).toFixed(3), +(oy + (x * Math.sin(th) + y * Math.cos(th)) / 1000).toFixed(3)];

const SPECIES = [
  ["jabloň", "Malus domestica", "ovocny_strom", "gulata", 4, 4], ["hruška", "Pyrus communis", "ovocny_strom", "kuzel", 5, 3.5],
  ["slivka", "Prunus domestica", "ovocny_strom", "gulata", 5, 4], ["čerešňa", "Prunus avium", "ovocny_strom", "gulata", 7, 6],
  ["višňa", "Prunus cerasus", "ovocny_strom", "gulata", 4, 3.5], ["marhuľa", "Prunus armeniaca", "ovocny_strom", "gulata", 4.5, 4.5],
  ["broskyňa", "Prunus persica", "ovocny_strom", "gulata", 3.5, 3.5], ["orech", "Juglans regia", "ovocny_strom", "gulata", 12, 10],
  ["ríbezľa", "Ribes rubrum", "ker", "ker", 1.3, 1.2], ["egreš", "Ribes uva-crispa", "ker", "ker", 1.2, 1.2],
  ["malina", "Rubus idaeus", "ker", "ker", 1.6, 0.8], ["vinič", "Vitis vinifera", "ker", "palmeta", 2, 1.5],
].map(([name, latin, group, shape3d, h, c]) => ({ ...meta(), name, latin, group, shape3d, typicalHeight_m: h, typicalCrown_m: c }));

const CAT = { "letná kuchyňa": "letna_kuchyna", "šopa": "sopa", terasa: "terasa", pergola: "pergola",
  schody: "schody", "žumpa": "zumpa", "spevnená plocha": "spevnena_plocha" };
const features = footprint.features.filter((f) => CAT[f.properties.category]).map((f) => ({
  ...meta(), type: CAT[f.properties.category], name: f.properties.category,
  geometry: f.geometry.coordinates.length === 1 ? { type: "Polygon", coordinates: f.geometry.coordinates[0] } : f.geometry,
  source: "model_domu", accuracy_m: 0.5, validFrom: today,
}));

const refPoints = [
  ["dom – roh pri ulici JV", 0, 0], ["dom – roh pri ulici SZ", 0, 9860], ["dom – zadný roh SZ", 19094, 9860],
].map(([label, x, y]) => { const [X, Y] = m2s(x, y); return { ...meta(), label, kind: "roh_domu", x: X, y: Y, origin: "ortofoto", accuracy_m: 0.5 }; });

const plants = trees.features.map((f) => ({
  ...meta(), label: `K${f.properties.id}`,
  position: { x: f.geometry.coordinates[0], y: f.geometry.coordinates[1], z: f.properties.ground_bpv },
  positionSource: "mracno_bodov", accuracy_m: 1.0, status: "kandidat",
  sizes: [{ date: "2023-03-12", height_m: f.properties.height_m, crown_m: f.properties.crown_m, source: "mracno_bodov" }],
  lidarCandidate: f.properties.id,
  ...(f.properties.parcel ? {} : { note: "Do 3 m za hranicou KN – overiť, či je na pozemku" }),
}));

const garden = {
  schemaVersion: 1,
  site: {
    name: "Záhrada",
    crs: "EPSG:5514", heightSystem: "Bpv",
    parcels: { file: "podklady/parcely_kn.geojson", labels: kn.features.map((f) => f.properties.label) },
    house: { model: "podklady/house.glb", footprint: "podklady/house_footprint.geojson",
      originSJTSK: georef.originSJTSK, rotationDeg: georef.rotationDeg, zFloorBpv: site.zFloorBpv, accuracy_m: 0.5 },
    terrain: { file: "podklady/terrain_dmr6.json", source: "DMR 6.0, sken 03/2023" },
    attribution: "Ortofoto, terén, mračno bodov a kataster: ÚGKK SR, CC BY 4.0",
  },
  species: SPECIES, refPoints, measurements: [], features, plants,
};
fs.mkdirSync(new URL("data/log/", root), { recursive: true });
fs.writeFileSync(new URL("data/garden.json", root), JSON.stringify(garden, null, 1));
const year = new Date().getFullYear();
fs.writeFileSync(new URL(`data/log/${year}.json`, root), JSON.stringify({ schemaVersion: 1, year, entries: [] }, null, 1));
console.log(`garden.json: ${SPECIES.length} druhov, ${refPoints.length} ref. bodov, ${features.length} objektov, ${plants.length} rastlín (kandidáti); log/${year}.json prázdny`);
