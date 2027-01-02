/**
 * What sales does about events: subscribers for the host's `Dispatcher`.
 *
 * {@link requestInvoices} listens to orders themselves. {@link repointMerged}
 * and {@link refreshProducts} follow the parties and the catalogue. Sales
 * does not know who keeps stock, so {@link recordFulfilment} and
 * {@link recordReceipts} make subscribers of whatever events say so.
 *
 * See {@link recordFulfilment} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { productsAs } from "../catalogue/internal/reading.js";
import { partiesAs } from "../party/internal/reading.js";
import { salesLookUp } from "./internal/lookUp.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Writing from "./internal/orderWriting.js";
import * as ReturnWriting from "./internal/returnWriting.js";
import {
  everyPage,
  expecting,
  fieldsOf,
  happened,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import {
  Billing,
  Invoices,
  Orders,
  Returns,
} from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import { SalesStores, type WithoutSales } from "./internal/stores.js";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";

/** What changing an order needs. */
type OrderServices = WithoutSales<Effect.Services<typeof Writing.changingOrders>>;

/** What changing a return needs. */
type ReturnServices = WithoutSales<Effect.Services<typeof ReturnWriting.changingReturns>>;

/**
 * Asks finance to invoice an order, as its `invoicing` policy says: what was
 * ordered once it is confirmed, what shipped or was delivered as it is, or
 * the share of a milestone that was reached. An order invoiced by hand
 * (`manual`) or on hold is left alone.
 *
 * It works out what is left to invoice, so an event delivered twice, or out
 * of turn, asks for nothing twice.
 */
export const requestInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<OrderServices | Id.IdGenerator>
> = Subscriber.make(
  "sales.request-invoices",
  [
    SalesOrderEvent.Confirmed,
    SalesOrderEvent.Released,
    SalesOrderEvent.Amended,
    SalesOrderEvent.Progressed,
    SalesOrderEvent.MilestoneReached,
  ],
  ({ payload }) =>
    Effect.gen(function* () {
      const { change, store } = yield* Writing.changingOrders;
      yield* change(store.load(payload.orderId), (order, { rounding }) =>
        Effect.gen(function* () {
          const isDue =
            order.invoicing !== "manual" &&
            !SalesOrder.isHeld(order) &&
            Array.contains<SalesOrder.Status>([...Orders.active, "closed"], order.status);
          const charges = isDue ? Invoices.invoiceable(order, rounding.mode) : [];
          return Money.isZero(Billing.chargedTotal(order, charges))
            ? { next: order, events: [] }
            : Billing.requested(
                order,
                charges,
                yield* Id.generate(SalesOrder.InvoiceRequestId),
                yield* Audit.stamp,
              );
        }),
      );
    }),
).pipe(SalesStores.provide);

/** What was done to fulfil an order, as an event of another module says. */
export interface Fulfilment {
  /** The order. */
  readonly orderId: SalesOrder.SalesOrderId;
  /** What was reserved, picked, shipped or delivered. */
  readonly movements: ReadonlyArray<SalesOrder.Movement>;
}

/** Whether a movement only sets stock aside or gives it back. */
const isInStock = ({ kind }: SalesOrder.Movement) => kind === "reserved" || kind === "released";

/**
 * Makes a subscriber that records what other modules' events say was done of
 * orders: what inventory reserved or shipped, or what a project delivered.
 *
 * Each event counts once, however often it is delivered. One that says more
 * than was ordered fails, for staff to look at. What was done while an order
 * was on hold is recorded too, as it happened. What is set aside or given back
 * for an order that was cancelled meanwhile changes nothing.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
 * import * as SalesSubscriber from "@thomasfosterau/effect-biz-orm/sales/SalesSubscriber";
 *
 * const Shipped = DomainEvent.make(
 *   "warehouse.shipped",
 *   Schema.Struct({
 *     orderId: SalesOrder.SalesOrderId,
 *     lines: Schema.Array(SalesOrder.LineQuantity),
 *   }),
 * );
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const recordShipments = SalesSubscriber.recordFulfilment(
 *   "acme.record-shipments",
 *   [Shipped],
 *   ({ payload: { orderId, lines } }) => [
 *     { orderId, movements: lines.map((line) => ({ ...line, kind: "shipped" as const })) },
 *   ],
 * );
 * ```
 */
export const recordFulfilment = <const Ds extends ReadonlyArray<DomainEvent.Any>>(
  name: string,
  events: Ds,
  fulfilmentsOf: (event: DomainEvent.EventOf<Ds[number]>) => ReadonlyArray<Fulfilment>,
): Effect.Effect<Subscriber.Subscriber, never, Subscriber.Requirements<OrderServices>> =>
  Subscriber.make(name, events, (event) =>
    Effect.gen(function* () {
      const { change, store } = yield* Writing.changingOrders;
      yield* Effect.forEach(
        fulfilmentsOf(event),
        ({ orderId, movements }) =>
          change(store.load(orderId), (order) =>
            order.status === "cancelled" && Array.every(movements, isInStock)
              ? Effect.succeed({ next: order, events: [] })
              : Effect.andThen(
                  expecting(SalesOrder.ENTITY, order, [...Orders.active, "closed"], "fulfil"),
                  Effect.fromResult(Orders.progressed(order, movements)),
                ),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  ).pipe(SalesStores.provide);

/** What came back of a return, as an event of another module says. */
export interface Receipt extends SalesReturn.ReceiveInput {
  /** The return. */
  readonly returnId: SalesReturn.SalesReturnId;
}

/**
 * Makes a subscriber that records what other modules' events say came back of
 * returns, as {@link recordFulfilment} does for orders.
 */
export const recordReceipts = <const Ds extends ReadonlyArray<DomainEvent.Any>>(
  name: string,
  events: Ds,
  receiptsOf: (event: DomainEvent.EventOf<Ds[number]>) => ReadonlyArray<Receipt>,
): Effect.Effect<Subscriber.Subscriber, never, Subscriber.Requirements<ReturnServices>> =>
  Subscriber.make(name, events, (event) =>
    Effect.gen(function* () {
      const { change, store } = yield* ReturnWriting.changingReturns;
      yield* Effect.forEach(
        receiptsOf(event),
        ({ returnId, ...input }) =>
          change(store.load(returnId), ["approved"], "receive", (current, order) =>
            Effect.fromResult(Returns.received(order, current, input)),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  ).pipe(SalesStores.provide);

interface Pointers {
  readonly customerId: Party.PartyId;
  readonly contactId: Option.Option<Party.PartyId>;
  readonly salesRepId: Option.Option<Party.PartyId>;
  readonly billTo: PartySnapshot.PartySnapshot;
  readonly shipTo: PartySnapshot.PartySnapshot;
}

/** The documents that name one of some parties in any way, each once. */
const naming = <A extends { readonly id: string }, E, R>(
  ids: ReadonlyArray<Party.PartyId>,
  read: (
    query: Pick<SalesOrder.SalesOrderQuery, "partyIds" | "salesRepIds">,
  ) => Effect.Effect<ReadonlyArray<A>, E, R>,
) =>
  Effect.map(
    Effect.forEach([{ partyIds: ids }, { salesRepIds: ids }], read, { concurrency: 1 }),
    (found) => Array.dedupeWith(Array.flatten(found), (left, right) => left.id === right.id),
  );

/**
 * Moves the documents of parties that were merged (`party.merged`) to the
 * party that has replaced them, whether they bought, paid, received or sold.
 * The names and addresses on them stay as they were. Each order that is moved
 * is a `sales.order.repointed`.
 *
 * An archived document stays as it is.
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<OrderServices | Parties.Parties>
> = Subscriber.make(
  "sales.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const quotations = yield* SalesStores.from("quotations");
      const { repository: orders, store } = yield* Writing.changingOrders;
      const returns = yield* SalesStores.from("returns");
      const parties = yield* partiesAs(salesLookUp);
      const { id: survivorId } = yield* parties.get(partyId);
      const moved = (id: Party.PartyId) => (Array.contains(mergedIds, id) ? survivorId : id);
      const snapshotOf = (snapshot: PartySnapshot.PartySnapshot) =>
        new PartySnapshot.PartySnapshot({
          ...fieldsOf(snapshot),
          partyId: moved(snapshot.partyId),
        });
      const repointed = (each: Pointers): Pointers => ({
        customerId: moved(each.customerId),
        contactId: Option.map(each.contactId, moved),
        salesRepId: Option.map(each.salesRepId, moved),
        billTo: snapshotOf(each.billTo),
        shipTo: snapshotOf(each.shipTo),
      });
      yield* Effect.forEach(
        yield* naming(mergedIds, (query) => everyPage((page) => quotations.find(query, page))),
        (each) =>
          quotations.update(new Quotation.Quotation({ ...fieldsOf(each), ...repointed(each) })),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* naming(mergedIds, (query) => everyPage((page) => orders.find(query, page))),
        (each) => {
          const next = new SalesOrder.SalesOrder({ ...fieldsOf(each), ...repointed(each) });
          return store
            .save(each, {
              next,
              events: [happened(SalesOrderEvent.Repointed, SalesOrderEvent.payloadOf(next))],
            })
            .pipe(Tenancy.withCompany(each.companyId));
        },
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* everyPage((page) => returns.find({ in: { customerId: mergedIds } }, page)),
        (each) =>
          returns.update(
            new SalesReturn.SalesReturn({ ...fieldsOf(each), customerId: survivorId }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(SalesStores.provide);

/**
 * Writes a product's name and stock-keeping units anew on the drafts that
 * have it (`catalogue.product.updated`). What was sent or confirmed keeps the
 * words the customer saw, and no price changes.
 */
export const refreshProducts: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutSales<Products.Products>>
> = Subscriber.make(
  "sales.refresh-products",
  [ProductEvent.Updated],
  ({ payload: { productId } }) =>
    Effect.gen(function* () {
      const quotations = yield* SalesStores.from("quotations");
      const orders = yield* SalesStores.from("orders");
      const products = yield* productsAs(salesLookUp);
      const { name, variants } = yield* products.get(productId);
      const isOf = ({
        lines,
      }: {
        readonly lines: ReadonlyArray<Line.Line | SalesOrder.OrderLine>;
      }) => Array.some(lines, (line) => Option.contains(line.productId, productId));
      const words = (line: Line.Line | SalesOrder.OrderLine) => ({
        description: name,
        sku: Option.match(
          Array.findFirst(variants, ({ id }) => Option.contains(line.variantId, id)),
          { onNone: () => line.sku, onSome: ({ sku }) => sku },
        ),
      });
      const drafts = { eq: { status: "draft" } } as const;
      yield* Effect.forEach(
        Array.filter(yield* everyPage((page) => quotations.find(drafts, page)), isOf),
        (each) =>
          quotations.update(
            new Quotation.Quotation({
              ...fieldsOf(each),
              lines: Array.map(each.lines, (line) =>
                Option.contains(line.productId, productId)
                  ? new Line.Line({ ...fieldsOf(line), ...words(line) })
                  : line,
              ),
            }),
          ),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        Array.filter(yield* everyPage((page) => orders.find(drafts, page)), isOf),
        (each) =>
          orders.update(
            new SalesOrder.SalesOrder({
              ...fieldsOf(each),
              lines: Array.map(each.lines, (line) =>
                Option.contains(line.productId, productId)
                  ? new SalesOrder.OrderLine({ ...fieldsOf(line), ...words(line) })
                  : line,
              ),
            }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(SalesStores.provide);
