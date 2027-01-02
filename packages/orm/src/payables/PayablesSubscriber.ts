/**
 * The subscribers that keep payables in step with the rest of the business.
 * A host gives them to its `Dispatcher`; {@link applyDecisions} is needed for
 * approvals of payment batches to have an effect.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { payablesLookUp } from "./internal/lookUp.js";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import { Batches } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as Effect from "effect/Effect";
import { changingBatches } from "./internal/batches.js";
import {
  PayableStore,
  PayeeAccountStore,
  PaymentBatchStore,
  type WithoutPayables,
} from "./internal/stores.js";

/**
 * Gives what parties that were merged (`party.merged`) were owed, and their
 * accounts, to the one that has replaced them.
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutPayables<never>> | Parties.Parties
> = Subscriber.make(
  "payables.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const payables = yield* PayableStore;
      const parties = yield* partiesAs(payablesLookUp);
      const { id: payeeId } = yield* parties.get(partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => payables.find({ in: { payeeId: mergedIds } }, page)),
        (each) => payables.update(new Payable.Payable({ ...fieldsOf(each), payeeId })),
        { concurrency: 1, discard: true },
      );
      const accounts = yield* PayeeAccountStore;
      yield* Effect.forEach(
        yield* everyPage((page) => accounts.find({ in: { payeeId: mergedIds } }, page)),
        (each) => accounts.update(new PayeeAccount.PayeeAccount({ ...fieldsOf(each), payeeId })),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(PayableStore.provide, PayeeAccountStore.provide);

const outcomes = {
  "approval.approved": "approved",
  "approval.rejected": "rejected",
  "approval.withdrawn": "withdrawn",
} as const;

/**
 * Takes the decision on an approval request to the payment batch that waits
 * for it. A decision on a request that nothing waits for any more changes
 * nothing.
 */
export const applyDecisions: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutPayables<Effect.Services<typeof changingBatches>>>
> = Subscriber.make(
  "payables.apply-decisions",
  [ApprovalEvent.Approved, ApprovalEvent.Rejected, ApprovalEvent.Withdrawn],
  ({ type, actor, occurredAt, payload: { requestId, document } }) =>
    Effect.gen(function* () {
      if (document.entityKind !== PaymentBatch.ENTITY) return;
      const { change, store } = yield* changingBatches;
      yield* change(store.load(Payable.PaymentBatchId.make(document.entityId)), (batch) =>
        Effect.succeed(
          Batches.ruled(
            batch,
            { requestId, outcome: outcomes[type] },
            { at: occurredAt, by: actor.id },
          ),
        ),
      );
    }),
).pipe(PaymentBatchStore.provide);
