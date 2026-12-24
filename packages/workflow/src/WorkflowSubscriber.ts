/**
 * The subscribers that start workflows and signal them.
 *
 * A workflow starts because an event was recorded, never from an HTTP handler:
 * the event commits with the command's writes, so there is no workflow for a
 * command that failed and no command left without its workflow. The outbox
 * delivers the event until {@link start} has stored the execution, and starting
 * it twice runs it once.
 *
 * A person's decision reaches a workflow that waits for it the same way: their
 * command records an event, and {@link signal} completes the
 * `DurableDeferred` the workflow awaits.
 *
 * Give both to core's `Dispatcher.layer`. See {@link start} for an example.
 *
 * @module
 */

import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as DurableDeferred from "effect/workflow/DurableDeferred";
import type * as Workflow from "effect/workflow/Workflow";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import type * as TenantWorkflow from "./TenantWorkflow.js";
import * as WorkflowScope from "./WorkflowScope.js";

/**
 * Runs an effect in the context given, and nothing of the caller's. The
 * in-memory engine runs a workflow in the context of whoever starts or wakes
 * it, and a handler's holds its open transaction, which is over by then.
 */
const inContext = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  context: Context.Context<R>,
): Effect.Effect<A, E> => Effect.updateContext(effect, (_: Context.Context<never>) => context);

/** What {@link start} takes. */
export interface Start<
  Tag extends string,
  Payload extends TenantWorkflow.ScopedPayload,
  Success extends Schema.Top,
  Error extends Schema.Top,
  Events extends ReadonlyArray<DomainEvent.Any>,
> {
  /** The workflow to start. */
  readonly workflow: Workflow.Workflow<Tag, Payload, Success, Error>;
  /** The events that may start it. */
  readonly events: Events;
  /** The payload to start it with, given the event and its scope; `None` starts nothing. */
  readonly payload: (
    event: DomainEvent.EventOf<Events[number]>,
    scope: WorkflowScope.WorkflowScope,
  ) => Option.Option<Payload["~type.make.in"]>;
}

/**
 * A subscriber that starts a workflow when one of `events` happens, and does
 * not wait for it. `name` is unique among the dispatcher's subscribers, and
 * stored.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Schema } from "effect";
 * import { WorkflowEngine } from "effect/workflow";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as TenantWorkflow from "@thomasfosterau/effect-biz-workflow/TenantWorkflow";
 * import * as WorkflowSubscriber from "@thomasfosterau/effect-biz-workflow/WorkflowSubscriber";
 *
 * const Confirmed = DomainEvent.make("sales.order.confirmed", Schema.Struct({ rush: Schema.Boolean }));
 *
 * const Fulfil = TenantWorkflow.make("sales.fulfil", {
 *   payload: { orderId: Schema.String },
 *   idempotencyKey: ({ orderId }) => orderId,
 * });
 *
 * const startFulfilment = WorkflowSubscriber.start("sales.start-fulfilment", {
 *   workflow: Fulfil,
 *   events: [Confirmed],
 *   payload: ({ aggregate }, scope) => Option.some({ scope, orderId: aggregate.id }),
 * });
 *
 * const layer = Layer.mergeAll(
 *   WorkflowEngine.layerMemory,
 *   Subscriber.layerInboxMemory,
 *   UnitOfWork.layerMemory,
 * );
 * const subscriber = Effect.runSync(startFulfilment.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "sales.start-fulfilment" ["sales.order.confirmed"]
 * ```
 */
export const start = <
  Tag extends string,
  Payload extends TenantWorkflow.ScopedPayload,
  Success extends Schema.Top,
  Error extends Schema.Top,
  const Events extends ReadonlyArray<DomainEvent.Any>,
>(
  name: string,
  options: Start<Tag, Payload, Success, Error, Events>,
): Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | WorkflowEngine.WorkflowEngine
    | Workflow.RequirementsClient<Workflow.Workflow<Tag, Payload, Success, Error>>
  >
> =>
  Effect.contextWith(
    (
      context: Context.Context<
        | WorkflowEngine.WorkflowEngine
        | Workflow.RequirementsClient<Workflow.Workflow<Tag, Payload, Success, Error>>
      >,
    ) =>
      Subscriber.make(name, options.events, (event) =>
        Option.match(options.payload(event, WorkflowScope.fromEvent(event)), {
          onNone: () => Effect.void,
          onSome: (payload) =>
            Effect.asVoid(inContext(options.workflow.execute(payload, { discard: true }), context)),
        }),
      ),
  );

/** What {@link signal} tells a workflow. */
export interface Signalled<
  Payload extends TenantWorkflow.ScopedPayload,
  Success extends Schema.Top,
> {
  /**
   * The payload of the execution to signal. Only what its idempotency key
   * reads matters, so a scope from the signalling event will do.
   */
  readonly payload: Payload["~type.make.in"];
  /** What the workflow awaits. */
  readonly deferred: DurableDeferred.DurableDeferred<Success>;
  /** What to complete it with. */
  readonly value: Success["Type"];
}

/** What {@link signal} takes. */
export interface Signal<
  Tag extends string,
  Payload extends TenantWorkflow.ScopedPayload,
  Success extends Schema.Top,
  Error extends Schema.Top,
  Events extends ReadonlyArray<DomainEvent.Any>,
  Value extends Schema.Top,
> {
  /** The workflow to signal. */
  readonly workflow: Workflow.Workflow<Tag, Payload, Success, Error>;
  /** The events that may signal it. */
  readonly events: Events;
  /** The signal to give, given the event and a scope made from it; `None` gives none. */
  readonly signal: (
    event: DomainEvent.EventOf<Events[number]>,
    scope: WorkflowScope.WorkflowScope,
  ) => Option.Option<Signalled<Payload, Value>>;
}

/**
 * A subscriber that completes a `DurableDeferred` of a workflow when one of
 * `events` happens. Only the first signal of a deferred counts. One that comes
 * before the workflow has started, or before it waits, is kept for it.
 */
export const signal = <
  Tag extends string,
  Payload extends TenantWorkflow.ScopedPayload,
  Success extends Schema.Top,
  Error extends Schema.Top,
  const Events extends ReadonlyArray<DomainEvent.Any>,
  Value extends Schema.Top,
>(
  name: string,
  options: Signal<Tag, Payload, Success, Error, Events, Value>,
): Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WorkflowEngine.WorkflowEngine | Value["EncodingServices"]>
> =>
  Effect.contextWith(
    (context: Context.Context<WorkflowEngine.WorkflowEngine | Value["EncodingServices"]>) =>
      Subscriber.make(name, options.events, (event) =>
        Option.match(options.signal(event, WorkflowScope.fromEvent(event)), {
          onNone: () => Effect.void,
          onSome: ({ payload, deferred, value }) =>
            Effect.flatMap(
              DurableDeferred.tokenFromPayload(deferred, { workflow: options.workflow, payload }),
              (token) => inContext(DurableDeferred.succeed(deferred, { token, value }), context),
            ),
        }),
      ),
  );
