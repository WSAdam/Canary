import type { ConfigureCheckDto } from "../../dto/configure-check-dto.ts";
import type { CheckDto } from "../../dto/check-dto.ts";
import { Check } from "../../impure/check/check.ts";
import { Monitor } from "../../impure/monitor/monitor.ts";
import { Schedule } from "../../pure/schedule/schedule.ts";
import { CanaryError, requireString } from "../../dto/_shared.ts";
import { log } from "../../impure/_log.ts";
// Checked at configure time so a typo (e.g. "greater") is rejected with a 400
// here instead of silently 200'ing and then failing+alerting on every cron run.
import { COMPARATOR_OPS, valueTypeFor } from "../../pure/comparator/comparator.ts";

// A logs link is displayed in alerts and appended to SMS bodies; bound its
// length so a pathological value can't (a) split one SMS into dozens of billed
// segments per run, nor (b) push the stored CheckDto past Deno KV's ~64KiB
// per-value limit (which would throw an opaque 500 instead of a clean 400).
// 2048 comfortably fits any real dashboard/log URL.
const MAX_LOGS_URL_LEN = 2048;

/** Validate an optional logsUrl: must be a string and, when non-empty, a real
 *  http(s) URL (it becomes a clickable link in alerts). Returns the URL in its
 *  NORMALIZED form (`parsed.href` — percent-encodes any stray CR/LF/TAB the URL
 *  parser tolerates, so the stored value is guaranteed a clean single-line
 *  URL), or undefined when omitted/blank. Rejects other schemes so a
 *  `javascript:`/`data:` link can't ride into an alert, and over-long input. */
export function normalizeLogsUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new CanaryError("validation-error", "logsUrl must be a string", 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_LOGS_URL_LEN) {
    throw new CanaryError("validation-error", `logsUrl must be at most ${MAX_LOGS_URL_LEN} characters`, 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CanaryError("validation-error", `logsUrl "${value}" is not a valid URL`, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CanaryError("validation-error", "logsUrl must be an http(s) URL", 400);
  }
  // Store the parser's canonical form, not the raw input, so control characters
  // the URL constructor silently strips can't survive into the persisted value.
  return parsed.href;
}

/** Assert a value is a plain object whose every value is a string (the shape of
 *  both `headers` and `captures`), throwing a uniform 400 otherwise. */
function assertStringRecord(value: unknown, field: string): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CanaryError("validation-error", `${field} must be an object of string values`, 400);
  }
  for (const v of Object.values(value as Record<string, unknown>)) {
    if (typeof v !== "string") {
      throw new CanaryError("validation-error", `${field} must be an object of string values`, 400);
    }
  }
}

export async function configureCheck(input: ConfigureCheckDto): Promise<CheckDto> {
  log.debug("🚀 check.configure", input.monitorId);
  // Reject orphan checks: a check for a non-existent monitor would still be
  // executed by the cron tick and alert on a monitor the UI doesn't list.
  await new Monitor().get(input.monitorId); // throws not-found
  // Validate required string fields up front so a missing/non-string cron,
  // url, expression, or comparatorOp surfaces as a clean 400 rather than a raw
  // TypeError (cron.trim()) or a run-time failure (bad comparatorOp).
  requireString(input.cron, "cron");
  requireString(input.url, "url");
  requireString(input.method, "method");
  if (input.reportOnly !== undefined && typeof input.reportOnly !== "boolean") {
    throw new CanaryError("validation-error", "reportOnly must be a boolean", 400);
  }
  const reportOnly = input.reportOnly === true;
  // Only numeric comparators use threshold; only text comparators use expectedText.
  const valueType = valueTypeFor(input.comparatorOp);
  if (!reportOnly) {
    requireString(input.expression, "expression");
    requireString(input.comparatorOp, "comparatorOp");
    if (!COMPARATOR_OPS.has(input.comparatorOp)) {
      throw new CanaryError(
        "validation-error",
        `Unknown comparatorOp "${input.comparatorOp}" — expected ${[...COMPARATOR_OPS].join(", ")}`,
        400,
      );
    }
    if (valueType === "number" && (typeof input.threshold !== "number" || Number.isNaN(input.threshold))) {
      throw new CanaryError("validation-error", "threshold is required and must be a number", 400);
    }
    if (valueType === "string") requireString(input.expectedText, "expectedText");
  }
  // Validate the structured fields too. Without this a direct caller can store
  // headers as a string/array, body as a number, or captures as a non-object;
  // they pass configure (200) but make every run error at fetch/resolve time —
  // a check stuck permanently failing with no validation feedback. Reject the
  // bad shape as a 400 at the boundary instead.
  assertStringRecord(input.headers, "headers");
  if (input.captures !== undefined) assertStringRecord(input.captures, "captures");
  if (input.body !== undefined && typeof input.body !== "string") {
    throw new CanaryError("validation-error", "body must be a string", 400);
  }
  if (input.notifyOnSuccess !== undefined && typeof input.notifyOnSuccess !== "boolean") {
    throw new CanaryError("validation-error", "notifyOnSuccess must be a boolean", 400);
  }
  // logsUrl is optional; when present it must be a real http(s) URL (it's shown
  // as a clickable link in alert emails). An empty string normalizes to "unset".
  const logsUrl = normalizeLogsUrl(input.logsUrl);
  Schedule.validate(input);           // throws invalid-cron if cron is malformed
  // Normalize into the stored dto: booleans are always booleans, logsUrl is
  // trimmed/absent. Report mode has no comparator, so the comparator fields are
  // stored as inert placeholders (never evaluated) and — the mode's whole point
  // — the run always sends, so notifyOnSuccess is forced on.
  // A boolean/text comparator has no threshold, so it is stored as an inert 0
  // too, and only a text comparator keeps expectedText.
  const check = Check.build({
    ...input,
    ...(valueType === "number" ? {} : { threshold: 0 }),
    expectedText: valueType === "string" && !reportOnly ? input.expectedText : undefined,
    ...(reportOnly ? { expression: input.expression ?? "", comparatorOp: "gte", threshold: 0 } : {}),
    reportOnly,
    notifyOnSuccess: reportOnly || input.notifyOnSuccess === true,
    logsUrl,
  });
  const checkDto = check.toDto();
  const result = await check.upsert(checkDto);
  log.debug("✅ check.configure", result.monitorId, result.cron);
  return result;
}
