/**
 * What opportunities do about other events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as EventRecorder from "../EventRecorder.js";
import * as Subscriber from "../Subscriber.js";
import * as PartyEvent from "../party/PartyEvent.js";
import * as PartyRepository from "../party/PartyRepository.js";
import * as QuotationEvent from "../sales/QuotationEvent.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ActivityEvent from "./ActivityEvent.js";
import * as ActivityRepository from "./ActivityRepository.js";
import * as Commands from "./internal/opportunities.js";
import { everyPage } from "./internal/pages.js";
import * as Opportunity from "./Opportunity.js";
import * as OpportunityRepository from "./OpportunityRepository.js";

/**
 * Names the party that has replaced them in opportunities with parties that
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
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as OpportunityRepository from "@thomasfosterau/effect-biz/crm/OpportunityRepository";
 * import * as OpportunitySubscriber from "@thomasfosterau/effect-biz/crm/OpportunitySubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       OpportunityRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * const subscriber = Effect.runSync(
 *   OpportunitySubscriber.repointMerged.pipe(Effect.provide(layer)),
 * );
 * console.log(subscriber.name, subscriber.types);
 * // "crm.repoint-merged-opportunities" ["party.merged"]
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | OpportunityRepository.OpportunityRepository
    | PartyRepository.PartyRepository
    | EventRecorder.EventRecorder
  >
> = Subscriber.make("crm.repoint-merged-opportunities", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const opportunities = yield* OpportunityRepository.OpportunityRepository;
    const parties = yield* PartyRepository.PartyRepository;
    const { mergedIds } = payload;
    const { id: survivorId } = yield* PartyRepository.survivorOf(parties, payload.partyId);
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      yield* everyPage((request) => opportunities.find({ partyIds: mergedIds }, request)),
      ({ id }) => opportunities.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
);

const isOpportunityId = Schema.is(Opportunity.OpportunityId);

/**
 * Notes on an opportunity that an activity about it
 * (`relatedTo: [{ type: "Opportunity", id }]`) was done, so that it is not
 * rotting (`Opportunities.findRotting`).
 */
export const noteActivities: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | OpportunityRepository.OpportunityRepository
    | ActivityRepository.ActivityRepository
    | EventRecorder.EventRecorder
  >
> = Subscriber.make(
  "crm.note-opportunity-activities",
  [ActivityEvent.Logged, ActivityEvent.Completed],
  ({ payload }) =>
    Effect.gen(function* () {
      const activities = yield* ActivityRepository.ActivityRepository;
      const opportunities = yield* OpportunityRepository.OpportunityRepository;
      const { relatedTo, occurredAt } = yield* activities.get(payload.activityId);
      const ids = Array.filter(
        Array.flatMap(relatedTo, ({ type, id, system }) =>
          type === Opportunity.ENTITY && system === undefined ? [id] : [],
        ),
        isOpportunityId,
      );
      const found = Array.filter(
        yield* opportunities.getMany(ids),
        (each) => !Audit.isArchived(each),
      );
      yield* Effect.forEach(
        Option.toArray(occurredAt),
        (at) =>
          Effect.forEach(
            found,
            ({ id }) => opportunities.execute(Commands.aggregate, id, new Commands.Touch({ at })),
            { concurrency: 1, discard: true },
          ),
        { concurrency: 1, discard: true },
      );
    }),
);

/**
 * Wins the opportunity that a quotation names (`opportunityId`) when the
 * customer accepts the quotation (`sales.quotation.accepted`).
 *
 * One that is closed or archived already stays as it is, and so does another
 * company's. An id that names no opportunity is passed over, as sales does
 * not look it up.
 */
export const winAccepted: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<OpportunityRepository.OpportunityRepository | EventRecorder.EventRecorder>
> = Subscriber.make(
  "crm.win-accepted-opportunities",
  [QuotationEvent.Accepted],
  ({ occurredAt, payload }) =>
    Effect.gen(function* () {
      const opportunities = yield* OpportunityRepository.OpportunityRepository;
      const found = yield* opportunities.getMany(Option.toArray(payload.opportunityId));
      const command = new Commands.Close({
        status: "won",
        closing: new Opportunity.Closing({
          at: occurredAt,
          reason: Option.none(),
          note: Option.none(),
        }),
      });
      yield* Effect.forEach(
        Array.filter(
          found,
          (each) =>
            each.status === "open" &&
            each.companyId === payload.companyId &&
            !Audit.isArchived(each),
        ),
        ({ id }) => opportunities.execute(Commands.aggregate, id, command),
        { concurrency: 1, discard: true },
      );
    }),
);
