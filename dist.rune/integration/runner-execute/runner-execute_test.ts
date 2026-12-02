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
import { Secret } from "../../impure/secret/secret.ts";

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

// 2026-12-02: a text check can read a whole HTML page through $. The comparison
// must see the full body, but the stored/alerted observed value must be capped
// (an SMS carries it) and must not leak a resolved {{SECRET}} the page echoes.
Deno.test("executeRunner - a textContains check judges the full body but stores a capped, redacted observed", async () => {
  const { monitorId } = await createMonitor({ name: "text-" + crypto.randomUUID().slice(0, 8), description: "t" });
  await new Secret().upsert({ secretKey: "TEXT_TOKEN", secretValue: "s3cr3t-value" });
  await configureCheck({
    monitorId, url: "https://example.com/health?t={{TEXT_TOKEN}}", method: "GET", headers: {},
    expression: "$", comparatorOp: "textContains", expectedText: "ALL OK", threshold: 0,
    cron: "0 9 * * *", notifyOnRecover: false,
  });
  const page = "<html>token s3cr3t-value " + "x".repeat(5000) + " ALL OK</html>";
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(new Response(page));
  try {
    const run = await executeRunner({ monitorId }, { suppressAlert: true });
    assertEquals(run.passed, true);
    assertEquals(typeof run.observed, "string");
    assertEquals((run.observed as string).length < 300, true);
    assertEquals((run.observed as string).includes("s3cr3t-value"), false);
  } finally {
    globalThis.fetch = realFetch;
  }
});
