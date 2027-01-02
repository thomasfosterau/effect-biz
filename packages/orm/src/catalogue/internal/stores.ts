/** The repositories of the catalogue: they check no policy or rule and record no event. */

import * as Attribute from "@thomasfosterau/effect-biz/catalogue/Attribute";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import * as DiscountRule from "@thomasfosterau/effect-biz/catalogue/DiscountRule";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceListItem from "@thomasfosterau/effect-biz/catalogue/PriceListItem";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlRepository from "@thomasfosterau/effect-biz/sql/SqlRepository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";
import * as Repository from "../../Repository.js";
import * as Lookups from "./lookups.js";
import * as Internal from "./tables.js";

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
const lookupTable = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const table = sql(Table.qualifiedName((yield* Internal.tables).lookups));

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
    sql`id IN (SELECT product_id FROM ${table} WHERE tenant_id = ${tenantId} AND ${condition})`;
  return {
    write: (
      product: Product.Product,
      tenantId: Tenancy.TenantId,
    ): ReadonlyArray<SqlRepository.Alongside> => {
      const lookups = Lookups.lookupsOf(product);
      return [
        {
          statement: sql`DELETE FROM ${table} WHERE tenant_id = ${tenantId} AND product_id = ${product.id}`,
        },
        {
          // Fewer rows when another product has a SKU or a barcode. SQLite needs the
          // `WHERE` to tell the `ON CONFLICT` from a join's `ON`.
          statement: sql`INSERT INTO ${table} (tenant_id, product_id, kind, qualifier, value) SELECT CAST(${tenantId} AS ${id}), CAST(${product.id} AS ${id}), entry.kind, entry.qualifier, entry.value FROM (${rows(lookups)}) AS entry WHERE true ON CONFLICT DO NOTHING RETURNING product_id`,
          rows: Array.length(lookups),
        },
      ];
    },
    /** Products with any of these lookups, which are all of one kind. */
    withAny: (tenantId: Tenancy.TenantId, lookups: ReadonlyArray<Lookups.Lookup>) =>
      productsWith(
        tenantId,
        Option.match(Array.head(lookups), {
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
});

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const units = yield* Repository.make({
    table: tables.units,
    entity: Entity.make(Unit.ENTITY, Unit.Unit),
    filterable: { code: "text", name: "text", category: "text" },
    searchable: ["name"],
  });
  const categories = yield* Repository.make({
    table: tables.categories,
    entity: Entity.make(Category.ENTITY, Category.Category),
    filterable: { name: "text" },
    searchable: ["name"],
  });
  const attributes = yield* Repository.make({
    table: tables.attributes,
    entity: Entity.make(Attribute.ENTITY, Attribute.Attribute),
    filterable: { name: "text" },
    searchable: ["name"],
  });
  const lookups = yield* lookupTable();
  const products = yield* Repository.make({
    table: tables.products,
    entity: Entity.make(Product.ENTITY, Product.Product),
    filterable: {
      name: "text",
      kind: "text",
      status: "text",
      isSellable: "boolean",
      isPurchasable: "boolean",
      isManufacturable: "boolean",
    },
    alongside: lookups.write,
  });
  const supplierProducts = yield* Repository.make({
    table: tables.supplierProducts,
    entity: Entity.make(SupplierProduct.ENTITY, SupplierProduct.SupplierProduct),
    filterable: {
      supplierId: "id",
      productId: "id",
      variantId: "id",
      isPreferred: "boolean",
      priority: "number",
    },
  });
  const priceLists = yield* Repository.make({
    table: tables.priceLists,
    entity: Entity.make(PriceList.ENTITY, PriceList.PriceList),
    filterable: {
      companyId: "id",
      name: "text",
      currency: "text",
      isTaxInclusive: "boolean",
      priority: "number",
    },
    searchable: ["name"],
  });
  const priceListItems = yield* Repository.make({
    table: tables.priceListItems,
    entity: Entity.make(PriceListItem.ENTITY, PriceListItem.PriceListItem),
    filterable: { priceListId: "id", targetKind: "text", targetId: "text", unit: "text" },
  });
  const discountRules = yield* Repository.make({
    table: tables.discountRules,
    entity: Entity.make(DiscountRule.ENTITY, DiscountRule.DiscountRule),
    filterable: {
      companyId: "id",
      name: "text",
      level: "text",
      isStackable: "boolean",
      priority: "number",
    },
    searchable: ["name"],
  });

  return {
    units,
    categories,
    attributes,
    products: {
      ...products,
      find: (query: Product.ProductQuery, request: Page.Request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          products.findWhere(Struct.omit(query, ["search"]), request, [
            ...Array.map(Lookups.conditionsOf(query), (each) => lookups.withAny(tenantId, each)),
            ...Array.map(Option.toArray(Lookups.searchOf(query)), (text) =>
              lookups.named(tenantId, text),
            ),
          ]),
        ),
    },
    supplierProducts,
    priceLists,
    priceListItems,
    discountRules,
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of the catalogue over the host's database, by what they keep. */
export class CatalogueStores extends Context.Service<CatalogueStores, Repositories>()(
  "@effect-biz/orm/catalogue/internal/stores/CatalogueStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(CatalogueStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(CatalogueStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, CatalogueStores> =>
    Effect.map(Effect.service(CatalogueStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutCatalogue<R> =
  | Exclude<R, CatalogueStores>
  | Layer.Services<typeof CatalogueStores.layer>;
