# Process managers

Some processes span modules: an order is confirmed, stock is reserved, it ships, an invoice goes out, and it is paid. Written as subscribers, one for each event, no single place says what the process is, what happens when the payment never comes, or how to take back what was done. A process manager says it in one function.

It is a [workflow](workflows.md), so it runs for a tenant, goes on after a restart, and follows the same rules.

## A subscriber or a process manager?

| Use a plain [subscriber](../core/events.md) when | Use a process manager when |
| --- | --- |
| One event has one reaction: an order ships, so an invoice is drafted. | What happens next depends on what happened before. |
| Nothing is waited for. | It waits for other events, and something has to happen when they don't come. |
| A failure is tried again, or given to a person as a dead letter. | A failure means undoing what other modules have already done. |

Start with the subscriber. A chain of two or three that never looks back is fine, and each module can be understood alone. Move to a process manager when a subscriber needs to remember something, or when somebody asks "what if it never arrives?".

Use a plain `TenantWorkflow` when it is about one record of one module and there is nothing to undo, as for [approvals](approvals.md), or when the workflow has a result.

## An order, from confirmation to payment

The process lives in the host, which knows both modules, and calls each through its service. Here two small functions stand in for them.

```ts
import { Effect, Layer, Option, Schedule, Schema } from "effect";
import { WorkflowEngine } from "effect/workflow";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Process from "@thomasfosterau/effect-biz/workflow/Process";
import * as Processes from "@thomasfosterau/effect-biz/workflow/Processes";
import * as ProcessLog from "@thomasfosterau/effect-biz/workflow/ProcessLog";
import * as ProcessManager from "@thomasfosterau/effect-biz/workflow/ProcessManager";

// The modules' events. An invoice's names the order that it is for.
const Confirmed = DomainEvent.make("example.order.confirmed", Schema.Struct({}));
const Cancelled = DomainEvent.make("example.order.cancelled", Schema.Struct({}));
const Shipped = DomainEvent.make("example.order.shipped", Schema.Struct({}));
const Paid = DomainEvent.make("example.invoice.paid", Schema.Struct({ orderId: Schema.String }));

// In place of calls to the modules' services.
const say = (line: string) => Effect.sync(() => console.log(line));

class OrderCancelled extends Schema.TaggedError<OrderCancelled>()("OrderCancelled", {}) {}

const OrderToCash = ProcessManager.make("example.order-to-cash", {
  start: ProcessManager.on([Confirmed], ({ aggregate }) => Option.some(aggregate.id)),
  awaits: {
    shipment: ProcessManager.on([Shipped, Cancelled], ({ aggregate }) => Option.some(aggregate.id)),
    payment: ProcessManager.on([Paid], ({ payload }) => Option.some(payload.orderId)),
  },
  error: OrderCancelled, // besides `TimedOut`
});

const ordersToCash = ProcessManager.toLayer(OrderToCash, ({ documentId, step, waitFor }) =>
  Effect.gen(function* () {
    yield* step("reserve stock", {
      execute: say(`reserve the stock of ${documentId}`),
      undo: say(`release the stock of ${documentId}`),
    });
    const { type } = yield* waitFor("shipment", "14 days");
    if (type === "example.order.cancelled") {
      return yield* new OrderCancelled();
    }
    yield* step("request invoice", {
      execute: say(`invoice ${documentId}`),
      undo: say(`credit the invoice of ${documentId}`),
    });
    yield* waitFor("payment", "60 days");
  }),
);

const order = (id: string) => ({ kind: "Order", id, version: 1 });

/** The processes, once there are so many and all are over. */
const whenOver = (count: number) =>
  Processes.Processes.use((service) => service.find({ sort: [{ field: "startedAt" }] })).pipe(
    Effect.repeat({
      until: ({ items }) => items.length === count && items.every(Process.isOver),
      schedule: Schedule.spaced("10 millis"),
    }),
  );

const program = Effect.gen(function* () {
  // Commands of the modules would record these with their own writes.
  yield* EventRecorder.record(Confirmed.of({ aggregate: order("SO-1"), payload: {} }));
  yield* EventRecorder.record(Shipped.of({ aggregate: order("SO-1"), payload: {} }));
  const invoice = { kind: "Invoice", id: "INV-1", version: 1 };
  yield* EventRecorder.record(Paid.of({ aggregate: invoice, payload: { orderId: "SO-1" } }));
  yield* Dispatcher.drain; // the relay of `Dispatcher.layer` does this in a host
  yield* whenOver(1);

  yield* EventRecorder.record(Confirmed.of({ aggregate: order("SO-2"), payload: {} }));
  yield* EventRecorder.record(Cancelled.of({ aggregate: order("SO-2"), payload: {} }));
  yield* Dispatcher.drain;
  for (const { documentId, status, history } of (yield* whenOver(2)).items) {
    console.log(
      documentId,
      status,
      history.map(({ action }) => action),
    );
  }
});

const layer = Layer.merge(
  ordersToCash,
  Dispatcher.layerOnDemand(ProcessManager.subscribers(OrderToCash)), // `Dispatcher.layer` in a host
).pipe(
  Layer.provideMerge(
    Layer.merge(
      EventRecorder.layer,
      ProcessLog.layerMemory, // `Workflow.layer` of effect-biz-orm in production
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      WorkflowEngine.layerMemory, // `Engine.layer()` in production
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      Outbox.layerMemory,
      Id.layer,
      Authorization.layerPermissive, // allows everything: give your own policies instead
    ),
  ),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "sam")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Actor.withActor(new Actor.Actor({ kind: "user", id: "sam", displayName: "Sam" })),
  ),
);
// reserve the stock of SO-1
// invoice SO-1
// reserve the stock of SO-2
// release the stock of SO-2
// SO-1 completed [ "started", "step-done", "waiting", "arrived", "step-done", "waiting", "arrived", "completed" ]
// SO-2 compensated [ "started", "step-done", "waiting", "arrived", "step-undone", "ended" ]
```

## Which document

A process is about one document, and every trigger names it by the same id. That id is how an event finds its process, so the events that a process awaits have to carry it, in their `aggregate` or their payload. A trigger that returns `None` passes an event over.

- **A document has one process of each manager.** A second event that would start it joins the one that is running, or changes nothing when that is over. For a process that can happen again, put the round in the id, such as `SO-1/2`, in every trigger.
- **The first event counts.** It is kept when it comes before the process waits, or before the process has started, so a process never misses one. The next ones for the same name change nothing, so give something that can happen twice a name for each time.
- **To stop early**, let one wait be for any of several events, and look at the `type` of what arrived, as the cancelled order does.
- **An arrival has no payload**, as the engine keeps it for good. It names the event and its record: read the record in a step.

## Steps

- **`execute` runs in one unit of work**, and commits once, as [`Step.once`](workflows.md#steps-that-write) does. What the process's history says of it commits with it.
- **Call the other module's service in it**, as the process acts for the person who caused the event that started it. Name that person's principal, or a system's, for services that authorise.
- **Declare what it can fail with** in `error`, and in the manager's `error`, if the body doesn't handle it. Anything else that fails is a defect, and ends the process.
- **An email or a payment** can't share the commit. Use an `Activity` between the steps, with `Activity.idempotencyKey`, and `Workflow.withCompensation` if it can be undone.

## Time

`waitFor` takes how long to wait, and there is no form without it: a process that could wait for ever is one that nobody looks at. When the time is up it fails with `TimedOut`, which ends the process and undoes its steps, unless the body handles it:

```ts skip-type-checking
yield *
  waitFor("payment", "30 days").pipe(
    Effect.catchTag("TimedOut", () =>
      Effect.andThen(step("remind", { execute: remind }), waitFor("payment", "30 days")),
    ),
  );
```

## Undoing

When the body fails, or somebody interrupts the process, the `undo` of each step that was done runs, the last step's first. A step that failed has none to run, as it committed nothing.

- **An undo is new work, not a rollback.** The stock was reserved and others saw it: release it. An invoice that went out gets a credit note.
- **Write it so that it can't be refused.** It looks at what is there now, and does nothing when there is nothing left to undo. An outage or a conflict is tried again. Turn any other failure into a defect, with `Effect.catchTag("NotFound", Effect.die)` for one: there is no one to hand it to.
- **When one can't be done**, the others still are, and the process ends as `failed` in place of `compensated`. Somebody has to look at it.
- **To stop a process**, `interrupt` its workflow with the process's id: `OrderToCash.workflow.interrupt(id)`. Check first that the caller may.

## Watching processes

`Processes` reads them: `get` one, or `find` them by `name`, `documentId`, `status` and when they started. Each has its status, what it waits for and until when, and a history of what happened, with the events that did it and the tags of the errors. There is no personal data in it, and so no error's message.

| Status        | Means                                                |
| ------------- | ---------------------------------------------------- |
| `running`     | Doing its steps, or undoing them.                    |
| `waiting`     | For an event, in `waitingFor`.                       |
| `completed`   | It reached its end.                                  |
| `compensated` | It could not, and everything it had done was undone. |
| `failed`      | It could not, and something could not be undone.     |

For a dashboard, mount `ProcessGroup` of `./workflow/HttpApi` or `ProcessRpcs` of `./workflow/Rpc`, and give `Processes.actions` to your `AuthorizationModel`. They only read. A process is of the tenant, and whoever may `list` sees those of every company.

## Testing one

Run it on `WorkflowEngine.layerMemory` with `ProcessLog.layerMemory` and the modules' services in memory, as the example does, and give the waits as a parameter so that a test can make them short. Test the whole way, each time that can run out, and each step that can fail: the history says what was done and undone, in order.
