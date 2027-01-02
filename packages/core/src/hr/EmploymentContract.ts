/**
 * The employment contract model: the terms somebody is employed on, from day
 * to day.
 *
 * A contract keeps the terms it started on and each variation of them, which
 * says only what it changed, and from when. The terms of a day are worked out
 * ({@link termsOn}): the variations up to that day, one over the other. So a
 * variation that is made late, and takes effect before others, changes what
 * comes after it too, but for what those others changed themselves.
 *
 * See {@link segmentsOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Country from "../Country.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import { fieldsOf } from "../internal/copying.js";
import { patched } from "../internal/crud.js";
import * as Money from "../Money.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";

/** The kind of entity a contract is: what errors, events and policies name. */
export const ENTITY = "EmploymentContract";

/** The id of a contract. */
export const EmploymentContractId = Id.make("EmploymentContractId");

/** The id of a contract. */
export type EmploymentContractId = typeof EmploymentContractId.Type;

/** The id of a variation of a contract. */
export const VariationId = Id.make("EmploymentContractVariationId");

/** The id of a variation of a contract. */
export type VariationId = typeof VariationId.Type;

/** What kind of employment it is. What follows from that is for payroll and leave to say. */
export const EmploymentType = Schema.Literals([
  "full-time",
  "part-time",
  "casual",
  "fixed-term",
  "contractor",
]);

/** What kind of employment it is. */
export type EmploymentType = typeof EmploymentType.Type;

/** A number of hours, zero or more. */
export const Hours = Decimal.Decimal.check(
  Schema.makeFilter((value: BigDecimal.BigDecimal) => !BigDecimal.isNegative(value), {
    identifier: "Hours",
    title: "Hours",
    description: "A number of hours, zero or more",
    expected: "a decimal of zero or more",
  }),
);

/** A number of hours. */
export type Hours = typeof Hours.Type;

const MOST_IN_A_DAY = BigDecimal.fromBigInt(24n);

const DayHours = Schema.optionalKey(
  Decimal.Decimal.check(
    Schema.makeFilter(
      (value: BigDecimal.BigDecimal) =>
        BigDecimal.isPositive(value) && BigDecimal.isLessThanOrEqualTo(value, MOST_IN_A_DAY),
      {
        identifier: "HoursOfADay",
        title: "Hours of a day",
        description: "The hours worked on a day, more than zero and at most 24",
        expected: "a decimal of more than 0 and at most 24",
      },
    ),
  ),
);

/** The hours worked on each day of a week. A day that is left out is not worked. */
export const Week = Schema.Struct({
  /** On Monday. */
  monday: DayHours,
  /** On Tuesday. */
  tuesday: DayHours,
  /** On Wednesday. */
  wednesday: DayHours,
  /** On Thursday. */
  thursday: DayHours,
  /** On Friday. */
  friday: DayHours,
  /** On Saturday. */
  saturday: DayHours,
  /** On Sunday. */
  sunday: DayHours,
});

/** The hours worked on each day of a week. */
export type Week = typeof Week.Type;

/** The days of a week, as `CalendarDate.weekday` counts them. */
const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const satisfies ReadonlyArray<keyof Week>;

/** The most weeks that a pattern may take before it begins again. */
export const maxWeeks = 52;

/** The days somebody works, week after week, and for how long. */
export const WorkPattern = Schema.Struct({
  /** Any day of a week that is the first of `weeks`. It matters only where there are several. */
  firstWeek: CalendarDate.CalendarDate,
  /** The weeks, which begin again after the last: two for a nine-day fortnight. */
  weeks: Schema.NonEmptyArray(Week).check(Schema.isMaxLength(maxWeeks)),
});

/** The days somebody works, week after week, and for how long. */
export type WorkPattern = typeof WorkPattern.Type;

/** How long a week of a pattern is. */
const hoursOfWeek = (week: Week): BigDecimal.BigDecimal =>
  BigDecimal.sumAll(Record.values<string, BigDecimal.BigDecimal>(week));

/** The hours somebody ordinarily works. */
export const WorkingHours = Schema.Struct({
  /** A week, on average: `38`. Zero where none are promised. */
  perWeek: Hours,
  /** On which days, where that is settled. */
  pattern: Schema.OptionFromNullOr(WorkPattern),
}).check(
  Schema.makeFilter(
    ({ perWeek, pattern }) =>
      Option.match(pattern, {
        onNone: () => true,
        onSome: ({ weeks }) =>
          BigDecimal.Equivalence(
            BigDecimal.sumAll(Array.map(weeks, hoursOfWeek)),
            BigDecimal.multiply(perWeek, BigDecimal.fromBigInt(BigInt(weeks.length))),
          ),
      }),
    {
      identifier: "WorkingHours",
      title: "Working hours",
      description: "The hours of a week, and the days they are worked on",
      expected: "a pattern whose weeks come to the hours per week, on average",
    },
  ),
);

/** The hours somebody ordinarily works. */
export type WorkingHours = typeof WorkingHours.Type;

/** The Monday of the week that a day is in. */
const mondayOf = (day: CalendarDate.CalendarDate): CalendarDate.CalendarDate =>
  CalendarDate.addDays(day, -((CalendarDate.weekday(day) + 6) % 7));

/**
 * The hours a pattern has on a day: zero on one that is not worked. It knows
 * of no public holiday.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
 *
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 * const hours = Decimal.make("8");
 * const everyOtherMonday = {
 *   firstWeek: day("2026-02-02"),
 *   weeks: [{ monday: hours }, {}],
 * } as const;
 *
 * const on = (date: string) =>
 *   Decimal.format(EmploymentContract.hoursOn(everyOtherMonday, day(date)), 0);
 * console.log(on("2026-02-02"), on("2026-02-09"), on("2026-02-16")); // Some("8") Some("0") Some("8")
 * ```
 */
export const hoursOn = (
  { firstWeek, weeks }: WorkPattern,
  day: CalendarDate.CalendarDate,
): Hours => {
  const since = CalendarDate.daysBetween(mondayOf(firstWeek), mondayOf(day)) / 7;
  const turn = ((since % weeks.length) + weeks.length) % weeks.length;
  return Option.match(
    Option.all({
      week: Array.get(weeks, turn),
      name: Array.get(WEEKDAYS, CalendarDate.weekday(day)),
    }),
    { onNone: () => Decimal.zero, onSome: ({ week, name }) => week[name] ?? Decimal.zero },
  );
};

/** A fifth. */
const PER_WEEKDAY = Decimal.make("0.2");

/**
 * The hours that somebody ordinarily works on a day: by their pattern, or
 * without one a fifth of the week's on each day from Monday to Friday. It
 * knows of no public holiday.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
 *
 * const hours = { perWeek: Decimal.make("38"), pattern: Option.none() };
 * const on = (day: string) =>
 *   Decimal.format(
 *     EmploymentContract.ordinaryHoursOn(hours, CalendarDate.CalendarDate.make(day)),
 *     1,
 *   );
 *
 * console.log(on("2026-02-02"), on("2026-02-07")); // Some("7.6") Some("0.0")
 * ```
 */
export const ordinaryHoursOn = (
  { perWeek, pattern }: WorkingHours,
  day: CalendarDate.CalendarDate,
): Hours =>
  Option.match(pattern, {
    onNone: () =>
      CalendarDate.weekday(day) % 6 === 0
        ? Decimal.zero
        : BigDecimal.multiply(perWeek, PER_WEEKDAY),
    onSome: (weeks) => hoursOn(weeks, day),
  });

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Something that is kept elsewhere, by the name it has there. */
export const Reference = Text;

/** The classification that pay is set by, in an award or an enterprise agreement. Its rates are kept elsewhere. */
export const AwardClassification = Schema.Struct({
  /** The award or the agreement: `"MA000004"`. */
  award: Reference,
  /** The classification in it: `"Level 2"`. */
  classification: Reference,
});

/** The classification that pay is set by. */
export type AwardClassification = typeof AwardClassification.Type;

/** What somebody is paid: a salary for a year, or a rate for an hour. */
export const Pay = Schema.Struct({
  /** What `rate` is paid for. */
  per: Schema.Literals(["year", "hour"]),
  /** How much, zero or more. */
  rate: Money.Money.check(
    Schema.makeFilter((rate: Money.Money) => !Money.isNegative(rate), {
      identifier: "PayRate",
      title: "Pay rate",
      description: "An amount of money, zero or more",
      expected: "an amount of zero or more",
    }),
  ),
  /** The classification it is set by, if any. */
  award: Schema.OptionFromNullOr(AwardClassification),
});

/** What somebody is paid. */
export type Pay = typeof Pay.Type;

/** How long before the end either side is to say so. */
export const Notice = Schema.Struct({
  /** How many of them. */
  count: Schema.Int.check(Schema.isGreaterThan(0)),
  /** What is counted. */
  unit: Schema.Literals(["day", "week", "month"]),
});

/** How long before the end either side is to say so. */
export type Notice = typeof Notice.Type;

/** Where somebody works, as far as its public holidays and its laws on leave go. */
export const Region = Schema.Struct({
  /** The country. */
  country: Country.CountryCode,
  /** The state or the province: its ISO 3166-2 code without the country, such as `"NSW"`. */
  subdivision: Schema.optionalKey(Text),
});

/** Where somebody works. */
export type Region = typeof Region.Type;

const WorkRegion = Schema.OptionFromNullOr(Region);

/** What somebody is employed on. */
export const Terms = Schema.Struct({
  /** What kind of employment it is. */
  employmentType: EmploymentType,
  /** The hours they ordinarily work. */
  hours: WorkingHours,
  /** What they are paid. */
  pay: Pay.pipe(PersonalData.annotate("financial")),
  /** The pay calendar they are paid by, as payroll names it. */
  payCalendar: Schema.OptionFromNullOr(Reference),
  /** The leave they are entitled to, as the leave rules name it. */
  leaveProfile: Schema.OptionFromNullOr(Reference),
  /** The retirement fund that is paid into for them, as payroll names it. */
  retirementFund: Schema.OptionFromNullOr(Reference),
  /** The last day of their probation. */
  probationEndsOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The notice that either side gives. */
  notice: Schema.OptionFromNullOr(Notice),
  /** Where they work, or `None` for the company's country. */
  region: WorkRegion.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});

/** What somebody is employed on. */
export type Terms = typeof Terms.Type;

/** What a variation changes; what is left out goes on as it was. */
export const Changes = Schema.Struct({
  /** What kind of employment it is. */
  employmentType: Schema.optionalKey(Terms.fields.employmentType),
  /** The hours they ordinarily work, pattern and all. */
  hours: Schema.optionalKey(Terms.fields.hours),
  /** What they are paid, its classification included. */
  pay: Schema.optionalKey(Terms.fields.pay),
  /** The pay calendar, or `None`. */
  payCalendar: Schema.optionalKey(Terms.fields.payCalendar),
  /** The leave they are entitled to, or `None`. */
  leaveProfile: Schema.optionalKey(Terms.fields.leaveProfile),
  /** The retirement fund, or `None`. */
  retirementFund: Schema.optionalKey(Terms.fields.retirementFund),
  /** The last day of their probation, or `None`. */
  probationEndsOn: Schema.optionalKey(Terms.fields.probationEndsOn),
  /** The notice, or `None`. */
  notice: Schema.optionalKey(Terms.fields.notice),
  /** Where they work, or `None` for the company's country. */
  region: Schema.optionalKey(WorkRegion),
});

/** What a variation changes. */
export type Changes = typeof Changes.Type;

/** The name of a term. */
export const Term = Schema.Literals([
  "employmentType",
  "hours",
  "pay",
  "payCalendar",
  "leaveProfile",
  "retirementFund",
  "probationEndsOn",
  "notice",
  "region",
]);

/** The name of a term. */
export type Term = typeof Term.Type;

/** A change of terms from a day on. */
export const Variation = Schema.Struct({
  /** Its id, which `hr.contract.varied` names it by. */
  id: VariationId,
  /** The first day it applies to. */
  effectiveFrom: CalendarDate.CalendarDate,
  /** What it changed. */
  changes: Changes,
});

/** A change of terms from a day on. */
export type Variation = typeof Variation.Type;

/** The terms an employee is employed on, for as long as one contract lasts. */
export class EmploymentContract extends Schema.Class<
  EmploymentContract,
  { readonly brand: unique symbol }
>("@effect-biz/hr/EmploymentContract/EmploymentContract")({
  /** Its id. */
  id: EmploymentContractId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** Its first day. */
  startsOn: CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment")),
  /** Its last day, where that is known. */
  endsOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate).pipe(
    PersonalData.annotate("employment"),
  ),
  /** What it started on. */
  terms: Terms.pipe(PersonalData.annotate("employment")),
  /** What changed since, by the day it took effect, and then in the order it was entered. */
  variations: Schema.Array(Variation).pipe(PersonalData.annotate("employment")),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** Some days on end, both the first and the last included. */
export const Days = Schema.Struct({
  /** The first. */
  from: CalendarDate.CalendarDate,
  /** The last. */
  to: CalendarDate.CalendarDate,
}).check(
  Schema.makeFilter(({ from, to }) => from <= to, {
    identifier: "ContractDays",
    title: "Days",
    description: "Some days on end, the first and the last included",
    expected: "a last day that is not before the first",
  }),
);

/** Some days on end, both the first and the last included. */
export type Days = typeof Days.Type;

/** Days on which one set of terms applied. */
export const Segment = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** Their contract. */
  contractId: EmploymentContractId,
  /** The first day. */
  from: CalendarDate.CalendarDate,
  /** The last day. */
  to: CalendarDate.CalendarDate,
  /** What applied on all of them. */
  terms: Terms.pipe(PersonalData.annotate("employment")),
});

/** Days on which one set of terms applied. */
export type Segment = typeof Segment.Type;

/** What says from when to when something lasts. */
type Lasting = Pick<EmploymentContract, "startsOn" | "endsOn">;

/** What the terms of a day follow from. */
type Contracted = Pick<EmploymentContract, "startsOn" | "endsOn" | "terms" | "variations">;

/** The terms of a day that the contract covers. */
const termsBy = ({ terms, variations }: Contracted, day: CalendarDate.CalendarDate): Terms =>
  Array.reduce(
    Array.filter(variations, ({ effectiveFrom }) => effectiveFrom <= day),
    terms,
    (before, { changes }) => patched(before, changes),
  );

/** What a contract's terms are on a day, unless it has not begun or is over. */
export const termsOn = (
  contract: Contracted,
  day: CalendarDate.CalendarDate,
): Option.Option<Terms> =>
  Employee.isEmployedOn(contract, day) ? Option.some(termsBy(contract, day)) : Option.none();

/** Those of some days that something lasts for. */
const during = (days: Days, { startsOn, endsOn }: Lasting): Option.Option<Days> =>
  Option.liftPredicate(
    {
      from: startsOn > days.from ? startsOn : days.from,
      to: Option.match(endsOn, {
        onNone: () => days.to,
        onSome: (end) => (end < days.to ? end : days.to),
      }),
    },
    ({ from, to }) => from <= to,
  );

/**
 * A contract's terms over some days, split where they changed. It gives
 * nothing for a day that the contract or the employment does not cover, so an
 * employment that ended needs no end to its contract.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
 * import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 *
 * const id = "0190a6e4-1c2d-7abc-8def-0123456789ab";
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 * const hourly = (rate: string) => ({
 *   per: "hour" as const,
 *   rate: Money.make(Decimal.make(rate), Currency.make("AUD")),
 *   award: Option.none(),
 * });
 * const employment = { startsOn: day("2026-02-02"), endsOn: Option.none() };
 *
 * const segments = EmploymentContract.segmentsOf(
 *   {
 *     ...employment,
 *     id: EmploymentContract.EmploymentContractId.make(id),
 *     employeeId: Employee.EmployeeId.make(id),
 *     terms: {
 *       employmentType: "casual",
 *       hours: { perWeek: Decimal.zero, pattern: Option.none() },
 *       pay: hourly("30"),
 *       payCalendar: Option.none(),
 *       leaveProfile: Option.none(),
 *       retirementFund: Option.none(),
 *       probationEndsOn: Option.none(),
 *       notice: Option.none(),
 *       region: Option.none(),
 *     },
 *     variations: [
 *       {
 *         id: EmploymentContract.VariationId.make(id),
 *         effectiveFrom: day("2026-03-16"),
 *         changes: { pay: hourly("32") },
 *       },
 *     ],
 *   },
 *   employment,
 *   { from: day("2026-03-01"), to: day("2026-03-31") },
 * );
 *
 * console.log(segments.map(({ from, to }) => `${from} to ${to}`));
 * // ["2026-03-01 to 2026-03-15", "2026-03-16 to 2026-03-31"]
 * ```
 */
export const segmentsOf = (
  contract: Contracted & Pick<EmploymentContract, "id" | "employeeId">,
  employment: Lasting,
  days: Days,
): ReadonlyArray<Segment> =>
  Option.match(
    Option.flatMap(during(days, contract), (covered) => during(covered, employment)),
    {
      onNone: () => [],
      onSome: ({ from, to }) => {
        const starts = Array.dedupeAdjacent([
          from,
          ...Array.filter(
            Array.map(contract.variations, ({ effectiveFrom }) => effectiveFrom),
            (start) => from < start && start <= to,
          ),
        ]);
        const changing = Array.filter(
          Array.map(starts, (start) => ({ from: start, terms: termsBy(contract, start) })),
          ({ terms }, index) =>
            !Option.exists(Array.get(starts, index - 1), (before) =>
              Equal.equals(termsBy(contract, before), terms),
            ),
        );
        return Array.map(changing, ({ from: first, terms }, index) => ({
          employeeId: contract.employeeId,
          contractId: contract.id,
          from: first,
          to: Option.match(Array.get(changing, index + 1), {
            onNone: () => to,
            onSome: (next) => CalendarDate.addDays(next.from, -1),
          }),
          terms,
        }));
      },
    },
  );

const byEffect = O.mapInput(O.String, ({ effectiveFrom }: Variation): string => effectiveFrom);

/** The terms that are not alike in two sets. */
const differing = (before: Terms, after: Terms): ReadonlyArray<Term> =>
  Array.filter(Term.literals, (term) => !Equal.equals(before[term], after[term]));

/** What a variation comes to. */
export interface Varied {
  /** The contract with the variation, or as it was where that changes nothing. */
  readonly next: EmploymentContract;
  /** The terms that it changes on its first day. */
  readonly changed: ReadonlyArray<Term>;
}

/**
 * A contract with a variation, and the terms that it changes on its first
 * day. Only those are kept of it: to give a term that is so already changes
 * nothing, then or later.
 */
export const varied = (
  contract: EmploymentContract,
  { id, effectiveFrom, changes }: Variation,
): Varied => {
  const before = termsBy(contract, effectiveFrom);
  const changed = differing(before, patched(before, changes));
  if (!Array.isReadonlyArrayNonEmpty(changed)) return { next: contract, changed };
  const kept: Changes = Record.filter<string, unknown>(changes, (_, term) =>
    Array.contains<string>(changed, term),
  );
  return {
    next: new EmploymentContract({
      ...fieldsOf(contract),
      variations: Array.sort(
        [...contract.variations, { id, effectiveFrom, changes: kept }],
        byEffect,
      ),
    }),
    changed,
  };
};

/** Which contracts to find: those that meet every condition given. */
export interface ContractQuery extends Query.Query<EmploymentContract> {
  /** They are any of these employees'. */
  readonly employeeIds?: ReadonlyArray<Employee.EmployeeId>;
  /** They cover this day. */
  readonly inForceOn?: CalendarDate.CalendarDate;
}

/** What starting a contract takes. */
export const StartInput = Schema.Struct({
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** Its first day, on which the company employs them. */
  startsOn: EmploymentContract.fields.startsOn,
  /** Its last day, where it is for a fixed term. */
  endsOn: Schema.optionalKey(CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment"))),
  /** What it starts on. */
  terms: Schema.Struct({
    ...Changes.fields,
    employmentType: Terms.fields.employmentType,
    hours: Terms.fields.hours,
    pay: Terms.fields.pay,
  }).pipe(PersonalData.annotate("employment")),
});

/** What starting a contract takes. */
export type StartInput = typeof StartInput.Type;

/** What varying a contract takes. */
export const VaryInput = Schema.Struct({
  /** The first day that the changes apply to, which may be past or to come. */
  effectiveFrom: CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment")),
  /** What changes. */
  changes: Changes.pipe(PersonalData.annotate("employment")),
});

/** What varying a contract takes. */
export type VaryInput = typeof VaryInput.Type;

/** How a contract ends. */
export const EndInput = Schema.Struct({
  /** Its last day, which may be past or to come. */
  endsOn: CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment")),
});

/** How a contract ends. */
export type EndInput = typeof EndInput.Type;

/** Whose terms to give, and for which days. */
export const BetweenInput = Schema.Struct({
  /** The employees. */
  employeeIds: Schema.Array(Employee.EmployeeId),
  /** The days. */
  days: Days,
});

/** Whose terms to give, and for which days. */
export type BetweenInput = typeof BetweenInput.Type;
