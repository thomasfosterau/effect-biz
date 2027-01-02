/**
 * What modules are still to post in the current company's ledger.
 *
 * A module posts from a subscriber, after what it posts has happened, so
 * closing a period asks here first. The host knows its subscribers, and says
 * which of them post, and for what day.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type * as DomainEvent from "../DomainEvent.js";
import * as Outbox from "../Outbox.js";
import * as Tenancy from "../Tenancy.js";
import type * as Period from "./Period.js";

/** The port's shape. */
export interface Service {
  /**
   * What is still to be posted for a day up to this one, in the current
   * company, and what was given up on. One whose day or company cannot be
   * told is there too.
   */
  readonly list: (
    to: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    ReadonlyArray<Period.Waiting>,
    BizError.Unavailable,
    Tenancy.TenantContext | Tenancy.CompanyContext
  >;
}

/** The port that a host provides. */
export class WaitingPostings extends Context.Service<WaitingPostings, Service>()(
  "@effect-biz/ledger/WaitingPostings/WaitingPostings",
) {}

/**
 * For a host whose modules post nothing: nothing ever waits.
 *
 * @example
 * ```ts
 * import * as Layer from "effect/Layer";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 *
 * console.log(Layer.isLayer(WaitingPostings.layerNone)); // true
 * ```
 */
export const layerNone: Layer.Layer<WaitingPostings> = Layer.succeed(WaitingPostings, {
  list: () => Effect.succeed([]),
});

/** An event that a subscriber posts, and the day it is posted for. */
export interface Posted {
  /** The event's type. */
  readonly type: string;
  /** The day, if it can be told. */
  readonly dateOf: (
    envelope: DomainEvent.Envelope,
  ) => Effect.Effect<Option.Option<CalendarDate.CalendarDate>>;
}

/** Says for which day an event is posted. One that is `None` keeps every period from closing. */
export const posted = <T extends string, A, I>(
  event: DomainEvent.DomainEvent<T, A, I>,
  dateOf: (occurred: DomainEvent.Event<T, A>) => Option.Option<CalendarDate.CalendarDate>,
): Posted => ({
  type: event.type,
  dateOf: (envelope) =>
    event.decode(envelope).pipe(
      Effect.map(dateOf),
      // What cannot be read cannot be posted either, so it waits.
      Effect.catchTag("ValidationError", () => Effect.succeedNone),
    ),
});

/** A subscriber that posts to the ledger. */
export interface Poster {
  /** The subscriber's name, as the dispatcher has it. */
  readonly name: string;
  /** The events that it posts. */
  readonly events: ReadonlyArray<Posted>;
  /**
   * What it has handled and is still to post, in the current company, for a
   * day up to this one: that of a subscriber which posts many events together.
   */
  readonly collected?: (
    to: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    ReadonlyArray<Pick<Period.Waiting, "event" | "source" | "date">>,
    BizError.Unavailable,
    Tenancy.TenantContext | Tenancy.CompanyContext
  >;
}

/**
 * What waits in the outbox for the subscribers that post: what they have not
 * handled yet, and what was given up on. Send that again with the outbox's
 * `redeliver`, or `discard` it.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 *
 * const Issued = DomainEvent.make(
 *   "shop.invoice.issued",
 *   Schema.Struct({ date: CalendarDate.CalendarDate }),
 * );
 *
 * const invoices = {
 *   name: "shop.post-invoices",
 *   events: [WaitingPostings.posted(Issued, ({ payload }) => Option.some(payload.date))],
 * };
 *
 * // Provide it with your outbox, beside the ledger.
 * export const waitingPostings = WaitingPostings.layer([invoices]);
 *
 * console.log(invoices.events[0]?.type); // "shop.invoice.issued"
 * ```
 */
export const layer = (
  posters: ReadonlyArray<Poster>,
): Layer.Layer<WaitingPostings, never, Outbox.Outbox> =>
  Layer.effect(
    WaitingPostings,
    Effect.map(Effect.service(Outbox.Outbox), (outbox) => {
      const subscriptions = Array.map(posters, ({ name, events }) => ({
        name,
        types: Array.map(events, ({ type }) => type),
      }));
      const dateOf = (subscriber: string, envelope: DomainEvent.Envelope) =>
        Option.match(
          Array.findFirst(posters, ({ name }) => name === subscriber).pipe(
            Option.flatMap(({ events }) =>
              Array.findFirst(events, ({ type }) => type === envelope.type),
            ),
          ),
          {
            onNone: () => Effect.succeedNone,
            onSome: (each) => each.dateOf(envelope),
          },
        );
      return {
        list: Effect.fnUntraced(function* (to) {
          const companyId = yield* Tenancy.currentCompany;
          const undelivered = Array.filter(
            yield* outbox.undelivered(subscriptions),
            ({ envelope }) =>
              Option.match(envelope.companyId, {
                onNone: () => true,
                onSome: (id) => id === companyId,
              }),
          );
          const waiting = yield* Effect.forEach(
            undelivered,
            ({ subscriber, status, envelope }) =>
              Effect.map(dateOf(subscriber, envelope), (date): Period.Waiting => ({
                subscriber,
                event: envelope.type,
                source: { entityKind: envelope.aggregate.kind, entityId: envelope.aggregate.id },
                date,
                isDeadLettered: status === "dead",
              })),
            { concurrency: 1 },
          );

          // After the outbox: what is collected meanwhile is seen in one of the two.
          const collected = yield* Effect.forEach(
            posters,
            ({ name, collected: read }) =>
              read === undefined
                ? Effect.succeed([])
                : Effect.map(
                    read(to),
                    Array.map((each): Period.Waiting => ({
                      ...each,
                      subscriber: name,
                      isDeadLettered: false,
                    })),
                  ),
            { concurrency: 1 },
          );

          return Array.filter([...waiting, ...Array.flatten(collected)], ({ date }) =>
            Option.match(date, { onNone: () => true, onSome: (day) => day <= to }),
          );
        }),
      };
    }),
  );
