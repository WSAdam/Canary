import { assertEquals, assertThrows } from "jsr:@std/assert";
import { Comparator } from "./comparator.ts";
import type { CheckDto } from "../../dto/check-dto.ts";

const base: CheckDto = {
  monitorId: "test",
  url: "https://example.com",
  method: "GET",
  headers: {},
  expression: "value",
  comparatorOp: "gt",
  threshold: 10,
  cron: "0 * * * *",
  notifyOnRecover: false,
};

Deno.test("Comparator.evaluate - gt pass", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "gt", threshold: 10 }, 11), true);
});

Deno.test("Comparator.evaluate - gt fail", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "gt", threshold: 10 }, 9), false);
});

Deno.test("Comparator.evaluate - lt pass", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "lt", threshold: 10 }, 5), true);
});

Deno.test("Comparator.evaluate - lte pass on equal", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "lte", threshold: 10 }, 10), true);
});

Deno.test("Comparator.evaluate - gte pass on equal", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "gte", threshold: 10 }, 10), true);
});

Deno.test("Comparator.evaluate - eq pass", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "eq", threshold: 42 }, 42), true);
});

Deno.test("Comparator.evaluate - eq fail", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "eq", threshold: 42 }, 43), false);
});

Deno.test("Comparator.evaluate - throws on unknown op", () => {
  assertThrows(
    () => Comparator.evaluate({ ...base, comparatorOp: "invalid" }, 10),
    Error,
    "Unknown comparatorOp",
  );
});

// 2026-12-01: an endpoint that answers a plain true/false had no comparator —
// every op compared numbers, so a boolean health flag couldn't be checked.
Deno.test("Comparator.evaluate - isTrue passes on true, fails on false", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "isTrue" }, true), true);
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "isTrue" }, false), false);
});

Deno.test("Comparator.evaluate - isFalse passes on false, fails on true", () => {
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "isFalse" }, false), true);
  assertEquals(Comparator.evaluate({ ...base, comparatorOp: "isFalse" }, true), false);
});

Deno.test("Comparator.evaluate - a numeric op on a boolean value throws instead of coercing", () => {
  assertThrows(() => Comparator.evaluate({ ...base, comparatorOp: "gt", threshold: 0 }, true), Error, "compares numbers");
});

// 2026-12-02: an endpoint answering a status string ("ok", "degraded") had no
// comparator — the ops only judged numbers and booleans.
Deno.test("Comparator.evaluate - textEquals matches the whole string, case-sensitively", () => {
  const check = { ...base, comparatorOp: "textEquals", expectedText: "ok" };
  assertEquals(Comparator.evaluate(check, "ok"), true);
  assertEquals(Comparator.evaluate(check, "OK"), false);
  assertEquals(Comparator.evaluate(check, "ok!"), false);
});

Deno.test("Comparator.evaluate - textContains matches a substring, case-sensitively", () => {
  const check = { ...base, comparatorOp: "textContains", expectedText: "healthy" };
  assertEquals(Comparator.evaluate(check, "all systems healthy"), true);
  assertEquals(Comparator.evaluate(check, "all systems Healthy"), false);
});
