import { BusinessRuleViolation } from "../../BizError.js";
import * as Option from "effect/Option";

/** A rule of the catalogue that a command broke. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BusinessRuleViolation =>
  new BusinessRuleViolation({
    code: `catalogue.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });
