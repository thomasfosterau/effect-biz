/**
 * What segments do about other modules' events: subscribers for the host's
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
import * as Effect from "effect/Effect";
import { everyPage } from "./internal/pages.js";
import * as Commands from "./internal/segments.js";
import * as SegmentRepository from "./SegmentRepository.js";

/**
 * Puts the party that has replaced them in place of static segments' members
 * that were merged (`party.merged`).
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
 * import * as SegmentRepository from "@thomasfosterau/effect-biz-crm/SegmentRepository";
 * import * as SegmentSubscriber from "@thomasfosterau/effect-biz-crm/SegmentSubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       SegmentRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * const subscriber = Effect.runSync(SegmentSubscriber.repointMerged.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "crm.repoint-merged-members" ["party.merged"]
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | SegmentRepository.SegmentRepository
    | PartyRepository.PartyRepository
    | EventRecorder.EventRecorder
  >
> = Subscriber.make("crm.repoint-merged-members", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const segments = yield* SegmentRepository.SegmentRepository;
    const parties = yield* PartyRepository.PartyRepository;
    const { mergedIds } = payload;
    const { id: survivorId } = yield* PartyRepository.survivorOf(parties, payload.partyId);
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      yield* everyPage((request) => segments.find({}, request)),
      ({ id }) => segments.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
);
