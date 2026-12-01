import { assertEquals } from "jsr:@std/assert";
import { redactHeaders, redactSecrets, resolveCheckSecrets } from "./runner-execute.ts";
import type { CheckDto } from "../../dto/check-dto.ts";

const baseCheck: CheckDto = {
  monitorId: "test",
  url: "https://example.com/health",
  method: "GET",
  headers: {},
  expression: "value",
  comparatorOp: "gt",
  threshold: 10,
  cron: "0 * * * *",
  notifyOnRecover: false,
};

Deno.test("redactSecrets - replaces every occurrence of each secret value", () => {
  const out = redactSecrets("Failed to reach https://x?key=abc123 (abc123)", ["abc123"]);
  assertEquals(out, "Failed to reach https://x?key=*** (***)");
});

Deno.test("redactSecrets - no-op when no secret values", () => {
  assertEquals(redactSecrets("HTTP 500 from https://x", []), "HTTP 500 from https://x");
});

Deno.test("redactHeaders - masks sensitive header values, leaves others", () => {
  const out = redactHeaders({
    Authorization: "Bearer secrettoken",
    "X-Api-Key": "abc123",
    "Content-Type": "application/json",
  });
  assertEquals(out, {
    Authorization: "***",
    "X-Api-Key": "***",
    "Content-Type": "application/json",
  });
});

Deno.test("resolveCheckSecrets - returns check unchanged and touches no KV when no {{tokens}}", async () => {
  const { check, secretValues } = await resolveCheckSecrets(baseCheck);
  assertEquals(check, baseCheck);
  assertEquals(secretValues, []);
});

// --- boolean comparator, end to end ------------------------------------------

import { executeRunner } from "./runner-execute.ts";
import { configureCheck } from "../check-configure/check-configure.ts";
import { createMonitor } from "../monitor-create/monitor-create.ts";

// 2026-12-01: a GET answering a JSON boolean had no way to be checked — the
// whole run path assumed a number, so observed was always numeric.
Deno.test("executeRunner - an isTrue check fails on a false response and records observed=false", async () => {
  const { monitorId } = await createMonitor({ name: "bool-" + crypto.randomUUID().slice(0, 8), description: "t" });
  await configureCheck({
    monitorId, url: "https://example.com/health", method: "GET", headers: {},
    expression: "healthy", comparatorOp: "isTrue", threshold: 0, cron: "0 9 * * *", notifyOnRecover: false,
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(new Response('{"healthy":false}'));
  try {
    const run = await executeRunner({ monitorId }, { suppressAlert: true });
    assertEquals(run.passed, false);
    assertEquals(run.observed, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});
