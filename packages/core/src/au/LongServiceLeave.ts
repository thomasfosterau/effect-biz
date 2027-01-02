/**
 * Long service leave by state and territory: how much there is after so much
 * service, when it can be taken, and what is owed when the employment ends.
 *
 * It is for who is under the general Act of a state. An older federal award,
 * an enterprise agreement or a portable scheme, such as that of the building
 * industry, can take its place.
 *
 * See {@link owedOnLeaving} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as Rounding from "../Rounding.js";

/** The states and territories, each with an Act of its own. */
export const State = Schema.Literals(["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"]);

/** A state or a territory. */
export type State = typeof State.Type;

/**
 * How an employment ended, as far as the Acts tell it apart. A
 * `necessary-resignation` is one for illness, incapacity, or a domestic or
 * other pressing necessity; `performance` is a dismissal for what somebody did
 * or could not do, short of `misconduct` that is serious and wilful; and
 * `dismissal` is one for any other reason, or an unfair one.
 */
export const Leaving = Schema.Literals([
  "resignation",
  "resignation-without-notice",
  "necessary-resignation",
  "retirement",
  "death",
  "redundancy",
  "dismissal",
  "performance",
  "misconduct",
]);

/** How an employment ended, as far as the Acts tell it apart. */
export type Leaving = typeof Leaving.Type;

/** What of somebody's service counts: all of it, or the months or years that are complete. */
export type Counted = "days" | "months" | "years";

/** What the Act of a state says. */
export interface Act {
  /** The years that 13 weeks of leave are for: 8 2/3 weeks for ten years are 13 for fifteen. */
  readonly yearsForThirteenWeeks: 10 | 15;
  /** The years after which it can first be taken. */
  readonly first: number;
  /** The years after which there is more each time, or none where it grows by the day. */
  readonly every: Option.Option<number>;
  /** The years from which it grows by the day after all, if so. */
  readonly dailyFrom: Option.Option<number>;
  /** What is owed to who leaves before `first`. */
  readonly early: {
    /** The years it takes. */
    readonly after: number;
    /** The ways of leaving that it is owed for. */
    readonly for: ReadonlyArray<Leaving>;
    /** What of the service counts. */
    readonly counted: Counted;
  };
  /** What of the service counts for who leaves later. */
  readonly counted: Counted;
  /** Whether who is dismissed for misconduct then gets only what could be taken. */
  readonly misconductLosesRest: boolean;
}

const ALL = Leaving.literals;
const but = (...excluded: ReadonlyArray<Leaving>): ReadonlyArray<Leaving> =>
  Array.filter(ALL, (way) => !Array.contains(excluded, way));

/** Leaving by the employer's doing, short of misconduct, and dying. */
const NOT_THEIR_CHOICE = ["death", "redundancy", "dismissal", "performance"] as const;

/**
 * What each Act says, read on 2 January 2027.
 *
 * - ACT, Long Service Leave Act 1976: https://worksafe.act.gov.au/laws-and-compliance/long-service-leave/guidance-material
 * - NSW, Long Service Leave Act 1955: https://www.nsw.gov.au/employment/rights-responsibilities/leave/long-service-leave
 * - NT, Long Service Leave Act 1981, ss 8 and 10: https://nt.gov.au/employ/for-employees-in-nt/long-service-leave
 * - QLD, Industrial Relations Act 2016: https://www.business.qld.gov.au/running-business/employing/legal-obligations/long-service-leave/entitlements
 * - SA, Long Service Leave Act 1987: https://safework.sa.gov.au/workers/wages-and-conditions/long-service-leave/accruing-leave
 * - TAS, Long Service Leave Act 1976, s 8: https://worksafe.tas.gov.au/topics/laws-and-compliance/long-service-leave/pro-rata-long-service-leave
 * - VIC, Long Service Leave Act 2018, in force from 1 November 2018: https://www.vic.gov.au/comprehensive-guide-victorian-long-service-leave-act-2018
 * - WA, Long Service Leave Act 1958: https://www.wa.gov.au/organisation/private-sector-labour-relations/overview-of-long-service-leave-wa
 */
export const acts: Record.ReadonlyRecord<State, Act> = {
  ACT: {
    yearsForThirteenWeeks: 15,
    first: 7,
    every: Option.some(1),
    dailyFrom: Option.none(),
    early: {
      after: 5,
      for: ["necessary-resignation", "retirement", ...NOT_THEIR_CHOICE],
      counted: "months",
    },
    counted: "years",
    misconductLosesRest: false,
  },
  NSW: {
    yearsForThirteenWeeks: 15,
    first: 10,
    every: Option.some(5),
    dailyFrom: Option.none(),
    early: { after: 5, for: ["necessary-resignation", ...NOT_THEIR_CHOICE], counted: "days" },
    counted: "days",
    misconductLosesRest: false,
  },
  NT: {
    yearsForThirteenWeeks: 10,
    first: 10,
    every: Option.some(5),
    dailyFrom: Option.none(),
    early: {
      after: 7,
      for: ["necessary-resignation", "retirement", ...NOT_THEIR_CHOICE],
      counted: "years",
    },
    counted: "years",
    misconductLosesRest: true,
  },
  QLD: {
    yearsForThirteenWeeks: 15,
    first: 10,
    every: Option.some(5),
    dailyFrom: Option.some(15),
    early: {
      after: 7,
      for: ["necessary-resignation", "death", "redundancy", "dismissal"],
      counted: "days",
    },
    counted: "days",
    misconductLosesRest: false,
  },
  SA: {
    yearsForThirteenWeeks: 10,
    first: 10,
    every: Option.some(1),
    dailyFrom: Option.none(),
    early: {
      after: 7,
      for: but("misconduct", "resignation-without-notice"),
      counted: "years",
    },
    counted: "years",
    misconductLosesRest: false,
  },
  TAS: {
    yearsForThirteenWeeks: 15,
    first: 10,
    every: Option.some(5),
    dailyFrom: Option.none(),
    early: {
      after: 7,
      for: ["necessary-resignation", "retirement", ...NOT_THEIR_CHOICE],
      counted: "days",
    },
    counted: "days",
    misconductLosesRest: false,
  },
  VIC: {
    yearsForThirteenWeeks: 15,
    first: 7,
    every: Option.none(),
    dailyFrom: Option.none(),
    early: { after: 7, for: ALL, counted: "days" },
    counted: "days",
    misconductLosesRest: false,
  },
  WA: {
    yearsForThirteenWeeks: 15,
    first: 10,
    every: Option.some(5),
    dailyFrom: Option.none(),
    early: { after: 7, for: but("misconduct"), counted: "days" },
    counted: "years",
    misconductLosesRest: true,
  },
};

/** How long somebody has worked for an employer without a break that ends their service. */
export interface Service {
  /** The first day. */
  readonly from: CalendarDate.CalendarDate;
  /** The last day, or the day that it is asked for. */
  readonly to: CalendarDate.CalendarDate;
  /**
   * The days in between that don't count as service, weekends included: most
   * unpaid leave. Which ones don't is for each Act to say.
   */
  readonly daysNotCounted?: number;
}

/** Service in complete months, and the days over. */
interface Length {
  readonly months: number;
  readonly days: number;
}

const lengthOf = ({ from, to, daysNotCounted = 0 }: Service): Length => {
  const start = CalendarDate.addDays(from, daysNotCounted);
  const end = CalendarDate.addDays(to, 1);
  const most = Math.max(0, Math.floor(CalendarDate.daysBetween(start, end) / 28));
  const monthsBefore = (months: number): number =>
    months === 0 || CalendarDate.addMonths(start, months) <= end
      ? months
      : monthsBefore(months - 1);
  const months = monthsBefore(most);

  return {
    months,
    days: Math.max(0, CalendarDate.daysBetween(CalendarDate.addMonths(start, months), end)),
  };
};

/**
 * The years of service that are complete, without the days that don't count.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as LongServiceLeave from "@thomasfosterau/effect-biz/au/LongServiceLeave";
 *
 * const service = {
 *   from: CalendarDate.CalendarDate.make("2016-07-01"),
 *   to: CalendarDate.CalendarDate.make("2026-06-30"),
 * };
 * console.log(LongServiceLeave.yearsOf(service)); // 10
 * console.log(LongServiceLeave.yearsOf({ ...service, daysNotCounted: 1 })); // 9
 * ```
 */
export const yearsOf = (service: Service): number => Math.floor(lengthOf(service).months / 12);

const WEEKS = new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 });

const whole = (value: number): BigDecimal.BigDecimal => BigDecimal.fromBigInt(BigInt(value));

/** The weeks for some service, to 4 digits after the point. */
const weeksFor = (
  { yearsForThirteenWeeks }: Act,
  { months, days }: Length,
): BigDecimal.BigDecimal =>
  Option.getOrElse(
    Decimal.divide(
      whole(13 * (months * 365 + days * 12)),
      whole(yearsForThirteenWeeks * 12 * 365),
      WEEKS,
    ),
    () => Decimal.zero,
  );

const inYears = (years: number): Length => ({ months: years * 12, days: 0 });

const counting = (length: Length, counted: Counted): Length =>
  Match.value(counted).pipe(
    Match.when("days", () => length),
    Match.when("months", () => ({ ...length, days: 0 })),
    Match.when("years", () => inYears(Math.floor(length.months / 12))),
    Match.exhaustive,
  );

/** The weeks that can be taken: for the years up to the last time that there was more. */
const takeable = (act: Act, length: Length): BigDecimal.BigDecimal => {
  const years = Math.floor(length.months / 12);
  const isDaily = Option.exists(act.dailyFrom, (from) => years >= from);
  const reached = Option.match(act.every, {
    onNone: () => length,
    onSome: (every) =>
      isDaily ? length : inYears(act.first + Math.floor((years - act.first) / every) * every),
  });

  return years < act.first ? Decimal.zero : weeksFor(act, reached);
};

/**
 * The weeks of leave that somebody can take after some service, before what
 * they have taken already: none until the Act's first number of years.
 */
export const available = (state: State, service: Service): BigDecimal.BigDecimal =>
  takeable(acts[state], lengthOf(service));

/**
 * The weeks that are owed when an employment ends, before what was taken
 * already. Each is worth a week of ordinary pay, which the Acts also define.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as LongServiceLeave from "@thomasfosterau/effect-biz/au/LongServiceLeave";
 *
 * // Eight and a half years.
 * const service = {
 *   from: CalendarDate.CalendarDate.make("2018-07-01"),
 *   to: CalendarDate.CalendarDate.make("2026-12-31"),
 * };
 * const weeks = (state: LongServiceLeave.State, leaving: LongServiceLeave.Leaving) =>
 *   Decimal.format(LongServiceLeave.owedOnLeaving(state, service, leaving), 4);
 *
 * console.log(weeks("SA", "resignation")); // Some("10.4000")
 * console.log(weeks("VIC", "resignation")); // Some("7.3667")
 * console.log(weeks("NSW", "resignation")); // Some("0.0000")
 * console.log(weeks("NSW", "redundancy")); // Some("7.3667")
 * ```
 */
export const owedOnLeaving = (
  state: State,
  service: Service,
  leaving: Leaving,
): BigDecimal.BigDecimal => {
  const act = acts[state];
  const length = lengthOf(service);
  const years = Math.floor(length.months / 12);
  if (years >= act.first) {
    return leaving === "misconduct" && act.misconductLosesRest
      ? takeable(act, length)
      : weeksFor(act, counting(length, act.counted));
  }
  return years >= act.early.after && Array.contains(act.early.for, leaving)
    ? weeksFor(act, counting(length, act.early.counted))
    : Decimal.zero;
};
