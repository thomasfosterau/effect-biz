/**
 * A tax code: how a company taxes some of what it sells or buys. "GST on
 * sales, 10% since July 2000" is one.
 *
 * A code is for sales or for purchases, and has its rates by date, so that a
 * rate that changes applies by the day of the document. What is taxed at
 * nothing (`zero-rated`) and what is not taxed at all (`exempt`) are told
 * apart, as tax returns do.
 *
 * See {@link rateOn} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Percentage from "../Percentage.js";
import * as Tenancy from "../Tenancy.js";
import { violation } from "./internal/rules.js";

/** The kind of entity a tax code is: what errors, events and policies name. */
export const ENTITY = "TaxCode";

/** The id of a tax code. */
export const TaxCodeId = Id.make("TaxCodeId");

/** The id of a tax code. */
export type TaxCodeId = typeof TaxCodeId.Type;

/**
 * What documents, reports and account mappings name a tax code by, such as
 * `"GST"`. It is unique within the company, whatever its case, and never
 * changes.
 */
export const Code = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(50));

/** What documents, reports and account mappings name a tax code by. */
export type Code = typeof Code.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** Whether tax is charged to customers or paid to suppliers. */
export const Use = Schema.Literals(["sales", "purchases"]);

/** Whether tax is charged to customers or paid to suppliers. */
export type Use = typeof Use.Type;

/**
 * How something is taxed: at the code's rate, at nothing though it is within
 * the tax (`zero-rated`), or not at all (`exempt`).
 */
export const Kind = Schema.Literals(["taxable", "zero-rated", "exempt"]);

/** How something is taxed. */
export type Kind = typeof Kind.Type;

const RatePercentage = Percentage.Percentage.check(
  Schema.makeFilter(
    ({ value }: Percentage.Percentage) =>
      !BigDecimal.isNegative(value) && BigDecimal.isLessThanOrEqualTo(value, Decimal.make("1000")),
    {
      identifier: "TaxPercentage",
      title: "Tax percentage",
      description: "A percentage from 0 to 1000",
      expected: "a percentage from 0 to 1000",
    },
  ),
);

/** A rate, from a day until the next one starts. */
export const DatedRate = Schema.Struct({
  /** The first day it is for. */
  from: CalendarDate.CalendarDate,
  /** How much of the amount before tax is due. */
  percentage: RatePercentage,
});

/** A rate, from a day until the next one starts. */
export type DatedRate = typeof DatedRate.Type;

/** The rates by date, each from a day of its own. */
const Rates = Schema.Array(DatedRate).check(
  Schema.isMaxLength(200),
  Schema.makeFilter(
    (rates: ReadonlyArray<DatedRate>) =>
      Array.dedupe(Array.map(rates, ({ from }) => from)).length === rates.length ||
      "Two rates start on the same day",
    {
      identifier: "DatedRates",
      title: "Rates by date",
      description: "Rates that each start on a day of their own",
      expected: "rates that each start on a day of their own",
    },
  ),
);

/** A tax code of a company. */
export class TaxCode extends Schema.Class<TaxCode, { readonly brand: unique symbol }>(
  "@effect-biz/tax/TaxCode/TaxCode",
)({
  /** Its id. */
  id: TaxCodeId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** What it is named by. */
  code: Code,
  /** What people call it: "GST on sales". */
  name: Name,
  /** Whether it is for sales or for purchases. It never changes. */
  use: Use,
  /** How what has it is taxed. It never changes. */
  kind: Kind,
  /** Its rates by date: none for a kind that has no tax. */
  rates: Rates,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new tax code is made of. */
export const CreateInput = Schema.Struct({
  /** What it is named by. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** Whether it is for sales or for purchases. */
  use: Use,
  /** How what has it is taxed. */
  kind: Kind,
  /** Its rates by date. A taxable code has some, and no other does (`tax.rates-of-kind`). */
  rates: Schema.optionalKey(Rates),
});

/** What a new tax code is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a tax code; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** Every rate by date: add one to those there are when a rate changes. */
  rates: Schema.optionalKey(Rates),
});

/** What to change of a tax code. */
export type UpdateInput = typeof UpdateInput.Type;

/** Refuses a taxable code without rates, and rates on one that has no tax. */
export const checkRates = ({
  kind,
  rates,
}: Pick<TaxCode, "kind" | "rates">): Result.Result<void, BizError.BusinessRuleViolation> =>
  Array.isReadonlyArrayEmpty(rates) === (kind === "taxable")
    ? Result.fail(
        violation(
          "rates-of-kind",
          kind === "taxable" ? "A taxable code has a rate" : `What is ${kind} has no rate`,
          { kind },
        ),
      )
    : Result.void;

const nothing = new Percentage.Percentage({ value: Decimal.zero });

const byDay = O.mapInput(O.String, ({ from }: DatedRate) => from);

/**
 * The rate of a code on a day: that of the latest date by then. A taxable
 * code that has none yet is `tax.no-rate`, and a kind without tax is always
 * at 0%.
 *
 * @example
 * ```ts
 * import { BigDecimal, Result } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
 *
 * const day = (date: string) => CalendarDate.CalendarDate.make(date);
 * const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });
 * const vat = {
 *   code: "VAT",
 *   kind: "taxable",
 *   rates: [
 *     { from: day("2008-12-01"), percentage: percent("15") },
 *     { from: day("2010-01-01"), percentage: percent("17.5") },
 *   ],
 * } as const;
 *
 * const { value } = Result.getOrThrow(TaxCode.rateOn(vat, day("2009-12-31")));
 * console.log(BigDecimal.format(value)); // "15"
 * ```
 */
export const rateOn = (
  { code, kind, rates }: Pick<TaxCode, "code" | "kind" | "rates">,
  on: CalendarDate.CalendarDate,
): Result.Result<Percentage.Percentage, BizError.BusinessRuleViolation> =>
  kind === "taxable"
    ? Result.fromOption(
        Option.map(
          Array.last(
            Array.sort(
              Array.filter(rates, ({ from }) => O.isLessThanOrEqualTo(O.String)(from, on)),
              byDay,
            ),
          ),
          ({ percentage }) => percentage,
        ),
        () => violation("no-rate", `${code} has no rate on ${on}`, { code, on }),
      )
    : Result.succeed(nothing);
