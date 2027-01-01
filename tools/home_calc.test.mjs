// Testy výpočtov spotreby: node --test tools/
import test from "node:test";
import assert from "node:assert/strict";
import { parseNum, readingsOf, consumption, conflict, doseRate, billsOf, overlap, usedBetween, periods, unitPrice, months, compareYears, billReading } from "../app/home-calc.js";

let n = 0;
const r = (date, value, extra = {}) => ({ id: `r${++n}`, quantityId: "q", createdAt: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, date, value, ...extra });

test("číslo s čiarkou a medzerami", () => {
  assert.equal(parseNum("12 345,6"), 12345.6);
  assert.equal(parseNum("12\u00a0345"), 12345);
  assert.equal(parseNum("0"), 0);
  for (const bad of ["", " ", "abc", "-5", "1,2,3", "1.234,5"]) assert.ok(Number.isNaN(parseNum(bad)), bad);
});

test("odpočty sa zoradia podľa dátumu, zrušené a cudzie vypadnú", () => {
  const list = [r("2026-03-01", 30), r("2026-01-01", 10), r("2026-02-01", 99, { voided: true }), r("2026-02-01", 5, { quantityId: "x" })];
  assert.deepEqual(readingsOf(list, "q").map((x) => x.value), [10, 30]);
});

test("spotreba je rozdiel stavov, aj cez zmenu času", () => {
  const c = consumption([r("2026-03-01", 100), r("2026-03-31", 160.5)]);
  assert.equal(c[0].used, undefined);
  assert.equal(c[1].used, 60.5);
  assert.equal(c[1].days, 30);
  assert.equal(c[1].perDay, 60.5 / 30);
});

test("výmena merača nepokazí spotrebu", () => {
  const c = consumption([r("2026-01-01", 900), r("2026-02-01", 950, { newStart: 2 }), r("2026-03-01", 42)]);
  assert.deepEqual(c.map((x) => x.used), [undefined, 50, 40]);
});

test("dva odpočty v jeden deň nedelia nulou", () => {
  assert.equal(consumption([r("2026-01-01", 1), r("2026-01-01", 3)])[1].perDay, undefined);
});

test("nesúlad so susednými odpočtami", () => {
  const a = r("2026-01-01", 100), b = r("2026-03-01", 200);
  assert.equal(conflict([a, b], r("2026-02-01", 150)), null);
  assert.equal(conflict([a, b], r("2026-02-01", 90)).prev, a);
  assert.equal(conflict([a, b], r("2026-02-01", 250)).next, b);
  assert.equal(conflict([a, b], r("2026-02-01", 250, { newStart: 0 })), null);
  assert.equal(conflict([a, b], { ...b, value: 120 }), null);
});

test("priemer dávok nepočíta poslednú", () => {
  assert.equal(doseRate([r("2026-01-01", 25)]), undefined);
  assert.equal(doseRate([r("2026-01-01", 25), r("2026-02-20", 50)]), 0.5);
});

// Faktúry, roky a mesiace. Všetky čísla sú vymyslené.
const bill = (from, to, amount, extra = {}) => ({ id: `b${++n}`, quantityId: "q", createdAt: "2026-01-01T00:00:00Z", from, to, amount, ...extra });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test("faktúry: triedenie, zrušené vypadnú, prekrytie o jediný deň", () => {
  const a = bill("2024-01-01", "2024-12-31", 100), b = bill("2025-01-01", "2025-12-31", 110);
  assert.deepEqual(billsOf([b, bill("2023-01-01", "2023-12-31", 1, { voided: true }), a], "q"), [a, b]);
  assert.equal(overlap([a, b], bill("2026-01-01", "2026-12-31", 1)), undefined);
  assert.equal(overlap([a, b], bill("2025-12-31", "2026-12-31", 1)), b);
  assert.equal(overlap([a, b], { ...b, to: "2026-01-10" }), undefined);
});

test("spotreba za obdobie faktúry, aj cez výmenu merača a od začiatku odberu", () => {
  const list = [r("2024-01-01", 5), r("2024-12-31", 905), r("2025-06-30", 1405, { newStart: 10 }), r("2025-12-31", 510)];
  assert.equal(usedBetween(list, "2024-01-01", "2024-12-31"), 900);
  assert.equal(usedBetween(list, "2025-01-01", "2025-12-31"), 1000);
  assert.equal(usedBetween(list, "2025-07-01", "2025-12-31"), 500);
  assert.equal(usedBetween(list, "2025-03-01", "2025-12-31"), undefined, "cez dlhú medzeru sa nehádam");
});

test("roky: stred obdobia, neúplné obdobie a bežiaci odhad", () => {
  const bills = [bill("2023-08-01", "2023-11-08", 50, { used: 20 }), bill("2023-11-09", "2024-11-07", 400), bill("2024-11-08", "2025-11-07", 600, { note: "Pozn" })];
  const list = [r("2023-11-08", 0), r("2024-11-07", 1000), r("2025-11-07", 2200), r("2026-01-01", 2500)];
  const p = periods(bills, list);
  assert.deepEqual(p.map((x) => x.year), ["2023", "2024", "2025", "2026"]);
  assert.deepEqual(p.map((x) => x.full), [false, true, true, false]);
  assert.deepEqual(p.map((x) => x.used), [20, 1000, 1200, 300]);
  assert.equal(p[2].note, "Pozn");
  assert.ok(p[3].running);
  assert.equal(p[3].from, "2025-11-08");
  near(p[3].amount, 150);
  near(unitPrice(p), 0.5);
  assert.equal(periods(bills, list.slice(0, 3)).length, 3, "bez novšieho odpočtu nie je bežiace obdobie");
  assert.deepEqual(periods([], list), []);
});

test("mesiace: odpočty vždy prvého", () => {
  const m = months([r("2027-01-01", 1000), r("2027-02-01", 1310), r("2027-03-01", 1590)]);
  assert.deepEqual(Object.keys(m), ["2027-01", "2027-02"]);
  near(m["2027-01"].used, 310);
  assert.equal(m["2027-01"].known, 30);
  assert.equal(m["2027-01"].estimate, false);
  near(m["2027-02"].used, 280);
});

test("mesiace: ročné odpočty sa nerozpočítajú, jeden odpočet nestačí", () => {
  assert.deepEqual(months([r("2025-01-01", 0), r("2026-01-01", 3650)]), {});
  assert.deepEqual(months([r("2025-01-01", 0)]), {});
  assert.deepEqual(months([]), {});
});

test("mesiace: vynechaný odpočet dá dvom mesiacom spoločný odhad", () => {
  const m = months([r("2027-01-01", 0), r("2027-02-01", 310), r("2027-04-01", 900), r("2027-05-01", 1200)]);
  assert.equal(m["2027-01"].group, undefined);
  assert.deepEqual(m["2027-02"].group, ["2027-02", "2027-03"]);
  assert.equal(m["2027-03"].group, m["2027-02"].group);
  assert.ok(m["2027-02"].estimate && m["2027-03"].estimate);
  near(m["2027-02"].used / 28, 10);
  assert.equal(m["2027-04"].group, undefined);
});

test("mesiace: výmena merača uprostred mesiaca", () => {
  const m = months([r("2027-01-31", 900), r("2027-02-14", 1040, { newStart: 3 }), r("2027-02-28", 143)]);
  near(m["2027-02"].used, 280);
  assert.equal(m["2027-02"].known, 28);
});

test("porovnanie rokov berie len spoločné mesiace", () => {
  const list = [r("2026-12-31", 0), ...[1, 2, 3].map((i) => r(`2027-0${i}-28`, i * 100)), r("2027-12-31", 1000), r("2028-01-31", 1080), r("2028-02-29", 1160)];
  const c = compareYears(months(list), 2028);
  assert.deepEqual(c.months, ["01", "02"]);
  near(c.now, 160);
  assert.equal(compareYears(months(list), 2027), null);
  const all = { "2027-02": { used: 5 }, "2027-03": { used: 6 }, "2028-02": { used: 7, estimate: true, group: ["2028-02", "2028-03"] } };
  assert.equal(compareYears(all, 2028), null, "spoločný priemer, z ktorého časť chýba, sa neporovnáva");
});

test("odpočet z faktúry: nový, už zapísaný, iný a nesúladný", () => {
  const a = r("2026-01-01", 100), b = r("2026-03-01", 200, { note: "Z faktúry" }), list = [a, b];
  assert.deepEqual(billReading(list, { to: "2026-04-01", value: 250 }), { add: { date: "2026-04-01", value: 250 } });
  assert.deepEqual(billReading(list, { to: "2026-03-01", value: 200 }), {});
  assert.equal(billReading(list, { to: "2026-03-01", value: 210 }).same, b);
  assert.equal(billReading(list, { to: "2026-04-01", value: 150 }).prev, b);
  assert.equal(billReading(list, { to: "2026-02-01", value: 250 }).next, b);
  // oprava faktúry opraví aj odpočet, ktorý s ňou vznikol, ručný nie
  assert.deepEqual(billReading(list, { to: "2026-03-02", value: 205 }, { to: "2026-03-01" }), { update: b, patch: { date: "2026-03-02", value: 205 } });
  assert.equal(billReading(list, { to: "2026-01-01", value: 90 }, { to: "2026-01-01" }).same, a);
  // výmena merača v deň faktúry: platí konečný stav starého
  const s = r("2026-03-01", 200, { newStart: 5 });
  assert.deepEqual(billReading([a, s], { to: "2026-03-01", value: 200 }), {});
  assert.deepEqual(billReading([a, s], { to: "2026-04-01", value: 40 }), { add: { date: "2026-04-01", value: 40 } });
});

test("úložisko doplní chýbajúci zoznam faktúr po načítaní aj po cudzej zmene", async () => {
  const mem = {};
  globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  const { Store } = await import("../app/store.js");
  let disk = { data: { readings: [] }, version: 1 };
  const source = { key: "t", user: "t", loadGarden: async () => structuredClone(disk), remoteVersion: async () => disk.version,
    saveGarden: async (d) => { disk = { data: structuredClone(d), version: disk.version + 1 }; return disk.version; } };
  const store = new Store(source, ["readings", "bills"]);
  await store.load();
  assert.deepEqual(store.garden.bills, []);
  disk = { data: { readings: [{ id: "x" }] }, version: 9 };
  store.batch(() => { store.add("bills", { amount: 1 }); store.add("readings", { value: 1 }); });
  while (store.state !== "ok") await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(disk.data.bills.length, 1);
  assert.equal(disk.data.readings.length, 2);
  assert.equal(disk.version, 10, "faktúra a odpočet idú jedným zápisom");
});
