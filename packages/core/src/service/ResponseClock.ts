/**
 * How long staff have to answer a ticket and to resolve it, as the ticket
 * keeps it: two {@link Clock}s, which run while the ticket waits on staff.
 *
 * They are written only by a ticket's own commands. Which targets they have
 * is for `./ResponseTargets`.
 *
 * @module
 */

import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Id from "../Id.js";
import * as BusinessHours from "./BusinessHours.js";

/** The id of a target. */
export const TargetId = Id.make("TicketTargetId");

/** The id of a target. */
export type TargetId = typeof TargetId.Type;

/** What a clock is of: the first answer that staff give, or the ticket being resolved. */
export const Kind = Schema.Literals(["first-response", "resolution"]);

/** What a clock is of. */
export type Kind = typeof Kind.Type;

/** A whole number of minutes of working time: 90 days of them at most, by day and night. */
export const Minutes = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 129_600 }),
).annotate({
  identifier: "WorkingMinutes",
  title: "Working minutes",
  description: "Whole minutes of the team's working time",
});

/** A whole number of minutes of working time. */
export type Minutes = typeof Minutes.Type;

const Moment = Schema.OptionFromNullOr(Schema.DateTimeUtcFromString);

/** The time staff have for one thing, and how much of it is used. */
export class Clock extends Schema.Class<Clock, { readonly brand: unique symbol }>(
  "@effect-biz/service/ResponseClock/Clock",
)({
  /** The working time there is. */
  allowed: Minutes,
  /** How long before the time is up staff are warned. */
  warnBefore: Schema.OptionFromNullOr(Minutes),
  /** The working time used before it last started, in milliseconds. */
  used: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** When it last started; `None` while it is stopped. */
  runningSince: Moment,
  /** When the time is up if it goes on running, or was up; `None` while it is stopped. */
  dueAt: Moment,
  /** When staff are to be warned; `None` while it is stopped, and when they have been. */
  warnAt: Moment,
  /** When staff were warned. */
  warnedAt: Moment,
  /** When the target was missed: the moment the time was up, however late that was noticed. */
  missedAt: Moment,
  /** When it was done: the first answer, or the ticket being resolved. */
  doneAt: Moment,
}) {}

/** A ticket's clocks, and the target they are from. */
export class Clocks extends Schema.Class<Clocks, { readonly brand: unique symbol }>(
  "@effect-biz/service/ResponseClock/Clocks",
)({
  /** The target. */
  targetId: TargetId,
  /** The hours the target had when the ticket was given it, which both clocks count by. */
  hours: BusinessHours.BusinessHours,
  /** The first answer; `None` when the target has no time for it. */
  firstResponse: Schema.OptionFromNullOr(Clock),
  /** The resolution; `None` when the target has no time for it. */
  resolution: Schema.OptionFromNullOr(Clock),
}) {}

/** The clocks there are, by what each is of. */
export const entries = ({
  firstResponse,
  resolution,
}: Pick<Clocks, "firstResponse" | "resolution">): ReadonlyArray<readonly [Kind, Clock]> => [
  ...Option.toArray(Option.map(firstResponse, (clock) => ["first-response", clock] as const)),
  ...Option.toArray(Option.map(resolution, (clock) => ["resolution", clock] as const)),
];

const earliest = (moments: ReadonlyArray<Option.Option<DateTime.Utc>>) =>
  Option.map(
    Option.liftPredicate(Array.getSomes(moments), Array.isArrayNonEmpty),
    Array.min(
      Order.mapInput(Order.Number, ({ epochMilliseconds }: DateTime.Utc) => epochMilliseconds),
    ),
  );

/** When the next of a ticket's running clocks is up, or the first of them was. */
export const dueAt = (clocks: Option.Option<Clocks>): Option.Option<DateTime.Utc> =>
  earliest(
    Array.flatMap(Option.toArray(clocks), (each) =>
      Array.map(entries(each), ([, clock]) => clock.dueAt),
    ),
  );

/** When there is next something to tell staff of a ticket's clocks. */
export const alertAt = (clocks: Option.Option<Clocks>): Option.Option<DateTime.Utc> =>
  earliest(
    Array.flatMap(Option.toArray(clocks), (each) =>
      Array.map(
        Array.filter(entries(each), ([, { missedAt }]) => Option.isNone(missedAt)),
        ([, { warnAt, dueAt: due }]) => earliest([warnAt, due]),
      ),
    ),
  );

/** Whether a target was met or missed; `None` while that is open. */
export const outcomeOf = ({
  missedAt,
  doneAt,
}: Pick<Clock, "missedAt" | "doneAt">): Option.Option<"met" | "missed"> =>
  Option.isSome(missedAt) ? Option.some("missed") : Option.map(doneAt, () => "met" as const);
