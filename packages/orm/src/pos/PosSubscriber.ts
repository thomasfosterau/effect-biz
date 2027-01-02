/**
 * The subscriber that keeps store credit in step with the parties it belongs
 * to. A host gives it to its `Dispatcher`.
 *
 * @module
 */

import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as StoredValue from "@thomasfosterau/effect-biz/pos/StoredValue";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { partiesAs } from "../party/internal/reading.js";
import { posLookUp } from "./internal/lookUp.js";
import { PosStores } from "./internal/repositories.js";

/** Gives the store credit of parties that were merged (`party.merged`) to the one that has replaced them. */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Layer.Services<typeof PosStores.layer>> | Parties.Parties
> = Subscriber.make(
  "pos.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const { storedValues } = yield* PosStores;
      const parties = yield* partiesAs(posLookUp);
      const { id } = yield* parties.get(partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => storedValues.find({ customerIds: mergedIds }, page)),
        (each) =>
          storedValues.update(
            new StoredValue.StoredValue({ ...fieldsOf(each), customerId: Option.some(id) }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(PosStores.provide);
