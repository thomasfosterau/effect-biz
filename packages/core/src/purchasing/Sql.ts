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
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Dialect from "../sql/Dialect.js";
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

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** A condition that may not be given, as SQL. */
const when = (
  ids: Option.Option<ReadonlyArray<string>>,
  condition: (ids: ReadonlyArray<string>) => Statement.Fragment,
) => Option.toArray(Option.map(ids, condition));

/** The conditions that a `Query` does not have, over the current database. */
const conditions = Effect.map(
  Effect.all([SqlClient.SqlClient, Dialect.current], { concurrency: 1 }),
  ([sql, dialect]) => {
    const isPostgres = dialect.name === "postgres";
    const id = sql.literal(dialect.idType);

    /** Ids given as one parameter, as text: D1 allows a statement 100. */
    const given = (ids: ReadonlyArray<string>) =>
      isPostgres
        ? sql`(SELECT value FROM jsonb_array_elements_text(CAST(${toJson(ids)} AS jsonb)))`
        : sql`(SELECT value FROM json_each(${toJson(ids)}))`;

    /** A member of a member of a JSON value. */
    const member = (value: Statement.Fragment, path: ReadonlyArray<string>) =>
      isPostgres
        ? sql`${value} #>> ${sql.literal(`'{${path.join(",")}}'`)}`
        : sql`json_extract(${value}, ${sql.literal(`'$.${path.join(".")}'`)})`;

    /** One of the ids in the JSON of a column. */
    const inside = (
      column: string,
      path: Parameters<typeof member>[1],
      ids: ReadonlyArray<string>,
    ) => sql`${member(sql`${sql(column)}`, path)} IN ${given(ids)}`;

    /** One of the ids in an item of the list in a column. */
    const insideAny = (
      column: string,
      paths: ReadonlyArray<ReadonlyArray<string>>,
      ids: ReadonlyArray<string>,
    ) =>
      sql`EXISTS (SELECT 1 FROM ${sql.literal(isPostgres ? "jsonb_array_elements" : "json_each")}(${sql(column)}) AS item WHERE ${sql.or(
        paths.map((path) => sql`${member(sql.literal("item.value"), path)} IN ${given(ids)}`),
      )})`;

    return {
      sql,
      inside,
      insideAny,
      /** A column with one of the ids. */
      among: (column: string, ids: ReadonlyArray<string>) =>
        isPostgres
          ? sql`${sql(column)} IN (SELECT CAST(value AS ${id}) FROM jsonb_array_elements_text(CAST(${toJson(ids)} AS jsonb)))`
          : sql`${sql(column)} IN ${given(ids)}`,
      /** A list of ids in a column with one of these. */
      listed: (column: string, ids: ReadonlyArray<string>) =>
        sql`EXISTS (SELECT 1 FROM ${sql.literal(isPostgres ? "jsonb_array_elements_text" : "json_each")}(${sql(column)}) AS item WHERE item.value IN ${given(ids)})`,
    };
  },
);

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
