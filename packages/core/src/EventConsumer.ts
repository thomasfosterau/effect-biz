/**
 * Consumers: a handler for domain events that arrive from outside the
 * process as CloudEvents (`./CloudEvent`), from a queue or a webhook.
 *
 * {@link make} takes what `Subscriber.make` does, and the handler runs the
 * same way: its writes and the inbox mark commit as one batch, so an event
 * that arrives twice is handled once, and the events it records continue the
 * chain. What differs is who delivers: the transport, which acknowledges,
 * retries or sets aside a message by how `receive` ends:
 *
 * | `receive` | The message |
 * | --- | --- |
 * | succeeds with `"handled"` | acknowledge: it was handled, now or before |
 * | succeeds with `"ignored"` | acknowledge: it is of no type the consumer handles |
 * | fails with {@link HandlingFailed} | deliver it again later |
 * | fails with `ValidationError` | set it aside: it will never be readable |
 *
 * **Trust.** An event says which tenant it belongs to, and whoever can send
 * one can say any. {@link EventConsumer.receive} therefore refuses an event
 * of a tenant other than the current one: authenticate the sender, and run
 * it under the tenant that the sender acts for.
 * {@link EventConsumer.receiveFromAnyTenant} believes the event, for a queue
 * that only your own system can write to.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as BizError from "./BizError.js";
import * as CloudEvent from "./CloudEvent.js";
import * as DomainEvent from "./DomainEvent.js";
import * as Outbox from "./Outbox.js";
import * as Subscriber from "./Subscriber.js";
import * as Tenancy from "./Tenancy.js";

/** Raised when a consumer's handler failed on an event that it could read: deliver it again. */
export class HandlingFailed extends Schema.TaggedError<
  HandlingFailed,
  { readonly brand: unique symbol }
>()("HandlingFailed", {
  /** The consumer. */
  consumer: Schema.NonEmptyString,
  /** The event it failed on. */
  eventId: DomainEvent.EventId,
  /** Why: the failure's tag and message. */
  error: Outbox.DeliveryError,
}) {
  /** A message built from the consumer, the event's id and the failure's tag. */
  override get message(): string {
    return `${this.consumer} failed on event ${this.eventId}: ${this.error.tag}`;
  }
}

/** How a received event that did not fail ended. */
export type Received = "handled" | "ignored";

/** A consumer, ready for a transport: its name, the event types it handles, and how it receives one. */
export interface EventConsumer {
  /** The consumer's name: unique, and stable across deploys (the inbox key). */
  readonly name: string;
  /** The event types it handles. */
  readonly types: ReadonlyArray<string>;
  /**
   * Handles one message, parsed from JSON but not checked, once. An
   * event of a tenant other than the current one is a `ValidationError`.
   */
  readonly receive: (
    message: Schema.Json,
  ) => Effect.Effect<Received, BizError.ValidationError | HandlingFailed, Tenancy.TenantContext>;
  /**
   * Like `receive`, as whichever tenant the event names. Only for a transport
   * that nobody else can write to: a sender can act as any tenant.
   */
  readonly receiveFromAnyTenant: (
    message: Schema.Json,
  ) => Effect.Effect<Received, BizError.ValidationError | HandlingFailed>;
}

/** A message as the envelope of the event it carries. */
const read = (message: Schema.Json) =>
  Effect.flatMap(BizError.decodeUnknown(CloudEvent.CloudEvent)(message), CloudEvent.toEnvelope);

/**
 * Builds a consumer: `name` (its inbox records handled events under it), the
 * event definitions it handles, and the handler for their decoded events. The
 * effect captures the handler's services, as `Subscriber.make`'s does.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Ref, Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as EventConsumer from "@thomasfosterau/effect-biz/EventConsumer";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const OrderConfirmed = DomainEvent.make(
 *   "sales.order.confirmed",
 *   Schema.Struct({ orderId: Schema.String }),
 * );
 *
 * // A message's body, parsed.
 * const message = {
 *   specversion: "1.0",
 *   id: "00000000-0000-7000-8000-000000000001",
 *   source: "effect-biz/sales",
 *   type: "sales.order.confirmed.v1",
 *   subject: "SalesOrder/o-1",
 *   time: "2027-01-02T00:00:00.000Z",
 *   datacontenttype: "application/json",
 *   data: { orderId: "o-1" },
 *   tenantid: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 *   correlationid: "request-1",
 *   aggregateversion: 2,
 *   actorkind: "user",
 *   actorid: "u-1",
 * };
 *
 * const program = Effect.gen(function* () {
 *   const picked = yield* Ref.make<ReadonlyArray<string>>([]);
 *   const consumer = yield* EventConsumer.make("warehouse.pick", [OrderConfirmed], (event) =>
 *     Ref.update(picked, (orders) => [...orders, event.payload.orderId]),
 *   );
 *   yield* consumer.receive(message);
 *   yield* consumer.receive(message); // the queue delivered it again
 *   return yield* Ref.get(picked);
 * });
 *
 * const layer = Layer.merge(Subscriber.layerInboxMemory, UnitOfWork.layerMemory);
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * console.log(Effect.runSync(program.pipe(Effect.provide(layer), Tenancy.withTenant(tenant)))); // ["o-1"]
 * ```
 */
export const make = <const Ds extends ReadonlyArray<DomainEvent.Any>, E, R = never>(
  name: string,
  events: Ds,
  handler: (
    event: DomainEvent.EventOf<Ds[number]>,
  ) => Effect.Effect<void, E, R | Subscriber.PerEvent>,
): Effect.Effect<EventConsumer, never, Subscriber.Requirements<R>> =>
  Effect.map(Subscriber.make(name, events, handler), ({ types, handle }) => {
    const handled = (envelope: DomainEvent.Envelope): Effect.Effect<Received, HandlingFailed> =>
      Array.contains(types, envelope.type)
        ? handle(envelope).pipe(
            Effect.as("handled" as const),
            Effect.mapError(
              (error) => new HandlingFailed({ consumer: name, eventId: envelope.eventId, error }),
            ),
          )
        : Effect.succeed("ignored");
    return {
      name,
      types,
      receive: (message) =>
        Effect.gen(function* () {
          const envelope = yield* read(message);
          if (envelope.tenantId !== (yield* Tenancy.currentTenant)) {
            return yield* BizError.invalid(["tenantid"], "Not the current tenant");
          }
          return yield* handled(envelope);
        }),
      receiveFromAnyTenant: (message) => Effect.flatMap(read(message), handled),
    };
  });
