/**
 * The leave ledger's model: what has changed how much leave somebody has, and
 * why.
 *
 * A balance is never stored. It is what an employee's entries of one leave
 * type come to, up to a day, so that every hour of it can be explained. An
 * entry never changes: a mistake is put right by another.
 *
 * See {@link valueOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import type * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";
import * as LeaveType from "./LeaveType.js";

/** The kind of entity an entry is: what errors, events and policies name. */
export const ENTITY = "LeaveEntry";

/** The id of an entry. */
export const LeaveEntryId = Id.make("LeaveEntryId");

/** The id of an entry. */
export type LeaveEntryId = typeof LeaveEntryId.Type;

/** The digits after the point that an amount of leave may have. */
export const scale = 6;

const LIMIT = BigDecimal.fromBigInt(1_000_000n);

const isAmount = (value: BigDecimal.BigDecimal): boolean =>
  BigDecimal.normalize(value).scale <= scale && BigDecimal.isLessThan(BigDecimal.abs(value), LIMIT);

/** An amount of leave, in hours or days: less than a million, with six digits after the point at most. */
export const Amount = Decimal.Decimal.check(
  Schema.makeFilter(isAmount, {
    identifier: "LeaveAmount",
    title: "Amount of leave",
    description: "Hours or days, less than a million, with at most 6 digits after the point",
    expected: "a decimal within a million, of at most 6 digits after the point",
  }),
);

/** An amount of leave. */
export type Amount = typeof Amount.Type;

/**
 * Why a balance changed: leave built up, was taken, was paid instead, or was
 * lost; or somebody put the balance right.
 */
export const Kind = Schema.Literals(["accrual", "taking", "payout", "forfeiture", "adjustment"]);

/** Why a balance changed. */
export type Kind = typeof Kind.Type;

const Day = CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment"));

const Note = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  PersonalData.annotate("sensitive-health"),
);

/** One change of how much leave somebody has. */
export class LeaveEntry extends Schema.Class<LeaveEntry, { readonly brand: unique symbol }>(
  "@effect-biz/hr/LeaveEntry/LeaveEntry",
)({
  /** Its id. */
  id: LeaveEntryId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** Why the balance changed. */
  kind: Kind,
  /** The day from which it counts. */
  on: Day,
  /** How much the balance changed by: less than zero where there is less leave than before. */
  amount: Amount.pipe(PersonalData.annotate("employment")),
  /** The first of the days that it was accrued for, where a rule made it. */
  accruedFrom: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last of them. */
  accruedTo: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The entry that it takes back. */
  reverses: Schema.OptionFromNullOr(LeaveEntryId),
  /** What it came from, such as a pay run. */
  source: Schema.OptionFromNullOr(EntityRef.EntityRef),
  /** What somebody should know of it. */
  note: Schema.OptionFromNullOr(Note),
  /** Who recorded it, and when. */
  audit: Audit.AuditFields,
}) {}

/** What makes a balance less, and is given as how much. */
const LESS: ReadonlyArray<Kind> = ["taking", "payout", "forfeiture"];

/** How much an entry changes a balance by, of so much leave of a kind. */
export const signed = (kind: Kind, amount: Amount): Amount =>
  Array.contains(LESS, kind) ? BigDecimal.negate(amount) : amount;

/** What recording leave takes. */
export const RecordInput = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** Why the balance changes. What builds up is accrued instead. */
  kind: Schema.Literals(["taking", "payout", "forfeiture", "adjustment"]),
  /** The day from which it counts: for a taking, the day away. */
  on: Day,
  /** How much is taken, paid out or lost, or what to add by an adjustment, which may be less than zero. */
  amount: Amount.pipe(PersonalData.annotate("employment")),
  /** What it came from, such as a pay run. */
  source: Schema.optionalKey(EntityRef.EntityRef),
  /** What somebody should know of it. */
  note: Schema.optionalKey(Note),
}).check(
  Schema.makeFilter(
    ({ kind, amount }) =>
      !BigDecimal.isZero(amount) && (kind === "adjustment" || BigDecimal.isPositive(amount)),
    {
      identifier: "RecordLeave",
      title: "Leave to record",
      description: "A change of a balance that is not zero",
      expected: "an amount of more than zero, or, for an adjustment, one that is not zero",
    },
  ),
);

/** What recording leave takes. */
export type RecordInput = typeof RecordInput.Type;

/** What taking an entry back takes. */
export const ReverseInput = Schema.Struct({
  /** Why. */
  note: Schema.optionalKey(Note),
});

/** What taking an entry back takes. */
export type ReverseInput = typeof ReverseInput.Type;

/** Some hours that somebody worked, or was paid as if they had. */
export const HoursWorked = Schema.Struct({
  /** A day of the contract's terms they were worked on. */
  on: Day,
  /** How many, which may be those of several days together. */
  hours: EmploymentContract.Hours,
});

/** Some hours that somebody worked. */
export type HoursWorked = typeof HoursWorked.Type;

/** For whom and which days to work out what leave built up. */
export const AccrueInput = Schema.Struct({
  /** The days, such as a pay period. */
  days: EmploymentContract.Days,
  /** The employees, or everybody of the company who was employed on one of the days. */
  employees: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** The employee. */
        employeeId: Employee.EmployeeId,
        /**
         * The ordinary hours that leave builds up on, in all. Those of their
         * contract unless given, without leave that doesn't count as service.
         */
        hours: Schema.optionalKey(Schema.Array(HoursWorked)),
      }),
    ),
  ),
  /** What it is done for, such as a pay run. */
  source: Schema.optionalKey(EntityRef.EntityRef),
});

/** For whom and which days to work out what leave built up. */
export type AccrueInput = typeof AccrueInput.Type;

/** How much leave of one type somebody has. */
export const Balance = Schema.Struct({
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** What payroll names it by. */
  code: LeaveType.Code,
  /** What it is counted in. */
  unit: LeaveType.Unit,
  /** How much there is. */
  amount: Decimal.Decimal.pipe(PersonalData.annotate("employment")),
});

/** How much leave of one type somebody has. */
export type Balance = typeof Balance.Type;

/** What a statement is of. */
export const StatementInput = Schema.Struct({
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** The days. */
  days: EmploymentContract.Days,
});

/** What a statement is of. */
export type StatementInput = typeof StatementInput.Type;

/** How a balance came about: what there was before some days, each change on them, and what there was after. */
export const Statement = Schema.Struct({
  /** The balance at the end of the day before the first. */
  opening: Decimal.Decimal.pipe(PersonalData.annotate("employment")),
  /** What changed it, by the day, and then in the order that it was recorded. */
  entries: Schema.Array(LeaveEntry),
  /** The balance at the end of the last day. */
  closing: Decimal.Decimal.pipe(PersonalData.annotate("employment")),
});

/** How a balance came about. */
export type Statement = typeof Statement.Type;

/** Leave that a company would have to pay out, and what it is worth. */
export const Liability = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** The leave. */
  leaveTypeId: LeaveType.LeaveTypeId,
  /** What it is counted in. */
  unit: LeaveType.Unit,
  /** How much there is, which may be less than zero. */
  balance: Decimal.Decimal.pipe(PersonalData.annotate("employment")),
  /** What it is worth at the rate they are paid. `None` where no contract covers the day. */
  value: Schema.OptionFromNullOr(Money.Money).pipe(PersonalData.annotate("financial")),
});

/** Leave that a company would have to pay out, and what it is worth. */
export type Liability = typeof Liability.Type;

/** Which entries to find: those that meet every condition given. */
export interface LeaveEntryQuery extends Query.Query<LeaveEntry> {
  /** They are any of these employees'. */
  readonly employeeIds?: ReadonlyArray<Employee.EmployeeId>;
}

/** What some entries come to. */
export const totalOf = (entries: ReadonlyArray<Pick<LeaveEntry, "amount">>) =>
  BigDecimal.sumAll(Array.map(entries, ({ amount }) => amount));

/**
 * The least that a balance comes to at the end of any day, from the day it is
 * the balance of: `later` are the entries after that day, in any order.
 */
export const lowestFrom = (
  balance: BigDecimal.BigDecimal,
  later: ReadonlyArray<Pick<LeaveEntry, "on" | "amount">>,
): BigDecimal.BigDecimal => {
  const byDay = Array.sortWith(
    Record.toEntries(Array.groupBy(later, ({ on }) => on)),
    ([on]) => on,
    O.String,
  );
  const balances = Array.scan(byDay, balance, (before, [, entries]) =>
    BigDecimal.sum(before, totalOf(entries)),
  );
  return Array.reduce(balances, balance, (least, each) => BigDecimal.min(least, each));
};

/** The weeks that a year's pay is for. */
const WEEKS = BigDecimal.fromBigInt(52n);

const count = (value: number) => BigDecimal.fromBigInt(BigInt(value));

/**
 * What an amount of leave is worth at the rate somebody is paid. An hour of a
 * salary is one of 52 weeks of their hours, and a day is an average day that
 * they work: one of five in a week without a pattern. It is `None` for a
 * salary of no hours.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 *
 * const AUD = Currency.make("AUD");
 * const terms = {
 *   hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
 *   pay: {
 *     per: "year" as const,
 *     rate: Money.make(Decimal.make("98800"), AUD),
 *     award: Option.none(),
 *   },
 * };
 *
 * // 50 an hour.
 * const value = LeaveEntry.valueOf(
 *   { amount: Decimal.make("7.6"), unit: "hour" },
 *   terms,
 *   Money.halfEven(AUD),
 * );
 * console.log(Option.map(value, ({ amount }) => Decimal.format(amount, 2))); // Some(Some("380.00"))
 * ```
 */
export const valueOf = (
  { amount, unit }: Pick<Balance, "amount" | "unit">,
  { hours, pay }: Pick<EmploymentContract.Terms, "hours" | "pay">,
  rounding: Rounding.RoundingPolicy,
): Option.Option<Money.Money> => {
  const { days, weeks } = Option.match(hours.pattern, {
    onNone: () => ({ days: 5, weeks: 1 }),
    onSome: (pattern) => ({
      days: Array.reduce(
        pattern.weeks,
        0,
        (sum, week) => sum + Record.size<string, BigDecimal.BigDecimal>(week),
      ),
      weeks: pattern.weeks.length,
    }),
  });
  // What the leave is, as a part of the weeks that are worked: an amount over how many make a week.
  const ofWeek =
    unit === "hour"
      ? { amount, whole: hours.perWeek }
      : { amount: BigDecimal.multiply(amount, count(weeks)), whole: count(days) };
  const fraction =
    pay.per === "year"
      ? { over: ofWeek.amount, under: BigDecimal.multiply(ofWeek.whole, WEEKS) }
      : unit === "hour"
        ? { over: amount, under: Decimal.one }
        : { over: BigDecimal.multiply(ofWeek.amount, hours.perWeek), under: ofWeek.whole };
  return Option.map(
    Decimal.divide(BigDecimal.multiply(fraction.over, pay.rate.amount), fraction.under, rounding),
    (value) => Money.make(value, pay.rate.currency),
  );
};
