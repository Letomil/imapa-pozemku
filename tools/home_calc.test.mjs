// Testy výpočtov spotreby: node --test tools/
import test from "node:test";
import assert from "node:assert/strict";
import { parseNum, readingsOf, consumption, conflict, doseRate } from "../app/home-calc.js";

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
