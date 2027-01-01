// Overí garden.json, súbory denníka, dom.json a zahradky.json voči schéme a odkazy medzi záznamami.
// Použitie: node validate.mjs [garden.json] [log/RRRR.json ...] [dom.json] [zahradky.json]. Odkazy na záhradky sa overia, len keď je zadaný aj garden.json.
import fs from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { BED_TYPES } from "../app/beds-data.js";

const schemaDir = new URL("../schema/", import.meta.url);
const load = (u) => JSON.parse(fs.readFileSync(u));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
ajv.addSchema(load(new URL("garden.schema.json", schemaDir)));
ajv.addSchema(load(new URL("log.schema.json", schemaDir)));
ajv.addSchema(load(new URL("dom.schema.json", schemaDir)));
ajv.addSchema(load(new URL("zahradky.schema.json", schemaDir)));

const files = process.argv.slice(2);
const isDom = (f) => "quantities" in load(f);
const isBeds = (f) => "plantings" in load(f);
const domFiles = files.filter(isDom), bedFiles = files.filter(isBeds);
const [gardenFile, ...logFiles] = files.filter((f) => !isDom(f) && !isBeds(f));
let failed = false;
const check = (file, id) => {
  const ok = ajv.validate(id, load(file));
  if (ok) { console.log(`OK  ${file}`); return; }
  failed = true;
  console.log(`CHYBA ${file}`);
  for (const e of ajv.errors.slice(0, 20)) console.log(`  ${e.instancePath || "/"} ${e.message}`);
};
const missing = [];
for (const f of domFiles) {
  check(f, "https://letomil.github.io/imapa-pozemku/schema/dom.schema.json");
  const { quantities, readings, bills = [] } = load(f), ids = new Set(quantities.map((q) => q.id));
  for (const r of readings) if (!ids.has(r.quantityId)) missing.push(`reading ${r.id} → quantityId`);
  for (const b of bills) { if (!ids.has(b.quantityId)) missing.push(`bill ${b.id} → quantityId`); if (b.from > b.to) missing.push(`bill ${b.id}: koniec pred začiatkom`); }
}
for (const f of bedFiles) {
  check(f, "https://letomil.github.io/imapa-pozemku/schema/zahradky.schema.json");
  const { beds, crops, plantings, events } = load(f), all = [...beds, ...crops, ...plantings, ...events], [b, c, p] = [beds, crops, plantings].map((l) => new Map(l.map((r) => [r.id, r])));
  if (new Set(all.map((r) => r.id)).size !== all.length) missing.push("záhradky: opakované id");
  for (const r of plantings) { if (!b.has(r.bedId)) missing.push(`planting ${r.id} → bedId`); if (!c.has(r.cropId)) missing.push(`planting ${r.id} → cropId`); }
  for (const e of events) {
    if (!b.has(e.bedId)) missing.push(`event ${e.id} → bedId`);
    for (const id of e.plantIds || []) if (p.get(id)?.bedId !== e.bedId) missing.push(`event ${e.id} → plantIds ${id}`);
  }
  if (gardenFile) {
    const areas = new Set(load(gardenFile).features.filter((r) => r.type in BED_TYPES).map((r) => r.id));
    for (const r of beds) if (!areas.has(r.id)) missing.push(`bed ${r.id} → záhradka alebo fóliovník v garden.json`);
  }
}
if (gardenFile) {
  check(gardenFile, "https://letomil.github.io/imapa-pozemku/schema/garden.schema.json");
  for (const f of logFiles) check(f, "https://letomil.github.io/imapa-pozemku/schema/log.schema.json");

  // referenčná integrita: speciesId, refA/refB, subjects
  const g = load(gardenFile);
  const ids = new Set([...g.species, ...g.refPoints, ...g.features, ...g.plants].map((r) => r.id));
  for (const p of g.plants) if (p.speciesId && !ids.has(p.speciesId)) missing.push(`plant ${p.label} → speciesId`);
  for (const m of g.measurements) for (const k of ["refA", "refB"]) if (!ids.has(m[k])) missing.push(`measurement ${m.id} → ${k}`);
  for (const f of logFiles) for (const e of load(f).entries) for (const s of e.subjects) if (!ids.has(s.id)) missing.push(`log ${e.id} → ${s.id}`);
}
if (missing.length) { failed = true; console.log("Chýbajúce odkazy:", missing.slice(0, 20)); }
process.exit(failed || !files.length ? 1 : 0);
