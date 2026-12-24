/**
 * The catalogue's repositories over `effect/sql` (Postgres, SQLite and
 * Cloudflare D1), and the migrations that create their tables.
 *
 * A host adds {@link module} to its migrations beside `Foundation.module`,
 * and provides {@link layer} in place of the memory layers, over the unit of
 * work of `@thomasfosterau/effect-biz-sql`. That a SKU, a barcode or a unit's
 * code is one thing's alone is held by the database, for commands that run at
 * once.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as SqlRepository from "@thomasfosterau/effect-biz-sql/SqlRepository";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";
import * as AttributeRepository from "./AttributeRepository.js";
import * as CategoryRepository from "./CategoryRepository.js";
import * as DiscountRuleRepository from "./DiscountRuleRepository.js";
import * as Lookups from "./internal/products.js";
import * as Internal from "./internal/tables.js";
import * as PriceListItemRepository from "./PriceListItemRepository.js";
import * as PriceListRepository from "./PriceListRepository.js";
import type * as Product from "./Product.js";
import * as ProductRepository from "./ProductRepository.js";
import * as SupplierProductRepository from "./SupplierProductRepository.js";
import * as UnitRepository from "./UnitRepository.js";

/**
 * The tables of the catalogue, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "catalogue",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

const lookupsJson = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ kind: Schema.String, qualifier: Schema.String, value: Schema.String }),
    ),
  ),
);

/** Text as a `LIKE` pattern matches it literally. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/** Writes a product's lookups anew, and reads them as conditions on its row. */
const lookupTable = (sql: SqlClient.SqlClient, dialect: Dialect.Info, table: string) => {
  const isPostgres = dialect.name === "postgres";
  const id = sql.literal(dialect.idType);
  /** Lookups as rows, given as one parameter: D1 allows a statement 100. */
  const rows = (lookups: ReadonlyArray<Lookups.Lookup>) => {
    const json = lookupsJson(lookups);
    return isPostgres
      ? sql`SELECT kind, qualifier, value FROM jsonb_to_recordset(CAST(${json} AS jsonb)) AS entry (kind text, qualifier text, value text)`
      : sql`SELECT json_extract(value, '$.kind') AS kind, json_extract(value, '$.qualifier') AS qualifier, json_extract(value, '$.value') AS value FROM json_each(${json})`;
  };
  const productsWith = (tenantId: Tenancy.TenantId, condition: Statement.Fragment) =>
    sql`id IN (SELECT product_id FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND ${condition})`;
  return {
    write: (
      product: Product.Product,
      tenantId: Tenancy.TenantId,
    ): ReadonlyArray<SqlRepository.Alongside> => {
      const lookups = Lookups.lookupsOf(product);
      return [
        {
          statement: sql`DELETE FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND product_id = ${product.id}`,
        },
        {
          // Fewer rows when another product has a SKU or a barcode. SQLite needs the
          // `WHERE` to tell the `ON CONFLICT` from a join's `ON`.
          statement: sql`INSERT INTO ${sql(table)} (tenant_id, product_id, kind, qualifier, value) SELECT CAST(${tenantId} AS ${id}), CAST(${product.id} AS ${id}), entry.kind, entry.qualifier, entry.value FROM (${rows(lookups)}) AS entry WHERE true ON CONFLICT DO NOTHING RETURNING product_id`,
          rows: Arr.length(lookups),
        },
      ];
    },
    /** Products with any of these lookups, which are all of one kind. */
    withAny: (tenantId: Tenancy.TenantId, lookups: ReadonlyArray<Lookups.Lookup>) =>
      productsWith(
        tenantId,
        Option.match(Arr.head(lookups), {
          onNone: () => sql.literal("1 = 0"),
          // The kind is written out, for Postgres to see which index serves it.
          onSome: ({ kind }) =>
            sql`kind = ${sql.literal(`'${kind}'`)} AND (value, qualifier) IN (SELECT value, qualifier FROM (${rows(lookups)}) AS wanted)`,
        }),
      ),
    /** Products with this text, in lower case, in a name or a SKU. */
    named: (tenantId: Tenancy.TenantId, text: string) =>
      productsWith(
        tenantId,
        isPostgres
          ? sql`kind = 'text' AND value LIKE ${`%${escapeLike(text)}%`} ESCAPE '\\'`
          : sql`kind = 'text' AND instr(value, ${text}) > 0`,
      ),
  };
};

const products = Layer.effect(
  ProductRepository.ProductRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const names = yield* Internal.names;
    const lookups = lookupTable(sql, yield* Dialect.current, names.lookups);
    const { findWhere, ...repository } = yield* SqlRepository.make({
      ...Internal.productOptions(names.products),
      alongside: lookups.write,
    });
    return ProductRepository.ProductRepository.of({
      ...repository,
      find: (query, request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          findWhere(Struct.omit(query, ["search"]), request, [
            ...Arr.map(Lookups.conditionsOf(query), (each) => lookups.withAny(tenantId, each)),
            ...Arr.map(Option.toArray(Lookups.searchOf(query)), (text) =>
              lookups.named(tenantId, text),
            ),
          ]),
        ),
    });
  }),
);

/**
 * Every repository of the catalogue over the current database.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
 * import * as ProductRepository from "@thomasfosterau/effect-biz-catalogue/ProductRepository";
 * import * as CatalogueSql from "@thomasfosterau/effect-biz-catalogue/Sql";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, CatalogueSql.module]);
 *   const products = yield* ProductRepository.ProductRepository;
 *   return (yield* products.find({ skus: ["TEE-XL"] })).items.length;
 * });
 *
 * const layer = CatalogueSql.layer.pipe(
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
  | UnitRepository.UnitRepository
  | CategoryRepository.CategoryRepository
  | AttributeRepository.AttributeRepository
  | ProductRepository.ProductRepository
  | SupplierProductRepository.SupplierProductRepository
  | PriceListRepository.PriceListRepository
  | PriceListItemRepository.PriceListItemRepository
  | DiscountRuleRepository.DiscountRuleRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(
  products,
  Layer.effect(
    UnitRepository.UnitRepository,
    Effect.flatMap(Internal.names, ({ units }) => SqlRepository.make(Internal.unitOptions(units))),
  ),
  Layer.effect(
    CategoryRepository.CategoryRepository,
    Effect.flatMap(Internal.names, ({ categories }) =>
      SqlRepository.make(Internal.categoryOptions(categories)),
    ),
  ),
  Layer.effect(
    AttributeRepository.AttributeRepository,
    Effect.flatMap(Internal.names, ({ attributes }) =>
      SqlRepository.make(Internal.attributeOptions(attributes)),
    ),
  ),
  Layer.effect(
    SupplierProductRepository.SupplierProductRepository,
    Effect.flatMap(Internal.names, ({ supplierProducts }) =>
      SqlRepository.make(Internal.supplierProductOptions(supplierProducts)),
    ),
  ),
  Layer.effect(
    PriceListRepository.PriceListRepository,
    Effect.flatMap(Internal.names, ({ priceLists }) =>
      SqlRepository.make(Internal.priceListOptions(priceLists)),
    ),
  ),
  Layer.effect(
    PriceListItemRepository.PriceListItemRepository,
    Effect.flatMap(Internal.names, ({ priceListItems }) =>
      SqlRepository.make(Internal.priceListItemOptions(priceListItems)),
    ),
  ),
  Layer.effect(
    DiscountRuleRepository.DiscountRuleRepository,
    Effect.flatMap(Internal.names, ({ discountRules }) =>
      SqlRepository.make(Internal.discountRuleOptions(discountRules)),
    ),
  ),
);
