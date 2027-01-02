/**
 * Australia's leave: the rules for the `LeaveRules` port by which it builds
 * up, and the leave types of the National Employment Standards to start with.
 *
 * It loads `./hr`, so it is not in the barrel.
 *
 * See {@link rules} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import type * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type * as Country from "../Country.js";
import * as Decimal from "../Decimal.js";
import type * as EmploymentContract from "../hr/EmploymentContract.js";
import * as LeaveEntry from "../hr/LeaveEntry.js";
import type * as LeaveRules from "../hr/LeaveRules.js";
import type * as LeaveType from "../hr/LeaveType.js";
import * as Rounding from "../Rounding.js";
import * as LongServiceLeave from "./LongServiceLeave.js";

/** The names of the rules. */
export type RuleName = "AU.annual" | "AU.family-violence" | "AU.long-service" | "AU.personal";

/**
 * The `leaveProfile` of a contract for who has a fifth week of annual leave:
 * those whom their award or agreement calls shiftworkers for it, or who meet
 * the Fair Work Act's own description (s 87(3)).
 */
export const SHIFTWORKER = "AU.shiftworker";

const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({ code, reason, details: Option.none() });

const requireUnit = ({ unit }: LeaveRules.Request, needed: LeaveType.Unit) =>
  unit === needed
    ? Effect.void
    : Effect.fail(violation("au.leave-unit", `This leave is counted in ${needed}s`));

const isOfKind =
  (...kinds: ReadonlyArray<EmploymentContract.EmploymentType>) =>
  ({ terms }: LeaveRules.Served) =>
    kinds.includes(terms.employmentType);

/** What of somebody's service is employment in Australia: a contractor's is not. */
const servedHere = (
  { served }: LeaveRules.Request,
  country: Country.CountryCode,
): ReadonlyArray<LeaveRules.Served> =>
  Array.filter(
    served,
    (each) =>
      !isOfKind("contractor")(each) &&
      Option.match(each.terms.region, {
        onNone: () => country === "AU",
        onSome: (region) => region.country === "AU",
      }),
  );

const ACCRUAL = new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 });

/** So many hours of leave for each so many worked, where the first can differ by contract. */
const accrued = (
  served: ReadonlyArray<LeaveRules.Served>,
  leaveOf: (served: LeaveRules.Served) => bigint,
  per: bigint,
): BigDecimal.BigDecimal =>
  Option.getOrElse(
    Decimal.divide(
      BigDecimal.sumAll(
        Array.map(served, (each) =>
          BigDecimal.multiply(each.hours, BigDecimal.fromBigInt(leaveOf(each))),
        ),
      ),
      BigDecimal.fromBigInt(per),
      ACCRUAL,
    ),
    () => Decimal.zero,
  );

/** A rule of the National Employment Standards for so many weeks of leave a year, not for casuals. */
const weeksOfYear =
  (weeksOf: (served: LeaveRules.Served) => bigint, note: string): LeaveRules.Rule =>
  (request) =>
    Effect.as(requireUnit(request, "hour"), [
      {
        kind: "accrual",
        on: request.days.to,
        amount: accrued(
          Array.filter(servedHere(request, request.country), (each) => !isOfKind("casual")(each)),
          weeksOf,
          52n,
        ),
        note,
      },
    ]);

/**
 * The day from which every employer owed paid family and domestic violence
 * leave. Those with 15 employees or more owed it from 1 February 2023: record
 * an adjustment for what they gave before.
 */
const FAMILY_VIOLENCE_FROM = CalendarDate.CalendarDate.make("2023-08-01");

const TEN_DAYS = Decimal.make("10");

/** The days on which somebody's ten days begin again: the first, and each anniversary of when they started. */
const renewals = (
  { startsOn }: LeaveRules.Request["employment"],
  { from, to }: EmploymentContract.Days,
): ReadonlyArray<CalendarDate.CalendarDate> => {
  const first = startsOn < FAMILY_VIOLENCE_FROM ? FAMILY_VIOLENCE_FROM : startsOn;
  const years = CalendarDate.year(to) - CalendarDate.year(startsOn);
  const anniversaries = Array.map(Array.range(0, Math.max(0, years)), (year) =>
    CalendarDate.addMonths(startsOn, 12 * year),
  );

  return Array.filter(
    Array.dedupe([first, ...Array.filter(anniversaries, (day) => day > first)]),
    (day) => from <= day && day <= to,
  );
};

/** Ten days at once, which what is left of the ten before makes way for. */
const familyViolence: LeaveRules.Rule = (request) => {
  const days = renewals(request.employment, request.days);
  const renewed = (on: CalendarDate.CalendarDate): ReadonlyArray<LeaveRules.Due> => {
    const since = Array.findLast(days, (day) => day < on);
    const left = BigDecimal.sum(
      Option.match(since, { onNone: () => request.opening, onSome: () => TEN_DAYS }),
      LeaveEntry.totalOf(
        Array.filter(
          request.entries,
          (entry) => entry.on < on && Option.getOrElse(since, () => entry.on) <= entry.on,
        ),
      ),
    );
    const lost = BigDecimal.max(left, Decimal.zero);
    const note = "Fair Work Act 2009, s 106A";

    return [
      { kind: "forfeiture", on, amount: lost, note },
      // More than ten where somebody was let take more than there was.
      {
        kind: "accrual",
        on,
        amount: BigDecimal.sum(TEN_DAYS, BigDecimal.subtract(lost, left)),
        note,
      },
    ];
  };

  return Effect.as(
    requireUnit(request, "day"),
    Array.isReadonlyArrayNonEmpty(servedHere(request, request.country))
      ? Array.flatMap(days, (on) => renewed(on))
      : [],
  );
};

const isState = Schema.is(LongServiceLeave.State);

/** The state whose Act somebody is under, which has to be in their contract. */
const stateOf = ({ terms }: LeaveRules.Served) =>
  Effect.fromOption(
    Option.filter(
      Option.flatMap(terms.region, ({ subdivision }) => Option.fromUndefinedOr(subdivision)),
      isState,
    ),
    () =>
      violation(
        "au.no-state",
        "Long service leave is a state's law, and the contract names no state or territory",
      ),
  );

/**
 * Long service leave by the hours worked, casuals' too, from the first day.
 * Who leaves before any of it is owed loses it on their last day.
 */
const longService: LeaveRules.Rule = Effect.fnUntraced(function* (request) {
  yield* requireUnit(request, "hour");
  const { days, employment, entries, opening } = request;
  const served = yield* Effect.forEach(
    servedHere(request, request.country),
    (each) => Effect.map(stateOf(each), (state) => ({ ...each, state })),
    { concurrency: 1 },
  );
  const amount = BigDecimal.sumAll(
    Array.map(served, (each) =>
      // 13 weeks for so many years of 52: an hour for each 40 or 60.
      accrued(
        [each],
        () => 1n,
        BigInt(4 * LongServiceLeave.acts[each.state].yearsForThirteenWeeks),
      ),
    ),
  );
  const note = "Long service leave";
  const last = Array.last(Array.sortWith(served, ({ to }): string => to, O.String));
  const lost = Option.flatMap(Option.all({ last, endsOn: employment.endsOn }), (ending) => {
    const { endsOn } = ending;
    const isOwed =
      LongServiceLeave.yearsOf({ from: employment.startsOn, to: endsOn }) >=
      LongServiceLeave.acts[ending.last.state].early.after;
    const left = BigDecimal.sumAll([
      opening,
      amount,
      LeaveEntry.totalOf(Array.filter(entries, ({ on }) => on <= endsOn)),
    ]);

    return !isOwed && days.from <= endsOn && endsOn <= days.to && BigDecimal.isPositive(left)
      ? Option.some({ on: endsOn, left, state: ending.last.state })
      : Option.none();
  });
  const on = Option.match(lost, { onNone: () => days.to, onSome: (each) => each.on });

  return [
    { kind: "accrual" as const, on, amount, note },
    ...Array.map(Option.toArray(lost), ({ left, state }) => ({
      kind: "forfeiture" as const,
      on,
      amount: left,
      note: `Left before long service leave is owed in ${state}`,
    })),
  ];
});

/**
 * The rules by name, for `LeaveRules.layer`: spread them into one record with
 * those of other countries and your own.
 *
 * - `AU.annual`, in hours: 4 weeks for each year of service, or 5 for who has
 *   {@link SHIFTWORKER} in their contract. Fair Work Act 2009, s 87:
 *   https://www.fairwork.gov.au/leave/annual-leave
 * - `AU.personal`, in hours: 10 days of sick and carer's leave, which is a
 *   26th of the year's ordinary hours. Section 96:
 *   https://www.fairwork.gov.au/leave/sick-and-carers-leave/paid-sick-and-carers-leave
 * - `AU.family-violence`, in days: 10 at once, for casuals too, which start
 *   afresh on each anniversary. Section 106A, for all from 1 August 2023:
 *   https://www.fairwork.gov.au/leave/family-and-domestic-violence-leave
 * - `AU.long-service`, in hours: by the Act of the state in the contract's
 *   `region` (`./LongServiceLeave`), casuals too. A contract without one is
 *   refused (`au.no-state`).
 *
 * The first two are for everybody but casuals. Contractors get none of them,
 * and neither does who works in another country.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Leave from "@thomasfosterau/effect-biz/au/Leave";
 * import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
 *
 * const layer = LeaveRules.layer(Leave.rules);
 * const annual = LeaveRules.LeaveRules.use((rules) => rules.ruleNamed("AU.annual"));
 *
 * console.log(Option.isSome(Effect.runSync(annual.pipe(Effect.provide(layer))))); // true
 * ```
 */
export const rules: Record.ReadonlyRecord<RuleName, LeaveRules.Rule> = {
  "AU.annual": weeksOfYear(
    ({ terms }) => (Option.contains(terms.leaveProfile, SHIFTWORKER) ? 5n : 4n),
    "Fair Work Act 2009, s 87",
  ),
  "AU.family-violence": familyViolence,
  "AU.long-service": longService,
  "AU.personal": weeksOfYear(() => 2n, "Fair Work Act 2009, s 96"),
};

/**
 * A company's leave types to start with: the leave of the National Employment
 * Standards, and long service leave. Create each with `LeaveTypes.create`.
 *
 * What is given for each occasion, such as compassionate leave, builds up by
 * no rule, and may be taken without a balance: who approves it sees that it is
 * for no more than the law gives, or that the company is content.
 */
export const types: ReadonlyArray<LeaveType.CreateInput> = [
  {
    code: "annual",
    name: "Annual leave",
    unit: "hour",
    rule: "AU.annual",
    isPaid: true,
    isPaidOut: true,
  },
  {
    code: "personal",
    name: "Sick and carer's leave",
    unit: "hour",
    rule: "AU.personal",
    isPaid: true,
  },
  {
    code: "long-service",
    name: "Long service leave",
    unit: "hour",
    rule: "AU.long-service",
    isPaid: true,
    isPaidOut: true,
  },
  {
    code: "family-violence",
    name: "Family and domestic violence leave",
    unit: "day",
    rule: "AU.family-violence",
    isPaid: true,
  },
  // Two days for each occasion, which casuals have without pay.
  {
    code: "compassionate",
    name: "Compassionate leave",
    unit: "day",
    isPaid: true,
    whenShort: "allow",
  },
  {
    code: "compassionate-unpaid",
    name: "Compassionate leave, unpaid",
    unit: "day",
    isPaid: false,
    whenShort: "allow",
  },
  // Two days for each occasion, for casuals and who has no paid leave left.
  {
    code: "carers-unpaid",
    name: "Carer's leave, unpaid",
    unit: "day",
    isPaid: false,
    whenShort: "allow",
  },
  // Unpaid, and yet annual and personal leave build up in the meantime.
  {
    code: "community-service",
    name: "Community service leave",
    unit: "day",
    isPaid: false,
    countsAsService: true,
    whenShort: "allow",
  },
  // The employer makes up the pay for the first ten days. No superannuation is due on it:
  // https://www.ato.gov.au/businesses-and-organisations/super-for-employers/paying-super-on-payday/what-payments-are-qualifying-earnings
  {
    code: "jury",
    name: "Jury duty",
    unit: "day",
    isPaid: true,
    countsForRetirement: false,
    whenShort: "allow",
  },
  {
    code: "parental-unpaid",
    name: "Parental leave, unpaid",
    unit: "day",
    isPaid: false,
    whenShort: "allow",
  },
];
