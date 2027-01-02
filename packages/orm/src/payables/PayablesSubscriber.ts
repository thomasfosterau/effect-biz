/**
 * The subscriber that keeps payables in step with parties. A host gives it
 * to its `Dispatcher`.
 *
 * @module
 */

import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import { survivorOf } from "../party/internal/reads.js";
import { PartyStores } from "../party/internal/stores.js";
import { PayableStore, PayeeAccountStore, type WithoutPayables } from "./internal/stores.js";

/**
 * Gives what parties that were merged (`party.merged`) were owed, and their
 * accounts, to the one that has replaced them.
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutPayables<never>>
> = Subscriber.make(
  "payables.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const payables = yield* PayableStore;
      const parties = yield* PartyStores.from("parties").pipe(PartyStores.provide);
      const { id: payeeId } = yield* survivorOf(parties, partyId);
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
