import type { CheckDto } from "../../dto/check-dto.ts";
import type { ObservedValue } from "../../dto/run-result-dto.ts";
import { CanaryError } from "../../dto/_shared.ts";

// isTrue/isFalse judge a JSON boolean on its own — no threshold involved.
export const BOOLEAN_OPS = new Set(["isTrue", "isFalse"]);
// textEquals/textContains judge a string against expectedText (case-sensitive).
export const TEXT_OPS = new Set(["textEquals", "textContains"]);
export const COMPARATOR_OPS = new Set(["lt", "gt", "lte", "gte", "eq", ...BOOLEAN_OPS, ...TEXT_OPS]);

/** The JSON type an op compares — what the extractor must find at the path. */
export function valueTypeFor(op: string): "number" | "boolean" | "string" {
  return BOOLEAN_OPS.has(op) ? "boolean" : TEXT_OPS.has(op) ? "string" : "number";
}

export class Comparator {
  static evaluate(dto: CheckDto, observed: ObservedValue): boolean {
    const { comparatorOp: op, threshold, expectedText = "" } = dto;
    if (op === "isTrue") return observed === true;
    if (op === "isFalse") return observed === false;
    if (op === "textEquals") return observed === expectedText;
    if (op === "textContains") return typeof observed === "string" && observed.includes(expectedText);
    if (typeof observed !== "number") {
      throw new CanaryError("extraction-failed", `comparatorOp "${op}" compares numbers, got a ${typeof observed}`, 422);
    }
    switch (op) {
      case "lt": return observed < threshold;
      case "gt": return observed > threshold;
      case "lte": return observed <= threshold;
      case "gte": return observed >= threshold;
      case "eq": return observed === threshold;
      default:
        throw new CanaryError("extraction-failed", `Unknown comparatorOp: "${op}" — expected ${[...COMPARATOR_OPS].join(", ")}`, 422);
    }
  }
}
