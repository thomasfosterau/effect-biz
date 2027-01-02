/**
 * The pay item model: one of the things that a company's pay is made up of,
 * such as ordinary hours, overtime, a tool allowance or union fees.
 *
 * An item says what it is ({@link Kind}) and how it is worked out
 * ({@link Calculation}). It does not say whether it is taxed: that is the
 * country's to decide, by the item's kind and its `category`, through
 * `PayrollRules`.
 *
 * See {@link checkCalculation} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import type * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Percentage from "../Percentage.js";
import * as Tenancy from "../Tenancy.js";
import { violation } from "./internal/rules.js";

/** The kind of entity a pay item is: what errors, events and policies name. */
export const ENTITY = "PayItem";

/** The id of a pay item. */
export const PayItemId = Id.make("PayItemId");

/** The id of a pay item. */
export type PayItemId = typeof PayItemId.Type;

/**
 * What pay slips, reports and account mappings name a pay item by, such as
 * `"OT150"`. It is unique within the company, whatever its case, and never
 * changes.
 */
export const Code = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(50));

/** What pay slips, reports and account mappings name a pay item by. */
export type Code = typeof Code.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** What an employee earns, in the order that it is worked out. */
const EARNINGS = [
  "ordinary-earnings",
  "overtime",
  "leave-payment",
  "loading",
  "allowance",
  "bonus",
  "termination-payment",
] as const;

/** What an employee earns: a part of their gross pay. */
export const EarningKind = Schema.Literals(EARNINGS);

/** What an employee earns. */
export type EarningKind = typeof EarningKind.Type;

/**
 * What a pay item is. They are in the order that a pay slip is worked out:
 * what is earned, what is paid back to the employee (`reimbursement`), what
 * they gave up for something else (`salary-sacrifice`), what is taken off
 * (`deduction`), and what the company pays on top, to somebody else
 * (`employer-contribution`).
 */
export const Kind = Schema.Literals([
  ...EARNINGS,
  "reimbursement",
  "salary-sacrifice",
  "deduction",
  "employer-contribution",
]);

/** What a pay item is. */
export type Kind = typeof Kind.Type;

/** Something that is defined elsewhere, by the name it has there. */
export const Reference = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100));

/** Something that is defined elsewhere. */
export type Reference = typeof Reference.Type;

const NotNegativeMoney = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "PayItemMoney",
    title: "Amount of a pay item",
    description: "An amount of money, zero or more",
    expected: "an amount of zero or more",
  }),
);

const Times = Decimal.Decimal.check(
  Schema.makeFilter((value: BigDecimal.BigDecimal) => BigDecimal.isPositive(value), {
    identifier: "TimesOrdinaryRate",
    title: "Times the ordinary rate",
    description: "What a rate is multiplied by, more than zero",
    expected: "a decimal of more than zero",
  }),
);

const SharePercentage = Percentage.Percentage.check(
  Schema.makeFilter(
    ({ value }: Percentage.Percentage) =>
      BigDecimal.isPositive(value) &&
      BigDecimal.isLessThanOrEqualTo(value, BigDecimal.fromBigInt(1000n)),
    {
      identifier: "PayItemPercentage",
      title: "Percentage of pay",
      description: "A percentage of more than 0 and at most 1000",
      expected: "a percentage of more than 0 and at most 1000",
    },
  ),
);

/** How much a pay item comes to. Every amount is in the company's own currency, and none is negative: the kind says whether it is paid or taken off. */
export const Calculation = Schema.Union([
  /** An amount for each pay, or `None` where each employee has their own. */
  Schema.TaggedStruct("Amount", { amount: Schema.OptionFromNullOr(NotNegativeMoney) }),
  /** The employee's own hourly rate, so many times over, for each hour: `1.5` for time and a half. */
  Schema.TaggedStruct("OrdinaryRate", { times: Times }),
  /** A rate of its own for each hour, whoever works it, or `None` where each employee has their own. */
  Schema.TaggedStruct("HourlyRate", { rate: Schema.OptionFromNullOr(NotNegativeMoney) }),
  /** A percentage of everything of some kinds that is earned in the same pay. */
  Schema.TaggedStruct("Percentage", {
    percentage: SharePercentage,
    of: Schema.NonEmptyArray(EarningKind),
  }),
  /** What a formula gives, by the name that the host or the country's rules know it by. */
  Schema.TaggedStruct("Formula", { formula: Reference }),
]);

/** How much a pay item comes to. */
export type Calculation = typeof Calculation.Type;

/** One of the things that a company's pay is made up of. */
export class PayItem extends Schema.Class<PayItem, { readonly brand: unique symbol }>(
  "@effect-biz/payroll/PayItem/PayItem",
)({
  /** Its id. */
  id: PayItemId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** What pay slips name it by. */
  code: Code,
  /** What people call it: "Overtime, time and a half". */
  name: Name,
  /** What it is. It never changes. */
  kind: Kind,
  /** What the rules of the company's country call it, where its kind alone does not say how it is treated. */
  category: Schema.OptionFromNullOr(Reference),
  /** How much it comes to. */
  calculation: Calculation,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new pay item is made of. */
export const CreateInput = Schema.Struct({
  /** What pay slips name it by. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** What it is. */
  kind: Kind,
  /** What the rules of the company's country call it: one of their `categories` (`payroll.unknown-category`). */
  category: Schema.optionalKey(Reference),
  /** How much it comes to. */
  calculation: Calculation,
});

/** What a new pay item is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a pay item; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** What the rules of the company's country call it, or `None`. */
  category: Schema.optionalKey(PayItem.fields.category),
  /** How much it comes to. */
  calculation: Schema.optionalKey(Calculation),
});

/** What to change of a pay item. */
export type UpdateInput = typeof UpdateInput.Type;

/** What a calculation names an amount of money in. */
const moneyOf: (calculation: Calculation) => Option.Option<Money.Money> =
  Match.type<Calculation>().pipe(
    Match.tag("Amount", ({ amount }) => amount),
    Match.tag("HourlyRate", ({ rate }) => rate),
    Match.orElse(() => Option.none()),
  );

/** The kinds that a calculation is a percentage of. */
const shareOf: (calculation: Calculation) => ReadonlyArray<EarningKind> =
  Match.type<Calculation>().pipe(
    Match.tag("Percentage", ({ of }) => of),
    Match.orElse(() => []),
  );

/**
 * Refuses a calculation that an item can't have. Its money is in the
 * company's currency (`payroll.currency-of-company`). What it is a percentage
 * of comes before it in the order of {@link Kind} (`payroll.percentage-of`),
 * so that no item can be a percentage of itself, by way of others or not.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 *
 * const AUD = Currency.make("AUD");
 * const leaveLoading: PayItem.Calculation = {
 *   _tag: "Percentage",
 *   percentage: new Percentage.Percentage({ value: Decimal.make("17.5") }),
 *   of: ["leave-payment"],
 * };
 *
 * const isAllowed = (kind: PayItem.Kind) =>
 *   Result.isSuccess(PayItem.checkCalculation({ kind, calculation: leaveLoading }, AUD));
 * console.log(isAllowed("loading"), isAllowed("overtime")); // true false
 * ```
 */
export const checkCalculation = (
  { kind, calculation }: Pick<PayItem, "kind" | "calculation">,
  currency: Currency.CurrencyCode,
): Result.Result<void, BizError.BusinessRuleViolation> => {
  const money = moneyOf(calculation);
  if (Option.isSome(money) && money.value.currency !== currency) {
    return Result.fail(
      violation("currency-of-company", `The company pays in ${currency}`, {
        currency: money.value.currency,
      }),
    );
  }
  const before = Array.takeWhile(Kind.literals, (each) => each !== kind);
  return Option.match(
    Array.findFirst(shareOf(calculation), (each) => !Array.contains(before, each)),
    {
      onNone: () => Result.void,
      onSome: (of) =>
        Result.fail(
          violation("percentage-of", `${kind} is worked out before ${of}, or is that itself`, {
            kind,
            of,
          }),
        ),
    },
  );
};
