/**
 * What a country decides of payroll: how each pay item is treated, when its
 * financial year is, what tax is withheld, and what an employer contributes.
 *
 * Nothing else in the module names a country. A locale describes its own as
 * {@link Rules}, which are plain data and pure functions, so that the same pay
 * comes to the same whenever it is worked out again. {@link PayrollRules} is
 * the port that payroll asks for those of a company's country, and
 * {@link layer} fills it. A country that no rules are given for is refused:
 * to withhold nothing would be wrong, not neutral.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type * as Country from "../Country.js";
import * as Money from "../Money.js";
import { violation } from "./internal/rules.js";
import type * as PayCalendar from "./PayCalendar.js";
import * as PayItem from "./PayItem.js";

/** What a pay item is reported to the authorities as. */
export const Reporting = Schema.Struct({
  /** Where it goes in the report, in the country's own words. */
  category: PayItem.Reference,
  /** Which of those it is, where there are several. */
  code: Schema.OptionFromNullOr(PayItem.Reference),
});

/** What a pay item is reported to the authorities as. */
export type Reporting = typeof Reporting.Type;

/** How a pay item counts. */
export const PayItemTreatment = Schema.Struct({
  /**
   * Whether it changes the pay that tax is withheld from: what is earned adds
   * to that, and what is given up or taken off comes out of it, before tax.
   */
  isTaxable: Schema.Boolean,
  /** Whether it changes the earnings that retirement contributions are worked out from. */
  isPensionable: Schema.Boolean,
  /** What it is reported as, or `None` where it is not reported on its own. */
  reporting: Schema.OptionFromNullOr(Reporting),
});

/** How a pay item counts. */
export type PayItemTreatment = typeof PayItemTreatment.Type;

/** What the treatment of a pay item follows from. */
export type Classified = Pick<PayItem.PayItem, "kind" | "category">;

/** Something that a country tells apart within one kind of pay item, such as an allowance for travel. */
export interface Category {
  /** The kind of item it is for. */
  readonly kind: PayItem.Kind;
  /** What a pay item names it by, in `category`. */
  readonly code: string;
  /** What people call it. */
  readonly name: string;
}

/** What one item comes to in a pay. */
export interface PayLine extends Classified {
  /** How much, never negative: the kind says whether it is paid or taken off. */
  readonly amount: Money.Money;
  /** How it is treated on the day it is paid. */
  readonly treatment: PayItemTreatment;
  /** The earlier days that it is owed for, where it is paid late: a back-dated raise, say. */
  readonly earnedIn: Option.Option<PayCalendar.Days>;
}

/** What an employee's earlier pays of the financial year came to, by the days they were paid. */
export const YearToDate = Schema.Struct({
  /** What tax was withheld from. */
  taxable: Money.Money,
  /** What was withheld. */
  withheld: Money.Money,
  /** What retirement contributions were worked out from. */
  pensionable: Money.Money,
  /** What the employer contributed. */
  contributed: Money.Money,
});

/** What an employee's earlier pays of the financial year came to. */
export type YearToDate = typeof YearToDate.Type;

/** One employee's pay, for the rules to work out what is withheld and contributed. */
export interface Pay {
  /** How often they are paid. */
  readonly frequency: PayCalendar.Frequency;
  /** The period, and the day it is paid, which says which year's rules apply. */
  readonly period: PayCalendar.PayPeriod;
  /** What it is made up of. */
  readonly lines: ReadonlyArray<PayLine>;
  /** What of it is taxed: what is earned and taxable, less what is given up or taken off before tax. */
  readonly taxable: Money.Money;
  /** What of it counts towards retirement contributions, in the same way. */
  readonly pensionable: Money.Money;
  /** What came before it in the financial year. */
  readonly yearToDate: YearToDate;
  /** What the employee declared for their tax, in the form that the rules themselves decode. */
  readonly declaration: Option.Option<Schema.Json>;
}

/** Something that the rules withhold or have an employer contribute. */
export const Charge = Schema.Struct({
  /** What it is, in the country's own words. */
  code: Schema.String,
  /** How much, already rounded as the rules say. */
  amount: Money.Money,
  /** How it came to that, for whoever asks. It names nobody. */
  explanation: Schema.String,
});

/** Something that the rules withhold or have an employer contribute. */
export type Charge = typeof Charge.Type;

/** What one country decides of payroll. */
export interface Rules {
  /** The country. */
  readonly country: Country.CountryCode;
  /** What it tells apart within the kinds of pay item. */
  readonly categories: ReadonlyArray<Category>;
  /**
   * How an item that is paid on a day is treated, or `None` where that can't
   * be said of it: its kind has to have a category and it has none, say.
   */
  readonly treatmentOf: (
    item: Classified,
    paidOn: CalendarDate.CalendarDate,
  ) => Option.Option<PayItemTreatment>;
  /** The financial year that a day is in, for what is added up over one. */
  readonly financialYearOf: (day: CalendarDate.CalendarDate) => PayCalendar.Days;
  /**
   * Refuses what an employee declared for their tax where the rules can't read
   * it. Without this, it is first read when their pay is worked out.
   */
  readonly checkDeclaration?: (
    declaration: Schema.Json,
  ) => Result.Result<void, BizError.BusinessRuleViolation>;
  /** The tax to withhold from a pay, or a violation where the rules have no answer for it. */
  readonly withhold: (
    pay: Pay,
  ) => Result.Result<ReadonlyArray<Charge>, BizError.BusinessRuleViolation>;
  /** What the employer contributes on top of a pay. */
  readonly contribute: (
    pay: Pay,
  ) => Result.Result<ReadonlyArray<Charge>, BizError.BusinessRuleViolation>;
}

/** The port that payroll asks what a country decides. */
export class PayrollRules extends Context.Service<
  PayrollRules,
  {
    /** The rules of a country, or `payroll.no-rules`. */
    readonly of: (
      country: Country.CountryCode,
    ) => Effect.Effect<Rules, BizError.BusinessRuleViolation | BizError.Unavailable>;
  }
>()("@effect-biz/payroll/PayrollRules/PayrollRules") {}

/**
 * The port over the rules given. Of two for one country, the last wins, so
 * that a host overrides a locale's by listing its own after them.
 *
 * @example
 * ```ts
 * import { Effect, Option, Result } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Country from "@thomasfosterau/effect-biz/Country";
 * import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
 *
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 *
 * // A country that taxes whatever is earned, and withholds none of it.
 * const examplia: PayrollRules.Rules = {
 *   country: Country.CountryCode.make("XK"),
 *   categories: [{ kind: "allowance", code: "meals", name: "Meals" }],
 *   treatmentOf: ({ kind, category }) =>
 *     Option.some({
 *       isTaxable: !Option.contains(category, "meals"),
 *       isPensionable: kind === "ordinary-earnings",
 *       reporting: Option.none(),
 *     }),
 *   financialYearOf: (on) => ({
 *     from: day(`${CalendarDate.year(on)}-01-01`),
 *     to: day(`${CalendarDate.year(on)}-12-31`),
 *   }),
 *   withhold: () => Result.succeed([]),
 *   contribute: () => Result.succeed([]),
 * };
 *
 * const meals = Effect.gen(function* () {
 *   const rules = yield* PayrollRules.PayrollRules.use((port) => port.of(examplia.country));
 *   const item = { kind: "allowance", category: Option.some("meals") } as const;
 *   return yield* Effect.fromResult(PayrollRules.treatmentOf(rules, item, day("2026-07-03")));
 * });
 *
 * const { isTaxable } = Effect.runSync(
 *   meals.pipe(Effect.provide(PayrollRules.layer([examplia]))),
 * );
 * console.log(isTaxable); // false
 * ```
 */
export const layer = (rules: ReadonlyArray<Rules>): Layer.Layer<PayrollRules> =>
  Layer.sync(PayrollRules, () => {
    const known = HashMap.fromIterable(
      Array.map(rules, (each): readonly [Country.CountryCode, Rules] => [each.country, each]),
    );
    return {
      of: (country) =>
        Effect.fromOption(HashMap.get(known, country), () =>
          violation("no-rules", `There are no payroll rules for ${country}`, { country }),
        ),
    };
  });

/** How the rules treat an item that is paid on a day, or a `payroll.untreated` violation. */
export const treatmentOf = (
  rules: Rules,
  item: Classified,
  paidOn: CalendarDate.CalendarDate,
): Result.Result<PayItemTreatment, BizError.BusinessRuleViolation> =>
  Result.fromOption(rules.treatmentOf(item, paidOn), () =>
    violation(
      "untreated",
      `The payroll rules for ${rules.country} do not say how this ${item.kind} is treated`,
      {
        country: rules.country,
        kind: item.kind,
        ...Option.match(item.category, {
          onNone: () => ({}),
          onSome: (category) => ({ category }),
        }),
      },
    ),
  );

/** Refuses a category that the rules do not have for the item's kind (`payroll.unknown-category`). */
export const checkCategory = (
  { country, categories }: Rules,
  kind: PayItem.Kind,
  category: string,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Array.some(categories, (each) => each.kind === kind && each.code === category)
    ? Result.void
    : Result.fail(
        violation(
          "unknown-category",
          `The payroll rules for ${country} have no ${category} among ${kind}`,
          { country, kind, category },
        ),
      );
