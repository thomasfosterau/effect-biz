import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as DurableClock from "effect/workflow/DurableClock";
import * as DurableDeferred from "effect/workflow/DurableDeferred";
import * as Workflow from "effect/workflow/Workflow";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as Step from "@thomasfosterau/effect-biz/workflow/Step";
import * as TenantWorkflow from "@thomasfosterau/effect-biz/workflow/TenantWorkflow";
import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
import * as WorkflowSubscriber from "@thomasfosterau/effect-biz/workflow/WorkflowSubscriber";

const Empty = Schema.Struct({});

export const Placed = DomainEvent.make("test.order.placed", Empty);
export const Decided = DomainEvent.make(
  "test.order.decided",
  Schema.Struct({ decision: Schema.String }),
);
export const Reserved = DomainEvent.make("test.order.reserved", Empty);

/** Reserves, waits a while and then for a decision, and says how it ended and for whom. */
export const Order = TenantWorkflow.make("test.order", {
  payload: { orderId: Schema.String },
  idempotencyKey: ({ orderId }) => orderId,
  success: Schema.Array(Schema.String),
});

export const Decision = DurableDeferred.make("decision", { success: Schema.String });

/** What the steps did, in order, kept across restarts of the engine. */
export class Log extends Context.Service<Log, Ref.Ref<ReadonlyArray<string>>>()("test/Log") {}

export const log = (line: string) =>
  Effect.flatMap(
    Effect.service(Log),
    Ref.update((lines) => [...lines, line]),
  );

const aggregate = (id: string) => ({ kind: "Order", id, version: 1 });

export const reserve = (orderId: string) =>
  Step.once({
    name: "reserve",
    execute: Effect.andThen(
      EventRecorder.record(Reserved.of({ aggregate: aggregate(orderId), payload: {} })).pipe(
        Effect.catchTag("ValidationError", Effect.die),
      ),
      log(`reserve ${orderId}`),
    ),
  });

const workflows = TenantWorkflow.toLayer(Order, ({ orderId }) =>
  Effect.gen(function* () {
    yield* reserve(orderId);
    yield* DurableClock.sleep({
      name: "cooling-off",
      duration: "400 millis",
      inMemoryThreshold: 0,
    });
    yield* Activity.make({ name: "awake", execute: log(`awake ${orderId}`) });
    const decision = yield* DurableDeferred.await(Decision);
    return yield* Activity.make({
      name: "finish",
      success: Schema.Array(Schema.String),
      execute: Effect.gen(function* () {
        const company = yield* Effect.serviceOption(Tenancy.CompanyContext);
        const { correlationId } = yield* DomainEvent.CurrentCorrelation;
        const actor = yield* Actor.current;

        return [
          decision,
          yield* Tenancy.currentTenant,
          Option.match(company, { onNone: () => "no company", onSome: (found) => found.companyId }),
          `${actor.kind} ${actor.id}`,
          Option.getOrElse(correlationId, () => "no correlation"),
        ];
      }),
    });
  }),
);

const subscribers = Effect.all(
  [
    WorkflowSubscriber.start("test.start-order", {
      workflow: Order,
      events: [Placed],
      // "ignored" shows that an event may start nothing.
      payload: ({ aggregate: { id } }, scope) =>
        id === "ignored" ? Option.none() : Option.some({ scope, orderId: id }),
    }),
    WorkflowSubscriber.signal("test.signal-decision", {
      workflow: Order,
      events: [Decided],
      signal: ({ aggregate: { id }, payload }, scope) =>
        id === "ignored"
          ? Option.none()
          : Option.some({
              payload: { scope, orderId: id },
              deferred: Decision,
              value: payload.decision,
            }),
    }),
    // Sees only an event that a step committed.
    Subscriber.make("test.log-reserved", [Reserved], ({ aggregate: { id } }) =>
      log(`reserved ${id}`),
    ),
  ],
  { concurrency: 1 },
);

/** The host's process: an engine, the workflows on it and a relay that a test drives. */
export const host = <E, R>(engine: Layer.Layer<WorkflowEngine.WorkflowEngine, E, R>) =>
  Layer.merge(workflows, Dispatcher.layerOnDemand(subscribers)).pipe(Layer.provideMerge(engine));

export const tenantId = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
export const companyId = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ad");

const sam = new Actor.Actor({
  kind: "user",
  id: "sam",
  displayName: "Sam Example",
});

/** Runs a command as a request of the host would. */
export const request = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    DomainEvent.withCorrelation("request-1"),
    Tenancy.withCompany(companyId),
    Tenancy.withTenant(tenantId),
    Actor.withActor(sam),
  );

export const place = (orderId: string) =>
  request(EventRecorder.record(Placed.of({ aggregate: aggregate(orderId), payload: {} })));

export const decide = (orderId: string, decision: string) =>
  request(
    EventRecorder.record(Decided.of({ aggregate: aggregate(orderId), payload: { decision } })),
  );

export const scope = new WorkflowScope.WorkflowScope({
  tenantId,
  companyId: Option.some(companyId),
  actor: new DomainEvent.ActorRef({ kind: "user", id: "sam" }),
  startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
  correlationId: "request-1",
});

/** Asks again until `found` is there. */
export const until = <A, E, R>(found: Effect.Effect<Option.Option<A>, E, R>) =>
  Effect.flatMap(found, Effect.fromOption).pipe(
    Effect.retry({ schedule: Schedule.spaced("25 millis"), times: 400 }),
  );

/** What an order's workflow ended with, once it has. */
export const outcome = (orderId: string) =>
  Effect.flatMap(Order.executionId({ scope, orderId }), (executionId) =>
    until(
      Effect.map(
        Order.poll(executionId),
        Option.filter((result) => result instanceof Workflow.Complete),
      ),
    ),
  ).pipe(Effect.flatMap((result) => result.exit));

/** Waits until a step has logged `line`. */
export const logged = (line: string) =>
  until(
    Effect.map(Effect.flatMap(Effect.service(Log), Ref.get), (lines) =>
      lines.includes(line) ? Option.some(line) : Option.none(),
    ),
  );

export const logLayer = Layer.effect(Log, Ref.make<ReadonlyArray<string>>([]));

export const recorder = EventRecorder.layer.pipe(Layer.provideMerge(Id.layer));
