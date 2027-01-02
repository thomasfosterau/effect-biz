/**
 * The subscriber that keeps payables in step with parties. A host gives it
 * to its `Dispatcher`.
 *
 * @module
 */

import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import { PayableStore, type WithoutPayables } from "./internal/stores.js";

/** Owes what parties that were merged (`party.merged`) were owed to the one that has replaced them. */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutPayables<never> | PartyRepository.PartyRepository>
> = Subscriber.make(
  "payables.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const payables = yield* PayableStore;
      const parties = yield* PartyRepository.PartyRepository;
      const { id: payeeId } = yield* PartyRepository.survivorOf(parties, partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => payables.find({ in: { payeeId: mergedIds } }, page)),
        (each) => payables.update(new Payable.Payable({ ...fieldsOf(each), payeeId })),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(PayableStore.provide);
