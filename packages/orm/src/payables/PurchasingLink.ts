/**
 * The subscriber that tells purchase orders what was paid of their bills. It
 * is in a file of its own so that a host without the purchasing and bills
 * modules need not load them. Purchasing knows nothing of payables.
 *
 * See {@link recordPayments} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PayableEvent from "@thomasfosterau/effect-biz/payables/PayableEvent";
import { Orders } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { asSystem } from "../internal/asSystem.js";
import type { LookUp } from "../LookUp.js";
import { PurchasingStores, type WithoutPurchasing } from "../purchasing/internal/stores.js";
import * as Writing from "../purchasing/internal/writing.js";
import { PayableStore, type WithoutPayables } from "./internal/stores.js";

/** What this link asks of bills. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "payables.record-order-payments",
  actions: [Bills.actions.action("read")],
};

/** How much of a bill was paid, by what is left of each of its instalments. */
const statusOf = (instalments: ReadonlyArray<Payable.Payable>): PurchaseOrder.PaymentStatus => {
  if (Array.every(instalments, ({ outstanding }) => Money.isZero(outstanding))) return "paid";
  return Array.every(instalments, ({ outstanding, amount }) => Equal.equals(outstanding, amount))
    ? "unpaid"
    : "partially-paid";
};

/**
 * Tells each order that a bill charges for goods of how much of that bill was
 * paid, whenever a payment is made or comes back. An order that is archived
 * stays as it is.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
 * import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/payables/PurchasingLink";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([BillsLink.followBills, PurchasingLink.recordPayments]);
 * ```
 */
export const recordPayments: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    WithoutPurchasing<WithoutPayables<Effect.Services<typeof Writing.changing>>> | Bills.Bills
  >
> = Subscriber.make(
  "payables.record-order-payments",
  [PayableEvent.Settled, PayableEvent.Reopened],
  ({ payload: { kind, entityKind, entityId } }) =>
    Effect.gen(function* () {
      if (entityKind !== Bill.ENTITY || kind !== "owed") return;
      const bills = yield* Bills.Bills;
      const payables = yield* PayableStore;
      const { changeOrder, orderStore } = yield* Writing.changing;
      const { lines } = yield* asSystem(
        lookUp.name,
        "Bills",
      )(bills.get(Bill.BillId.make(entityId)));
      const orderIds = Array.dedupe(
        Array.flatMap(lines, ({ order }) =>
          Array.map(
            Array.filter(Array.fromOption(order), ({ part }) => part === "goods"),
            ({ orderId }) => orderId,
          ),
        ),
      );
      yield* Effect.forEach(
        orderIds,
        (orderId) =>
          changeOrder(
            orderStore.load(orderId),
            Effect.fnUntraced(function* (order) {
              if (Audit.isArchived(order)) return { next: order, events: [] };
              // Read after the order: whoever overtakes this has then changed the order too.
              const instalments = yield* payables.ofDocument({ entityKind, entityId });

              return Orders.paid(order, { reference: entityId, status: statusOf(instalments) });
            }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(PurchasingStores.provide, PayableStore.provide);
