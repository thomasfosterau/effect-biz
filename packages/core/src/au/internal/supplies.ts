/** What an activity statement is worked out from, on either basis. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import type * as EntityRef from "../../EntityRef.js";
import type * as Calculation from "../../tax/Calculation.js";
import type * as Conversion from "../../tax/Conversion.js";
import type * as TaxCode from "../../tax/TaxCode.js";

/** The currency of every figure. */
export const AUD = Currency.make("AUD");

export const violation = (code: string, reason: string, details: Record<string, string>) =>
  new BizError.BusinessRuleViolation({
    code: `au.${code}`,
    reason,
    details: Option.some(details),
  });

/** What a document has of a tax code, in Australian dollars. */
export interface Part {
  readonly code: TaxCode.Code;
  readonly net: BigDecimal.BigDecimal;
  readonly tax: BigDecimal.BigDecimal;
}

/** That a document counted from a day, or no longer did. */
export interface Movement {
  readonly document: EntityRef.EntityRef;
  readonly on: CalendarDate.CalendarDate;
  /** When it was recorded. */
  readonly at: DateTime.Utc;
  readonly parts: ReadonlyArray<Part>;
  /** What settled it, on the cash basis. */
  readonly settledBy: Option.Option<EntityRef.EntityRef>;
}

/** Something sold or bought, and what changed of it afterwards. */
export interface Supply {
  readonly use: TaxCode.Use;
  /** Whether it takes off a supply that it does not name. */
  readonly isCredit: boolean;
  readonly original: Movement;
  readonly changes: ReadonlyArray<Movement>;
}

export const isOnOrBefore = O.isLessThanOrEqualTo(O.String);
export const isBefore = O.isLessThan(O.String);
const later = O.max<CalendarDate.CalendarDate>(O.String);

/** What a document has of each tax code, in the company's own currency, which has to be the dollar. */
export const partsOf = (
  document: EntityRef.EntityRef,
  { lines, codes }: Calculation.Calculation,
  base: Conversion.Conversion,
): Result.Result<ReadonlyArray<Part>, BizError.BusinessRuleViolation> =>
  base.gross.currency === AUD
    ? Result.succeed(
        Array.map(codes, ({ taxCodeId, code }) => ({
          code,
          net: BigDecimal.sumAll(
            Array.zipWith(lines, base.lines, (line, { net }) =>
              line.taxCodeId === taxCodeId ? net.amount : Decimal.zero,
            ),
          ),
          tax: BigDecimal.sumAll(
            Array.flatMap(base.codes, (each) =>
              each.taxCodeId === taxCodeId ? [each.tax.amount] : [],
            ),
          ),
        })),
      )
    : Result.fail(
        violation("not-in-dollars", "An activity statement is of a company that reports in AUD", {
          ...document,
          currency: base.gross.currency,
        }),
      );

export const negated = (parts: ReadonlyArray<Part>): ReadonlyArray<Part> =>
  Array.map(parts, ({ code, net, tax }) => ({
    code,
    net: BigDecimal.negate(net),
    tax: BigDecimal.negate(tax),
  }));

export const reversed = (movement: Movement): Movement => ({
  ...movement,
  parts: negated(movement.parts),
});

/** A document, and that it was taken back: never before its own day, as one dated ahead may be. */
export const recorded = (
  movement: Movement,
  voided: Option.Option<Pick<Movement, "at" | "on">>,
): Array.NonEmptyReadonlyArray<Movement> => [
  movement,
  ...Array.map(Option.toArray(voided), ({ at, on }) => ({
    ...reversed(movement),
    at,
    on: later(on, movement.on),
  })),
];

export const referTo = (entityKind: string, entityId: string): EntityRef.EntityRef => ({
  entityKind,
  entityId,
});
