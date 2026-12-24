/**
 * What price lists and discount rules do about other events: a subscriber for
 * the host's `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyEvent from "@thomasfosterau/effect-biz-party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Audience from "./Audience.js";
import * as DiscountRule from "./DiscountRule.js";
import * as DiscountRuleEvent from "./DiscountRuleEvent.js";
import * as DiscountRuleRepository from "./DiscountRuleRepository.js";
import { everyPage, patched } from "./internal/service.js";
import * as PriceList from "./PriceList.js";
import * as PriceListEvent from "./PriceListEvent.js";
import * as PriceListRepository from "./PriceListRepository.js";

type Requirements = Subscriber.Requirements<
  | PriceListRepository.PriceListRepository
  | DiscountRuleRepository.DiscountRuleRepository
  | PartyRepository.PartyRepository
  | EventRecorder.EventRecorder
>;

/** An audience with one customer in place of others. */
const repointed = (
  audience: Audience.Audience,
  merged: ReadonlyArray<Party.PartyId>,
  survivor: Party.PartyId,
): Audience.Audience => ({
  customerIds: Arr.dedupe(
    Arr.map(audience.customerIds, (id) => (Arr.contains(merged, id) ? survivor : id)),
  ),
  groups: audience.groups,
  channels: audience.channels,
});

/**
 * Names the party that merged customers became (`party.merged`) in the price
 * lists and discount rules that are for them. Archived ones stay as they are.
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
 * import * as AudienceSubscriber from "@thomasfosterau/effect-biz-catalogue/AudienceSubscriber";
 * import * as DiscountRuleRepository from "@thomasfosterau/effect-biz-catalogue/DiscountRuleRepository";
 * import * as PriceListRepository from "@thomasfosterau/effect-biz-catalogue/PriceListRepository";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       PriceListRepository.layerMemory,
 *       DiscountRuleRepository.layerMemory,
 *       PartyRepository.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 *
 * const subscriber = Effect.runSync(AudienceSubscriber.repointMerged.pipe(Effect.provide(layer)));
 * console.log(subscriber.name, subscriber.types); // "catalogue.repoint-merged-customers" ["party.merged"]
 * ```
 */
export const repointMerged: Effect.Effect<Subscriber.Subscriber, never, Requirements> =
  Subscriber.make("catalogue.repoint-merged-customers", [PartyEvent.Merged], ({ payload }) =>
    Effect.gen(function* () {
      const lists = yield* PriceListRepository.PriceListRepository;
      const rules = yield* DiscountRuleRepository.DiscountRuleRepository;
      const parties = yield* PartyRepository.PartyRepository;
      const survivor = yield* PartyRepository.survivorOf(parties, payload.partyId);
      const isNamed = ({ audience }: { readonly audience: Audience.Audience }) =>
        Arr.some(payload.mergedIds, (id) => audience.customerIds.includes(id));
      yield* Effect.forEach(
        Arr.filter(yield* everyPage((request) => lists.find({}, request)), isNamed),
        (each) =>
          Effect.gen(function* () {
            const audience = repointed(each.audience, payload.mergedIds, survivor.id);
            const { id, companyId, audit } = yield* lists.update(
              new PriceList.PriceList(patched(each, { audience })),
            );
            yield* EventRecorder.record(
              PriceListEvent.Updated.of({
                aggregate: { kind: PriceList.ENTITY, id, version: audit.version },
                payload: { priceListId: id, companyId },
              }),
            );
          }),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        Arr.filter(yield* everyPage((request) => rules.find({}, request)), isNamed),
        (each) =>
          Effect.gen(function* () {
            const audience = repointed(each.audience, payload.mergedIds, survivor.id);
            const { id, companyId, audit } = yield* rules.update(
              new DiscountRule.DiscountRule(patched(each, { audience })),
            );
            yield* EventRecorder.record(
              DiscountRuleEvent.Updated.of({
                aggregate: { kind: DiscountRule.ENTITY, id, version: audit.version },
                payload: { discountRuleId: id, companyId },
              }),
            );
          }),
        { concurrency: 1, discard: true },
      );
    }),
  );
