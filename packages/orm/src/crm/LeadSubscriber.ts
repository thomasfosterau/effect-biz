/**
 * What leads do about other modules' events: subscribers for the host's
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
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { LeadCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";

/**
 * Moves the leads that became parties since merged (`party.merged`) to the
 * party that has replaced them, so that the survivor's leads are all found
 * under it. All of a merge's leads move in one unit of work. An archived lead
 * stays as it is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as LeadSubscriber from "@thomasfosterau/effect-biz-orm/crm/LeadSubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([LeadSubscriber.repointMerged], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutCrm<never> | EventRecorder.EventRecorder> | Parties.Parties
> = Subscriber.make("crm.repoint-merged-leads", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const leads = yield* CrmStores.from("leads");
    const parties = yield* partiesAs(crmLookUp);
    const { mergedIds } = payload;
    const { id: survivorId } = yield* parties.get(payload.partyId);
    const found = yield* Effect.forEach(
      mergedIds,
      (party) => everyPage((request) => leads.find({ party }, request)),
      { concurrency: 1 },
    );
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      Array.dedupe(Array.map(Array.flatten(found), ({ id }) => id)),
      (id) => leads.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
).pipe(CrmStores.provide);
