/**
 * What payroll keeps of an employee, beyond their contract: what they are paid
 * or have taken off every time, which accounts their pay goes into, and what
 * they declared for their tax.
 *
 * What the contract says is not copied here: see `./StandardPay`. Nor are the
 * numbers of a bank account, which payables keeps.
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
import * as CalendarDate from "../CalendarDate.js";
import type * as Currency from "../Currency.js";
import * as Employee from "../hr/Employee.js";
import * as Money from "../Money.js";
import * as PayeeAccount from "../payables/PayeeAccount.js";
import * as Percentage from "../Percentage.js";
import * as PersonalData from "../PersonalData.js";
import * as Tenancy from "../Tenancy.js";
import { violation } from "./internal/rules.js";
import * as PayCalendar from "./PayCalendar.js";
import * as PayItem from "./PayItem.js";
import * as StandardPay from "./StandardPay.js";

/** The kind of entity a pay setup is: what errors, events and policies name. */
export const ENTITY = "PaySetup";

const amountOfMoney = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money) && !Money.isZero(money), {
    identifier: "PaySetupMoney",
    title: "Amount of a pay setup",
    description: "An amount of money, more than zero",
    expected: "an amount of more than zero",
  }),
).pipe(PersonalData.annotate("financial"));

/** A pay item that is in each of an employee's pays, for as long as it lasts. */
export const Recurring = Schema.Struct({
  /** The item. */
  payItemId: PayItem.PayItemId,
  /** The first day of it. */
  from: CalendarDate.CalendarDate,
  /** The last day of it, where that is known. */
  to: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Their own amount, or rate for an hour, in place of the item's. An item that has none needs it. */
  amount: Schema.OptionFromNullOr(amountOfMoney),
});

/** A pay item that is in each of an employee's pays. */
export type Recurring = typeof Recurring.Type;

const lastOf = ({ to }: Recurring): string => Option.getOrElse(to, () => "9999-12-31");

const isOverlapping = (one: Recurring, two: Recurring): boolean =>
  one.payItemId === two.payItemId && one.from <= lastOf(two) && two.from <= lastOf(one);

const RecurringItems = Schema.Array(Recurring).check(
  Schema.isMaxLength(100),
  Schema.makeFilter(
    (all: ReadonlyArray<Recurring>) =>
      Array.every(
        all,
        (each, index) =>
          each.from <= lastOf(each) &&
          !Array.some(Array.drop(all, index + 1), (other) => isOverlapping(each, other)),
      ),
    {
      identifier: "RecurringPayItems",
      title: "Recurring pay items",
      description: "Pay items with the days they last, none of them twice on one day",
      expected: "items that end no earlier than they start, and none twice on one day",
    },
  ),
);

/** A part of a net pay that goes into one account: an amount of it, or a percentage. */
export const Share = Schema.Struct({
  /** The account, which is the employee's. */
  accountId: PayeeAccount.PayeeAccountId,
  /** How much of each pay. */
  part: Schema.Union([
    Schema.TaggedStruct("Amount", { amount: amountOfMoney }),
    Schema.TaggedStruct("Percentage", { percentage: Percentage.Percentage }),
  ]),
});

/** A part of a net pay that goes into one account. */
export type Share = typeof Share.Type;

const HUNDRED = BigDecimal.fromBigInt(100n);

const percentageOf = Match.type<Share["part"]>().pipe(
  Match.tag("Percentage", ({ percentage }) => Option.some(percentage.value)),
  Match.orElse(() => Option.none()),
);

/** Which accounts a net pay goes into. */
export const Split = Schema.Struct({
  /** What goes elsewhere first, in this order, as far as the pay goes. */
  shares: Schema.Array(Share).check(Schema.isMaxLength(10)),
  /** Where the rest goes. */
  restTo: PayeeAccount.PayeeAccountId,
}).check(
  Schema.makeFilter(
    ({ shares, restTo }) => {
      const accounts = [restTo, ...Array.map(shares, ({ accountId }) => accountId)];
      const percentages = Array.getSomes(Array.map(shares, ({ part }) => percentageOf(part)));
      return (
        Array.dedupe(accounts).length === accounts.length &&
        Array.every(percentages, BigDecimal.isPositive) &&
        BigDecimal.isLessThanOrEqualTo(BigDecimal.sumAll(percentages), HUNDRED)
      );
    },
    {
      identifier: "NetPaySplit",
      title: "Split of a net pay",
      description: "The accounts that a net pay goes into, each once",
      expected: "each account once, and percentages of more than 0 that come to 100 at most",
    },
  ),
);

/** Which accounts a net pay goes into. */
export type Split = typeof Split.Type;

const FundMember = Schema.OptionFromNullOr(
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
).pipe(PersonalData.annotate("financial"));

const Declaration = Schema.OptionFromNullOr(Schema.Json).pipe(PersonalData.annotate("financial"));

/** What payroll keeps of an employee. */
export class PaySetup extends Schema.Class<PaySetup, { readonly brand: unique symbol }>(
  "@effect-biz/payroll/PaySetup/PaySetup",
)({
  /** The employee it is of: each has one at most. */
  id: Employee.EmployeeId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** What is in each of their pays, such as an allowance or a salary sacrifice. */
  recurring: RecurringItems,
  /** Which accounts their net pay goes into, or `None` while nobody has said. */
  split: Schema.OptionFromNullOr(Split),
  /** What the retirement fund that their contract names knows them by. */
  fundMember: FundMember,
  /** What they declared for their tax, in the form that the rules of the company's country read. */
  declaration: Declaration,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What to set of an employee's pay setup; what is left out stays. */
export const SetInput = Schema.Struct({
  /** What is in each of their pays, in place of everything there. Leave an item that ended for as long as its pays may be worked out again. */
  recurring: Schema.optionalKey(RecurringItems),
  /** Which accounts their net pay goes into, or `None`. */
  split: Schema.optionalKey(Schema.OptionFromNullOr(Split)),
  /** What their retirement fund knows them by, or `None`. */
  fundMember: Schema.optionalKey(FundMember),
  /** What they declared for their tax, or `None` to forget it. */
  declaration: Schema.optionalKey(Declaration),
});

/** What to set of an employee's pay setup. */
export type SetInput = typeof SetInput.Type;

/** Every account that a split names. */
export const accountsOf = ({ shares, restTo }: Split): ReadonlyArray<PayeeAccount.PayeeAccountId> =>
  Array.append(
    Array.map(shares, ({ accountId }) => accountId),
    restTo,
  );

/** An item's calculation with an employee's own amount in it, or `None` where there is no place for one. */
const withAmount = (
  calculation: PayItem.Calculation,
  amount: Option.Option<Money.Money>,
): Option.Option<PayItem.Calculation> =>
  Match.valueTags(calculation, {
    Amount: (own) => Option.some({ ...own, amount: Option.orElse(amount, () => own.amount) }),
    HourlyRate: (own) => Option.some({ ...own, rate: Option.orElse(amount, () => own.rate) }),
    OrdinaryRate: (own) => (Option.isNone(amount) ? Option.some(own) : Option.none()),
    Percentage: (own) => (Option.isNone(amount) ? Option.some(own) : Option.none()),
    Formula: (own) => (Option.isNone(amount) ? Option.some(own) : Option.none()),
  });

const isSettled = (calculation: PayItem.Calculation): boolean =>
  Match.value(calculation).pipe(
    Match.tag("Amount", ({ amount }) => Option.isSome(amount)),
    Match.tag("HourlyRate", ({ rate }) => Option.isSome(rate)),
    Match.orElse(() => true),
  );

/**
 * How much an item comes to for one employee: as the item says, but for an
 * amount of their own. An amount is refused where the item is worked out some
 * other way (`payroll.amount-not-taken`) or is not in the company's currency
 * (`payroll.currency-of-company`), and the lack of one where neither has it
 * (`payroll.amount-needed`).
 *
 * @example
 * ```ts
 * import { Option, Result } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
 *
 * const unionFees = { code: "UNION", calculation: { _tag: "Amount", amount: Option.none() } } as const;
 * const fees = PaySetup.calculationFor(unionFees, Option.none(), Currency.make("AUD"));
 *
 * console.log(Result.isFailure(fees) && fees.failure.code); // "payroll.amount-needed"
 * ```
 */
export const calculationFor = (
  { code, calculation }: Pick<PayItem.PayItem, "code" | "calculation">,
  amount: Option.Option<Money.Money>,
  currency: Currency.CurrencyCode,
): Result.Result<PayItem.Calculation, BizError.BusinessRuleViolation> => {
  if (Option.isSome(amount) && amount.value.currency !== currency) {
    return Result.fail(
      violation("currency-of-company", `The company pays in ${currency}`, { code }),
    );
  }
  return Option.match(withAmount(calculation, amount), {
    onNone: () =>
      Result.fail(
        violation("amount-not-taken", `${code} takes no amount of an employee's`, { code }),
      ),
    onSome: (own) =>
      isSettled(own)
        ? Result.succeed(own)
        : Result.fail(
            violation("amount-needed", `${code} needs an amount for each employee`, { code }),
          ),
  });
};

/** The recurring items of a period: those that last on its last day. Each is in it whole, whenever it began. */
export const recurringOn = (
  { recurring }: Pick<PaySetup, "recurring">,
  { to }: Pick<PayCalendar.PayPeriod, "to">,
): ReadonlyArray<Recurring> =>
  Array.filter(recurring, (each) => each.from <= to && to <= lastOf(each));

/** A pay item with how much it comes to for one employee. */
export const SettledItem = Schema.Struct({
  /** The item. */
  payItemId: PayItem.PayItemId,
  /** What pay slips name it by. */
  code: PayItem.PayItem.fields.code,
  /** What it is. */
  kind: PayItem.Kind,
  /** What the country's rules call it. */
  category: PayItem.PayItem.fields.category,
  /** How much, with their own amount in it. */
  calculation: PayItem.Calculation.pipe(PersonalData.annotate("financial")),
});

/** A pay item with how much it comes to for one employee. */
export type SettledItem = typeof SettledItem.Type;

/** What is in an employee's pay for a period before anybody adds to it: overtime, leave and the like. */
export const PeriodPay = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The calendar that they are paid by. */
  payCalendarId: PayCalendar.PayCalendarId,
  /** How long its periods are. */
  frequency: PayCalendar.Frequency,
  /** The period. */
  period: PayCalendar.PayPeriod,
  /** What their contract comes to, for each run of days that was paid alike. */
  standard: Schema.Array(StandardPay.StandardPay),
  /** What recurs, with how much it comes to for them. */
  recurring: Schema.Array(SettledItem),
});

/** What is in an employee's pay for a period before anybody adds to it. */
export type PeriodPay = typeof PeriodPay.Type;
