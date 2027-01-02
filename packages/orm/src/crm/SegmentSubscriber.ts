/**
 * What segments do about other modules' events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { crmLookUp } from "./internal/lookUp.js";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import { CrmStores, type WithoutCrm } from "./internal/stores.js";
import * as Effect from "effect/Effect";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import { SegmentCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";

/**
 * Puts the party that has replaced them in place of static segments' members
 * that were merged (`party.merged`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SegmentSubscriber from "@thomasfosterau/effect-biz-orm/crm/SegmentSubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([SegmentSubscriber.repointMerged], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutCrm<never> | EventRecorder.EventRecorder> | Parties.Parties
> = Subscriber.make("crm.repoint-merged-members", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const segments = yield* CrmStores.from("segments");
    const parties = yield* partiesAs(crmLookUp);
    const { mergedIds } = payload;
    const { id: survivorId } = yield* parties.get(payload.partyId);
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      yield* everyPage((request) => segments.find({}, request)),
      ({ id }) => segments.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
).pipe(CrmStores.provide);
