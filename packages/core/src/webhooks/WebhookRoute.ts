/**
 * The route by which domain events get to webhook endpoints: a subscriber
 * that puts each event in the queue, once for each endpoint that wants it.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Actor from "../Actor.js";
import * as BizError from "../BizError.js";
import * as CloudEvent from "../CloudEvent.js";
import * as EventPublisher from "../EventPublisher.js";
import * as Forwarding from "../Forwarding.js";
import type * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import { NAME } from "./internal/relay.js";
import * as WebhookDeliveryQueue from "./WebhookDeliveryQueue.js";

/** Which events may go to webhook endpoints. */
export interface Options extends Pick<
  Forwarding.Options,
  "events" | "types" | "reveal" | "timeout"
> {
  /** The subscriber's name: `webhooks` by default. Never change it once it has run. */
  readonly name?: string;
}

/** An event as the queue takes it. */
const messageOf = Effect.fnUntraced(function* (event: CloudEvent.CloudEvent) {
  const { type } = yield* CloudEvent.toEnvelope(event);
  const body = yield* Schema.encodeEffect(CloudEvent.CloudEventFromJson)(event);

  return { eventId: event.id, type, occurredAt: event.time, body };
}, Effect.orDie);

/** Puts the events in the queue, each tenant's together: what fails for one tenant fails for it alone. */
const publisherOf = (queue: WebhookDeliveryQueue.WebhookDeliveryQueue["Service"]) =>
  EventPublisher.EventPublisher.of({
    publish: Effect.fnUntraced(function* (events) {
      const outcomes = yield* Effect.forEach(
        Array.dedupe(Array.map(events, ({ tenantid }) => tenantid)),
        (tenantId) =>
          Effect.forEach(
            Array.filter(events, ({ tenantid }) => tenantid === tenantId),
            messageOf,
            { concurrency: 1 },
          ).pipe(
            Effect.flatMap(queue.enqueue),
            Effect.mapError(() => new BizError.Unavailable({ service: NAME })),
            Effect.result,
            Effect.map((outcome) => [tenantId, outcome] as const),
            Tenancy.withTenant(tenantId),
            Actor.withActor(Actor.system(NAME)),
          ),
        { concurrency: 1 },
      );
      const byTenant = HashMap.fromIterable(outcomes);

      return Array.map(events, ({ tenantid }) =>
        HashMap.get(byTenant, tenantid).pipe(
          Result.fromOption(() => new BizError.Unavailable({ service: NAME })),
          Result.flatMap((outcome) => outcome),
        ),
      );
    }),
  });

/**
 * The subscriber, for the host's `Dispatcher`. It sends nothing itself:
 * `./WebhookSender` does.
 *
 * Personal data is redacted in what is sent, but for the classes in `reveal`.
 * A tenant chooses among `events`, so give only those that it may see.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as WebhookDeliveryQueue from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveryQueue";
 * import * as WebhookRoute from "@thomasfosterau/effect-biz/webhooks/WebhookRoute";
 *
 * const OrderConfirmed = DomainEvent.make("sales.order.confirmed", Schema.Struct({ number: Schema.String }));
 *
 * // In an application, effect-biz-orm provides the queue.
 * const queue = WebhookDeliveryQueue.WebhookDeliveryQueue.of({
 *   enqueue: () => Effect.void,
 *   claim: () => Effect.succeed([]),
 *   settle: () => Effect.void,
 *   purge: () => Effect.void,
 * });
 * const route = WebhookRoute.make({ events: [OrderConfirmed] }).pipe(
 *   Effect.provideService(WebhookDeliveryQueue.WebhookDeliveryQueue, queue),
 * );
 * console.log(Effect.runSync(route).types); // ["sales.order.confirmed"]
 * ```
 */
export const make = ({
  name = NAME,
  ...options
}: Options): Effect.Effect<
  Subscriber.Subscriber,
  never,
  WebhookDeliveryQueue.WebhookDeliveryQueue
> =>
  Effect.flatMap(Effect.service(WebhookDeliveryQueue.WebhookDeliveryQueue), (queue) =>
    Forwarding.make(name, { ...options, publisher: publisherOf(queue) }),
  );
