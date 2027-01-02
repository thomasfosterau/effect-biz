/**
 * The port that says how much leave builds up, and the arithmetic around it.
 *
 * How much leave somebody is due is a matter of law, of an agreement or of a
 * company's own choice, so no rule of any country is here. A locale package
 * or the host gives {@link LeaveRules} the rules by name, and a `LeaveType`
 * names the one that it goes by. {@link proportional} makes the commonest.
 *
 * See {@link LeaveRules} for an example.
 *
 * @module
 */

import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type * as Country from "../Country.js";
import * as Decimal from "../Decimal.js";
import type * as Rounding from "../Rounding.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import type * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";
import * as LeaveEntry from "./LeaveEntry.js";
import type * as LeaveType from "./LeaveType.js";

/** Days on which one set of terms applied, and the hours on them that leave builds up on. */
export interface Served extends Pick<EmploymentContract.Segment, "from" | "to" | "terms"> {
  /** The ordinary hours: those payroll gave, or else those of the contract, without leave that doesn't count. */
  readonly hours: EmploymentContract.Hours;
}

/** What a rule is asked: the leave of one type that one employee is due for some days. */
export interface Request {
  /** The days. */
  readonly days: EmploymentContract.Days;
  /** Who it is, and the first and last day of their employment. */
  readonly employment: Pick<Employee.Employee, "id" | "startsOn" | "endsOn">;
  /** The company's country, for who has no `region` in their terms. */
  readonly country: Country.CountryCode;
  /** What the leave is counted in, and what the rule is to answer in. */
  readonly unit: LeaveType.Unit;
  /** What they were employed on, by day. Days that no contract covers are in none. */
  readonly served: ReadonlyArray<Served>;
  /** The balance at the end of the day before the first. */
  readonly opening: BigDecimal.BigDecimal;
  /**
   * What else changed the balance on these days, such as leave that was
   * taken: not what the rule itself answered for them before.
   */
  readonly entries: ReadonlyArray<Pick<LeaveEntry.LeaveEntry, "on" | "kind" | "amount">>;
}

/** What a rule answers: that leave built up, or was lost, on one of the days. */
export interface Due {
  /** Whether there is more of it, or less. */
  readonly kind: "accrual" | "forfeiture";
  /** The day, which is one of those asked about. */
  readonly on: CalendarDate.CalendarDate;
  /** How much, zero or more, for both kinds. */
  readonly amount: LeaveEntry.Amount;
  /** What explains it, such as the section of a law. */
  readonly note?: string;
}

/**
 * How much leave of one type builds up. It is asked again when something of
 * the past has changed, and must then answer for all of the days, not for
 * what is new.
 */
export type Rule = (
  request: Request,
) => Effect.Effect<ReadonlyArray<Due>, BizError.Unavailable | BizError.BusinessRuleViolation>;

/** The port's methods. */
export interface Service {
  /** The rule of this name, if there is one. */
  readonly ruleNamed: (
    name: LeaveType.RuleName,
  ) => Effect.Effect<Option.Option<Rule>, BizError.Unavailable>;
}

/**
 * The port that knows the rules by which leave builds up.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
 * import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
 *
 * // Four weeks for each year of 52, by the hours worked.
 * const rules = LeaveRules.makeRules({
 *   "acme.annual": LeaveRules.proportional({
 *     leave: Decimal.make("4"),
 *     per: Decimal.make("52"),
 *     rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
 *   }),
 * });
 *
 * const known = (name: string) => Effect.runSync(Effect.map(rules.ruleNamed(name), Option.isSome));
 * console.log(known("acme.annual"), known("acme.sabbatical")); // true false
 * ```
 */
export class LeaveRules extends Context.Service<LeaveRules, Service>()(
  "@effect-biz/hr/LeaveRules/LeaveRules",
) {}

/** The port over some rules by name. */
export const makeRules = (rules: Readonly<Record<string, Rule>>): Service => ({
  ruleNamed: (name) => Effect.succeed(Record.get(rules, name)),
});

/** A layer of the port over some rules by name. Spread those of several locale packages into one. */
export const layer = (rules: Readonly<Record<string, Rule>>): Layer.Layer<LeaveRules> =>
  Layer.succeed(LeaveRules, makeRules(rules));

/** What {@link proportional} goes by. */
export interface Proportion {
  /** So much leave builds up, in hours... */
  readonly leave: BigDecimal.BigDecimal;
  /** ...over so many hours that are worked, which is more than zero. */
  readonly per: BigDecimal.BigDecimal;
  /** How what builds up over the days of one request is rounded: to 6 digits after the point at most. */
  readonly rounding: Rounding.RoundingPolicy;
}

/** A rule by which leave builds up with the hours worked, and counts from the last of the days. */
export const proportional =
  ({ leave, per, rounding }: Proportion): Rule =>
  ({ served, days: { to } }) =>
    Effect.sync(() =>
      Option.toArray(
        Option.map(
          Decimal.divide(
            BigDecimal.multiply(BigDecimal.sumAll(Array.map(served, ({ hours }) => hours)), leave),
            per,
            rounding,
          ),
          (amount) => ({ kind: "accrual" as const, on: to, amount }),
        ),
      ),
    );

/** Leave that somebody took of a type which doesn't count as service. */
export interface Away extends Pick<LeaveEntry.LeaveEntry, "on" | "amount"> {
  /** What it is counted in. */
  readonly unit: LeaveType.Unit;
}

/** The ordinary hours of a contract's days. */
const contracted = ({ from, to, terms }: EmploymentContract.Segment): BigDecimal.BigDecimal =>
  BigDecimal.sumAll(
    Array.makeBy(CalendarDate.daysBetween(from, to) + 1, (index) =>
      EmploymentContract.ordinaryHoursOn(terms.hours, CalendarDate.addDays(from, index)),
    ),
  );

const isOn =
  ({ from, to }: EmploymentContract.Days) =>
  ({ on }: Pick<LeaveEntry.LeaveEntry, "on">) =>
    from <= on && on <= to;

/**
 * The hours that leave builds up on, for each of an employee's segments: those
 * given, or else the contract's, without the leave of `away`. What is given
 * is taken as it is. Never less than zero.
 */
export const servedOn = (
  segments: ReadonlyArray<EmploymentContract.Segment>,
  given: Option.Option<ReadonlyArray<LeaveEntry.HoursWorked>>,
  away: ReadonlyArray<Away>,
): ReadonlyArray<Served> =>
  Array.map(segments, (segment) => {
    const { from, to, terms } = segment;
    const hours = Option.match(given, {
      onSome: (worked) =>
        BigDecimal.sumAll(Array.map(Array.filter(worked, isOn(segment)), (each) => each.hours)),
      onNone: () => {
        // Each amount is less than zero, as it was taken.
        const changes = Array.map(Array.filter(away, isOn(segment)), ({ on, amount, unit }) =>
          unit === "hour"
            ? amount
            : BigDecimal.multiply(amount, EmploymentContract.ordinaryHoursOn(terms.hours, on)),
        );
        return BigDecimal.max(
          Decimal.zero,
          BigDecimal.sum(contracted(segment), BigDecimal.sumAll(changes)),
        );
      },
    });
    return { from, to, terms, hours };
  });

/** What to record so that what was accrued for some days is what is due. */
export interface Correction extends Pick<LeaveEntry.LeaveEntry, "kind" | "on" | "amount"> {
  /** What explains it. */
  readonly note: Option.Option<string>;
}

/**
 * What to record so that the entries accrued for some days come to what is
 * due for them: nothing, when they do already. So the same days can be
 * accrued as often as need be.
 */
export const correctionsOf = (
  posted: ReadonlyArray<Pick<LeaveEntry.LeaveEntry, "kind" | "on" | "amount">>,
  due: ReadonlyArray<Due>,
): ReadonlyArray<Correction> => {
  const changes: ReadonlyArray<Correction> = [
    ...Array.map(posted, ({ kind, on, amount }) => ({
      kind,
      on,
      amount: BigDecimal.negate(amount),
      note: Option.none(),
    })),
    ...Array.map(due, ({ kind, on, amount, note }) => ({
      kind,
      on,
      amount: LeaveEntry.signed(kind, amount),
      note: Option.fromUndefinedOr(note),
    })),
  ];
  const isAlike = (one: Correction, other: Correction) =>
    one.on === other.on && one.kind === other.kind;
  const distinct = Array.sortWith(
    Array.dedupeWith(changes, isAlike),
    ({ on }: Correction): string => on,
    O.String,
  );
  return Array.filter(
    Array.map(distinct, (each) => {
      const alike = Array.filter(changes, (change) => isAlike(change, each));
      return {
        kind: each.kind,
        on: each.on,
        amount: LeaveEntry.totalOf(alike),
        note: Option.firstSomeOf(Array.map(alike, ({ note }) => note)),
      };
    }),
    ({ amount }) => !BigDecimal.isZero(amount),
  );
};
