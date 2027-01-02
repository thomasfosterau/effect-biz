# Workflows

Some work outlives the request that began it: an approval waits days for a person, a reminder goes out next week. A workflow is a function that can wait that long. The engine stores each step's result, so after a restart the function runs again from the top, skips what is done and goes on from where it was.

This module adds to [`effect/workflow`](https://effect.website) what every effect-biz module needs from it. The [README](README.md) has a first example. For a process that takes a document through several modules, start from a [process manager](processes.md), which is a workflow with the waiting, the timeouts and the undoing written for you.

## The parts

- **`TenantWorkflow.make`** declares a workflow. Its payload has a `scope`: the tenant, the company, the actor and the event that started it. **`TenantWorkflow.toLayer`** runs its body, and every activity in it, under that scope. The events it records carry the first event's correlation id.
- **`WorkflowSubscriber.start`** starts it when an [event](../core/events.md) happens. Don't start one from an HTTP handler: if the handler's command fails there would be a workflow for nothing, and if the process stops in between there would be none.
- **`WorkflowSubscriber.signal`** tells a waiting workflow what somebody decided, again from an event.
- **`Step.once`** is an activity that writes to the database.

Give the subscribers to `Dispatcher.layer` with the host's others.

## Rules for a body

The body runs many times, and has to do the same each time:

- Put everything that reads or changes something in an `Activity` or a `Step`, the clock and random numbers included.
- Give each activity, timer and signal a name of its own in the workflow. The names are stored: keep them while an execution is unfinished, and keep the order of the steps.
- Put ids in the payload and read the records in an activity. The payload is stored, so it must hold no personal data.
- `DurableClock.sleep` of a minute or less waits in memory. After a restart it waits again from the start.

## Steps that write

An engine that stops after a step's writes committed, and before it stored the step's result, runs the step again. `Step.once` commits a mark with the writes, so the second run changes nothing. It returns nothing: read what it wrote in an `Activity` after it.

Its failure, declared as `error`, is a result like any other. When the database can't be reached it isn't a failure: the step waits and tries again.

An email or a payment can't be committed with a mark. Use an `Activity`, and pass `Activity.idempotencyKey` to a service that takes one.

## Waiting for a person

This workflow waits for a decision, but no longer than a day.

```ts
import { Effect, Layer, Option, Schema } from "effect";
import { DurableClock, DurableDeferred, WorkflowEngine } from "effect/workflow";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as TenantWorkflow from "@thomasfosterau/effect-biz/workflow/TenantWorkflow";
import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
import * as WorkflowSubscriber from "@thomasfosterau/effect-biz/workflow/WorkflowSubscriber";

const Asked = DomainEvent.make("example.leave.asked", Schema.Struct({}));
const Answered = DomainEvent.make(
  "example.leave.answered",
  Schema.Struct({ granted: Schema.Boolean }),
);

const Answer = DurableDeferred.make("answer", { success: Schema.String });

const Leave = TenantWorkflow.make("example.leave", {
  payload: { leaveId: Schema.String },
  idempotencyKey: ({ leaveId }) => leaveId,
  success: Schema.String,
});

const workflows = TenantWorkflow.toLayer(Leave, () =>
  DurableDeferred.raceAll({
    name: "answer-or-timeout",
    success: Schema.String,
    error: Schema.Never,
    effects: [
      DurableDeferred.await(Answer),
      DurableClock.sleep({ name: "a-day", duration: "1 day" }).pipe(Effect.as("nobody answered")),
    ],
  }),
);

const subscribers = Effect.all([
  WorkflowSubscriber.start("example.start-leave", {
    workflow: Leave,
    events: [Asked],
    payload: ({ aggregate }, scope) => Option.some({ scope, leaveId: aggregate.id }),
  }),
  WorkflowSubscriber.signal("example.answer-leave", {
    workflow: Leave,
    events: [Answered],
    signal: ({ aggregate, payload }, scope) =>
      Option.some({
        payload: { scope, leaveId: aggregate.id }, // finds the execution by its idempotency key
        deferred: Answer,
        value: payload.granted ? "granted" : "refused",
      }),
  }),
]);

const aggregate = { kind: "Leave", id: "L-7", version: 1 };

const program = Effect.gen(function* () {
  const event = yield* EventRecorder.record(Asked.of({ aggregate, payload: {} }));
  yield* EventRecorder.record(Answered.of({ aggregate, payload: { granted: true } }));
  yield* Dispatcher.drain;
  return yield* Leave.execute({ scope: WorkflowScope.fromEvent(event), leaveId: "L-7" });
});

const layer = Layer.merge(workflows, Dispatcher.layerOnDemand(subscribers)).pipe(
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      WorkflowEngine.layerMemory,
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      Outbox.layerMemory,
      Id.layer,
    ),
  ),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(Actor.system("example")),
  ),
).then(console.log); // "granted"
```

Only the first signal counts, and one that comes early is kept.

## Engines

| Engine | For | What it keeps |
| --- | --- | --- |
| `WorkflowEngine.layerMemory`, from Effect | Tests | Nothing, once the process stops |
| `Engine.layer()`, from [`@thomasfosterau/effect-biz-orm/workflow/Engine`](../orm/workflow.md) | Postgres and SQLite | Everything, in tables of the host's database |

`Engine.layer()` needs the `SqlClient` and `Dialect` that the [repositories](../sql/core-tables.md) use:

- **One process runs the workflows.** It has to stay up, as it wakes them. To spread them over several, give `ClusterWorkflowEngine.layer` over Effect's own cluster instead: nothing else changes.
- **It creates its tables as it starts**, named `effect_biz_workflow_…` after the prefix in `Tables`. When the application may not change the schema, run `Engine.layerMigrations` in a deploy step and pass `{ migrate: false }`. They are not part of `Migrator.run`.
- **On Postgres** it keeps one connection of the pool, so allow at least two. A schema set in `Tables` becomes part of the tables' names, and they go in the first schema of the connection's `search_path`.
- **A timer can be late** by up to `entityMessagePollInterval`, 10 seconds unless `sharding` says otherwise.
- **Cloudflare D1 is refused**, with `UnsupportedDatabase`, as it has no interactive transactions.

The engine keeps the executions that have ended. Nothing here deletes them.
