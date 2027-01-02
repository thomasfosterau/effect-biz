/**
 * Sends forwarded events to a Cloudflare queue from a Worker, over its queue
 * binding: core's `EventPublisher`, for a route of `Forwarding`.
 * `./QueueHttpPublisher` does the same from outside Workers.
 *
 * Each event is a message whose body is the event in CloudEvents JSON. An
 * event that the queue would never take, as it is larger than 128 KB, is
 * `EventRejected`; any other failure is `Unavailable`, and is sent again.
 *
 * A queue doesn't promise order. A consumer that needs an aggregate's events
 * in order compares their `aggregateversion`.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as EventPublisher from "@thomasfosterau/effect-biz/EventPublisher";
import * as queueBatch from "./internal/queueBatch.js";

/** A message as it is given to the binding. */
export type Message = queueBatch.Message;

/** What this module uses of a Worker's queue binding: a `Queue` of Cloudflare's own types is one. */
export interface QueueBinding {
  /** Sends a batch, all of it or none. */
  readonly sendBatch: (messages: Iterable<Message>) => Promise<object | void>;
}

/** How the publisher names the queue. */
export interface Options {
  /** The queue's name in errors. Default `"Cloudflare Queues"`. */
  readonly service?: string;
}

/** Cloudflare's code for an error, which the binding puts at the end of its message. */
const codeOf = (message: string): Option.Option<number> =>
  Option.map(Option.fromNullishOr(/\b(1\d{4})\W*$/u.exec(message)), ([, code]) => Number(code));

/**
 * A publisher over a queue binding, for `Forwarding.make`'s `publisher`. A
 * host with several queues makes one for each.
 *
 * @example
 * ```ts
 * import { DateTime, Effect, Option } from "effect";
 * import * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as QueuePublisher from "@thomasfosterau/effect-biz-cloudflare/QueuePublisher";
 *
 * // In a Worker, this is the binding: `env.EVENTS`.
 * const queue: QueuePublisher.QueueBinding = {
 *   sendBatch: async (messages) => {
 *     for (const { contentType } of messages) console.log(contentType); // json
 *   },
 * };
 *
 * const event = CloudEvent.fromEnvelope(
 *   new DomainEvent.Envelope({
 *     eventId: DomainEvent.EventId.make("00000000-0000-7000-8000-000000000001"),
 *     type: "sales.order.confirmed",
 *     version: 1,
 *     tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *     companyId: Option.none(),
 *     aggregate: new DomainEvent.AggregateRef({ kind: "SalesOrder", id: "o-1", version: 2 }),
 *     occurredAt: DateTime.makeUnsafe(0),
 *     actor: new DomainEvent.ActorRef({ kind: "user", id: "u-1" }),
 *     correlationId: "request-1",
 *     causationId: Option.none(),
 *     payload: { orderId: "o-1" },
 *   }),
 * );
 *
 * await Effect.runPromise(QueuePublisher.make(queue).publish([event]));
 * ```
 */
export const make = (
  queue: QueueBinding,
  options: Options = {},
): EventPublisher.EventPublisher["Service"] => {
  const { service = queueBatch.SERVICE } = options;
  return queueBatch.publisher(service, (messages) =>
    Effect.tryPromise({
      try: () => queue.sendBatch(messages),
      catch: (error) => codeOf(Predicate.isError(error) ? error.message : ""),
    }).pipe(
      Effect.tapError((code) =>
        Effect.logWarning("Cloudflare did not take a batch of messages", {
          service,
          code: Option.getOrUndefined(code),
        }),
      ),
      Effect.mapError((code) =>
        Option.exists(code, queueBatch.isRefusal) ? "refused" : "unavailable",
      ),
    ),
  );
};

/** {@link make}, as the host's only `EventPublisher`. */
export const layer = (
  queue: QueueBinding,
  options?: Options,
): Layer.Layer<EventPublisher.EventPublisher> =>
  Layer.succeed(EventPublisher.EventPublisher, make(queue, options));
