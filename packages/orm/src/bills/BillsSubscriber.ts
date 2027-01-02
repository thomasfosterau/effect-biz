/**
 * The subscribers that keep bills in step with the rest of the business. A
 * host gives them to its `Dispatcher`; {@link applyDecisions} is needed for
 * approvals to have an effect.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { billsLookUp } from "./internal/lookUp.js";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import { Rules } from "@thomasfosterau/effect-biz/bills/ProviderInternal";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as PurchasingSubscriber from "../purchasing/PurchasingSubscriber.js";
import { changing } from "./internal/bills.js";
import { BillStore, type WithoutBills } from "./internal/stores.js";

const outcomes = {
  "approval.approved": "approved",
  "approval.rejected": "rejected",
  "approval.withdrawn": "withdrawn",
} as const;

/**
 * Takes the decision on an approval request to the bill that waits for it. A
 * decision on a request that nothing waits for any more changes nothing.
 */
export const applyDecisions: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutBills<Effect.Services<typeof changing>>>
> = Subscriber.make(
  "bills.apply-decisions",
  [ApprovalEvent.Approved, ApprovalEvent.Rejected, ApprovalEvent.Withdrawn],
  ({ type, actor, occurredAt, payload: { requestId, document } }) =>
    Effect.gen(function* () {
      if (document.entityKind !== Bill.ENTITY) return;
      const { change, store } = yield* changing;
      yield* change(store.load(Bill.BillId.make(document.entityId)), (bill) =>
        Effect.succeed(
          Rules.settled(
            bill,
            { requestId, outcome: outcomes[type] },
            { at: occurredAt, by: actor.id },
          ),
        ),
      );
    }),
).pipe(BillStore.provide);

/**
 * Moves the bills of suppliers that were merged (`party.merged`) to the one
 * that has replaced them. The names and addresses on them stay as they were.
 *
 * A bill whose number the other supplier has a bill of already stays where it
 * is: one of the two is to be voided, which is for staff to decide.
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutBills<never>> | Parties.Parties
> = Subscriber.make(
  "bills.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const bills = yield* BillStore;
      const parties = yield* partiesAs(billsLookUp);
      const { id: supplierId } = yield* parties.get(partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => bills.find({ in: { supplierId: mergedIds } }, page)),
        Effect.fnUntraced(function* (each) {
          const moved = new Bill.Bill({
            ...fieldsOf(each),
            supplierId,
            supplier: new PartySnapshot.PartySnapshot({
              ...fieldsOf(each.supplier),
              partyId: supplierId,
            }),
          });
          const isTaken = each.status !== "voided" && Option.isSome(yield* bills.numbered(moved));
          if (!isTaken) yield* bills.update(moved);
        }),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(BillStore.provide);

/**
 * Tells each order what approved bills have of its goods, and no longer have
 * once one is voided: what purchasing knows as billed, and flags when it is
 * more than was accepted. Freight is not counted, as an order's own is part of
 * its price.
 */
export const recordOrders = PurchasingSubscriber.recordBills(
  "bills.record-orders",
  [BillEvent.Approved, BillEvent.Voided],
  ({ payload }) => {
    const isUndone = "wasApproved" in payload;
    if (isUndone && !payload.wasApproved) return [];
    const goods = Array.filter(payload.ordered, ({ part }) => part === "goods");
    return Array.map(
      Record.toEntries(Array.groupBy(goods, ({ orderId }) => orderId)),
      ([, lines]) => ({
        orderId: lines[0].orderId,
        // Voiding one takes off what it charged, and the other way around.
        kind: (payload.kind === "bill") === isUndone ? ("credit" as const) : ("bill" as const),
        reference: payload.billId,
        ...(payload.returnId !== undefined && { returnId: payload.returnId }),
        lines: Array.map(lines, ({ lineId, quantity, net }) => ({
          lineId,
          quantity,
          amount: net,
        })),
      }),
    );
  },
);
