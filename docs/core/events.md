# Domain events

How a module says what happened, and how other modules react: **typed domain events, recorded into a transactional outbox in the same batch as the command's state change, and delivered at least once to idempotent subscribers**. See also [the unit of work](unit-of-work.md).

| Module | What it holds |
| --- | --- |
| `./DomainEvent` | `make` / `evolve` (defining an event and its versions), the `Envelope`, `CurrentCorrelation`, `withCorrelation`, `causedBy`. |
| `./EventRecorder` | `record`: the one way a command records an event, inside its unit of work. |
| `./Outbox` | The `Outbox` port (`append`, `claimBatch`, `markDispatched`, `markFailed`, `deadLetters`, `undelivered`, `redeliver`, `discard`, `forget`) and `layerMemory`. |
| `./Subscriber` | `make` (a named, idempotent handler) and the `Inbox` port with `layerInboxMemory`. |
| `./Dispatcher` | The relay: `make`, `runOnce`, `drain`, `layer` (a scoped relay fiber) and `layerOnDemand`. |
| `./CloudEvent` | The wire format outside the process: `fromEnvelope`, `toEnvelope`, `CloudEventFromJson`. |
| `./EventPublisher` | The port over what carries events out of the process, and how it says what became of each. |
| `./Forwarding` | `make`: a route that forwards chosen events to a publisher. |
| `./EventConsumer` | `make`: a handler for events that arrive as CloudEvents, from a queue or a webhook. |
| `./Testing` | `eventsContract`, the suite every outbox, inbox and unit of work runs. |

## Defining an event

An event type is `<module>.<aggregate>.<what happened>`, in the past tense (`sales.order.confirmed`), and each version of it is a definition: `DomainEvent.make(type, payloadSchema)` is version 1. The payload's schema must encode to JSON; the payload names what a subscriber needs by id, never a copy of personal data it can load.

### Evolving it

- **Within a version, only additive changes**: a new optional field, a new member of a lenient enumeration. A reader of the version ignores fields it does not know, so old readers keep working.
- **Anything else is a new version**: renaming, removing or retyping a field, or making one required. Define it with `DomainEvent.evolve(previous, newSchema, upcast)`, where `upcast` turns the previous version's payload into the new one. An envelope stored at any earlier version then decodes through its own version's schema and every upcaster since, so a subscriber written against the newest version reads the whole history.
- **Deploy readers first.** An envelope at a version newer than the subscriber's definition does not decode: it fails (a `ValidationError`), is retried and, at the last attempt, dead-lettered.

## The envelope

`EventRecorder.record(event)` fills every field but the payload from the context, never from the caller:

| Field | From |
| --- | --- |
| `eventId` | `Id.IdGenerator` (a UUIDv7) |
| `type`, `version`, `payload` | the definition; the payload encoded as JSON by its schema |
| `tenantId` | `Tenancy.TenantContext` |
| `companyId` | `Tenancy.CompanyContext`, when the command acts for a company (`Option`) |
| `aggregate` | the event: the aggregate's kind, id and the version the command stores it at |
| `occurredAt` | `Clock` |
| `actor` | `Actor.CurrentActor`: its kind and id, never its display name |
| `correlationId` | `DomainEvent.CurrentCorrelation`; the event's own id when there is none |
| `causationId` | `DomainEvent.CurrentCorrelation` (`Option`): the event that caused it |

The envelope's encoded form (`DomainEvent.EnvelopeFromJson`) is JSON, so a SQL outbox stores it in one text column. It carries ids only: no personal data outside the payload.

## Recording

Record inside the command's `UnitOfWork.transaction`, after deciding, like any other write: the outbox `append` is staged into the transaction's batch, so the event commits exactly when the state change does, and a command that fails records nothing.

## Subscribing

`Subscriber.make(name, definitions, handler)` builds a subscriber. Its name is the inbox key, so keep it unique and stable. The handler gets the decoded event (`event.payload` typed by the definition, upcast to its version) and runs:

- inside a `UnitOfWork.transaction` of its own, whose batch also stages the **inbox mark** (subscriber name + event id): a redelivered event finds the mark and does nothing, and of two deliveries racing, exactly one commits. Delivery is at least once; the handler's committed effects are exactly once. A side effect outside the unit of work (an email, an HTTP call) is still at least once: key it by `event.eventId`;
- under the event's tenant, its company when it has one (read it from `event.companyId`, or with `Effect.serviceOption(Tenancy.CompanyContext)`), and the system actor named after the subscriber;
- `DomainEvent.causedBy` the event: every event it records shares the correlation id and names the handled event as its cause, so a chain (order → reservation → shipment → invoice request) is traceable. Each delivery is a span, `Subscriber.handle`, with the subscriber, event id, type and correlation id.

The effect `Subscriber.make` returns captures the handler's services with the `Inbox` and the `UnitOfWork`, so build subscribers where those are provided.

## Dispatching

The dispatcher claims outbox deliveries and runs them through their subscribers.

- **Deliveries, not entries.** Each (entry, subscriber) pair is a delivery with its own status (`pending`, `dispatched`, `failed` awaiting a retry, `dead`), attempt count and lease, so a failing subscriber never holds back another.
- **Leases, not locks.** D1 has no row locks and no `SKIP LOCKED`. `claimBatch` atomically takes due deliveries whose lease is absent or expired and leases them to the claiming dispatcher for `leaseFor` (30 seconds by default), counting an attempt. A dispatcher that dies mid-delivery loses nothing: its lease expires and the delivery is claimed again.
- **Ordering per aggregate.** For each subscriber, a claim takes only the first unsettled delivery of each aggregate, and skips the aggregate while that one is leased or waiting for its retry. An aggregate's later event never reaches a subscriber before the earlier one is dispatched or dead-lettered; other aggregates proceed meanwhile, `concurrency` (8 by default) deliveries at a time.
- **Retry, then dead-letter.** A failed delivery is due again after the `backoff` schedule's delay for that attempt (exponential from 1 second by default), read from `Clock`, so `TestClock` drives it in tests. On its last attempt (`maxAttempts`, 5 by default), or when a [route](#forwarding)'s receiver rejects it, it is dead-lettered with the failure's tag and message (a defect as `Defect` and its error's name only); then the aggregate's later events flow again. See [what was not handled](#what-was-not-handled).
- **Running it.** `Dispatcher.layer(subscribers, options)` forks a relay fiber into the layer's scope that drains every `pollInterval` (1 second), and at each element of the `wake` stream, when it is given one. `Dispatcher.layerOnDemand` runs none: a host that drives dispatch from a cron or queue trigger calls `Dispatcher.runOnce` (one batch) or `Dispatcher.drain` (batches until one claims nothing), as tests do.

A subscriber registered later is delivered every entry the outbox still holds.

A [metric](metrics.md) counts the deliveries settled, by subscriber and outcome.

### What was not handled

- **`Outbox.undelivered(subscriptions)`** lists the current tenant's events that these subscribers have still to handle, each with its status, attempts and last error: those that wait, and those that are dead. A `Subscriber` is a subscription, so pass those that you run.
- **`Outbox.deadLetters`** lists the dead ones of every tenant and subscriber.
- **`Outbox.redeliver(deadLetter)`** makes a dead one due again, with all its attempts. Later events of its aggregate may have been handled by then, so a subscriber that is sent one again must not rely on their order.
- **`Outbox.discard(deadLetter)`** settles it without its being handled.
- **`Outbox.forget(subscriber)`** drops the deliveries of a subscriber that you no longer run. An event is kept for as long as one of its deliveries is dead or unfinished, so a purge waits for this or for `discard`.

They act on any tenant's deliveries, and authorise nothing: do that before you offer them to an operator.

## Outside the process

### The wire format

`CloudEvent.fromEnvelope(envelope)` is the event as a [CloudEvents 1.0](https://cloudevents.io) event, and `CloudEventFromJson` its JSON text, which any queue or webhook can carry:

```json
{
  "specversion": "1.0",
  "id": "0190a6e4-1c2d-7abc-8def-0123456789ab",
  "source": "effect-biz/sales",
  "type": "sales.order.confirmed.v1",
  "subject": "SalesOrder/0190a6e4-1c2d-7abc-8def-0000000000b1",
  "time": "2027-01-02T03:04:05.678Z",
  "datacontenttype": "application/json",
  "data": { "orderId": "0190a6e4-1c2d-7abc-8def-0000000000b1" },
  "tenantid": "0190a6e4-1c2d-7abc-8def-0000000000a1",
  "companyid": "0190a6e4-1c2d-7abc-8def-0000000000c1",
  "correlationid": "request-1",
  "aggregateversion": 2,
  "actorkind": "user",
  "actorid": "u-7"
}
```

`companyid` and `causationid` are left out when the event has none. `toEnvelope` gives the envelope back with nothing lost, and the event's own definition then decodes the payload: `definition.decode(envelope)`.

### Forwarding

`Forwarding.make(name, options)` is a route: a subscriber that hands events to an `EventPublisher`, which an adapter implements over a queue, a broker or a webhook sender ([Cloudflare Queues](../cloudflare/queues.md) is one). Give it to the dispatcher with the host's other subscribers:

```text
Forwarding.make("forward.warehouse", {
  publisher,                      // the adapter's
  events: [Confirmed, Cancelled], // the definitions that may be forwarded
  types: ["sales.*"],             // which of them; `*` is any text
  tenantTypes: wanted,            // which of those the event's tenant wants
})
```

- **Delivery is the outbox's.** An event is forwarded only once its command has committed, in order for each aggregate, with the dispatcher's retries, backoff and dead letters. It is forwarded at least once, so a receiver drops a repeat by the event's `id`.
- **A round's events go as one batch**, which holds at most one event of each aggregate. The publisher answers for each event: one that failed with `Unavailable` is sent again later, and one that failed with `EventRejected` is a dead letter at once. A batch that takes longer than `timeout` (10 seconds) has failed: keep that below the dispatcher's `leaseFor`.
- **`tenantTypes` is run under each tenant**, so it can read the tenant's own settings. An event that its tenant does not want by then is settled, and is not sent when the tenant changes its mind.
- **Personal data is taken out.** A payload's fields that are annotated with `PersonalData.annotate` are left out, or `null` where the schema demands them, unless the route names their class in `reveal`. Where a schema's transformation hides which part is personal, all of that part goes.
- **The payload is sent at the definition's version**: an older event is upcast first, and a field that the definition does not know is dropped.
- **A new route is sent every event that the outbox still holds.** So is a route whose name changes.

### Consuming

`EventConsumer.make(name, definitions, handler)` takes what `Subscriber.make` does, and the handler runs the same way: once per event, through the inbox. Hand its `receive` each message's body, parsed from JSON, and settle the message by how it ends:

| `receive` | The message |
| --- | --- |
| succeeds with `"handled"` or `"ignored"` | Acknowledge it. An event of a type that the consumer does not handle is ignored. |
| fails with `HandlingFailed` | Have it delivered again later. |
| fails with `ValidationError` | Set it aside: it is no event, or not one of this tenant's. |

An event names its own tenant, and whoever can send one can name any. So `receive` refuses an event of a tenant other than the current one: authenticate the sender first, and call it with `Tenancy.withTenant` the tenant that they act for. `receiveFromAnyTenant` believes the event; use it only for a queue that nobody but your own system can write to.

## Example

An order service records `sales.order.confirmed` in the command that confirms the order; a reservation subscriber reacts and records `stock.reservation.made`, which carries the order's correlation id:

```ts
import { Context, Effect, Layer, Option, Ref, Schema, Struct } from "effect";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";

const Order = Schema.Struct({
  id: Schema.String,
  status: Schema.Literals(["draft", "confirmed"]),
  audit: Audit.AuditFields,
});
type Order = typeof Order.Type;

// Its effect-domain type and aggregate.
const OrderEntity = Entity.make("Order", Order);

class Orders extends Context.Service<Orders, Repository.Port<Order, string>>()("example/Orders") {}

const ordersMemory = Layer.effect(
  Orders,
  Effect.map(Memory.makeStore<string, Order>(), (store) => Memory.repository(store, OrderEntity)),
);

// Version 1 carried a line count; version 2 lists the line ids.
const OrderConfirmedV1 = DomainEvent.make(
  "sales.order.confirmed",
  Schema.Struct({ orderId: Schema.String, lines: Schema.Int }),
);
const OrderConfirmed = DomainEvent.evolve(
  OrderConfirmedV1,
  Schema.Struct({ orderId: Schema.String, lineIds: Schema.Array(Schema.String) }),
  ({ orderId }) => ({ orderId, lineIds: [] }),
);
const ReservationMade = DomainEvent.make(
  "stock.reservation.made",
  Schema.Struct({ orderId: Schema.String }),
);

// The command: load, decide, stage the update and the event; one batch commits both.
const confirmOrder = (id: string) =>
  UnitOfWork.transaction(
    Effect.gen(function* () {
      const orders = yield* Orders;
      const order = yield* orders.get(id);
      const confirmed = yield* orders.update({ ...order, status: "confirmed" });
      yield* EventRecorder.record(
        OrderConfirmed.of({
          aggregate: { kind: "Order", id, version: confirmed.audit.version },
          payload: { orderId: id, lineIds: ["l-1", "l-2"] },
        }),
      );
    }),
  );

const program = Effect.gen(function* () {
  const reservations = yield* Ref.make<ReadonlyArray<DomainEvent.Envelope>>([]);
  // Reacts to a confirmation by recording a reservation, in the same chain.
  const reserve = Subscriber.make("stock.reserve-for-order", [OrderConfirmed], (event) =>
    Effect.asVoid(
      EventRecorder.record(
        ReservationMade.of({
          aggregate: { kind: "Reservation", id: `r-${event.payload.orderId}`, version: 1 },
          payload: { orderId: event.payload.orderId },
        }),
      ),
    ),
  );
  const audit = Subscriber.make("example.audit-trail", [ReservationMade], (event) =>
    Ref.update(reservations, (all) => [
      ...all,
      new DomainEvent.Envelope({ ...Struct.omit(event, ["payload"]), payload: event.payload }),
    ]),
  );
  const dispatcher = yield* Dispatcher.make(
    yield* Effect.all([reserve, audit], { concurrency: 1 }),
  );

  const orders = yield* Orders;
  yield* orders.insert({ id: "o-1", status: "draft", audit: yield* Audit.created });
  yield* DomainEvent.withCorrelation(confirmOrder("o-1"), "request-1");
  yield* dispatcher.drain; // delivers the confirmation, then the reservation it caused
  yield* dispatcher.drain; // nothing more: each event is handled once per subscriber

  const [reservation] = yield* Ref.get(reservations);
  return [reservation?.correlationId, Option.isSome(reservation?.causationId ?? Option.none())];
});

const layer = EventRecorder.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ordersMemory,
      Outbox.layerMemory,
      Subscriber.layerInboxMemory,
      UnitOfWork.layerMemory,
      Id.layerSequential,
    ),
  ),
);
const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
console.log(
  Effect.runSync(
    program.pipe(
      Effect.provide(layer),
      Tenancy.withTenant(tenant),
      Actor.withActor(Actor.system("example")),
    ),
  ),
); // ["request-1", true]
```

In an application, provide `Dispatcher.layer(Effect.all([reserve, audit], { concurrency: 1 }))` instead: its relay drains in the background for as long as the layer's scope is open.

## Layers

- **In memory**: `Outbox.layerMemory` and `Subscriber.layerInboxMemory` stage their writes into `UnitOfWork.layerMemory`'s batches, so an event, an inbox mark and the aggregates they go with commit in one `Effect.tx`.
- **SQL** (`@thomasfosterau/effect-biz-orm`): `SqlOutbox.layer()` provides both, on Postgres, SQLite and D1. `append` and the inbox mark are statements of the command's batch, and a claim is one statement. See [events in SQL](../sql/core-tables.md#events).

## The contract suite

`Testing.eventsContract(subject)` takes a repository subject (`repository`, `make`, `change`) and checks, against the provided `Outbox`, `Subscriber.Inbox`, `UnitOfWork` and `EventRecorder`: recording is atomic with the state change; a redelivered event, including one delivered twice at once, is handled once per subscriber; a failing subscriber blocks no other, is retried and dead-lettered; and each subscriber gets an aggregate's events in order while an aggregate waiting for a retry holds back no other; and what is still to be handled is listed, sent again or discarded. Run it on a live clock, with a fresh store, outbox and inbox per case.
