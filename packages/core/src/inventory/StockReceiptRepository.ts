/**
 * The persistence port for receipts, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * receipts through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Entity from "../Entity.js";
import { findIn, holds, isAmong, type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import * as StockReceipt from "./StockReceipt.js";

/** Receipts as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(StockReceipt.ENTITY, StockReceipt.StockReceipt);

/** Which receipts to find: those that meet every condition given. */
export interface StockReceiptQuery extends Query.Query<StockReceipt.StockReceipt> {
  /** They are of one of these documents. */
  readonly originIds?: ReadonlyArray<string>;
}

/** Whether one meets the conditions that a `Query` does not have. */
export const matches = (row: StockReceipt.StockReceipt, query: StockReceiptQuery): boolean =>
  holds(Option.fromUndefinedOr(query.originIds), isAmong(Option.map(row.origin, ({ id }) => id)));

/** What a repository of receipts does. */
export interface Port extends Omit<PortOf<typeof entity>, "find"> {
  /** One page of the tenant's that match. */
  readonly find: (
    query: StockReceiptQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<StockReceipt.StockReceipt, StockReceipt.ReceiptId>["find"]>;
}

/** The persistence port for receipts, scoped to the current tenant. */
export class StockReceiptRepository extends Context.Service<StockReceiptRepository, Port>()(
  "@effect-biz/inventory/StockReceiptRepository/StockReceiptRepository",
) {}

/**
 * An in-memory repository of receipts, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as StockReceiptRepository from "@thomasfosterau/effect-biz/inventory/StockReceiptRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* StockReceiptRepository.StockReceiptRepository;
 *   return (yield* repository.find({ eq: { status: "draft" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(StockReceiptRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<StockReceiptRepository> = Layer.effect(
  StockReceiptRepository,
  Effect.map(Memory.makeStore<StockReceipt.ReceiptId, StockReceipt.StockReceipt>(), (store) =>
    StockReceiptRepository.of({
      ...Memory.repository(store, entity),
      find: findIn(store, matches, { searchable: [] }),
    }),
  ),
);
