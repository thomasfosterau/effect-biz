/**
 * The subscribers between inventory and purchasing, and what purchasing asks
 * of inventory. They are in a file of their own so that a host without the
 * purchasing module need not load it.
 *
 * {@link expectOrders} counts what is on order as incoming,
 * {@link recordReceipts} tells orders what came, and {@link requestPurchases}
 * suggests orders for what runs low. Purchasing knows nothing of inventory.
 *
 * See {@link expectOrders} for an example.
 *
 * @module
 */

import type { LookUp } from "../LookUp.js";
import { asSystem } from "../internal/asSystem.js";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import { bookkeeping } from "./internal/books.js";
import { arrivalKeeping } from "./internal/incoming.js";
import { warehouseNamed } from "./internal/linking.js";
import { replenishing } from "./internal/replenishing.js";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import { Costing } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { netPriceOf } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchasingSubscriber from "../purchasing/PurchasingSubscriber.js";
import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import { InventoryStores, type InventoryNeeds } from "./internal/stores.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What this link asks of purchasing. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "inventory.follow-purchases",
  actions: [PurchaseOrders.actions.action("read")],
};

/** The statuses of an order that something may still come of. */
const coming: ReadonlyArray<PurchaseOrder.Status> = ["sent", "partially-received", "received"];

/** What a line brings to a warehouse, in base units; nothing when it goes elsewhere. */
const supplyOf = (
  order: PurchaseOrder.PurchaseOrder,
  line: PurchaseOrder.OrderLine,
): Option.Option<IncomingStock.SupplyLine> =>
  Option.gen(function* () {
    const { deliverTo, expectedOn } = order;
    const variantId = yield* line.variantId;
    const warehouseId = yield* Option.flatMap(deliverTo, (to) =>
      Match.value(to).pipe(
        Match.tag("Warehouse", (each) => warehouseNamed(each.warehouseId)),
        Match.orElse(() => Option.none()),
      ),
    );

    const { received } = PurchaseOrder.carriedOverOf(order, line.id);
    const left = yield* Option.liftPredicate(
      BigDecimal.subtract(line.quantity.amount, received),
      // All of it may have arrived in the system that the order was brought in from.
      (amount) => BigDecimal.isZero(received) || BigDecimal.isPositive(amount),
    );
    const { quantity } = PurchaseOrderEvent.movedOf(
      line,
      new Quantity.Quantity({ amount: left, unit: line.quantity.unit }),
    );
    const price = netPriceOf(line);
    const each = Option.match(line.contents, {
      onNone: () => Option.some(price.amount),
      onSome: ({ amount }) => Decimal.divide(price.amount, amount, Costing.unitCostRounding),
    });
    const on = Option.orElse(line.expectedOn, () => expectedOn);

    return {
      lineId: line.id,
      variantId,
      warehouseId,
      quantity,
      ...(Option.isSome(on) && { expectedOn: on.value }),
      ...(Option.isSome(each) && { unitCost: Money.make(each.value, price.currency) }),
    };
  });

const expecting = Effect.all(
  {
    orders: Effect.service(PurchaseOrders.PurchaseOrders),
    books: bookkeeping,
    arriving: arrivalKeeping,
  },
  { concurrency: 1 },
);

/**
 * Counts what purchase orders are to bring to a warehouse as incoming stock,
 * at what they pay for it. It makes that so by the order as it is now, after
 * each event: an order that was cancelled or closed brings nothing more. What
 * another system received of an order that was brought in is not to come.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   PurchasingLink.expectOrders,
 *   PurchasingLink.recordReceipts,
 *   PurchasingLink.requestPurchases,
 * ]);
 * ```
 */
export const expectOrders: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<InventoryNeeds<typeof expecting>>
> = Subscriber.make(
  "inventory.expect-orders",
  [
    PurchaseOrderEvent.Sent,
    PurchaseOrderEvent.CarriedOver,
    PurchaseOrderEvent.Amended,
    PurchaseOrderEvent.Cancelled,
    PurchaseOrderEvent.Closed,
    PurchaseOrderEvent.Reopened,
  ],
  ({ payload: { orderId } }) =>
    Effect.gen(function* () {
      const { orders, books, arriving } = yield* expecting;
      const order = yield* asSystem(lookUp.name, "PurchaseOrders")(orders.get(orderId));
      const lines = Array.contains(coming, order.status)
        ? Array.filter(order.lines, ({ kind }) => kind === "goods")
        : [];
      yield* books.change(
        order.companyId,
        (book) =>
          arriving.expect(book, {
            supply: "purchase-order",
            documentId: orderId,
            lines: Array.flatMap(lines, (line) => Option.toArray(supplyOf(order, line))),
          }),
        () => Effect.void,
      );
    }),
).pipe(InventoryStores.provide);

const orderNamed = Schema.decodeUnknownOption(PurchaseOrder.PurchaseOrderId);
const lineNamed = Schema.decodeUnknownOption(PurchaseOrder.LineId);

/**
 * Says on a purchase order what came of it: what was accepted, held or
 * rejected, and what an inspection found.
 */
export const recordReceipts: ReturnType<typeof PurchasingSubscriber.recordReceipts> =
  PurchasingSubscriber.recordReceipts(
    "inventory.record-receipts",
    [StockReceiptEvent.Posted, StockReceiptEvent.Inspected],
    ({ type, eventId, payload: { receiptId, origin, lines } }) => {
      const found = Array.flatMap(lines, ({ sourceLineId, quantity, outcome, reason }) =>
        Option.toArray(
          Option.map(Option.flatMap(sourceLineId, lineNamed), (lineId) => ({
            lineId,
            quantity,
            outcome,
            ...(Option.isSome(reason) && { reason: reason.value }),
          })),
        ),
      );
      const orderId = Option.flatMap(
        Option.filter(origin, ({ kind }) => kind === "purchase-order"),
        ({ id }) => orderNamed(id),
      );
      return Array.isReadonlyArrayNonEmpty(found)
        ? Array.map(Option.toArray(orderId), (id) => ({
            orderId: id,
            lines: found,
            // One receipt is inspected in as many goes as it takes.
            ...(type === "inventory.receipt.posted"
              ? { kind: "arrived" as const, reference: receiptId }
              : { kind: "inspected" as const, reference: eventId }),
          }))
        : [];
    },
  );

/** Suggests what to buy when a warehouse runs low (`inventory.replenishment.needed`). */
export const requestPurchases: ReturnType<typeof PurchasingSubscriber.recordNeeds> =
  PurchasingSubscriber.recordNeeds(
    "inventory.request-purchases",
    [ReplenishmentEvent.Needed],
    ({ payload: { companyId, signalId, route, variantId, warehouseId, quantity } }) =>
      route === "buy"
        ? [{ companyId, run: signalId, needs: [{ variantId, warehouseId, quantity }] }]
        : [],
  );

/**
 * Tells a planning run of purchasing what warehouses need to buy by the
 * replenishment rules, less what is on order.
 */
export const layerNeeds: Layer.Layer<
  ReplenishmentWorkflow.ReplenishmentNeeds,
  never,
  InventoryNeeds<typeof replenishing>
> = Layer.effect(
  ReplenishmentWorkflow.ReplenishmentNeeds,
  Effect.map(replenishing, ({ needsOf }) =>
    ReplenishmentWorkflow.ReplenishmentNeeds.of({
      needs: (companyId) =>
        needsOf({ companyId, route: "buy" }).pipe(
          Effect.map((needs) =>
            Array.map(needs, ({ rule: { variantId, warehouseId, unit }, quantity: amount }) => ({
              variantId,
              warehouseId,
              quantity: new Quantity.Quantity({ amount, unit }),
            })),
          ),
          Effect.catchTags({ BusinessRuleViolation: Effect.die, NotFound: Effect.die }),
        ),
    }),
  ),
).pipe(Layer.provide(InventoryStores.layer));

/** Tells printed purchase orders what a company's warehouse is called and where it is. */
export const layerDeliveryPlaces: Layer.Layer<
  PurchaseOrderDocuments.DeliveryPlaces,
  never,
  Layer.Services<typeof InventoryStores.layer>
> = Layer.effect(
  PurchaseOrderDocuments.DeliveryPlaces,
  Effect.map(InventoryStores.from("warehouses"), (warehouses) =>
    PurchaseOrderDocuments.DeliveryPlaces.of({
      find: (companyId, destination) =>
        Option.match(
          Match.value(destination).pipe(
            Match.tag("Warehouse", ({ warehouseId }) => warehouseNamed(warehouseId)),
            Match.orElse(() => Option.none()),
          ),
          {
            onNone: () => Effect.succeedNone,
            onSome: (id) =>
              warehouses.get(id).pipe(
                Effect.map(Option.liftPredicate((each) => each.companyId === companyId)),
                Effect.catchTag("NotFound", () => Effect.succeedNone),
              ),
          },
        ),
    }),
  ),
).pipe(Layer.provide(InventoryStores.layer));
