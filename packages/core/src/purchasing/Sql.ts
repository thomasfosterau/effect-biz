/**
 * Purchasing documents in the host's database: Postgres, SQLite or
 * Cloudflare D1.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the repositories over them, in place of each one's
 * `layerMemory`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Dialect from "../sql/Dialect.js";
import { conditions, when } from "../sql/internal/conditions.js";
import type * as Migrator from "../sql/Migrator.js";
import * as SqlRepository from "../sql/SqlRepository.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import * as Internal from "./internal/tables.js";
import * as PurchaseOrderRepository from "./PurchaseOrderRepository.js";
import * as PurchaseRequisitionRepository from "./PurchaseRequisitionRepository.js";
import * as RequestForQuotationRepository from "./RequestForQuotationRepository.js";
import * as SuggestionRepository from "./SuggestionRepository.js";

/**
 * The tables of the purchasing module, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "purchasing",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

const requisitions = Layer.effect(
  PurchaseRequisitionRepository.PurchaseRequisitionRepository,
  Effect.gen(function* () {
    const { sql, among, inside, insideAny } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.requisitionOptions((yield* Internal.names).requisitions),
    );
    return PurchaseRequisitionRepository.PurchaseRequisitionRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(query, request, [
          ...when(Option.fromUndefinedOr(query.requesterIds), (ids) =>
            inside("requester", ["id"], ids),
          ),
          ...when(
            Option.fromUndefinedOr(query.partyIds),
            (ids) =>
              sql`(${sql.or([
                among("requested_for_id", ids),
                inside("deliver_to", ["partyId"], ids),
                insideAny("lines", [["supplierId"], ["deliverTo", "partyId"]], ids),
              ])})`,
          ),
        ]),
    });
  }),
);

const requests = Layer.effect(
  RequestForQuotationRepository.RequestForQuotationRepository,
  Effect.gen(function* () {
    const { listed } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.requestOptions((yield* Internal.names).requests),
    );
    return RequestForQuotationRepository.RequestForQuotationRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.supplierIds), (ids) => listed("supplier_ids", ids)),
        ),
    });
  }),
);

const orders = Layer.effect(
  PurchaseOrderRepository.PurchaseOrderRepository,
  Effect.gen(function* () {
    const { inside, insideAny } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.orderOptions((yield* Internal.names).orders),
    );
    return PurchaseOrderRepository.PurchaseOrderRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(query, request, [
          ...when(Option.fromUndefinedOr(query.requisitionIds), (ids) =>
            insideAny("lines", [["requisition", "requisitionId"]], ids),
          ),
          ...when(Option.fromUndefinedOr(query.salesOrderIds), (ids) =>
            insideAny("lines", [["sales", "orderId"]], ids),
          ),
          ...when(Option.fromUndefinedOr(query.customerIds), (ids) =>
            inside("deliver_to", ["partyId"], ids),
          ),
        ]),
    });
  }),
);

const suggestions = Layer.effect(
  SuggestionRepository.SuggestionRepository,
  Effect.gen(function* () {
    const { among } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.suggestionOptions((yield* Internal.names).suggestions),
    );
    return SuggestionRepository.SuggestionRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          when(Option.fromUndefinedOr(query.supplierIds), (ids) => among("supplier_id", ids)),
        ),
    });
  }),
);

/**
 * The purchasing module's repositories, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as PurchaseOrderRepository from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderRepository";
 * import * as PurchasingSql from "@thomasfosterau/effect-biz/purchasing/Sql";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, PurchasingSql.module]);
 *   const orders = yield* PurchaseOrderRepository.PurchaseOrderRepository;
 *   return (yield* orders.find({ eq: { status: "sent" } })).items.length;
 * });
 *
 * const layer = PurchasingSql.layer.pipe(
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite), // your own database instead
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // 0
 * ```
 */
export const layer: Layer.Layer<
  | PurchaseRequisitionRepository.PurchaseRequisitionRepository
  | RequestForQuotationRepository.RequestForQuotationRepository
  | PurchaseOrderRepository.PurchaseOrderRepository
  | SuggestionRepository.SuggestionRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(requisitions, requests, orders, suggestions);
