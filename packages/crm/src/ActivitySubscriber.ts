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
import * as PartyEvent from "@thomasfosterau/effect-biz-party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ActivityRepository from "./ActivityRepository.js";
import * as Commands from "./internal/activities.js";
import { everyPage } from "./internal/pages.js";
import * as Lead from "./Lead.js";
import * as LeadEvent from "./LeadEvent.js";

type Requirements = Subscriber.Requirements<
  | ActivityRepository.ActivityRepository
  | PartyRepository.PartyRepository
  | EventRecorder.EventRecorder
>;

/** Changes the parties of every activity that matches. */
const reassociate = Effect.fnUntraced(function* (
  query: ActivityRepository.ActivityQuery,
  command: Commands.Reassociate,
) {
  const activities = yield* ActivityRepository.ActivityRepository;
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
 * import { Effect, Layer } from "effect";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as ActivityRepository from "@thomasfosterau/effect-biz-crm/ActivityRepository";
 * import * as ActivitySubscriber from "@thomasfosterau/effect-biz-crm/ActivitySubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       ActivityRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * const subscriber = Effect.runSync(ActivitySubscriber.repointMerged.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "crm.repoint-merged-activities" ["party.merged"]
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
  );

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
        Arr.prepend(Option.toArray(contactId), partyId),
        (id) => Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id),
        { concurrency: 1 },
      );
      yield* reassociate(
        { relatedTo: { type: Lead.ENTITY, id: leadId } },
        new Commands.Reassociate({ remove: [], add }),
      );
    }),
  );
