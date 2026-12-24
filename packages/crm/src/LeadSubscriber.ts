/**
 * What leads do about other modules' events: subscribers for the host's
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
import * as Commands from "./internal/leads.js";
import { everyPage } from "./internal/pages.js";
import * as LeadRepository from "./LeadRepository.js";

/**
 * Moves the leads that became parties since merged (`party.merged`) to the
 * party that has replaced them, so that the survivor's leads are all found
 * under it. All of a merge's leads move in one unit of work. An archived lead
 * stays as it is.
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
 * import * as LeadRepository from "@thomasfosterau/effect-biz-crm/LeadRepository";
 * import * as LeadSubscriber from "@thomasfosterau/effect-biz-crm/LeadSubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       LeadRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * // Give it to `Dispatcher.layer(Effect.all([LeadSubscriber.repointMerged]))`.
 * const subscriber = Effect.runSync(LeadSubscriber.repointMerged.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "crm.repoint-merged-leads" ["party.merged"]
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    LeadRepository.LeadRepository | PartyRepository.PartyRepository | EventRecorder.EventRecorder
  >
> = Subscriber.make("crm.repoint-merged-leads", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const leads = yield* LeadRepository.LeadRepository;
    const parties = yield* PartyRepository.PartyRepository;
    const { mergedIds } = payload;
    const { id: survivorId } = yield* PartyRepository.survivorOf(parties, payload.partyId);
    const found = yield* Effect.forEach(
      mergedIds,
      (party) => everyPage((request) => leads.find({ party }, request)),
      { concurrency: 1 },
    );
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      Arr.dedupe(Arr.map(Arr.flatten(found), ({ id }) => id)),
      (id) => leads.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
);
