/** How a rule of this module is refused. */

import * as Option from "effect/Option";
import * as BizError from "../../BizError.js";

/** A rule of the module that a command would break. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `manufacturing.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });
