/**
 * Sales documents in the host's database: Postgres, SQLite or Cloudflare D1.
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
import * as QuotationRepository from "./QuotationRepository.js";
import * as SalesOrderRepository from "./SalesOrderRepository.js";
import * as SalesReturnRepository from "./SalesReturnRepository.js";

/**
 * The tables of the sales module, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "sales",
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

    /** A column with one of some ids, given as one parameter: D1 allows a statement 100. */
    const among = (column: string, ids: ReadonlyArray<string>) =>
      isPostgres
        ? sql`${sql(column)} IN (SELECT CAST(value AS ${id}) FROM jsonb_array_elements_text(CAST(${toJson(ids)} AS jsonb)))`
        : sql`${sql(column)} IN (SELECT value FROM json_each(${toJson(ids)}))`;

    /** A snapshot, in a column of its own, of one of some parties. */
    const snapshotOf = (column: string, ids: ReadonlyArray<string>) =>
      isPostgres
        ? sql`${sql(column)} ->> 'partyId' IN (SELECT value FROM jsonb_array_elements_text(CAST(${toJson(ids)} AS jsonb)))`
        : sql`json_extract(${sql(column)}, '$.partyId') IN (SELECT value FROM json_each(${toJson(ids)}))`;

    return {
      among,
      /** What quotations and orders are both found by. */
      ofDocument: ({
        partyIds,
        salesRepIds,
        opportunityIds,
      }: QuotationRepository.QuotationQuery | SalesOrderRepository.SalesOrderQuery) => [
        ...when(
          Option.fromUndefinedOr(partyIds),
          (ids) =>
            sql`(${sql.or([
              among("customer_id", ids),
              among("contact_id", ids),
              snapshotOf("bill_to", ids),
              snapshotOf("ship_to", ids),
            ])})`,
        ),
        ...when(Option.fromUndefinedOr(salesRepIds), (ids) => among("sales_rep_id", ids)),
        ...when(Option.fromUndefinedOr(opportunityIds), (ids) => among("opportunity_id", ids)),
      ],
    };
  },
);

const quotations = Layer.effect(
  QuotationRepository.QuotationRepository,
  Effect.gen(function* () {
    const { ofDocument } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.quotationOptions((yield* Internal.names).quotations),
    );

    return QuotationRepository.QuotationRepository.of({
      ...repository,
      find: (query, request = {}) => findWhere(query, request, ofDocument(query)),
    });
  }),
);

const orders = Layer.effect(
  SalesOrderRepository.SalesOrderRepository,
  Effect.gen(function* () {
    const { ofDocument, among } = yield* conditions;
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.orderOptions((yield* Internal.names).orders),
    );

    return SalesOrderRepository.SalesOrderRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(query, request, [
          ...ofDocument(query),
          ...when(Option.fromUndefinedOr(query.quotationIds), (ids) => among("quotation_id", ids)),
        ]),
    });
  }),
);

/**
 * The sales module's repositories, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as SalesOrderRepository from "@thomasfosterau/effect-biz/sales/SalesOrderRepository";
 * import * as SalesSql from "@thomasfosterau/effect-biz/sales/Sql";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, SalesSql.module]);
 *   const orders = yield* SalesOrderRepository.SalesOrderRepository;
 *   return (yield* orders.find({ eq: { status: "on-hold" } })).items.length;
 * });
 *
 * const layer = SalesSql.layer.pipe(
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
  | QuotationRepository.QuotationRepository
  | SalesOrderRepository.SalesOrderRepository
  | SalesReturnRepository.SalesReturnRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(
  quotations,
  orders,
  Layer.effect(
    SalesReturnRepository.SalesReturnRepository,
    Effect.flatMap(Internal.names, ({ returns }) =>
      SqlRepository.make(Internal.returnOptions(returns)),
    ),
  ),
);
