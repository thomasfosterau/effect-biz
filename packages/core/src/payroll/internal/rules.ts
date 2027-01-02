/** What every rule of the module is refused with. */

import * as Option from "effect/Option";
import * as BizError from "../../BizError.js";

/** A `payroll.*` violation. */
export const violation = (
  code: string,
  reason: string,
  details: Record<string, string> = {},
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `payroll.${code}`,
    reason,
    details: Option.some(details),
  });
