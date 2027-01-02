import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ProcessManager from "@thomasfosterau/effect-biz/workflow/ProcessManager";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Log, log, request } from "./sample.ts";

const Empty = Schema.Struct({});

export const Confirmed = DomainEvent.make("test.sales.order-confirmed", Empty);
export const Cancelled = DomainEvent.make("test.sales.order-cancelled", Empty);
export const Shipped = DomainEvent.make("test.inventory.shipped", Empty);
// An invoice has an id of its own, and names its order.
export const Paid = DomainEvent.make(
  "test.invoicing.paid",
  Schema.Struct({ orderId: Schema.String }),
);

class OutOfStock extends Schema.TaggedError<OutOfStock, { readonly brand: unique symbol }>()(
  "OutOfStock",
  {},
) {}
class OrderCancelled extends Schema.TaggedError<
  OrderCancelled,
  { readonly brand: unique symbol }
>()("OrderCancelled", {}) {}

/** In place of inventory's service. An order whose id says so has no stock, or stock that is stuck. */
class Stock extends Context.Service<Stock>()("test/Stock", {
  make: Effect.map(Effect.service(Log), (lines) => {
    const write = (line: string) => log(line).pipe(Effect.provideService(Log, lines));
    return {
      reserve: (orderId: string) =>
        orderId === "no stock" ? Effect.fail(new OutOfStock()) : write(`reserve ${orderId}`),
      release: (orderId: string) =>
        orderId === "stuck" ? Effect.die("no such location") : write(`release ${orderId}`),
    };
  }),
}) {
  static readonly layer = Layer.effect(Stock, Stock.make);
}

/** In place of invoicing's service. */
class Invoices extends Context.Service<Invoices>()("test/Invoices", {
  make: Effect.map(Effect.service(Log), (lines) => {
    const write = (line: string) => log(line).pipe(Effect.provideService(Log, lines));
    return {
      request: (orderId: string) => write(`invoice ${orderId}`),
      credit: (orderId: string) => write(`credit ${orderId}`),
    };
  }),
}) {
  static readonly layer = Layer.effect(Invoices, Invoices.make);
}

const ofOrder = ({ aggregate }: { readonly aggregate: { readonly id: string } }) =>
  Option.some(aggregate.id);

/** From an order's confirmation to its payment. */
export const OrderToCash = ProcessManager.make("test.order-to-cash", {
  start: ProcessManager.on([Confirmed], ofOrder),
  awaits: {
    shipment: ProcessManager.on([Shipped, Cancelled], ofOrder),
    payment: ProcessManager.on([Paid], ({ payload }) => Option.some(payload.orderId)),
  },
  error: Schema.Union([OutOfStock, OrderCancelled]),
});

/** How long the process waits for each thing. */
export interface Terms {
  readonly shipment: Duration.Input;
  readonly payment: Duration.Input;
}

const process = (terms: Terms) =>
  ProcessManager.toLayer(OrderToCash, ({ documentId, step, waitFor }) =>
    Effect.gen(function* () {
      const stock = yield* Stock;
      const invoices = yield* Invoices;
      yield* step("reserve stock", {
        error: OutOfStock,
        execute: stock.reserve(documentId),
        undo: stock.release(documentId),
      });
      const { type } = yield* waitFor("shipment", terms.shipment);
      yield* type === "test.sales.order-cancelled"
        ? Effect.fail(new OrderCancelled())
        : Effect.void;
      yield* step("request invoice", {
        execute: invoices.request(documentId),
        undo: invoices.credit(documentId),
      });
      yield* waitFor("payment", terms.payment);
    }),
  );

/** The process over the modules in {@link Stock}'s and {@link Invoices}' place. */
export const layer = (terms: Terms) =>
  process(terms).pipe(Layer.provide(Layer.merge(Stock.layer, Invoices.layer)));

const aggregate = (kind: string, id: string) => ({ kind, id, version: 1 });

export const confirm = (orderId: string) =>
  request(
    EventRecorder.record(Confirmed.of({ aggregate: aggregate("Order", orderId), payload: {} })),
  );

export const cancel = (orderId: string) =>
  request(
    EventRecorder.record(Cancelled.of({ aggregate: aggregate("Order", orderId), payload: {} })),
  );

export const ship = (orderId: string) =>
  request(
    EventRecorder.record(Shipped.of({ aggregate: aggregate("Order", orderId), payload: {} })),
  );

export const pay = (orderId: string) =>
  request(
    EventRecorder.record(
      Paid.of({ aggregate: aggregate("Invoice", `INV-${orderId}`), payload: { orderId } }),
    ),
  );

/** What the modules were asked to do, in order. */
export const done = Effect.flatMap(Effect.service(Log), Ref.get);
