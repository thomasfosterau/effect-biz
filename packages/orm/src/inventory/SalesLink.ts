/**
 * The subscribers between inventory and sales, and where the goods of a sales
 * order go. They are in a file of their own so that a host without the sales
 * module need not load it.
 *
 * {@link reserveOrders} sets stock aside for orders, {@link recordFulfilment}
 * and {@link recordDeliveries} tell orders what became of it, and
 * {@link receiveReturns} takes in what customers send back. Sales knows
 * nothing of inventory.
 *
 * See {@link reserveOrders} for an example.
 *
 * @module
 */

import type { LookUp } from "../LookUp.js";
import { asSystem } from "../internal/asSystem.js";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import { productsAs } from "../catalogue/internal/reading.js";
import { inventoryLookUp } from "./internal/lookUp.js";
import { allocator } from "./internal/allocating.js";
import { bookkeeping } from "./internal/books.js";
import { warehouseFinder } from "./internal/linking.js";
import { receiving } from "./internal/receiving.js";
import { productsOf } from "../catalogue/internal/reads.js";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
import * as ReservationEvent from "@thomasfosterau/effect-biz/inventory/ReservationEvent";
import * as ShipmentEvent from "@thomasfosterau/effect-biz/inventory/ShipmentEvent";
import * as ShippingAddresses from "@thomasfosterau/effect-biz/inventory/ShippingAddresses";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
import { happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as SalesLine from "@thomasfosterau/effect-biz/sales/Line";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import type * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturnEvent from "@thomasfosterau/effect-biz/sales/SalesReturnEvent";
import * as SalesSubscriber from "../sales/SalesSubscriber.js";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { InventoryStores, type InventoryNeeds } from "./internal/stores.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What this link asks of sales. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "inventory.follow-sales",
  actions: [SalesOrders.actions.action("read")],
};

const orderNamed = Schema.decodeUnknownOption(SalesOrder.SalesOrderId);
const lineNamed = Schema.decodeUnknownOption(SalesLine.LineId);

const orderReader = Effect.map(Effect.service(SalesOrders.SalesOrders), (orders) => ({
  get: (id: SalesOrder.SalesOrderId) => asSystem(lookUp.name, "SalesOrders")(orders.get(id)),
}));

/** The statuses of an order that something is still to be set aside for. */
const wanting: ReadonlyArray<SalesOrder.Status> = ["confirmed", "in-fulfilment"];

/** Who an order is for. The key tells their addresses apart, and says nothing of where they are. */
const recipientOf = ({ shipTo }: SalesOrder.SalesOrder) => ({
  partyId: shipTo.partyId,
  ...(Array.isReadonlyArrayNonEmpty(shipTo.addressLines) && {
    addressKey: String(Hash.string(Array.join(shipTo.addressLines, "\n"))),
  }),
});

const reserving = Effect.all(
  {
    orders: orderReader,
    products: productsAs(inventoryLookUp),
    books: bookkeeping,
    warehouseOf: warehouseFinder,
  },
  { concurrency: 1 },
);

/**
 * Sets stock aside for sales orders: all there is of what they need, and the
 * rest as it comes in. A kit needs its components, and what is not kept in
 * stock needs nothing.
 *
 * It makes what is set aside so by the order as it is now, after each event.
 * What was set aside for an order that is on hold, cancelled or closed is
 * free again, and an order whose hold was released asks anew. An order that
 * names no warehouse has the company's only one; when there are several,
 * nothing is set aside until it names one. What another system shipped of an
 * order that was brought in needs nothing.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   SalesLink.reserveOrders,
 *   SalesLink.recordFulfilment,
 *   SalesLink.recordDeliveries,
 *   SalesLink.receiveReturns,
 * ]);
 * ```
 */
export const reserveOrders: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<InventoryNeeds<typeof reserving>>
> = Subscriber.make(
  "inventory.reserve-orders",
  [
    SalesOrderEvent.Confirmed,
    SalesOrderEvent.CarriedOver,
    SalesOrderEvent.Released,
    SalesOrderEvent.Amended,
    SalesOrderEvent.Held,
    SalesOrderEvent.Cancelled,
    SalesOrderEvent.Closed,
    SalesOrderEvent.Reopened,
  ],
  ({ payload: { orderId } }) =>
    Effect.gen(function* () {
      const { orders, products, books, warehouseOf } = yield* reserving;
      const { release, request } = allocator(books);
      const order = yield* orders.get(orderId);
      const { companyId } = order;
      const document = { companyId, demand: "sales-order" as const, documentId: orderId };
      const warehouseId =
        order.isReleased && Array.contains(wanting, order.status)
          ? yield* warehouseOf(companyId, order.warehouseId, orderId)
          : Option.none();
      if (Option.isNone(warehouseId)) {
        yield* books.change(
          companyId,
          (book) => release(book, document),
          () => Effect.void,
        );
        return;
      }
      const needed = Array.flatMap(order.lines, ({ id, kind, parts, requestedOn, dimensions }) =>
        kind === "goods" || kind === "kit"
          ? Array.flatMap(parts, ({ variantId, quantity, carriedOver = Decimal.zero }) =>
              Array.map(
                // Another system may have shipped all of it.
                BigDecimal.isLessThan(carriedOver, quantity.amount)
                  ? Option.toArray(variantId)
                  : [],
                (variant) => ({
                  lineId: id,
                  variantId: variant,
                  quantity: new Quantity.Quantity({
                    amount: BigDecimal.subtract(quantity.amount, carriedOver),
                    unit: quantity.unit,
                  }),
                  dimensions,
                  requestedOn: Option.orElse(requestedOn, () => order.requestedOn),
                }),
              ),
            )
          : [],
      );
      const known = yield* productsOf(
        products,
        Array.map(needed, ({ variantId }) => variantId),
      );
      const lines = Array.filter(needed, ({ variantId }) =>
        Option.exists(HashMap.get(known, variantId), ({ kind }) => kind === "stocked"),
      );
      yield* books.change(
        companyId,
        (book) =>
          request(book, {
            ...document,
            recipient: recipientOf(order),
            shipsComplete: order.shouldShipComplete,
            lines: Array.map(lines, ({ requestedOn, ...line }) => ({
              ...line,
              warehouseId: warehouseId.value,
              ...(Option.isSome(requestedOn) && { requestedOn: requestedOn.value }),
            })),
          }),
        () => Effect.void,
      );
    }),
).pipe(InventoryStores.provide);

type Recorder = ReturnType<typeof SalesSubscriber.recordFulfilment>;

/** The movements of one line, if it is of an order. */
const fulfilmentOf = (
  {
    documentId,
    lineId,
    variantId,
  }: Record<"documentId" | "lineId", string> & Pick<SalesOrder.Movement, "variantId">,
  kind: SalesOrder.Movement["kind"],
  quantity: BigDecimal.BigDecimal,
): ReadonlyArray<SalesSubscriber.Fulfilment> =>
  BigDecimal.isPositive(quantity)
    ? Option.toArray(
        Option.map(
          Option.all({ orderId: orderNamed(documentId), lineId: lineNamed(lineId) }),
          (named) => ({
            orderId: named.orderId,
            movements: [
              {
                kind,
                lineId: named.lineId,
                quantity,
                ...(variantId !== undefined && { variantId }),
              },
            ],
          }),
        ),
      )
    : [];

/**
 * Says on a sales order what is set aside for it, and what left. It reads both
 * from what is promised, so an order learns of them in the turn they happened.
 */
export const recordFulfilment: Recorder = SalesSubscriber.recordFulfilment(
  "inventory.record-fulfilment",
  [ReservationEvent.Changed, ReservationEvent.Fulfilled],
  (event) => {
    if (event.payload.demand !== "sales-order") return [];
    return Match.value(event).pipe(
      Match.when({ type: "inventory.reservation.fulfilled" }, ({ payload }) =>
        fulfilmentOf(payload, "shipped", payload.left),
      ),
      Match.when({ type: "inventory.reservation.changed" }, ({ payload }) =>
        BigDecimal.isNegative(payload.by)
          ? fulfilmentOf(payload, "released", BigDecimal.negate(payload.by))
          : fulfilmentOf(payload, "reserved", payload.by),
      ),
      Match.exhaustive,
    );
  },
);

/** Says on a sales order what of it the customer has (`inventory.shipment.delivered`). */
export const recordDeliveries: Recorder = SalesSubscriber.recordFulfilment(
  "inventory.record-deliveries",
  [ShipmentEvent.Delivered],
  ({ payload: { lines } }) =>
    Array.flatMap(lines, ({ documentLineId, quantity, ...line }) =>
      fulfilmentOf({ ...line, lineId: documentLineId }, "delivered", quantity),
    ),
);

const returning = Effect.all(
  {
    orders: orderReader,
    warehouseOf: warehouseFinder,
    receiving,
  },
  { concurrency: 1 },
);

/** Where goods that came back go, by what is to come of them. */
const outcomeOf = (disposition: SalesReturn.Disposition): StockReceipt.Outcome =>
  disposition === "replace" || disposition === "repair" ? "held" : "accepted";

/**
 * Takes in what a customer sent back (`sales.return.received`), to the
 * warehouse that the order shipped from. What is restocked may be sold at
 * once, what is scrapped goes to scrap, and what is to be replaced or
 * repaired is held in quality.
 *
 * Sales does not know lots, so a receipt of goods that are tracked by them is
 * left as a draft, for whoever has the goods to say which they are.
 */
export const receiveReturns: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<InventoryNeeds<typeof returning>>
> = Subscriber.make(
  "inventory.receive-returns",
  [SalesReturnEvent.Received],
  ({ payload: { returnId, orderId, companyId, lines } }) =>
    Effect.gen(function* () {
      const {
        orders,
        warehouseOf,
        receiving: { books, linesFor, post, receipts },
      } = yield* returning;
      const order = yield* orders.get(orderId);
      const warehouseId = yield* warehouseOf(companyId, order.warehouseId, orderId);
      const known = yield* productsOf(
        books.products,
        Array.flatMap(lines, ({ parts }) =>
          Array.flatMap(parts, ({ variantId }) => Option.toArray(variantId)),
        ),
      );
      const dimensionsOf = (lineId: SalesLine.LineId) =>
        Option.match(
          Array.findFirst(order.lines, ({ id }) => id === lineId),
          { onNone: () => DimensionSet.empty, onSome: ({ dimensions }) => dimensions },
        );
      const came = Array.flatMap(lines, ({ id, lineId, reason, disposition, parts }) =>
        Array.flatMap(parts, ({ variantId, quantity }) =>
          Option.toArray(
            Option.map(
              Option.filter(
                Option.flatMap(variantId, (variant) =>
                  Option.map(HashMap.get(known, variant), (product) => ({ variant, product })),
                ),
                ({ product }) => product.kind === "stocked",
              ),
              ({ variant, product }) => ({
                id,
                reason,
                disposition,
                quantity,
                variant,
                product,
                dimensions: dimensionsOf(lineId),
              }),
            ),
          ),
        ),
      );
      if (Option.isNone(warehouseId) || !Array.isReadonlyArrayNonEmpty(came)) return;
      const isTracked = Array.some(came, ({ product }) => product.tracking.mode !== "none");
      yield* receipts
        .create(
          Effect.fnUntraced(function* (book, blank) {
            const { defaults } = yield* book.warehouseOf(warehouseId.value);
            const draft = new StockReceipt.StockReceipt({
              ...blank,
              id: yield* book.generate(StockReceipt.ReceiptId),
              warehouseId: warehouseId.value,
              status: "draft",
              origin: Option.some({ kind: "sales-return", id: returnId }),
              reference: Option.none(),
              lines: yield* linesFor(
                book,
                Array.map(came, ({ id, reason, disposition, quantity, variant, dimensions }) => ({
                  sourceLineId: id,
                  variantId: variant,
                  quantity,
                  outcome: outcomeOf(disposition),
                  reason,
                  dimensions,
                  ...(disposition === "scrap" && { locationId: defaults.scrap }),
                })),
              ),
              postingId: Option.none(),
              posted: Option.none(),
              cancelled: Option.none(),
            });
            const created = happened(StockReceiptEvent.Created, StockReceiptEvent.payloadOf(draft));
            if (isTracked) return { next: draft, events: [created] };
            const { next, events } = yield* post(book, draft);

            return { next, events: [created, ...events] };
          }),
        )
        .pipe(Tenancy.withCompany(companyId));
    }),
).pipe(InventoryStores.provide);

/** Reads where the goods of a sales order go off the order itself, for shipments of it. */
export const layerShippingAddresses: Layer.Layer<
  ShippingAddresses.ShippingAddresses,
  never,
  SalesOrders.SalesOrders
> = Layer.effect(
  ShippingAddresses.ShippingAddresses,
  Effect.map(orderReader, (orders) =>
    ShippingAddresses.ShippingAddresses.of({
      shipTo: (documentId) =>
        Option.match(orderNamed(documentId), {
          onNone: () => Effect.succeedNone,
          onSome: (id) =>
            orders.get(id).pipe(
              Effect.map(({ shipTo }) => Option.some(shipTo)),
              Effect.catchTag("NotFound", () => Effect.succeedNone),
            ),
        }),
    }),
  ),
);

/**
 * What a packing slip calls the sales orders that its shipment is for: the
 * number, and what the customer calls it.
 *
 * @example
 * ```ts
 * import * as Layer from "effect/Layer";
 * import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
 * import * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
 *
 * export const layer = PackingSlipDocuments.layer.pipe(Layer.provide(SalesLink.layerShippedOrders));
 *
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const layerShippedOrders: Layer.Layer<
  PackingSlipDocuments.ShippedOrders,
  never,
  SalesOrders.SalesOrders
> = Layer.effect(
  PackingSlipDocuments.ShippedOrders,
  Effect.map(orderReader, (orders) =>
    PackingSlipDocuments.ShippedOrders.of({
      find: (documentId) =>
        Option.match(orderNamed(documentId), {
          onNone: () => Effect.succeedNone,
          onSome: (id) =>
            orders.get(id).pipe(
              Effect.map(({ number, customerReference }) =>
                Option.some({ number, customerReference }),
              ),
              Effect.catchTag("NotFound", () => Effect.succeedNone),
            ),
        }),
    }),
  ),
);
