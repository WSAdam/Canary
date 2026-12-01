import type { CheckDto } from "../../dto/check-dto.ts";
import { CanaryError } from "../../dto/_shared.ts";

// isTrue/isFalse judge a JSON boolean on its own — no threshold involved.
export const BOOLEAN_OPS = new Set(["isTrue", "isFalse"]);
export const COMPARATOR_OPS = new Set(["lt", "gt", "lte", "gte", "eq", ...BOOLEAN_OPS]);

export class Comparator {
  static evaluate(dto: CheckDto, observed: number | boolean): boolean {
    const { comparatorOp: op, threshold } = dto;
    if (op === "isTrue") return observed === true;
    if (op === "isFalse") return observed === false;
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
