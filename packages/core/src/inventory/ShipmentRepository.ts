/**
 * The persistence port for shipments, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * shipments through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Entity from "../Entity.js";
import { findIn, holds, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import * as Shipment from "./Shipment.js";

/** Shipments as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Shipment.ENTITY, Shipment.Shipment);

/** Which shipments to find: those that meet every condition given. */
export interface ShipmentQuery extends Query.Query<Shipment.Shipment> {
  /** They have something for one of these documents. */
  readonly documentIds?: ReadonlyArray<string>;
}

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: Shipment.Shipment, query: ShipmentQuery): boolean =>
  holds(Option.fromUndefinedOr(query.documentIds), (ids) =>
    Arr.some(row.lines, ({ documentId }) => Arr.contains(ids, documentId)),
  );

/** What a repository of shipments does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: ShipmentQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Shipment.Shipment, Shipment.ShipmentId>["find"]>;
}

/** The persistence port for shipments, scoped to the current tenant. */
export class ShipmentRepository extends Context.Service<ShipmentRepository, Port>()(
  "@effect-biz/inventory/ShipmentRepository/ShipmentRepository",
) {}

/**
 * An in-memory repository of shipments, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ShipmentRepository from "@thomasfosterau/effect-biz/inventory/ShipmentRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* ShipmentRepository.ShipmentRepository;
 *   return (yield* repository.find({ eq: { status: "picking" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ShipmentRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ShipmentRepository> = Layer.effect(
  ShipmentRepository,
  Effect.map(Memory.makeStore<Shipment.ShipmentId, Shipment.Shipment>(), (store) =>
    ShipmentRepository.of({
      ...Memory.repository(store, entity),
      find: findIn(store, matches, { searchable: [] }),
    }),
  ),
);
