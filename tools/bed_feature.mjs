// Záznam mapy pre záhradku z modelu domu (data/house_roofs.json, časť typu garden): plocha hliny vo vnútri múrika v S-JTSK.
// Zapíše data/zahon.json. Do živého garden.json ho treba pridať cez appku (store.add), nie prepísaním súboru.
// Použitie: node tools/bed_feature.mjs [--demo]; s --demo ho vloží aj do lokálneho data/garden.json na skúšanie.
import fs from "node:fs";
import crypto from "node:crypto";

const file = (f) => new URL(`../data/${f}`, import.meta.url), rd = (f) => JSON.parse(fs.readFileSync(file(f)));
const { originSJTSK: [ox, oy], rotationDeg } = rd("garden.json").site.house;
const a = (rotationDeg * Math.PI) / 180, toMap = ([x, y]) => [ox + x * Math.cos(a) - y * Math.sin(a), oy + x * Math.sin(a) + y * Math.cos(a)].map((v) => Math.round(v * 1000) / 1000);
const part = rd("house_roofs.json").around.find((p) => p.type === "garden");
const [x0, y0, x1, y1] = part.rect, t = part.thick, ring = [[x0 + t, y0 + t], [x1 - t, y0 + t], [x1 - t, y1 - t], [x0 + t, y1 - t]].map(toMap);
const now = new Date().toISOString(), old = fs.existsSync(file("zahon.json")) ? rd("zahon.json") : null;
const feature = { id: old?.id || crypto.randomUUID(), createdAt: now, createdBy: "nástroj", updatedAt: now, updatedBy: "nástroj",
  type: "zahon", name: "Záhradka", geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] }, source: "model_domu", accuracy_m: 0.3, validFrom: now.slice(0, 10) };
fs.writeFileSync(file("zahon.json"), JSON.stringify(feature, null, 1));
if (process.argv.includes("--demo")) {
  const g = rd("garden.json");
  g.features = [...g.features.filter((f) => f.id !== feature.id), feature];
  fs.writeFileSync(file("garden.json"), JSON.stringify(g, null, 1));
}
console.log(`data/zahon.json: ${feature.id}`);
