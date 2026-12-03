// Overí garden.json a súbory denníka voči schéme.
// Použitie: node validate.mjs <garden.json> [log/RRRR.json ...]
import fs from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const schemaDir = new URL("../schema/", import.meta.url);
const load = (u) => JSON.parse(fs.readFileSync(u));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
ajv.addSchema(load(new URL("garden.schema.json", schemaDir)));
ajv.addSchema(load(new URL("log.schema.json", schemaDir)));

const [, , gardenFile, ...logFiles] = process.argv;
let failed = false;
const check = (file, id) => {
  const ok = ajv.validate(id, load(file));
  if (ok) { console.log(`OK  ${file}`); return; }
  failed = true;
  console.log(`CHYBA ${file}`);
  for (const e of ajv.errors.slice(0, 20)) console.log(`  ${e.instancePath || "/"} ${e.message}`);
};
check(gardenFile, "https://letomil.github.io/imapa-pozemku/schema/garden.schema.json");
for (const f of logFiles) check(f, "https://letomil.github.io/imapa-pozemku/schema/log.schema.json");

// referenčná integrita: speciesId, refA/refB, subjects
const g = load(gardenFile);
const ids = new Set([...g.species, ...g.refPoints, ...g.features, ...g.plants].map((r) => r.id));
const missing = [];
for (const p of g.plants) if (p.speciesId && !ids.has(p.speciesId)) missing.push(`plant ${p.label} → speciesId`);
for (const m of g.measurements) for (const k of ["refA", "refB"]) if (!ids.has(m[k])) missing.push(`measurement ${m.id} → ${k}`);
for (const f of logFiles) for (const e of load(f).entries) for (const s of e.subjects) if (!ids.has(s.id)) missing.push(`log ${e.id} → ${s.id}`);
if (missing.length) { failed = true; console.log("Chýbajúce odkazy:", missing.slice(0, 20)); }
process.exit(failed ? 1 : 0);
