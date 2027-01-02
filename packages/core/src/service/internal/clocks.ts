/** What starts, stops and ends a ticket's clocks. Each takes the working hours it counts by. */
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import type * as CalendarDate from "../../CalendarDate.js";
import { fieldsOf } from "../../internal/copying.js";
import * as BusinessHours from "../BusinessHours.js";
import * as ResponseClock from "../ResponseClock.js";
import type * as ResponseTargets from "../ResponseTargets.js";

const { Clock, Clocks } = ResponseClock;

/** A clock with some of its fields changed. */
const changed = (
  clock: ResponseClock.Clock,
  fields: Partial<Pick<ResponseClock.Clock, keyof typeof Clock.fields>>,
): ResponseClock.Clock => new Clock({ ...fieldsOf(clock), ...fields });

/** What a ticket's clocks count by, with the holidays there are. */
const calendarOf = (
  { hours }: ResponseClock.Clocks,
  holidays: ReadonlyArray<CalendarDate.CalendarDate>,
): BusinessHours.Calendar => new BusinessHours.Calendar({ hours, holidays });

const isAfter = Order.isGreaterThan(
  Order.mapInput(Order.Number, (at: DateTime.Utc) => DateTime.toEpochMillis(at)),
);
const isReached = (moment: Option.Option<DateTime.Utc>, at: DateTime.Utc): boolean =>
  Option.exists(moment, (each) => !isAfter(each, at));

const isRunning = ({ runningSince }: ResponseClock.Clock): boolean => Option.isSome(runningSince);
const isMissed = ({ missedAt }: ResponseClock.Clock): boolean => Option.isSome(missedAt);

/** Starts a clock that is stopped. One that was missed stays so, and due when it was. */
const run = (
  calendar: BusinessHours.Calendar,
  clock: ResponseClock.Clock,
  at: DateTime.Utc,
): ResponseClock.Clock => {
  const { allowed, warnBefore, used, warnedAt, missedAt } = clock;
  const moment = (left: number) => BusinessHours.after(calendar, at, left - used);
  const isQuiet = Option.isSome(warnedAt) || Option.isSome(missedAt);
  return changed(clock, {
    runningSince: Option.some(at),
    dueAt: Option.orElse(missedAt, () => Option.some(moment(BusinessHours.minutes(allowed)))),
    warnAt: Option.map(
      Option.filter(warnBefore, () => !isQuiet),
      (before) => moment(BusinessHours.minutes(allowed - before)),
    ),
    doneAt: Option.none(),
  });
};

/** What a running clock has used, up to a moment. */
const usedBy = (
  calendar: BusinessHours.Calendar,
  { used, runningSince }: ResponseClock.Clock,
  at: DateTime.Utc,
): number =>
  used +
  Option.match(runningSince, {
    onNone: () => 0,
    onSome: (since) => BusinessHours.between(calendar, since, at),
  });

/** A clock whose time was up before it was noticed. */
const missed = (clock: ResponseClock.Clock): ResponseClock.Clock =>
  changed(clock, { missedAt: clock.dueAt, warnAt: Option.none() });

/** Stops a clock that runs. What is done at the very moment it is due is in time. */
const stop = (
  calendar: BusinessHours.Calendar,
  clock: ResponseClock.Clock,
  at: DateTime.Utc,
): ResponseClock.Clock => {
  const isLate = !isMissed(clock) && Option.exists(clock.dueAt, (due) => isAfter(at, due));
  return changed(isLate ? missed(clock) : clock, {
    used: usedBy(calendar, clock, at),
    runningSince: Option.none(),
    dueAt: Option.none(),
    warnAt: Option.none(),
  });
};

/** What a ticket does to its clocks when it goes on. */
export interface Step {
  /** Whether it waits on staff from then on. */
  readonly isWaiting: boolean;
  /** Whether staff have answered it, or it is finished. */
  readonly isAnswered: boolean;
  /** Whether it is resolved or closed. */
  readonly isFinished: boolean;
}

const moved = (
  calendar: BusinessHours.Calendar,
  clock: ResponseClock.Clock,
  at: DateTime.Utc,
  { isWaiting, isDone }: { readonly isWaiting: boolean; readonly isDone: boolean },
): ResponseClock.Clock => {
  if (isWaiting && !isDone) return isRunning(clock) ? clock : run(calendar, clock, at);
  const stopped = isRunning(clock) ? stop(calendar, clock, at) : clock;
  return isDone && Option.isNone(stopped.doneAt)
    ? changed(stopped, { doneAt: Option.some(at) })
    : stopped;
};

/** The clocks once the ticket has gone on. The first answer is given once; a resolution can be undone. */
export const step = (
  clocks: ResponseClock.Clocks,
  holidays: ReadonlyArray<CalendarDate.CalendarDate>,
  at: DateTime.Utc,
  { isWaiting, isAnswered, isFinished }: Step,
): ResponseClock.Clocks => {
  const { targetId, hours, firstResponse, resolution } = clocks;
  const calendar = calendarOf(clocks, holidays);
  return new Clocks({
    targetId,
    hours,
    firstResponse: Option.map(firstResponse, (clock) =>
      Option.isSome(clock.doneAt)
        ? clock
        : moved(calendar, clock, at, { isWaiting, isDone: isAnswered }),
    ),
    resolution: Option.map(resolution, (clock) =>
      moved(calendar, clock, at, { isWaiting, isDone: isFinished }),
    ),
  });
};

const clockOf = (
  allowed: number,
  warnBefore: Option.Option<number>,
  used = 0,
): ResponseClock.Clock =>
  new Clock({
    allowed,
    warnBefore,
    used,
    runningSince: Option.none(),
    dueAt: Option.none(),
    warnAt: Option.none(),
    warnedAt: Option.none(),
    missedAt: Option.none(),
    doneAt: Option.none(),
  });

/** What a ticket is given a target by. */
export interface Aim {
  /** The target; `None` when no target is for it. */
  readonly target: Option.Option<ResponseTargets.Target>;
  /** The hours it counts by. */
  readonly calendar: BusinessHours.Calendar;
  /** When. */
  readonly at: DateTime.Utc;
}

/** The clocks of a ticket that is opened. */
export const start = ({ target, calendar, at }: Aim): Option.Option<ResponseClock.Clocks> =>
  Option.map(target, ({ id, firstResponse, resolution, warnBefore }) => {
    const started = (allowed: number) => run(calendar, clockOf(allowed, warnBefore), at);
    return new Clocks({
      targetId: id,
      hours: calendar.hours,
      firstResponse: Option.map(firstResponse, started),
      resolution: Option.map(resolution, started),
    });
  });

/**
 * The clocks of an unfinished ticket that is given a target anew. What was
 * used counts towards it, and a first answer that was given stays as it was.
 * A miss is forgotten if by the new target there is time left. A ticket that
 * had no clock begins one now.
 */
export const retarget = (
  before: Option.Option<ResponseClock.Clocks>,
  /** The holidays of the hours that the clocks have counted by so far. */
  holidays: ReadonlyArray<CalendarDate.CalendarDate>,
  { target, calendar, at }: Aim,
  { isWaiting, isAnswered }: Pick<Step, "isWaiting" | "isAnswered">,
): Option.Option<ResponseClock.Clocks> =>
  Option.map(target, ({ id, firstResponse, resolution, warnBefore }) => {
    const renewed = (kind: "firstResponse" | "resolution", allowed: number) => {
      const old = Option.flatMap(before, (clocks) => clocks[kind]);
      const used = Option.match(Option.all([before, old]), {
        onNone: () => 0,
        onSome: ([clocks, clock]) => usedBy(calendarOf(clocks, holidays), clock, at),
      });
      const fresh = clockOf(allowed, warnBefore, used);
      const isUp = used >= BusinessHours.minutes(allowed);
      const clock = changed(fresh, {
        ...(isUp && {
          warnedAt: Option.flatMap(old, ({ warnedAt }) => warnedAt),
          missedAt: Option.flatMap(old, ({ missedAt }) => missedAt),
        }),
      });
      return isWaiting ? run(calendar, clock, at) : clock;
    };
    const answer = Option.flatMap(before, (clocks) => clocks.firstResponse);
    return new Clocks({
      targetId: id,
      hours: calendar.hours,
      firstResponse:
        isAnswered || Option.exists(answer, ({ doneAt }) => Option.isSome(doneAt))
          ? answer
          : Option.map(firstResponse, (allowed) => renewed("firstResponse", allowed)),
      resolution: Option.map(resolution, (allowed) => renewed("resolution", allowed)),
    });
  });

/** Something to tell staff of a clock. */
export interface Alert {
  readonly kind: ResponseClock.Kind;
  readonly alert: "near" | "missed";
  readonly dueAt: DateTime.Utc;
}

const alertOf = (clock: ResponseClock.Clock, at: DateTime.Utc): Option.Option<Alert["alert"]> => {
  if (!isRunning(clock) || isMissed(clock)) return Option.none();
  return isReached(clock.dueAt, at)
    ? Option.some("missed")
    : Option.map(
        Option.filter(clock.warnAt, () => isReached(clock.warnAt, at)),
        () => "near",
      );
};

/** The clocks once staff have been told what there is to tell. */
export const announce = (
  { targetId, hours, firstResponse, resolution }: ResponseClock.Clocks,
  at: DateTime.Utc,
): ResponseClock.Clocks => {
  const told = Option.map((clock: ResponseClock.Clock) =>
    Option.match(alertOf(clock, at), {
      onNone: () => clock,
      onSome: (alert) =>
        alert === "missed"
          ? missed(clock)
          : changed(clock, { warnAt: Option.none(), warnedAt: Option.some(at) }),
    }),
  );
  return new Clocks({
    targetId,
    hours,
    firstResponse: told(firstResponse),
    resolution: told(resolution),
  });
};

const freshAlert = (
  [kind, clock]: readonly [ResponseClock.Kind, ResponseClock.Clock],
  was: Option.Option<ResponseClock.Clock>,
): Option.Option<Alert> => {
  const isNew = (field: "warnedAt" | "missedAt") =>
    Option.isSome(clock[field]) && !Option.exists(was, (each) => Option.isSome(each[field]));
  const told = (alert: Alert["alert"], moment: Option.Option<DateTime.Utc>) =>
    Option.map(moment, (dueAt): Alert => ({ kind, alert, dueAt }));
  if (isNew("missedAt")) return told("missed", clock.missedAt);
  return isNew("warnedAt") ? told("near", clock.dueAt) : Option.none();
};

const entriesOf = (clocks: Option.Option<ResponseClock.Clocks>) =>
  Array.flatMap(Option.toArray(clocks), ResponseClock.entries);

/** What a change of the clocks is to tell staff: each warning and miss that was not there before. */
export const alertsOf = (
  before: Option.Option<ResponseClock.Clocks>,
  next: Option.Option<ResponseClock.Clocks>,
): ReadonlyArray<Alert> => {
  const old = entriesOf(before);
  return Array.getSomes(
    Array.map(entriesOf(next), (entry) =>
      freshAlert(
        entry,
        Option.map(
          Array.findFirst(old, ([kind]) => kind === entry[0]),
          ([, clock]) => clock,
        ),
      ),
    ),
  );
};
