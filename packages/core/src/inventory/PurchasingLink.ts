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

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";
import { netPriceOf } from "../purchasing/internal/amounts.js";
import * as PurchaseOrder from "../purchasing/PurchaseOrder.js";
import * as PurchaseOrderEvent from "../purchasing/PurchaseOrderEvent.js";
import * as PurchaseOrderRepository from "../purchasing/PurchaseOrderRepository.js";
import * as PurchasingSubscriber from "../purchasing/PurchasingSubscriber.js";
import * as ReplenishmentWorkflow from "../purchasing/ReplenishmentWorkflow.js";
import * as Quantity from "../Quantity.js";
import * as Subscriber from "../Subscriber.js";
import type * as IncomingStock from "./IncomingStock.js";
import { bookkeeping } from "./internal/books.js";
import * as Costing from "./internal/costing.js";
import { arrivalKeeping } from "./internal/incoming.js";
import { warehouseNamed } from "./internal/linking.js";
import { replenishing } from "./internal/replenishing.js";
import * as ReplenishmentEvent from "./ReplenishmentEvent.js";
import * as StockReceiptEvent from "./StockReceiptEvent.js";

/** The statuses of an order that something may still come of. */
const coming: ReadonlyArray<PurchaseOrder.Status> = ["sent", "partially-received", "received"];

/** What a line brings to a warehouse, in base units; nothing when it goes elsewhere. */
const supplyOf = (
  { deliverTo, expectedOn }: PurchaseOrder.PurchaseOrder,
  line: PurchaseOrder.OrderLine,
): Option.Option<IncomingStock.SupplyLine> =>
  Option.gen(function* () {
    const variantId = yield* line.variantId;
    const warehouseId = yield* Option.flatMap(deliverTo, (to) =>
      Match.value(to).pipe(
        Match.tag("Warehouse", (each) => warehouseNamed(each.warehouseId)),
        Match.orElse(() => Option.none()),
      ),
    );
    const { quantity } = PurchaseOrderEvent.movedOf(line, line.quantity);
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
    orders: Effect.service(PurchaseOrderRepository.PurchaseOrderRepository),
    books: bookkeeping,
    arriving: arrivalKeeping,
  },
  { concurrency: 1 },
);

/**
 * Counts what purchase orders are to bring to a warehouse as incoming stock,
 * at what they pay for it. It makes that so by the order as it is now, after
 * each event: an order that was cancelled or closed brings nothing more.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as PurchasingLink from "@thomasfosterau/effect-biz/inventory/PurchasingLink";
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
  Subscriber.Requirements<Effect.Services<typeof expecting>>
> = Subscriber.make(
  "inventory.expect-orders",
  [
    PurchaseOrderEvent.Sent,
    PurchaseOrderEvent.Amended,
    PurchaseOrderEvent.Cancelled,
    PurchaseOrderEvent.Closed,
    PurchaseOrderEvent.Reopened,
  ],
  ({ payload: { orderId } }) =>
    Effect.gen(function* () {
      const { orders, books, arriving } = yield* expecting;
      const order = yield* orders.get(orderId);
      const lines = Arr.contains(coming, order.status)
        ? Arr.filter(order.lines, ({ kind }) => kind === "goods")
        : [];
      yield* books.change(
        order.companyId,
        (book) =>
          arriving.expect(book, {
            supply: "purchase-order",
            documentId: orderId,
            lines: Arr.flatMap(lines, (line) => Option.toArray(supplyOf(order, line))),
          }),
        () => Effect.void,
      );
    }),
);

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
      const found = Arr.flatMap(lines, ({ sourceLineId, quantity, outcome, reason }) =>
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
      return Arr.isReadonlyArrayNonEmpty(found)
        ? Arr.map(Option.toArray(orderId), (id) => ({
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
  Effect.Services<typeof replenishing>
> = Layer.effect(
  ReplenishmentWorkflow.ReplenishmentNeeds,
  Effect.map(replenishing, ({ needsOf }) =>
    ReplenishmentWorkflow.ReplenishmentNeeds.of({
      needs: (companyId) =>
        needsOf({ companyId, route: "buy" }).pipe(
          Effect.map((needs) =>
            Arr.map(needs, ({ rule: { variantId, warehouseId, unit }, quantity: amount }) => ({
              variantId,
              warehouseId,
              quantity: new Quantity.Quantity({ amount, unit }),
            })),
          ),
          Effect.catchTags({ BusinessRuleViolation: Effect.die, NotFound: Effect.die }),
        ),
    }),
  ),
);
