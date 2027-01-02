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
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import { CatalogueStores, type WithoutCatalogue } from "./internal/stores.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Audience from "@thomasfosterau/effect-biz/catalogue/Audience";
import * as DiscountRule from "@thomasfosterau/effect-biz/catalogue/DiscountRule";
import * as DiscountRuleEvent from "@thomasfosterau/effect-biz/catalogue/DiscountRuleEvent";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import { patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceListEvent from "@thomasfosterau/effect-biz/catalogue/PriceListEvent";

type Requirements = Subscriber.Requirements<
  WithoutCatalogue<never> | PartyRepository.PartyRepository | EventRecorder.EventRecorder
>;

/** An audience with one customer in place of others. */
const repointed = (
  audience: Audience.Audience,
  merged: ReadonlyArray<Party.PartyId>,
  survivor: Party.PartyId,
): Audience.Audience => ({
  customerIds: Array.dedupe(
    Array.map(audience.customerIds, (id) => (Array.contains(merged, id) ? survivor : id)),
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
 * import { Effect } from "effect";
 * import * as AudienceSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/AudienceSubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all([AudienceSubscriber.repointMerged], { concurrency: 1 });
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<Subscriber.Subscriber, never, Requirements> =
  Subscriber.make("catalogue.repoint-merged-customers", [PartyEvent.Merged], ({ payload }) =>
    Effect.gen(function* () {
      const lists = yield* CatalogueStores.from("priceLists");
      const rules = yield* CatalogueStores.from("discountRules");
      const parties = yield* PartyRepository.PartyRepository;
      const survivor = yield* PartyRepository.survivorOf(parties, payload.partyId);
      const isNamed = ({ audience }: { readonly audience: Audience.Audience }) =>
        Array.some(payload.mergedIds, (id) => audience.customerIds.includes(id));
      yield* Effect.forEach(
        Array.filter(yield* everyPage((request) => lists.find({}, request)), isNamed),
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
        Array.filter(yield* everyPage((request) => rules.find({}, request)), isNamed),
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
  ).pipe(CatalogueStores.provide);
