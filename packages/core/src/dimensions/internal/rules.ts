/** What the module's rules share: how one is refused, and the days that something may be used on. */

import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";

/** A `dimensions.*` violation. */
export const violation = (
  code: string,
  reason: string,
  details: Record<string, string> = {},
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `dimensions.${code}`,
    reason,
    details: Option.some(details),
  });

/** The days that something may be used on, the last included. */
export interface Validity {
  readonly validFrom: Option.Option<CalendarDate.CalendarDate>;
  readonly validTo: Option.Option<CalendarDate.CalendarDate>;
}

/** Whether a day is one of them. */
export const isValidOn = (
  { validFrom, validTo }: Validity,
  on: CalendarDate.CalendarDate,
): boolean =>
  Option.match(validFrom, { onNone: () => true, onSome: (from) => from <= on }) &&
  Option.match(validTo, { onNone: () => true, onSome: (to) => on <= to });

/** Refuses a last day before the first. */
export const checkValidity = ({
  validFrom,
  validTo,
}: Validity): Result.Result<void, BizError.BusinessRuleViolation> =>
  Option.match(Option.all({ from: validFrom, to: validTo }), {
    onNone: () => Result.void,
    onSome: ({ from, to }) =>
      to < from
        ? Result.fail(
            violation("dates-reversed", `The last day, ${to}, is before the first, ${from}`),
          )
        : Result.void,
  });
