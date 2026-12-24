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
import * as PartyEvent from "@thomasfosterau/effect-biz-party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Effect from "effect/Effect";
import { everyPage, patched } from "./internal/service.js";
import * as ProductEvent from "./ProductEvent.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as SupplierProductEvent from "./SupplierProductEvent.js";
import * as SupplierProductRepository from "./SupplierProductRepository.js";

type Requirements = Subscriber.Requirements<
  | SupplierProductRepository.SupplierProductRepository
  | PartyRepository.PartyRepository
  | EventRecorder.EventRecorder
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
 * import { Effect, Layer } from "effect";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as SupplierProductRepository from "@thomasfosterau/effect-biz-catalogue/SupplierProductRepository";
 * import * as SupplierProductSubscriber from "@thomasfosterau/effect-biz-catalogue/SupplierProductSubscriber";
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       SupplierProductRepository.layerMemory,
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
 *   SupplierProductSubscriber.repointMerged.pipe(Effect.provide(layer)),
 * );
 * console.log(subscriber.name, subscriber.types); // "catalogue.repoint-merged-suppliers" ["party.merged"]
 * ```
 */
export const repointMerged: Effect.Effect<Subscriber.Subscriber, never, Requirements> =
  Subscriber.make("catalogue.repoint-merged-suppliers", [PartyEvent.Merged], ({ payload }) =>
    Effect.gen(function* () {
      const terms = yield* SupplierProductRepository.SupplierProductRepository;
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
  );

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
      const terms = yield* SupplierProductRepository.SupplierProductRepository;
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
);
