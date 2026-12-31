// Testy záhradiek: node --test tools/beds_calc.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { bedOwners, defaultFrame, toLocal, toMap, outline, makeGrid, cellAt, touches, mergeAreas, bedModel, aliveOn, itemsAt, sameKind, placeHistory, journal,
  growingDays, growth, ripeOn, toDay, toIso } from "../app/beds-calc.js";
import { CELL_SIZES } from "../app/beds-data.js";

const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const rect = (w, h, deg = 0, ox = 0, oy = 0) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, h], [0, h], [0, 0]].map(([x, y]) => [ox + x * c - y * s, oy + x * s + y * c])] };
};
let n = 0;
const meta = () => ({ id: `id${++n}`, createdAt: `2030-01-01T00:00:${String(n).padStart(2, "0")}Z`, createdBy: "T" });
const summer = { id: "A", name: "Plodina A", shape: "trs", life: "jednorocna", height_m: 1, spread_m: 0.5, days: 90 };
const autumn = { ...summer, id: "B", name: "Plodina B", life: "ozimna", days: 120 };
const lasting = { ...summer, id: "C", name: "Plodina C", life: "trvalka", days: 60 };
const plant = (x, y, extra = {}) => ({ ...meta(), bedId: "z", cropId: "A", x, y, w: 0.5, h: 0.5, plantedOn: "2030-05-10", ...extra });
const event = (date, type, plantIds, extra = {}) => ({ ...meta(), bedId: "z", date, type, plantIds, ...extra });
const model = (plantings, events = []) => bedModel({ crops: [summer, autumn, lasting], plantings, events }, "z");
const grown = (crop, plantedOn, date, events = []) => growth({ crop, plantedOn, events }, toDay(date));

test("osi idú po dlhšej strane a prevod tam a späť sedí", () => {
  const g = rect(4, 6, 30, 100, 200), f = defaultFrame(g), pts = outline(g, f)[0];
  near(f.rotationDeg, 120);
  near(Math.max(...pts.map((p) => p[0])), 6); near(Math.max(...pts.map((p) => p[1])), 4);
  near(Math.min(...pts.flat()), 0);
  const [x, y] = toLocal(f, toMap(f, [1.5, 2.5]));
  near(x, 1.5); near(y, 2.5);
});

test("mriežka vyplní celý obrys a vynechá políčka mimo neho", () => {
  const g = makeGrid([[[0, 0], [6.1, 0], [6.1, 4], [0, 4], [0, 0]]], 0.5);
  assert.deepEqual([g.nx, g.ny, g.cells.length], [12, 8, 96]);
  near(g.dx * g.nx, 6.1);
  const l = makeGrid([[[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2], [0, 0]]], 1);
  assert.equal(l.cells.length, 3);
  assert.equal(cellAt(l, 1.5, 1.5), undefined);
  assert.equal(cellAt(l, 1.5, 0.5).key, "1,0");
});

test("po zmene mriežky ostane rastlina na svojom mieste", () => {
  const ring = [[[0, 0], [4, 0], [4, 2], [0, 2], [0, 0]]], old = makeGrid(ring, 0.5), c = old.byKey.get("3,1"), p = { x: c.x, y: c.y, w: c.w, h: c.h };
  for (const size of [1, 0.75, 0.5, 0.4, 0.33, 0.25]) {
    const g = makeGrid(ring, size), mine = g.cells.filter((q) => touches(q, p));
    assert.ok(mine.length >= 1 && mine.includes(cellAt(g, p.x, p.y)), `mriežka ${size}`);
    assert.ok(mine.every((q) => Math.abs(q.x - p.x) < 0.76 && Math.abs(q.y - p.y) < 0.76));
  }
  assert.equal(makeGrid(ring, 0.25).cells.filter((q) => touches(q, p)).length, 4);
  assert.equal(makeGrid(ring, 0.5).cells.filter((q) => touches(q, p)).length, 1);
});

test("spojenie políčok do plôch zachová výmeru", () => {
  const g = makeGrid([[[0, 0], [6.1, 0], [6.1, 4], [0, 4], [0, 0]]], 0.5), sum = (l) => l.reduce((s, a) => s + a.w * a.h, 0);
  assert.equal(mergeAreas(g.cells).length, 1);
  near(sum(mergeAreas(g.cells)), 24.4, 0.05);
  const some = g.cells.filter((c) => c.i !== 5);
  assert.equal(mergeAreas(some).length, 2);
  near(sum(mergeAreas(some)), sum(some), 0.05);
});

test("výber políčka a všetkých rovnakých, aj podľa odrody", () => {
  const g = makeGrid([[[0, 0], [2, 0], [2, 1], [0, 1], [0, 0]]], 0.5);
  const m = model([plant(0.25, 0.25), plant(1.75, 0.75, { variety: "V1" }), plant(0.75, 0.25, { cropId: "B" })]), [a, b, c] = m.plants;
  assert.deepEqual(itemsAt(g.byKey.get("0,0"), m.plants), [a.id]);
  assert.deepEqual(itemsAt(g.byKey.get("2,1"), m.plants), ["cell:2,1"]);
  assert.deepEqual(sameKind(m.plants, "A"), [a.id, b.id]);
  assert.deepEqual(sameKind(m.plants, "A", "V1"), [b.id]);
  assert.deepEqual(sameKind(m.plants, "A", ""), [a.id]);
  const big = makeGrid([[[0, 0], [2, 0], [2, 1], [0, 1], [0, 0]]], 1);
  assert.deepEqual(itemsAt(big.byKey.get("0,0"), m.plants), [a.id, c.id]);
});

test("spoločný zber ukončí všetky, zrušený zápis ich vráti", () => {
  const ps = [plant(0.25, 0.25), plant(1.25, 0.25)], e = event("2030-08-20", "zber", ps.map((p) => p.id), { ends: true });
  const m = model(ps, [e]);
  for (const p of m.plants) assert.deepEqual(["2030-05-09", "2030-05-10", "2030-08-19", "2030-08-20"].map((d) => aliveOn(p, d)), [false, true, true, false]);
  assert.ok(model(ps, [{ ...e, voided: true }]).plants.every((p) => aliveOn(p, "2030-12-01")));
  assert.ok(model(ps, [{ ...e, ends: undefined }]).plants.every((p) => aliveOn(p, "2030-12-01")), "priebežný zber");
});

test("dva zápisy o konci: platí skorší, koniec pred výsadbou sa neráta", () => {
  const p = plant(0.25, 0.25), m = model([p], [event("2030-09-01", "zber", [p.id], { ends: true }), event("2030-08-01", "koniec", [p.id], { ends: true, reason: "vyhynula" }), event("2030-03-01", "zber", [p.id], { ends: true })]);
  assert.equal(m.plants[0].end.date, "2030-08-01");
});

test("história miesta a denník", () => {
  const at = { createdAt: "2030-05-10T08:00:00Z" }, old = [plant(0.25, 0.25, at), plant(0.75, 0.25, at)], next = plant(0.25, 0.25, { cropId: "B", plantedOn: "2030-08-20" });
  const m = model([...old, next], [event("2030-08-20", "zber", old.map((p) => p.id), { ends: true }), event("2030-11-01", "rylovanie", undefined, { areas: [{ x: 1, y: 1, w: 2, h: 2 }] })]);
  const h = placeHistory(m, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.deepEqual(h.plants.map((p) => p.cropId), ["B", "A"]);
  assert.deepEqual(h.events.map((e) => e.type), ["rylovanie", "zber"]);
  assert.deepEqual(journal(m).map((r) => (r.kind === "event" ? r.event.type : r.plants.length)), ["rylovanie", "zber", 1, 2]);
});

test("rast: malá po výsadbe, plná v lete, uschnutá po mraze", () => {
  const s = ["2030-05-10", "2030-06-10", "2030-07-10", "2030-08-10"].map((d) => grown(summer, "2030-05-10", d).h);
  assert.ok(s[0] < 0.1 && s[0] < s[1] && s[1] < s[2] && s[2] <= s[3] && s[3] > 0.95, s.join());
  assert.equal(grown(summer, "2030-05-10", "2030-06-01").fruit, 0);
  assert.ok(grown(summer, "2030-05-10", "2030-08-12").ripe > 0.9);
  assert.equal(grown(summer, "2030-05-10", "2030-12-01").dry, 1);
  assert.equal(ripeOn({ crop: summer, plantedOn: "2030-05-10" }).slice(0, 7), "2030-08");
});

test("ozimná prezimuje malá a dozrie v lete", () => {
  const h = (d) => grown(autumn, "2030-10-15", d);
  assert.ok(h("2031-02-01").k < 0.2 && h("2031-02-01").dry === 0);
  assert.ok(h("2031-06-01").k > 0.6);
  assert.equal(ripeOn({ crop: autumn, plantedOn: "2030-10-15" }).slice(0, 7), "2031-07");
  assert.equal(h("2031-12-01").dry, 1);
});

test("trvalka každý rok zatiahne a na jar rastie znova", () => {
  const k = (d) => grown(lasting, "2030-05-01", d).k;
  assert.ok(k("2030-12-20") < 0.1 && k("2031-01-05") < 0.1);
  assert.ok(k("2031-06-20") > 0.75 && k("2032-06-20") > 0.95);
  assert.equal(ripeOn({ crop: lasting, plantedOn: "2030-05-01" }), null);
});

test("odmeraná výška opraví odhad a ďalej rastie primerane", () => {
  const e = [{ type: "vyska", date: "2030-06-15", height_m: 0.7 }], h = (d) => grown(summer, "2030-05-10", d, e).h, plain = (d) => grown(summer, "2030-05-10", d).h;
  near(h("2030-06-15"), 0.7);
  assert.ok(h("2030-06-01") > plain("2030-06-01") && h("2030-06-01") < 0.7);
  near(h("2030-08-05") - 0.7, plain("2030-08-05") - plain("2030-06-15"));
  const two = [...e, { type: "vyska", date: "2030-07-15", height_m: 0.8 }];
  near(grown(summer, "2030-05-10", "2030-06-30", two).h, 0.75);
});

test("rastové dni cez nový rok a priestupný rok", () => {
  near(growingDays(toDay("2031-12-20"), toDay("2032-01-10")), 0, 0.5);
  near(growingDays(toDay("2030-06-01"), toDay("2030-07-01")), 30, 0.5);
  near(growingDays(toDay("2032-01-01"), toDay("2033-01-01")), growingDays(toDay("2030-01-01"), toDay("2031-01-01")), 1);
  for (let t = toDay("2031-12-25"); t < toDay("2032-01-05"); t++) assert.ok(growingDays(toDay("2030-01-01"), t + 0.5) >= growingDays(toDay("2030-01-01"), t));
  assert.equal(toIso(toDay("2032-02-29")), "2032-02-29");
});

test("skrátenie záhradky nechá osi, políčka aj staršie zápisy", () => {
  const long = rect(10, 5, 30, 100, 200), short = rect(8.8, 5, 30, 100, 200), f = defaultFrame(long), after = defaultFrame(short);
  near(after.rotationDeg, f.rotationDeg); near(after.origin.x, f.origin.x); near(after.origin.y, f.origin.y);
  for (const size of CELL_SIZES) {
    const old = makeGrid(outline(long, f), size), now = makeGrid(outline(short, f), size);
    near(now.x0, old.x0); near(now.x1, 8.8); near(now.y1, old.y1);
    assert.ok(Math.abs(now.dx - size) < size * 0.2, `políčko ${size}`);
    // rastlina zo starej mriežky má v novej svoje políčko, ak nerástla v odrezanej časti
    for (const c of old.cells.filter((q) => q.x < 8.8)) assert.ok(cellAt(now, c.x, c.y) && touches(cellAt(now, c.x, c.y), c));
  }
  // zápis na odrezanom konci ostane v denníku, len sa naň už nedá ťuknúť
  const old = makeGrid(outline(long, f), 0.5), end = old.cells.at(-1), p = plant(end.x, end.y), m = model([p], [event("2030-06-01", "hnojenie", [p.id])]);
  assert.equal(journal(m).length, 2);
  assert.equal(cellAt(makeGrid(outline(short, f), 0.5), p.x, p.y), undefined);
});

test("časti modelu patria plánu svojho druhu, v starom aj novom modeli", () => {
  const quad = (x0, x1) => [[[x0, 0], [x1, 0], [x1, 4]], [[x0, 0], [x1, 4], [x0, 4]]];
  const garden = { id: "z", part: "zahradka", mid: [3.5, 2.1] }, house = { id: "f", part: "foliovnik", mid: [8, 2.1] };
  const rows = { category: "zahradka", soil: null, tris: [] }, foil = { category: "foliovnik", soil: null, tris: [] };
  const whole = { category: "zahradka", soil: 5, tris: quad(0, 9) }, old = [whole, rows, foil];
  const front = { category: "zahradka", soil: 5, tris: quad(0, 7) }, back = { category: "foliovnik", soil: 6, tris: quad(7, 9) }, fresh = [front, back, rows, foil];
  for (const beds of [[garden, house], [house, garden]]) {
    const a = bedOwners(beds, old), b = bedOwners(beds, fresh);
    assert.deepEqual(old.map((p) => a.owner.get(p)), ["z", "z", "f"]);
    assert.deepEqual([a.soil.get("z"), a.soil.get("f")], [5, 5]);
    assert.deepEqual(fresh.map((p) => b.owner.get(p)), ["z", "f", "z", "f"]);
    assert.deepEqual([b.soil.get("z"), b.soil.get("f")], [5, 6]);
  }
  // bez záznamu fóliovníka patrí jeho hlina k záhradke a fólia nikomu
  assert.deepEqual(fresh.map((p) => bedOwners([garden], fresh).owner.get(p)), ["z", "z", "z", undefined]);
  // samotný fóliovník si hlinu záhradky neprivlastní, plán mimo modelu nemá nič
  assert.deepEqual(old.map((p) => bedOwners([house], old).owner.get(p)), [undefined, undefined, "f"]);
  assert.equal(bedOwners([{ ...house, mid: [50, 50] }], fresh).soil.size, 0);
});
