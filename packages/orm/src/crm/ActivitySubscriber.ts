/**
 * What activities do about other events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import { CrmStores, type WithoutCrm } from "./internal/stores.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ActivityCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as LeadEvent from "@thomasfosterau/effect-biz/crm/LeadEvent";

type Requirements = Subscriber.Requirements<
  WithoutCrm<never> | PartyRepository.PartyRepository | EventRecorder.EventRecorder
>;

/** Changes the parties of every activity that matches. */
const reassociate = Effect.fnUntraced(function* (
  query: Activity.ActivityQuery,
  command: Commands.Reassociate,
) {
  const activities = yield* CrmStores.from("activities");
  yield* Effect.forEach(
    yield* everyPage((request) => activities.find(query, request)),
    ({ id }) => activities.execute(Commands.aggregate, id, command),
    { concurrency: 1, discard: true },
  );
});

/**
 * Names the party that has replaced them in activities with parties that
 * were merged (`party.merged`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ActivitySubscriber from "@thomasfosterau/effect-biz-orm/crm/ActivitySubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([ActivitySubscriber.repointMerged, ActivitySubscriber.followConverted], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<Subscriber.Subscriber, never, Requirements> =
  Subscriber.make("crm.repoint-merged-activities", [PartyEvent.Merged], ({ payload }) =>
    Effect.gen(function* () {
      const parties = yield* PartyRepository.PartyRepository;
      const { mergedIds } = payload;
      const { id } = yield* PartyRepository.survivorOf(parties, payload.partyId);
      yield* reassociate(
        { partyIds: mergedIds },
        new Commands.Reassociate({ remove: mergedIds, add: [id] }),
      );
    }),
  ).pipe(CrmStores.provide);

/**
 * Adds the parties a lead became (`crm.lead.converted`) to the activities
 * about the lead, so that they are on those parties' timelines.
 */
export const followConverted: Effect.Effect<Subscriber.Subscriber, never, Requirements> =
  Subscriber.make("crm.follow-converted-leads", [LeadEvent.Converted], ({ payload }) =>
    Effect.gen(function* () {
      const parties = yield* PartyRepository.PartyRepository;
      const { leadId, partyId, contactId } = payload;
      const add = yield* Effect.forEach(
        Array.prepend(Option.toArray(contactId), partyId),
        (id) => Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id),
        { concurrency: 1 },
      );
      yield* reassociate(
        { relatedTo: { type: Lead.ENTITY, id: leadId } },
        new Commands.Reassociate({ remove: [], add }),
      );
    }),
  ).pipe(CrmStores.provide);
