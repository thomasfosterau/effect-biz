/**
 * The persistence port for incoming stock, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * incoming stock through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Entity from "../Entity.js";
import { type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import { claiming } from "../internal/claiming.js";
import * as IncomingStock from "./IncomingStock.js";

/** Incoming stock as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(IncomingStock.ENTITY, IncomingStock.IncomingStock);

/** What a repository of incoming stock does. */
export type Port = PortOf<typeof entity>;

/** A line of a document has one of these. */
const keyOf = ({ companyId, documentId, lineId }: IncomingStock.IncomingStock): string =>
  [companyId, documentId, lineId].join("/");

/** The persistence port for incoming stock, scoped to the current tenant. */
export class IncomingStockRepository extends Context.Service<IncomingStockRepository, Port>()(
  "@effect-biz/inventory/IncomingStockRepository/IncomingStockRepository",
) {}

/**
 * An in-memory repository of incoming stock, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as IncomingStockRepository from "@thomasfosterau/effect-biz/inventory/IncomingStockRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* IncomingStockRepository.IncomingStockRepository;
 *   return (yield* repository.find({ eq: { status: "expected" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(IncomingStockRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<IncomingStockRepository> = Layer.effect(
  IncomingStockRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<IncomingStock.IncomingId, IncomingStock.IncomingStock>();
    const repository = Memory.repository(store, entity);
    return IncomingStockRepository.of({
      ...repository,
      ...(yield* claiming(IncomingStock.ENTITY, keyOf, repository)),
    });
  }),
);
