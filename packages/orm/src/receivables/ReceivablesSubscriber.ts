/**
 * The subscriber that keeps receivables in step with parties. A host gives it
 * to its `Dispatcher`.
 *
 * @module
 */

import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { receivablesLookUp } from "./internal/lookUp.js";
import { ReceivableStore, type WithoutReceivables } from "./internal/stores.js";

/**
 * Makes the one that has replaced parties that were merged (`party.merged`)
 * owe what they did, and gives it their credits and payments.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ReceivablesSubscriber from "@thomasfosterau/effect-biz-orm/receivables/ReceivablesSubscriber";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(ReceivablesSubscriber.repointMerged)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutReceivables<never> | Parties.Parties>
> = Subscriber.make(
  "receivables.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const receivables = yield* ReceivableStore;
      const parties = yield* partiesAs(receivablesLookUp);
      const { id: customerId } = yield* parties.get(partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => receivables.find({ in: { customerId: mergedIds } }, page)),
        (each) => receivables.update(new Receivable.Receivable({ ...fieldsOf(each), customerId })),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* everyPage((page) =>
          receivables.payments.find({ in: { customerId: mergedIds } }, page),
        ),
        (each) =>
          receivables.payments.update(
            new CustomerPayment.CustomerPayment({ ...fieldsOf(each), customerId }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(ReceivableStore.provide);
