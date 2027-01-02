/**
 * Works out a pay: from a contract, hours, leave and recurring items to what
 * is withheld and what an employee gets, with how each line came to what it is.
 *
 * It is a pure function. It reads no clock and keeps nothing, so the same
 * input gives the same answer whenever a pay is worked out again.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as EmploymentContract from "../hr/EmploymentContract.js";
import * as Money from "../Money.js";
import * as Percentage from "../Percentage.js";
import * as PersonalData from "../PersonalData.js";
import type * as Rounding from "../Rounding.js";
import { violation } from "./internal/rules.js";
import * as PayCalendar from "./PayCalendar.js";
import * as PayItem from "./PayItem.js";
import * as PayrollRules from "./PayrollRules.js";
import * as PaySetup from "./PaySetup.js";
import type * as StandardPay from "./StandardPay.js";

type Refusable<A> = Result.Result<A, BizError.BusinessRuleViolation>;

/** Something that is in one pay alone: hours of overtime, a bonus, or what is paid out to somebody who leaves. */
export interface Entry {
  /** The item that it is paid under, with any amount of the employee's own (`PaySetup.calculationFor`). */
  readonly item: PaySetup.SettledItem;
  /** The day it is for, which says which rate of the contract it is paid at. */
  readonly on: CalendarDate.CalendarDate;
  /** How many hours, for an item that is paid by the hour. */
  readonly hours?: EmploymentContract.Hours;
  /** The earlier days that it is owed for, where it is paid late. */
  readonly earnedIn?: PayCalendar.Days;
}

/** Hours of leave that were taken in the period. */
export interface Leave {
  /** The day. */
  readonly on: CalendarDate.CalendarDate;
  /** How many of its ordinary hours. */
  readonly hours: EmploymentContract.Hours;
  /** The item it is paid under, or `None` where it is unpaid. */
  readonly item: Option.Option<PaySetup.SettledItem>;
}

/** What a formula goes by. */
export interface FormulaInput {
  /** The entry's hours, if it has any. */
  readonly hours: Option.Option<EmploymentContract.Hours>;
  /** What the contract comes to in the period. */
  readonly standard: ReadonlyArray<StandardPay.StandardPay>;
  /** The lines of the kinds that come before the item's own. */
  readonly lines: ReadonlyArray<Omit<Line, "treatment">>;
}

/** Works out an item in a way of its own. What it gives is rounded after. */
export type Formula = (input: FormulaInput) => Refusable<Money.Money>;

/** Everything that a pay follows from. */
export interface Input {
  /** What the contract comes to, and what recurs, as `PaySetups.periodPay` gives it. */
  readonly pay: Pick<PaySetup.PeriodPay, "frequency" | "period" | "standard" | "recurring">;
  /** The item that a salary is paid under. */
  readonly salaryItem: PaySetup.SettledItem;
  /** What is in this pay alone, ordinary hours of those who are paid by the hour included. */
  readonly entries: ReadonlyArray<Entry>;
  /** The leave that was taken in the period. */
  readonly leave: ReadonlyArray<Leave>;
  /** What the earlier pays of the financial year came to. */
  readonly yearToDate: PayrollRules.YearToDate;
  /** What the employee declared for their tax. */
  readonly declaration: Option.Option<Schema.Json>;
  /** The company's currency. */
  readonly currency: Currency.CurrencyCode;
  /** How the company rounds. */
  readonly rounding: Rounding.RoundingPolicy;
  /** The formulas that items name. */
  readonly formulas?: HashMap.HashMap<string, Formula>;
}

const amount = Money.Money.pipe(PersonalData.annotate("financial"));

/** One line of a pay. */
export const Line = Schema.Struct({
  /** The item. */
  payItemId: PayItem.PayItemId,
  /** What pay slips name it by. */
  code: PayItem.PayItem.fields.code,
  /** What it is, which says whether it is paid or taken off. */
  kind: PayItem.Kind,
  /** What the country's rules call it. */
  category: PayItem.PayItem.fields.category,
  /** How many hours, where it goes by them. */
  hours: Schema.OptionFromNullOr(EmploymentContract.Hours),
  /** How much, rounded. It is never negative. */
  amount,
  /** How the country's rules treat it. */
  treatment: PayrollRules.PayItemTreatment,
  /** The earlier days that it is owed for, where it is paid late. */
  earnedIn: Schema.OptionFromNullOr(PayCalendar.Days),
  /** How it came to that. */
  explanation: Schema.String.pipe(PersonalData.annotate("financial")),
});

/** One line of a pay. */
export type Line = typeof Line.Type;

/** What a pay comes to. */
export const PayCalculation = Schema.Struct({
  /** The period, and the day it is paid. */
  period: PayCalendar.PayPeriod,
  /** The currency of every amount. */
  currency: Currency.CurrencyCode,
  /** What it is made up of, in the order of `PayItem.Kind`. */
  lines: Schema.Array(Line),
  /** What was earned. */
  gross: amount,
  /** What tax is withheld from. */
  taxable: amount,
  /** What retirement contributions are worked out from. */
  pensionable: amount,
  /** What the rules withhold. */
  withheld: Schema.Array(PayrollRules.Charge),
  /** What the rules have the employer contribute on top. */
  contributed: Schema.Array(PayrollRules.Charge),
  /** What the employee gets. */
  net: amount,
  /** The financial year with this pay in it, for the next one. */
  yearToDate: PayrollRules.YearToDate,
});

/** What a pay comes to. */
export type PayCalculation = typeof PayCalculation.Type;

/** A line before its treatment is known, with the day that its rate is of. */
type Draft = Omit<Line, "treatment"> & Pick<Entry, "on">;

const WEEKS_A_YEAR = BigDecimal.fromBigInt(52n);

const isOn =
  (on: CalendarDate.CalendarDate) =>
  ({ from, to }: PayCalendar.Days): boolean =>
    from <= on && on <= to;

const inHours = (hours: BigDecimal.BigDecimal): string => `${BigDecimal.format(hours)} hours`;

const inWords = (money: Money.Money): string =>
  `${BigDecimal.format(money.amount)} ${money.currency}`;

const contractOn = (
  { standard }: Input["pay"],
  on: CalendarDate.CalendarDate,
): Refusable<StandardPay.StandardPay> =>
  Result.fromOption(Array.findFirst(standard, isOn(on)), () =>
    violation("no-contract", `The pay has no contract on ${on}`, { on }),
  );

/** What some hours come to at the contract's own rate. A salary's is a year's over 52 weeks of ordinary hours. */
const atOrdinaryRate = (
  standard: StandardPay.StandardPay,
  hours: BigDecimal.BigDecimal,
  rounding: Rounding.RoundingPolicy,
): Refusable<Money.Money> =>
  Match.valueTags(standard, {
    Hourly: ({ rate }): Refusable<Money.Money> =>
      Result.succeed(Money.round(Money.multiply(rate, hours), rounding)),
    Salary: ({ salary, perWeek }) =>
      Result.fromOption(
        Option.map(
          // Divided once, and last, so that nothing is lost before it is rounded.
          Decimal.divide(
            BigDecimal.multiply(salary.amount, hours),
            BigDecimal.multiply(perWeek, WEEKS_A_YEAR),
            rounding,
          ),
          (value) => Money.make(value, salary.currency),
        ),
        () => violation("no-hours", "The contract has no ordinary hours to work out a rate from"),
      ),
  });

const sumOf = (
  currency: Currency.CurrencyCode,
  lines: ReadonlyArray<Pick<Line, "amount">>,
): Refusable<Money.Money> =>
  Money.sum(
    currency,
    Array.map(lines, (line) => line.amount),
  );

const isEarning = (kind: PayItem.Kind): kind is PayItem.EarningKind =>
  Array.contains<PayItem.Kind>(PayItem.EarningKind.literals, kind);

const isTakenOff = (kind: PayItem.Kind): boolean =>
  kind === "salary-sacrifice" || kind === "deduction";

/** What an entry comes to, given the lines of the kinds before its own. */
const draftOf = (
  { pay, rounding, currency, formulas = HashMap.empty() }: Input,
  { item, on, hours: given, earnedIn }: Entry,
  before: ReadonlyArray<Draft>,
): Refusable<Draft> => {
  const { calculation, ...named } = item;
  const hours = Option.fromUndefinedOr(given);
  const draft = (
    money: Money.Money,
    explanation: string,
    of: Draft["hours"] = Option.none(),
  ): Draft => ({
    ...named,
    on,
    hours: of,
    amount: Money.round(money, rounding),
    earnedIn: Option.fromUndefinedOr(earnedIn),
    explanation,
  });
  const needed = <A>(value: Option.Option<A>, what: "hours" | "amount"): Refusable<A> =>
    Result.fromOption(value, () =>
      violation(`${what}-needed`, `${item.code} needs ${what}`, { code: item.code }),
    );
  return Match.valueTags(calculation, {
    Amount: ({ amount: fixed }): Refusable<Draft> =>
      Result.map(needed(fixed, "amount"), (money) => draft(money, `${inWords(money)} a pay`)),
    HourlyRate: ({ rate }) =>
      Result.gen(function* () {
        const worked = yield* needed(hours, "hours");
        const money = yield* needed(rate, "amount");

        return draft(
          Money.multiply(money, worked),
          `${inHours(worked)} at ${inWords(money)}`,
          hours,
        );
      }),
    OrdinaryRate: ({ times }) =>
      Result.gen(function* () {
        const worked = yield* needed(hours, "hours");
        const standard = yield* contractOn(pay, on);
        const money = yield* atOrdinaryRate(standard, BigDecimal.multiply(worked, times), rounding);

        const paid = Match.valueTags(standard, {
          Hourly: ({ rate }) => `${inWords(rate)} an hour`,
          Salary: ({ salary, perWeek }) =>
            `${inWords(salary)} a year over 52 weeks of ${inHours(perWeek)}`,
        });
        return draft(
          money,
          `${inHours(worked)} at ${BigDecimal.format(times)} times ${paid}`,
          hours,
        );
      }),
    Percentage: ({ percentage, of }) =>
      Result.map(
        sumOf(
          currency,
          Array.filter(before, ({ kind }) => Array.contains<PayItem.Kind>(of, kind)),
        ),
        (base) =>
          draft(
            Money.multiply(base, Percentage.toFactor(percentage)),
            `${BigDecimal.format(percentage.value)}% of ${inWords(base)} of ${Array.join(of, ", ")}`,
          ),
      ),
    Formula: ({ formula }) =>
      Result.gen(function* () {
        const workOut = yield* Result.fromOption(HashMap.get(formulas, formula), () =>
          violation("unknown-formula", `There is no formula ${formula}`, {
            code: item.code,
            formula,
          }),
        );
        const money = yield* workOut({
          hours,
          standard: pay.standard,
          lines: before,
        });

        return draft(money, `By the formula ${formula}`, hours);
      }),
  });
};

/** A salary for the days of one part of the period, with the leave of those days taken out of it and paid under its own items. */
const salaryOf = (
  input: Input,
  salary: StandardPay.Salary,
  leave: ReadonlyArray<Leave>,
): Refusable<ReadonlyArray<Draft>> =>
  Result.gen(function* () {
    const { rounding, salaryItem } = input;
    const whole = salary.ordinaryHours;
    /** What the first of its hours come to, so that the parts always add up to all of it. */
    const upTo = (hours: BigDecimal.BigDecimal): Money.Money =>
      Money.make(
        Option.getOrElse(
          Decimal.divide(BigDecimal.multiply(salary.amount.amount, hours), whole, rounding),
          () => Decimal.zero,
        ),
        salary.amount.currency,
      );
    const [away, parts] = Array.mapAccum(leave, Decimal.zero, (sofar, each) => {
      const next = BigDecimal.sum(sofar, each.hours);
      return [next, { ...each, from: sofar, to: next }];
    });
    if (BigDecimal.isGreaterThan(away, whole)) {
      return yield* Result.fail(
        violation(
          "too-much-leave",
          `${inHours(away)} of leave are more than the ${inHours(whole)} from ${salary.from} to ${salary.to}`,
          { from: salary.from, to: salary.to },
        ),
      );
    }
    const paid = yield* Result.all(
      Array.flatMap(parts, ({ item, from, to, hours, on }) =>
        Array.map(Option.toArray(item), (own): Refusable<Draft> => {
          const { calculation, ...named } = own;
          return Match.value(calculation).pipe(
            // At the salary's own worth, so that whoever is on leave gets what they always do.
            Match.tag("OrdinaryRate", ({ times }) =>
              Result.map(Money.subtract(upTo(to), upTo(from)), (worth): Draft => ({
                ...named,
                on,
                hours: Option.some(hours),
                amount: Money.round(Money.multiply(worth, times), rounding),
                earnedIn: Option.none(),
                explanation: `${inHours(hours)} of the ${inHours(whole)} that ${inWords(salary.amount)} is for, ${BigDecimal.format(times)} times`,
              })),
            ),
            Match.orElse(() => draftOf(input, { item: own, on, hours }, [])),
          );
        }),
      ),
    );
    const { calculation: _, ...named } = salaryItem;
    const ordinary: Draft = {
      ...named,
      on: salary.from,
      hours: Option.some(BigDecimal.subtract(whole, away)),
      amount: yield* Money.subtract(salary.amount, upTo(away)),
      earnedIn: Option.none(),
      explanation: `${inWords(salary.salary)} a year, from ${salary.from} to ${salary.to}${
        BigDecimal.isZero(away) ? "" : `, less ${inHours(away)} of leave`
      }`,
    };

    return [ordinary, ...paid];
  });

const isByTheHour = ({ calculation }: PaySetup.SettledItem): boolean =>
  Predicate.or(Predicate.isTagged("HourlyRate"), Predicate.isTagged("OrdinaryRate"))(calculation);

/** What a recurring item is an entry of. One that goes by the hour is for the ordinary hours of the pay, at the rate of each. */
const entriesOf = (
  { pay }: Input,
  item: PaySetup.SettledItem,
  before: ReadonlyArray<Draft>,
): ReadonlyArray<Entry> =>
  isByTheHour(item)
    ? Array.flatMap(before, ({ kind, on, hours }): ReadonlyArray<Entry> =>
        Array.map(kind === "ordinary-earnings" ? Option.toArray(hours) : [], (worked) => ({
          item,
          on,
          hours: worked,
        })),
      )
    : [{ item, on: pay.period.to }];

/** Every line, each kind after those that its items may be a percentage of. */
const draftsOf = (input: Input): Refusable<ReadonlyArray<Draft>> =>
  Result.gen(function* () {
    const { pay, leave, entries } = input;
    yield* Result.all(Array.map(leave, ({ on }) => contractOn(pay, on)));
    const salaries = yield* Result.all(
      Array.flatMap(pay.standard, (each) =>
        Match.valueTags(each, {
          Hourly: () => [],
          Salary: (salary) => [
            salaryOf(
              input,
              salary,
              Array.filter(leave, ({ on }) => isOn(on)(salary)),
            ),
          ],
        }),
      ),
    );
    const byTheHour = Array.flatMap(
      Array.filter(leave, ({ on }) =>
        Array.some(pay.standard, (each) => Predicate.isTagged(each, "Hourly") && isOn(on)(each)),
      ),
      ({ item, on, hours }: Leave): ReadonlyArray<Entry> =>
        Array.map(Option.toArray(item), (own) => ({ item: own, on, hours })),
    );
    const none: Refusable<ReadonlyArray<Draft>> = Result.succeed([]);
    return yield* Array.reduce(PayItem.Kind.literals, none, (sofar, kind) =>
      Result.flatMap(sofar, (before) =>
        Result.map(
          Result.all(
            Array.map(
              Array.filter(
                [
                  ...entries,
                  ...byTheHour,
                  ...Array.flatMap(pay.recurring, (item) => entriesOf(input, item, before)),
                ],
                ({ item }) => item.kind === kind,
              ),
              (entry) => draftOf(input, entry, before),
            ),
          ),
          (drafts) => [
            ...before,
            ...Array.filter(Array.flatten(salaries), (each) => each.kind === kind),
            ...drafts,
          ],
        ),
      ),
    );
  });

/** What is earned less what is taken off, of the lines that count. What is paid to somebody else is in neither. */
const netOf = (
  currency: Currency.CurrencyCode,
  lines: ReadonlyArray<Line>,
  counts: (treatment: PayrollRules.PayItemTreatment) => boolean,
): Refusable<Money.Money> =>
  Result.gen(function* () {
    const ours = Array.filter(
      lines,
      ({ kind, treatment }) => kind !== "employer-contribution" && counts(treatment),
    );
    const taken = Array.filter(ours, ({ kind }) => isTakenOff(kind));
    const paid = Array.filter(ours, ({ kind }) => !isTakenOff(kind));
    const left = yield* Money.subtract(yield* sumOf(currency, paid), yield* sumOf(currency, taken));
    return yield* notNegative(left);
  });

const notNegative = (money: Money.Money): Refusable<Money.Money> =>
  Money.isNegative(money)
    ? Result.fail(
        violation("more-than-earned", "More is taken off the pay than is in it", {
          currency: money.currency,
        }),
      )
    : Result.succeed(money);

/**
 * Works out a pay.
 *
 * - **A salary** is paid for the ordinary hours of the period. Hours of leave
 *   are taken out of it, and paid under the item of the leave at the same
 *   worth, or not at all. Pay by the hour has only the hours entered.
 * - **Percentages and formulas** see the lines of the kinds before their own.
 * - **Tax** is withheld from what is earned and taxable, less what is given up
 *   or taken off before tax, as the rules treat each item on the day it is
 *   paid. What is taken off after tax comes out of the rest.
 *
 * Each line is rounded, and every total is the sum of its lines. It is
 * refused where a day has no contract (`payroll.no-contract`), hours or an
 * amount are missing (`payroll.hours-needed`, `payroll.amount-needed`), more
 * leave was taken than there are hours (`payroll.too-much-leave`), a formula
 * is unknown (`payroll.unknown-formula`) or more is taken off than there is
 * (`payroll.more-than-earned`), and where the country's rules refuse it.
 *
 * See `docs/payroll` for a whole pay.
 */
export const payOf = (input: Input, rules: PayrollRules.Rules): Refusable<PayCalculation> =>
  Result.gen(function* () {
    const { pay, currency, declaration, yearToDate } = input;
    const { frequency, period } = pay;
    const drafts = yield* draftsOf(input);
    const lines = yield* Result.all(
      Array.map(
        Array.filter(
          drafts,
          ({ hours, amount: money }) =>
            !(Money.isZero(money) && Option.exists(hours, BigDecimal.isZero)),
        ),
        ({ on: _, ...draft }) =>
          Result.map(PayrollRules.treatmentOf(rules, draft, period.paidOn), (treatment): Line => ({
            ...draft,
            treatment,
          })),
      ),
    );
    const taxable = yield* netOf(currency, lines, ({ isTaxable }) => isTaxable);
    const pensionable = yield* netOf(currency, lines, ({ isPensionable }) => isPensionable);
    const forRules = { frequency, period, lines, taxable, pensionable, yearToDate, declaration };
    const withheld = yield* rules.withhold(forRules);
    const contributed = yield* rules.contribute(forRules);
    const tax = yield* sumOf(currency, withheld);
    const before = yield* netOf(currency, lines, () => true);

    return {
      period,
      currency,
      lines,
      gross: yield* sumOf(
        currency,
        Array.filter(lines, ({ kind }) => isEarning(kind)),
      ),
      taxable,
      pensionable,
      withheld,
      contributed,
      net: yield* Result.flatMap(Money.subtract(before, tax), notNegative),
      yearToDate: {
        taxable: yield* Money.add(yearToDate.taxable, taxable),
        withheld: yield* Money.add(yearToDate.withheld, tax),
        pensionable: yield* Money.add(yearToDate.pensionable, pensionable),
        contributed: yield* Money.add(yearToDate.contributed, yield* sumOf(currency, contributed)),
      },
    };
  });

/** What an item was paid too little, or too much. */
export interface Difference {
  /** The item, with the difference as its amount. */
  readonly item: PaySetup.SettledItem;
  /** The days that it is for. */
  readonly earnedIn: PayCalendar.Days;
}

const MINUS_ONE = Decimal.make("-1");

const isMoreThanZero = (money: Money.Money): boolean =>
  !Money.isNegative(money) && !Money.isZero(money);

const isOfItsPeriod = ({ kind, earnedIn }: Line): boolean =>
  isEarning(kind) && Option.isNone(earnedIn);

const differenceOf = (
  { payItemId, code, kind, category }: Line,
  by: Money.Money,
  { from, to }: PayCalendar.PayPeriod,
): Difference => ({
  item: {
    payItemId,
    code,
    kind,
    category,
    calculation: { _tag: "Amount", amount: Option.some(by) },
  },
  earnedIn: { from, to },
});

/**
 * What an earlier pay should have come to beyond what it did, item by item,
 * once it is worked out again: after a raise that was back-dated, say. `owed`
 * are entries for the next pay, once each is given a day. `overpaid` is what
 * was paid too much, which nothing takes back by itself.
 *
 * Only what is earned is compared. What was paid late in either is left out,
 * as it is of days before them.
 */
export const backPayOf = (
  paid: Pick<PayCalculation, "period" | "currency" | "lines">,
  again: Pick<PayCalculation, "currency" | "lines">,
): Refusable<{
  readonly owed: ReadonlyArray<Difference>;
  readonly overpaid: ReadonlyArray<Difference>;
}> =>
  Result.gen(function* () {
    const { currency } = paid;
    const was = Array.filter(paid.lines, isOfItsPeriod);
    const is = Array.filter(again.lines, isOfItsPeriod);
    const items = Array.dedupeWith(
      [...is, ...was],
      (one, other) => one.payItemId === other.payItemId,
    );
    const compared = yield* Result.all(
      Array.map(items, (item) =>
        Result.gen(function* () {
          const isSame = ({ payItemId }: Line): boolean => payItemId === item.payItemId;
          const more = yield* Money.subtract(
            yield* sumOf(currency, Array.filter(is, isSame)),
            yield* sumOf(currency, Array.filter(was, isSame)),
          );

          return { item, more, less: Money.multiply(more, MINUS_ONE) };
        }),
      ),
    );

    return {
      owed: Array.map(
        Array.filter(compared, ({ more }) => isMoreThanZero(more)),
        ({ item, more }) => differenceOf(item, more, paid.period),
      ),
      overpaid: Array.map(
        Array.filter(compared, ({ less }) => isMoreThanZero(less)),
        ({ item, less }) => differenceOf(item, less, paid.period),
      ),
    };
  });
