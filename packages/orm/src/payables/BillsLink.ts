/**
 * The subscriber that makes payables of supplier bills. It is in a file of
 * its own so that a host without the bills module need not load it. Bills
 * know nothing of payables.
 *
 * See {@link followBills} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../LookUp.js";
import { asSystem } from "../internal/asSystem.js";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import { partiesAs } from "../party/internal/reading.js";
import { payablesLookUp } from "./internal/lookUp.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import { Rules } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import { dateAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Tuple from "effect/Tuple";
import { changing } from "./internal/payables.js";
import { PayableStore, type WithoutPayables } from "./internal/stores.js";

/** What this link asks of bills. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "payables.follow-bills",
  actions: [Bills.actions.action("read")],
};

/** Records what an approved bill owes, one payable for each instalment that is not nothing. */
const record = Effect.fnUntraced(function* (billId: Bill.BillId) {
  const bills = yield* Bills.Bills;
  const { payables, store } = yield* changing;
  const bill = yield* asSystem(lookUp.name, "Bills")(bills.get(billId));
  const document = { entityKind: Bill.ENTITY, entityId: bill.id };
  // One that was voided before this could run is owed by nobody, and its event finds nothing to cancel.
  if (bill.status !== "approved") return;
  if (Array.isReadonlyArrayNonEmpty(yield* payables.ofDocument(document))) return;
  const due = Array.filter(
    Array.map(bill.schedule.instalments, (each, index) => ({ ...each, instalment: index + 1 })),
    ({ amount }) => !Money.isZero(amount),
  );
  if (!Array.isReadonlyArrayNonEmpty(due)) return;

  const { gross } = bill.base;
  const shares = yield* Effect.fromResult(
    Money.allocate(
      gross,
      Array.map(due, ({ amount }) => amount.amount),
      // It is whole minor units already, so nothing is rounded.
      Money.halfEven(gross.currency),
    ),
  );
  const parties = yield* partiesAs(payablesLookUp);
  const { id: payeeId } = yield* parties.get(bill.supplierId);
  const audit = yield* Audit.created;
  yield* Effect.forEach(
    Array.zipWith(due, shares, Tuple.make),
    Effect.fnUntraced(function* ([{ instalment, amount, dueOn }, base]) {
      const id = yield* Id.generate(Payable.PayableId);
      yield* store.insert(
        Rules.recorded({
          ...document,
          id,
          companyId: bill.companyId,
          payeeId,
          kind: bill.kind === "bill" ? "owed" : "credit",
          instalment,
          number: bill.number,
          reference: bill.supplierNumber,
          currency: bill.currency,
          amount,
          base,
          date: bill.date,
          dueOn,
          audit,
        }),
      );
    }),
    { concurrency: 1, discard: true },
  );
});

/** Cancels what a bill owed, from the day that it was voided. */
const cancel = Effect.fnUntraced(function* (entityId: Bill.BillId, at: DateTime.Utc) {
  const { payables, companies, move } = yield* changing;
  yield* Effect.forEach(
    yield* payables.ofDocument({ entityKind: Bill.ENTITY, entityId }),
    Effect.fnUntraced(function* (current) {
      const on = yield* dateAt(yield* companies.get(current.companyId), at);
      yield* move(current, Rules.cancelled(current, on, yield* Audit.stamp));
    }),
    { concurrency: 1, discard: true },
  );
});

/**
 * Records a payable for each instalment of a bill, or of a supplier's
 * credit, once it is approved, and cancels them when it is voided.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
 * import * as PayablesSubscriber from "@thomasfosterau/effect-biz-orm/payables/PayablesSubscriber";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   BillsLink.followBills,
 *   PayablesSubscriber.repointMerged,
 * ]);
 * ```
 */
export const followBills: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | WithoutPayables<Effect.Services<typeof changing> | Id.IdGenerator>
    | Bills.Bills
    | Parties.Parties
  >
> = Subscriber.make(
  "payables.follow-bills",
  [BillEvent.Approved, BillEvent.Voided],
  ({ type, occurredAt, payload: { billId } }) =>
    type === BillEvent.Approved.type ? record(billId) : cancel(billId, occurredAt),
).pipe(PayableStore.provide);
