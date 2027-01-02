/**
 * When the work of a routing is done, and what that leaves work centres to do.
 * It asks which days are worked, and reads nothing else.
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import type * as Unit from "../../catalogue/Unit.js";
import * as Decimal from "../../Decimal.js";
import type * as LeadTime from "../LeadTime.js";
import * as Rounding from "../../Rounding.js";
import type * as Routing from "../Routing.js";
import type * as WorkCentre from "../WorkCentre.js";
import type * as WorkLoad from "../WorkLoad.js";
import * as Fraction from "./fraction.js";
import * as Routings from "./routing.js";
import { violation } from "./violation.js";

/** How many days of the calendar the work may go over: ten years. */
const furthest = 3653;

const policy = /* @__PURE__ */ new Rounding.RoundingPolicy({ mode: "half-even", scale: 8 });

const minutesOf = (fraction: Fraction.Fraction): BigDecimal.BigDecimal => {
  const { numerator, denominator } = Fraction.toRatio(fraction);
  return Option.getOrElse(Decimal.divide(numerator, denominator, policy), () => Decimal.zero);
};

/** Whether a day is worked in a state or province, or in the whole of the company's country. */
export type IsWorked = (
  day: CalendarDate.CalendarDate,
  subdivision: Option.Option<string>,
) => Effect.Effect<boolean, BizError.Unavailable>;

/** Which way the days are gone through: on from the first, or back from the last. */
type Direction = 1 | -1;

/** Where the work has got to. */
interface Place {
  readonly day: CalendarDate.CalendarDate;
  /** How much of the day's work has gone, from the side that the work comes from. */
  readonly gone: Fraction.Fraction;
  /** How many days it has gone over. */
  readonly passed: number;
}

/** A part of a work centre's day that work takes. */
interface Part {
  readonly day: CalendarDate.CalendarDate;
  readonly part: Fraction.Fraction;
}

const nextDay = (
  { day, passed }: Place,
  direction: Direction,
): Result.Result<Place, BizError.BusinessRuleViolation> => {
  // `CalendarDate` has four digits for the year.
  const last = direction === 1 ? "9999-12-31" : "0000-01-01";
  return passed >= furthest || day === last
    ? Result.fail(violation("too-long", "The work goes on for more than ten years"))
    : Result.succeed({
        day: CalendarDate.addDays(day, direction),
        gone: Fraction.zero,
        passed: passed + 1,
      });
};

/** Takes so many days' work at a work centre, a day at a time. */
const take = (
  isWorked: IsWorked,
  centre: WorkCentre.WorkCentre,
  direction: Direction,
  place: Place,
  left: Fraction.Fraction,
  parts: ReadonlyArray<Part> = [],
): Effect.Effect<
  { readonly place: Place; readonly parts: ReadonlyArray<Part> },
  BizError.BusinessRuleViolation | BizError.Unavailable
> => {
  if (Fraction.isZero(left)) return Effect.succeed({ place, parts });
  const goOn = (rest: Fraction.Fraction, taken: ReadonlyArray<Part>) =>
    Effect.flatMap(Effect.fromResult(nextDay(place, direction)), (next) =>
      take(isWorked, centre, direction, next, rest, taken),
    );
  const free = Fraction.minus(Fraction.one, place.gone);
  if (Fraction.isZero(free)) return goOn(left, parts);
  return Effect.flatMap(isWorked(place.day, centre.subdivision), (worked) => {
    if (!worked) return goOn(left, parts);
    return Fraction.isWithin(left, free)
      ? Effect.succeed({
          place: { ...place, gone: Fraction.sum(place.gone, left) },
          parts: Array.append(parts, { day: place.day, part: left }),
        })
      : goOn(Fraction.minus(left, free), Array.append(parts, { day: place.day, part: free }));
  });
};

/** How long a work centre works on a working day, at one station. */
const dayOf = ({ hoursPerDay }: WorkCentre.WorkCentre): Fraction.Fraction =>
  Fraction.over({
    numerator: BigDecimal.multiply(hoursPerDay, BigDecimal.fromBigInt(60n)),
    denominator: Decimal.one,
  });

/** What one operation takes. */
interface Step {
  readonly operation: Routing.Operation;
  readonly centre: WorkCentre.WorkCentre;
  readonly minutes: {
    readonly queue: Fraction.Fraction;
    readonly work: Fraction.Fraction;
    readonly move: Fraction.Fraction;
  };
}

/** What is made by a routing, and when. */
export interface Making {
  readonly routing: Routing.Routing;
  /** How many times the routing's own quantity is made. */
  readonly times: Unit.Ratio;
  /** The first day it may be worked on, or the last. */
  readonly day: CalendarDate.CalendarDate;
  readonly direction: Direction;
}

const given = (minutes: BigDecimal.BigDecimal): Fraction.Fraction =>
  Fraction.over({ numerator: minutes, denominator: Decimal.one });

const stepOf = (
  operation: Routing.Operation,
  centre: WorkCentre.WorkCentre,
  times: Unit.Ratio,
): Step => {
  const { setupMinutes, runMinutes, queueMinutes, moveMinutes } = operation;
  const numerator = BigDecimal.sum(
    BigDecimal.multiply(setupMinutes, times.denominator),
    BigDecimal.multiply(runMinutes, times.numerator),
  );
  return {
    operation,
    centre,
    minutes: {
      queue: given(queueMinutes),
      work: Fraction.over(Routings.atCentre({ numerator, denominator: times.denominator }, centre)),
      move: given(moveMinutes),
    },
  };
};

/** An operation, and the days that it takes. */
interface Done extends Step {
  /** Where its setup and run are, in order. */
  readonly parts: ReadonlyArray<Part>;
  /** The first and last day of its setup and run. */
  readonly startsOn: CalendarDate.CalendarDate;
  readonly endsOn: CalendarDate.CalendarDate;
}

/** How far a schedule has got. */
interface Walked {
  readonly place: Place;
  readonly parts: ReadonlyArray<Part>;
  readonly done: ReadonlyArray<Done>;
}

/** What is made, and the days that it takes. */
export interface Scheduled {
  readonly routing: Routing.Routing;
  readonly startsOn: CalendarDate.CalendarDate;
  readonly endsOn: CalendarDate.CalendarDate;
  readonly operations: ReadonlyArray<Done>;
}

const ordered = <A>(items: ReadonlyArray<A>, direction: Direction): ReadonlyArray<A> =>
  direction === 1 ? items : Array.reverse(items);

/** The first and the last day of some parts that are in order, or else the day given. */
const spanOf = (parts: ReadonlyArray<Part>, otherwise: CalendarDate.CalendarDate) => {
  const dayIn = (part: Option.Option<Part>) =>
    Option.match(part, { onNone: () => otherwise, onSome: ({ day }) => day });
  return { startsOn: dayIn(Array.head(parts)), endsOn: dayIn(Array.last(parts)) };
};

/** Puts the operations of a routing one after another, each through the working days of its work centre. */
export const schedule = Effect.fnUntraced(function* (
  { routing, times, day, direction }: Making,
  centres: Routings.Centres,
  isWorked: IsWorked,
) {
  const steps = yield* Effect.fromResult(
    Result.all(
      Array.map(routing.operations, (operation) =>
        Result.map(Routings.centreIn(centres, operation.workCentreId), (centre) =>
          stepOf(operation, centre, times),
        ),
      ),
    ),
  );
  const start: Walked = { place: { day, gone: Fraction.zero, passed: 0 }, parts: [], done: [] };
  const walked = yield* Effect.reduce(
    ordered(steps, direction),
    () => start,
    Effect.fnUntraced(function* (so, step) {
      const { centre, minutes } = step;
      const length = dayOf(centre);
      const through = (place: Place, phase: Fraction.Fraction) =>
        take(
          isWorked,
          centre,
          direction,
          place,
          Fraction.times(phase, {
            numerator: length.denominator,
            denominator: length.numerator,
          }),
        );
      const [before, after] = ordered([minutes.queue, minutes.move], direction);
      const waited = yield* through(so.place, before ?? Fraction.zero);
      const worked = yield* through(waited.place, minutes.work);
      const moved = yield* through(worked.place, after ?? Fraction.zero);
      const parts = ordered(worked.parts, direction);

      return {
        place: moved.place,
        parts: [...so.parts, ...waited.parts, ...worked.parts, ...moved.parts],
        done: Array.append(so.done, { ...step, parts, ...spanOf(parts, waited.place.day) }),
      };
    }),
  );
  const scheduled: Scheduled = {
    routing,
    ...spanOf(ordered(walked.parts, direction), day),
    operations: ordered(walked.done, direction),
  };

  return scheduled;
});

/** What a schedule says of how long it takes. */
export const leadTimeOf = ({
  routing,
  startsOn,
  endsOn,
  operations,
}: Scheduled): LeadTime.LeadTime => ({
  variantId: routing.variantId,
  routingId: routing.id,
  startsOn,
  endsOn,
  minutes: minutesOf(
    Array.reduce(operations, Fraction.zero, (all, { minutes: { queue, work, move } }) =>
      Fraction.sum(all, Fraction.sum(queue, Fraction.sum(work, move))),
    ),
  ),
  operations: Array.map(operations, ({ operation, centre, minutes, ...days }) => ({
    operation: operation.code,
    workCentreId: centre.id,
    startsOn: days.startsOn,
    endsOn: days.endsOn,
    minutes: minutesOf(minutes.work),
  })),
});

const daysFrom = (
  from: CalendarDate.CalendarDate,
  until: CalendarDate.CalendarDate,
): ReadonlyArray<CalendarDate.CalendarDate> =>
  Array.unfold(from, (day) =>
    day > until ? Option.none() : Option.some([day, CalendarDate.addDays(day, 1)] as const),
  );

const total = (fractions: ReadonlyArray<Fraction.Fraction>): Fraction.Fraction =>
  Array.reduce(fractions, Fraction.zero, Fraction.sum);

/** What one work centre has to do on each day of a period that it works. */
const loadOn = Effect.fnUntraced(function* (
  centre: WorkCentre.WorkCentre,
  parts: ReadonlyArray<Part>,
  days: ReadonlyArray<CalendarDate.CalendarDate>,
  isWorked: IsWorked,
) {
  const length = dayOf(centre);
  const capacity = Fraction.times(length, {
    numerator: globalThis.BigInt(centre.stations),
    denominator: 1n,
  });
  const byDay = Array.groupBy(parts, ({ day }): string => day);
  const worked = yield* Effect.filter(days, (day) => isWorked(day, centre.subdivision));
  const each = Array.map(worked, (on) => ({
    on,
    load: Fraction.times(length, total(Array.map(byDay[on] ?? [], ({ part }) => part))),
  }));
  const load: WorkLoad.CentreLoad = {
    workCentreId: centre.id,
    loadMinutes: minutesOf(total(Array.map(each, (one) => one.load))),
    capacityMinutes: minutesOf(total(Array.map(each, () => capacity))),
    days: Array.map(each, (one) => ({
      on: one.on,
      loadMinutes: minutesOf(one.load),
      capacityMinutes: minutesOf(capacity),
    })),
  };

  return load;
});

const byCode = Order.mapInput(Order.String, ({ code }: WorkCentre.WorkCentre): string => code);

/** What the work leaves each of these work centres to do in a period, by their codes. */
export const loadOf = Effect.fnUntraced(function* (
  { from, until }: Pick<WorkLoad.LoadInput, "from" | "until">,
  scheduled: ReadonlyArray<Scheduled>,
  centres: ReadonlyArray<WorkCentre.WorkCentre>,
  isWorked: IsWorked,
) {
  const days = daysFrom(from, until);
  const done = Array.flatMap(scheduled, ({ operations }) => operations);
  const loads: WorkLoad.WorkLoad = {
    from,
    until,
    centres: yield* Effect.forEach(
      Array.sort(centres, byCode),
      (centre) =>
        loadOn(
          centre,
          Array.flatMap(done, (one) => (one.centre.id === centre.id ? one.parts : [])),
          days,
          isWorked,
        ),
      { concurrency: 1 },
    ),
  };

  return loads;
});
