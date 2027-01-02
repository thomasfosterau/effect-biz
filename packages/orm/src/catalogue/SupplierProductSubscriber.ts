/**
 * What suppliers' terms do about other events: subscribers for the host's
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
import { CatalogueStores, type WithoutCatalogue } from "./internal/stores.js";
import * as Effect from "effect/Effect";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import { patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as SupplierProductEvent from "@thomasfosterau/effect-biz/catalogue/SupplierProductEvent";

type Requirements = Subscriber.Requirements<
  WithoutCatalogue<never> | PartyRepository.PartyRepository | EventRecorder.EventRecorder
>;

const record = (
  event: typeof SupplierProductEvent.Updated | typeof SupplierProductEvent.Archived,
  { id, supplierId, variantId, audit }: SupplierProduct.SupplierProduct,
) =>
  EventRecorder.record(
    event.of({
      aggregate: { kind: SupplierProduct.ENTITY, id, version: audit.version },
      payload: { supplierProductId: id, supplierId, variantId },
    }),
  );

/**
 * Gives the terms of a supplier that was merged (`party.merged`) to the party
 * it became. Archived terms stay as they are.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SupplierProductSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/SupplierProductSubscriber";
 *
 * // Give them to `Dispatcher.layer(subscribers)`.
 * export const subscribers = Effect.all(
 *   [SupplierProductSubscriber.repointMerged, SupplierProductSubscriber.archiveDiscontinued],
 *   { concurrency: 1 },
 * );
 *
 * console.log(Effect.isEffect(subscribers)); // true
 * ```
 */
export const repointMerged: Effect.Effect<Subscriber.Subscriber, never, Requirements> =
  Subscriber.make("catalogue.repoint-merged-suppliers", [PartyEvent.Merged], ({ payload }) =>
    Effect.gen(function* () {
      const terms = yield* CatalogueStores.from("supplierProducts");
      const parties = yield* PartyRepository.PartyRepository;
      const { id: supplierId } = yield* PartyRepository.survivorOf(parties, payload.partyId);
      yield* Effect.forEach(
        yield* everyPage((request) =>
          terms.find({ in: { supplierId: payload.mergedIds } }, request),
        ),
        (each) =>
          Effect.flatMap(
            terms.update(new SupplierProduct.SupplierProduct(patched(each, { supplierId }))),
            (stored) => record(SupplierProductEvent.Updated, stored),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  ).pipe(CatalogueStores.provide);

/**
 * Archives everybody's terms for a product that was discontinued
 * (`catalogue.product.discontinued`): nothing more of it is bought. Making
 * the product active again does not restore them.
 */
export const archiveDiscontinued: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Exclude<Requirements, PartyRepository.PartyRepository>
> = Subscriber.make(
  "catalogue.archive-discontinued-terms",
  [ProductEvent.Discontinued],
  ({ payload }) =>
    Effect.gen(function* () {
      const terms = yield* CatalogueStores.from("supplierProducts");
      yield* Effect.forEach(
        yield* everyPage((request) =>
          terms.find({ eq: { productId: payload.productId } }, request),
        ),
        ({ id, audit }) =>
          Effect.flatMap(terms.archive(id, audit.version), (stored) =>
            record(SupplierProductEvent.Archived, stored),
          ),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(CatalogueStores.provide);
