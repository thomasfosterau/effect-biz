/**
 * What opportunities do about other events: subscribers for the host's
 * `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { crmLookUp } from "./internal/lookUp.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import { CrmStores, type WithoutCrm } from "./internal/stores.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ActivityEvent from "@thomasfosterau/effect-biz/crm/ActivityEvent";
import { OpportunityCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";

/**
 * Names the party that has replaced them in opportunities with parties that
 * were merged (`party.merged`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as OpportunitySubscriber from "@thomasfosterau/effect-biz-orm/crm/OpportunitySubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([OpportunitySubscriber.repointMerged], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutCrm<never> | EventRecorder.EventRecorder> | Parties.Parties
> = Subscriber.make("crm.repoint-merged-opportunities", [PartyEvent.Merged], ({ payload }) =>
  Effect.gen(function* () {
    const opportunities = yield* CrmStores.from("opportunities");
    const parties = yield* partiesAs(crmLookUp);
    const { mergedIds } = payload;
    const { id: survivorId } = yield* parties.get(payload.partyId);
    const command = new Commands.Repoint({ mergedIds, survivorId });
    yield* Effect.forEach(
      yield* everyPage((request) => opportunities.find({ partyIds: mergedIds }, request)),
      ({ id }) => opportunities.execute(Commands.aggregate, id, command),
      { concurrency: 1, discard: true },
    );
  }),
).pipe(CrmStores.provide);

const isOpportunityId = Schema.is(Opportunity.OpportunityId);

/**
 * Notes on an opportunity that an activity about it
 * (`relatedTo: [{ type: "Opportunity", id }]`) was done, so that it is not
 * rotting (`Opportunities.findRotting`).
 */
export const noteActivities: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutCrm<never> | EventRecorder.EventRecorder>
> = Subscriber.make(
  "crm.note-opportunity-activities",
  [ActivityEvent.Logged, ActivityEvent.Completed],
  ({ payload }) =>
    Effect.gen(function* () {
      const activities = yield* CrmStores.from("activities");
      const opportunities = yield* CrmStores.from("opportunities");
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
).pipe(CrmStores.provide);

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
  Subscriber.Requirements<WithoutCrm<never> | EventRecorder.EventRecorder>
> = Subscriber.make(
  "crm.win-accepted-opportunities",
  [QuotationEvent.Accepted],
  ({ occurredAt, payload }) =>
    Effect.gen(function* () {
      const opportunities = yield* CrmStores.from("opportunities");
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
).pipe(CrmStores.provide);
