# @thomasfosterau/effect-biz-workflow

**Disclaimer:** This is an experiment. Don't use it in production.

**Not published yet.** The package is `"private": true` until its npm bootstrap and trusted publisher exist; removing `private` (with its first changeset) is the owner's step ([PUBLISHING.md](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/PUBLISHING.md#a-new-package)).

Durable workflows for the effect-biz package family: an engine on the host's own database, and workflows that run for a tenant, start from an event, wait for people and timers, and go on after a restart. Built on `effect/workflow`. It also has approvals, for the documents of any module.

## Install

```sh
pnpm add effect @thomasfosterau/effect-auth @thomasfosterau/effect-biz @thomasfosterau/effect-biz-sql @thomasfosterau/effect-biz-workflow
```

## Example

An order that is confirmed waits a while, in case it is cancelled, and is then released.

```ts
import { Effect, Layer, Option, Schema } from "effect";
import { Activity, DurableClock, WorkflowEngine } from "effect/workflow";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as TenantWorkflow from "@thomasfosterau/effect-biz-workflow/TenantWorkflow";
import * as WorkflowScope from "@thomasfosterau/effect-biz-workflow/WorkflowScope";
import * as WorkflowSubscriber from "@thomasfosterau/effect-biz-workflow/WorkflowSubscriber";

const Confirmed = DomainEvent.make("sales.order.confirmed", Schema.Struct({}));

const Release = TenantWorkflow.make("sales.release", {
  payload: { orderId: Schema.String },
  idempotencyKey: ({ orderId }) => orderId,
  success: Schema.String,
});

const releases = TenantWorkflow.toLayer(Release, ({ orderId }) =>
  Effect.gen(function* () {
    yield* DurableClock.sleep({ name: "cooling-off", duration: "20 millis" });
    return yield* Activity.make({
      name: "release",
      success: Schema.String,
      execute: Effect.map(Actor.current, ({ id }) => `${orderId}, confirmed by ${id}`),
    });
  }),
);

const startRelease = WorkflowSubscriber.start("sales.start-release", {
  workflow: Release,
  events: [Confirmed],
  payload: ({ aggregate }, scope) => Option.some({ scope, orderId: aggregate.id }),
});

const program = Effect.gen(function* () {
  // A command would record this with its own writes.
  const event = yield* EventRecorder.record(
    Confirmed.of({ aggregate: { kind: "Order", id: "SO-1042", version: 2 }, payload: {} }),
  );
  yield* Dispatcher.drain; // the relay of `Dispatcher.layer` does this in a host
  // Executing it again joins the one that is running.
  const scope = WorkflowScope.fromEvent(event);
  return yield* Release.execute({ scope, orderId: "SO-1042" });
});

const layer = Layer.merge(releases, Dispatcher.layerOnDemand(Effect.all([startRelease]))).pipe(
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      WorkflowEngine.layerMemory, // `Engine.layer()` in production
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
    Actor.withActor(new Actor.Actor({ kind: "user", id: "sam", displayName: "Sam" })),
  ),
).then(console.log); // "SO-1042, confirmed by sam"
```

The [guide](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/workflow/workflows.md) covers the durable engine, steps that write, and waiting for a person. [Approvals](https://github.com/thomasfosterau/effect-biz/blob/trunk/docs/workflow/approvals.md) have their own.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./TenantWorkflow` | `make` declares a workflow whose payload carries its tenant, company and actor; `toLayer` gives it a body that runs under them. |
| `./WorkflowSubscriber` | The subscribers that start a workflow, and signal one that waits, when an event happens. |
| `./Step` | `once`: a step whose writes commit once, however often it runs. |
| `./WorkflowScope` | Whose behalf a workflow runs on. |
| `./Engine` | The durable engine on Postgres or SQLite. |
| `./Approvals` | Submitting a document for approval, and answering for it. The model is `./ApprovalRequest`. |
| `./ApprovalPolicies` | Who approves a company's documents. The model is `./ApprovalPolicy`. |
| `./Delegations` | Who answers for an approver who is away. The model is `./Delegation`. |
| `./ApprovalWorkflow` | The workflow and subscribers that escalate a step that takes too long. |
| `./ApprovalEvent` | The events the module that owns a document subscribes to. |
| `./OrgChart`, `./Account` | The port that says who manages whom, and the accounts it names. |
| `./ApprovalPolicyRepository`, `./ApprovalRequestRepository`, `./DelegationRepository` | The persistence ports, each with a `layerMemory`. |
| `./Sql` | Their tables and layers for Postgres, SQLite and D1. |
| `./HttpApi`, `./Rpc` | The approvals over JSON:API and `effect/rpc`. |

## Links

- [effect-biz](https://github.com/thomasfosterau/effect-biz): the package family, its roadmap and the core's conventions.

## License

MIT © Thomas Foster
