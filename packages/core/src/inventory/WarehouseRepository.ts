/**
 * The persistence port for warehouses, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * warehouses through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import * as Entity from "../Entity.js";
import { type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import { claiming } from "../internal/claiming.js";
import * as Warehouse from "./Warehouse.js";

/** Warehouses as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Warehouse.ENTITY, Warehouse.Warehouse);

/** What a repository of warehouses does. */
export type Port = PortOf<typeof entity>;

/** No two warehouses of a company have one code. */
const keyOf = ({ companyId, code }: Warehouse.Warehouse): string =>
  `${companyId}/${Str.toLowerCase(code)}`;

/** The persistence port for warehouses, scoped to the current tenant. */
export class WarehouseRepository extends Context.Service<WarehouseRepository, Port>()(
  "@effect-biz/inventory/WarehouseRepository/WarehouseRepository",
) {}

/**
 * An in-memory repository of warehouses, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as WarehouseRepository from "@thomasfosterau/effect-biz/inventory/WarehouseRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* WarehouseRepository.WarehouseRepository;
 *   return (yield* repository.find({ eq: { code: "SYD" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(WarehouseRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<WarehouseRepository> = Layer.effect(
  WarehouseRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Warehouse.WarehouseId, Warehouse.Warehouse>();
    const repository = Memory.repository(store, entity);
    return WarehouseRepository.of({
      ...repository,
      ...(yield* claiming(Warehouse.ENTITY, keyOf, repository)),
    });
  }),
);
