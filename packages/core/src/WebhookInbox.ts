/**
 * Acts once on each event a provider sends by webhook.
 *
 * A provider delivers an event again when it got no answer, and sometimes
 * for no reason at all, and every copy is validly signed. {@link once} runs
 * the work for an event in a `UnitOfWork.transaction`, and commits with it a
 * mark that says the event was acted on:
 *
 * - a delivery whose mark is there does nothing;
 * - of two deliveries at once, one commits. The other's mark conflicts, so it
 *   runs again, and finds the event marked;
 * - work that fails leaves no mark, so the provider's next attempt runs it.
 *
 * Only what goes through the unit of work is done once. An email or a call to
 * another service may happen again: record a domain event instead, and do it
 * in a subscriber.
 *
 * Verify the delivery first. An id in a body that nobody signed would let
 * anyone mark an event that is still to come.
 *
 * This is not `Subscriber.Inbox`, which is for this system's own events and
 * is cleared as the outbox is. A mark here stays until `purge` removes it.
 *
 * See {@link once} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TxRef from "effect/TxRef";
import * as BizError from "./BizError.js";
import * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** An event of a provider's: who sent it, and its id there. */
export interface ProviderEvent {
  /**
   * The provider's name, such as `"stripe"`: the same in every deployment.
   * Where two endpoints each act on the same events, give each a name of its
   * own (`"stripe/billing"`), or the first to act stops the other.
   */
  readonly provider: string;
  /** The provider's own id of the event, the same in every delivery of it. */
  readonly eventId: string;
}

/**
 * Which events of each provider have been acted on, per tenant. {@link once}
 * is how to use it: `has` and `mark` are for what implements it, and `purge`
 * is for the host's clean-up.
 */
export class WebhookInbox extends Context.Service<
  WebhookInbox,
  {
    /** Whether the event has been acted on (committed state only). */
    readonly has: (
      event: ProviderEvent,
    ) => Effect.Effect<boolean, BizError.Unavailable, Tenancy.TenantContext>;
    /**
     * Stages the mark that the event was acted on. At commit it fails the
     * batch with `ConcurrencyConflict` when there is one.
     */
    readonly mark: (
      event: ProviderEvent,
    ) => Effect.Effect<void, UnitOfWork.CommitFailure, Tenancy.TenantContext>;
    /**
     * Deletes every tenant's marks that are older than this. An event that is
     * delivered after its mark is gone is acted on again, so keep marks for
     * longer than any provider retries, or lets an event be sent again.
     */
    readonly purge: (olderThan: Duration.Input) => Effect.Effect<void, BizError.Unavailable>;
  }
>()("@effect-biz/WebhookInbox") {}

/** The conflict of a mark that is there already, for what implements `mark`. */
export const alreadyMarked = ({ provider, eventId }: ProviderEvent): BizError.ConcurrencyConflict =>
  new BizError.ConcurrencyConflict({
    entity: "WebhookEvent",
    id: `${provider}/${eventId}`,
    expected: 0,
    actual: 1,
  });

/**
 * Runs `effect` for a provider's event, unless the event was acted on
 * already: what it made, or none for a repeat. Answer the provider with a
 * success either way, and with a failure when this fails, so that it sends
 * the event again.
 *
 * Call it under the tenant the webhook is for, which the event doesn't say:
 * take it from the endpoint, or from the account whose secret signed the
 * event. `effect` may run more than once before it commits, as any command may.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Ref } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";
 *
 * const program = Effect.gen(function* () {
 *   const paid = yield* Ref.make(0);
 *   // In an application, a command that stages its writes.
 *   const markPaid = Ref.updateAndGet(paid, (count) => count + 1);
 *   const deliver = WebhookInbox.once({ provider: "stripe", eventId: "evt_1" }, markPaid);
 *   return [yield* deliver, yield* deliver];
 * });
 *
 * const outcomes = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(Layer.merge(WebhookInbox.layerMemory, UnitOfWork.layerMemory)),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(outcomes.map(Option.getOrNull)); // [1, null]
 * ```
 */
export const once = <A, E, R>(
  event: ProviderEvent,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<
  Option.Option<A>,
  E | UnitOfWork.CommitFailure,
  | Exclude<R, UnitOfWork.InTransaction>
  | WebhookInbox
  | UnitOfWork.UnitOfWork
  | Tenancy.TenantContext
> =>
  UnitOfWork.transaction(
    Effect.gen(function* () {
      const inbox = yield* WebhookInbox;
      if (yield* inbox.has(event)) return Option.none<A>();
      const made = yield* effect;
      yield* inbox.mark(event);

      return Option.some(made);
    }),
  ).pipe(
    Effect.withSpan("WebhookInbox.once", {
      attributes: { "webhook.provider": event.provider, "webhook.event_id": event.eventId },
    }),
  );

/** The in-memory key of a mark, compared by what is in it. */
type Key = readonly [Tenancy.TenantId, provider: string, eventId: string];

const keyOf = ({ provider, eventId }: ProviderEvent) =>
  Effect.map(Tenancy.currentTenant, (tenantId): Key => [tenantId, provider, eventId]);

/** An empty in-memory inbox, its marks staged into `UnitOfWork.layerMemory`'s batches. */
export const makeMemory: Effect.Effect<WebhookInbox["Service"]> = Effect.map(
  TxRef.make(HashMap.empty<Key, DateTime.Utc>()),
  (marks) =>
    WebhookInbox.of({
      has: (event) =>
        Effect.flatMap(keyOf(event), (key) => Effect.map(TxRef.get(marks), HashMap.has(key))),
      mark: (event) =>
        Effect.gen(function* () {
          const key = yield* keyOf(event);
          const now = yield* DateTime.now;
          yield* UnitOfWork.stage(
            UnitOfWork.memoryJournal,
            Effect.flatMap(TxRef.get(marks), (current) =>
              HashMap.has(current, key)
                ? Effect.fail(alreadyMarked(event))
                : TxRef.set(marks, HashMap.set(current, key, now)),
            ),
            UnitOfWork.commitMemory,
          );
        }),
      purge: (olderThan) =>
        Effect.flatMap(DateTime.now, (now) => {
          const before = DateTime.subtractDuration(now, olderThan);
          return TxRef.update(
            marks,
            HashMap.filter((markedAt) => !DateTime.isLessThan(markedAt, before)),
          );
        }),
    }),
);

/** The in-memory {@link WebhookInbox}, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<WebhookInbox> = Layer.effect(WebhookInbox, makeMemory);
