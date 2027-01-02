/**
 * The port over what carries events out of the process: a queue, a broker or
 * a webhook sender. `./Forwarding` hands it batches of events, and an adapter
 * implements it.
 *
 * {@link EventPublisher.publish} answers for each event of a batch, in the
 * batch's order: delivered, or failed with a {@link PublishError}. The failure
 * decides what becomes of the event: `Unavailable` is sent again later, and
 * {@link EventRejected} is given up on at once, as it would be refused again.
 *
 * See {@link EventPublisher} for an example.
 *
 * @module
 */

import type * as Array from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "./BizError.js";
import type * as CloudEvent from "./CloudEvent.js";

/**
 * Raised when a receiver refuses an event and would refuse it again: it is
 * too large, say. `reason` is kept with the dead letter, so it holds no
 * secret and nothing of the payload.
 */
export class EventRejected extends Schema.TaggedError<
  EventRejected,
  { readonly brand: unique symbol }
>()("EventRejected", {
  /** Why, for an operator. */
  reason: Schema.String,
}) {
  /** The reason. */
  override get message(): string {
    return this.reason;
  }
}

/** Why an event was not published: `Unavailable` may pass, and {@link EventRejected} will not. */
export type PublishError = BizError.Unavailable | EventRejected;

/**
 * The port. An adapter splits a batch that is larger than its transport
 * takes, and keeps the events of one aggregate in order where its transport
 * can: a batch holds at most one of each.
 *
 * @example
 * ```ts
 * import { Array, Effect, Layer, Result } from "effect";
 * import * as EventPublisher from "@thomasfosterau/effect-biz/EventPublisher";
 *
 * // Prints each event, and refuses one that is too large.
 * const printer = Layer.succeed(EventPublisher.EventPublisher, {
 *   publish: (events) =>
 *     Effect.succeed(
 *       Array.map(events, (event) =>
 *         JSON.stringify(event.data).length > 65_536
 *           ? Result.fail(new EventPublisher.EventRejected({ reason: "Larger than 64 KiB" }))
 *           : Result.succeed(console.log(event.type)),
 *       ),
 *     ),
 * });
 * console.log(Layer.isLayer(printer)); // true
 * ```
 */
export class EventPublisher extends Context.Service<
  EventPublisher,
  {
    /**
     * Publishes a batch: one result for each event, in order. Failing as a
     * whole is failing for each of them. An event may be published more than
     * once, and its `id` is the same each time.
     */
    readonly publish: (
      events: Array.NonEmptyReadonlyArray<CloudEvent.CloudEvent>,
    ) => Effect.Effect<ReadonlyArray<Result.Result<void, PublishError>>, PublishError>;
  }
>()("@effect-biz/EventPublisher/EventPublisher") {}
