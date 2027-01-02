/**
 * Handles events that arrive on a Cloudflare queue: what a Worker's `queue()`
 * handler runs over a batch of messages, with core's `EventConsumer`s.
 *
 * Each message is settled on its own, so one that fails doesn't bring the
 * others back:
 *
 * | The event | The message |
 * | --- | --- |
 * | was handled, now or before, or is of no type that a consumer handles | acknowledged |
 * | failed in a consumer | retried, later each time |
 * | can't be read, or is another tenant's | retried, so that it ends in the dead-letter queue |
 *
 * **Give the queue a dead-letter queue.** Cloudflare deletes a message that
 * has used up its retries (`max_retries`, 3 by default) when there is none.
 *
 * See {@link receiveFromAnyTenant} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as EventConsumer from "@thomasfosterau/effect-biz/EventConsumer";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";

/** What this module uses of a message: a `Message` of Cloudflare's own types is one. */
export interface QueueMessage {
  /** Cloudflare's id for the message. */
  readonly id: string;
  /** What was sent. */
  readonly body: unknown;
  /** How many times it has been delivered, this one included. */
  readonly attempts: number;
  /** Settles it: it was handled. */
  readonly ack: () => void;
  /** Settles it: deliver it again. */
  readonly retry: (options?: { delaySeconds?: number }) => void;
}

/** What this module uses of a batch: a `MessageBatch` of Cloudflare's own types is one. */
export interface QueueBatch {
  /** The queue's name. */
  readonly queue: string;
  /** The messages delivered. */
  readonly messages: ReadonlyArray<QueueMessage>;
}

/** How a batch is handled. */
export interface Options {
  /**
   * How long a message waits after a consumer failed on it, by how many times
   * it has been delivered. Cloudflare takes at most 24 hours. Default: 5
   * seconds, doubled each time, and at most an hour.
   */
  readonly retryDelay?: (attempts: number) => Duration.Input;
  /**
   * How many messages are handled at once. Default 1, which keeps the order
   * that they came in.
   */
  readonly concurrency?: number;
}

/** What became of a batch's messages: how many were settled each way. */
export interface Summary {
  /** Handled, now or before, or ignored. */
  readonly acknowledged: number;
  /** To be delivered again, as a consumer failed on them. */
  readonly retried: number;
  /** On their way to the dead-letter queue, as they can't be read. */
  readonly unreadable: number;
}

/** The longest that Cloudflare delays a message. */
const MAX_DELAY_SECONDS = 86_400;

const defaultDelay = (attempts: number): Duration.Input =>
  Duration.seconds(Math.min(5 * 2 ** (attempts - 1), 3600));

const delaySeconds = (delay: Duration.Input): number =>
  Math.min(Math.ceil(Duration.toSeconds(delay)), MAX_DELAY_SECONDS);

type Receive<R> = (
  consumer: EventConsumer.EventConsumer,
  message: Schema.Json,
) => Effect.Effect<
  EventConsumer.Received,
  BizError.ValidationError | EventConsumer.HandlingFailed,
  R
>;

/** Every consumer's turn with a message. One's failure doesn't keep the event from the others. */
const offer = <R>(
  message: QueueMessage,
  consumers: ReadonlyArray<EventConsumer.EventConsumer>,
  receive: Receive<R>,
) =>
  Effect.gen(function* () {
    const body = yield* BizError.decodeUnknown(Schema.Json)(message.body);
    const received = yield* Effect.forEach(
      consumers,
      (consumer) => Effect.result(receive(consumer, body)),
      { concurrency: 1 },
    );
    yield* Effect.forEach(received, Effect.fromResult, { concurrency: 1, discard: true });
  });

/** How a message ended. */
type Settled = keyof Summary;

/** Settles a message that wasn't handled, and says why in the log, with nothing of the event's payload. */
const unhandled = (
  queue: string,
  message: QueueMessage,
  delay: Duration.Input,
  cause: Cause.Cause<BizError.ValidationError | EventConsumer.HandlingFailed>,
): Effect.Effect<Settled> => {
  const later = (log: Effect.Effect<void>) =>
    Effect.sync(() => message.retry({ delaySeconds: delaySeconds(delay) })).pipe(
      Effect.andThen(log),
      Effect.as("retried" as const),
    );
  return Result.match(Cause.findError(cause), {
    onSuccess: Match.valueTags({
      ValidationError: ({ issues }) =>
        Effect.sync(() => message.retry()).pipe(
          Effect.andThen(
            Effect.logError("A queue message is not an event that can be handled", {
              attributes: Array.map(issues, ({ path }) => path.join(".")),
            }),
          ),
          Effect.as("unreadable" as const),
        ),
      HandlingFailed: (error) => later(Effect.logWarning(error.message)),
    }),
    onFailure: () => later(Effect.logError("A queue message's consumer has a defect")),
  }).pipe(Effect.annotateLogs({ queue, messageId: message.id, attempts: message.attempts }));
};

const handle = <R>(
  batch: QueueBatch,
  consumers: ReadonlyArray<EventConsumer.EventConsumer>,
  options: Options,
  receive: Receive<R>,
): Effect.Effect<Summary, never, R> => {
  const { concurrency = 1, retryDelay = defaultDelay } = options;
  return Effect.forEach(
    batch.messages,
    (message) =>
      offer(message, consumers, receive).pipe(
        Effect.andThen(Effect.sync(() => message.ack())),
        Effect.as<Settled>("acknowledged"),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : unhandled(batch.queue, message, retryDelay(message.attempts), cause),
        ),
      ),
    { concurrency },
  ).pipe(
    Effect.map((settled) => {
      const count = (as: Settled) => Array.countBy(settled, (one) => one === as);
      return {
        acknowledged: count("acknowledged"),
        retried: count("retried"),
        unreadable: count("unreadable"),
      };
    }),
    Effect.withSpan("QueueConsumer.receive", {
      attributes: { queue: batch.queue, messages: batch.messages.length },
    }),
  );
};

/**
 * Handles a batch for the current tenant: an event of another is not
 * handled, and ends in the dead-letter queue. Use it for a queue that one
 * tenant, or somebody acting for one, can write to.
 */
export const receive = (
  batch: QueueBatch,
  consumers: ReadonlyArray<EventConsumer.EventConsumer>,
  options: Options = {},
): Effect.Effect<Summary, never, Tenancy.TenantContext> =>
  handle(batch, consumers, options, (consumer, message) => consumer.receive(message));

/**
 * Handles a batch, each event as the tenant that it names. Only for a queue
 * that nobody but your own system can write to, as a sender can act as any
 * tenant.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as EventConsumer from "@thomasfosterau/effect-biz/EventConsumer";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as QueueConsumer from "@thomasfosterau/effect-biz-cloudflare/QueueConsumer";
 *
 * const OrderConfirmed = DomainEvent.make(
 *   "sales.order.confirmed",
 *   Schema.Struct({ orderId: Schema.String }),
 * );
 *
 * const pick = EventConsumer.make("warehouse.pick", [OrderConfirmed], (event) =>
 *   Effect.sync(() => console.log(`Pick ${event.payload.orderId}`)),
 * );
 *
 * // A real host's inbox is in its database, so that a repeat is known after a restart.
 * const layer = Layer.merge(Subscriber.layerInboxMemory, UnitOfWork.layerMemory);
 *
 * // The Worker: `export default worker`.
 * const worker = {
 *   queue: (batch: QueueConsumer.QueueBatch) =>
 *     pick.pipe(
 *       Effect.flatMap((consumer) => QueueConsumer.receiveFromAnyTenant(batch, [consumer])),
 *       Effect.provide(layer),
 *       Effect.runPromise,
 *     ),
 * };
 *
 * // What Cloudflare calls it with.
 * const body = {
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
 * const message = { id: "m-1", body, attempts: 1, ack: () => {}, retry: () => {} };
 * console.log(await worker.queue({ queue: "events", messages: [message] }));
 * // Pick o-1
 * // { acknowledged: 1, retried: 0, unreadable: 0 }
 * ```
 */
export const receiveFromAnyTenant = (
  batch: QueueBatch,
  consumers: ReadonlyArray<EventConsumer.EventConsumer>,
  options: Options = {},
): Effect.Effect<Summary> =>
  handle(batch, consumers, options, (consumer, message) => consumer.receiveFromAnyTenant(message));
