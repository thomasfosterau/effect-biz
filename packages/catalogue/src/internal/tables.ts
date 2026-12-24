/**
 * The tables of the catalogue: every column, index and migration in this one
 * file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Column from "@thomasfosterau/effect-biz-sql/Column";
import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as SqlRepository from "@thomasfosterau/effect-biz-sql/SqlRepository";
import * as Tables from "@thomasfosterau/effect-biz-sql/Tables";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Attribute from "../Attribute.js";
import * as AttributeRepository from "../AttributeRepository.js";
import * as Audience from "../Audience.js";
import * as Category from "../Category.js";
import * as CategoryRepository from "../CategoryRepository.js";
import * as DiscountRule from "../DiscountRule.js";
import * as DiscountRuleRepository from "../DiscountRuleRepository.js";
import * as PriceList from "../PriceList.js";
import * as PriceListItem from "../PriceListItem.js";
import * as PriceListItemRepository from "../PriceListItemRepository.js";
import * as PriceListRepository from "../PriceListRepository.js";
import * as Product from "../Product.js";
import * as ProductRepository from "../ProductRepository.js";
import * as SupplierProduct from "../SupplierProduct.js";
import * as SupplierProductRepository from "../SupplierProductRepository.js";
import * as Unit from "../Unit.js";
import * as UnitRepository from "../UnitRepository.js";
import * as Validity from "../Validity.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    units: Tables.name("units"),
    categories: Tables.name("product_categories"),
    attributes: Tables.name("product_attributes"),
    products: Tables.name("products"),
    lookups: Tables.name("product_lookups"),
    supplierProducts: Tables.name("supplier_products"),
    priceLists: Tables.name("price_lists"),
    priceListItems: Tables.name("price_list_items"),
    discountRules: Tables.name("discount_rules"),
  },
  { concurrency: 1 },
);

/** How units are stored in `table`. */
export const unitOptions = (table: string) =>
  ({
    table,
    entity: UnitRepository.entity,
    fields: (columns: Column.Columns) => ({
      code: Quantity.UnitCode,
      name: Unit.Unit.fields.name,
      category: Unit.Category,
      factor: columns.json(Unit.PositiveDecimal),
      decimals: Unit.Unit.fields.decimals,
    }),
    filterable: { code: "text", name: "text", category: "text" },
    searchable: ["name"],
  }) as const;

/** How categories are stored in `table`. */
export const categoryOptions = (table: string) =>
  ({
    table,
    entity: CategoryRepository.entity,
    fields: (columns: Column.Columns) => ({
      name: Category.Category.fields.name,
      parentId: columns.nullable(Category.CategoryId),
    }),
    filterable: { name: "text" },
    searchable: ["name"],
  }) as const;

/** How attributes are stored in `table`. */
export const attributeOptions = (table: string) =>
  ({
    table,
    entity: AttributeRepository.entity,
    fields: (columns: Column.Columns) => ({
      name: Attribute.Attribute.fields.name,
      values: columns.json(Attribute.Attribute.fields.values),
    }),
    // `values` is a reserved word.
    columns: { values: "attribute_values" },
    filterable: { name: "text" },
    searchable: ["name"],
  }) as const;

const product = Product.Product.fields;

/** How products are stored in `table`. */
export const productOptions = (table: string) =>
  ({
    table,
    entity: ProductRepository.entity,
    fields: (columns: Column.Columns) => ({
      name: product.name,
      description: product.description,
      translations: columns.json(Product.Translations),
      kind: Product.Kind,
      status: Product.Status,
      isSellable: columns.boolean,
      isPurchasable: columns.boolean,
      isManufacturable: columns.boolean,
      categoryId: product.categoryId,
      baseUnit: product.baseUnit,
      packs: columns.json(product.packs),
      salesUnit: product.salesUnit,
      purchaseUnit: product.purchaseUnit,
      tracking: columns.json(Product.Tracking),
      taxCategory: product.taxCategory,
      accountCategory: product.accountCategory,
      axes: columns.json(product.axes),
      variants: columns.json(product.variants),
      kit: columns.nullable(columns.json(Product.Kit)),
      extensions: columns.json(Extension.Extensions),
    }),
    filterable: {
      name: "text",
      kind: "text",
      status: "text",
      isSellable: "boolean",
      isPurchasable: "boolean",
      isManufacturable: "boolean",
    },
  }) as const;

const terms = SupplierProduct.SupplierProduct.fields;

/** How suppliers' terms are stored in `table`. */
export const supplierProductOptions = (table: string) =>
  ({
    table,
    entity: SupplierProductRepository.entity,
    fields: (columns: Column.Columns) => ({
      supplierId: Party.PartyId,
      productId: Product.ProductId,
      variantId: Product.VariantId,
      supplierSku: terms.supplierSku,
      description: terms.description,
      unit: Quantity.UnitCode,
      contents: columns.nullable(columns.json(Unit.PositiveDecimal)),
      minimumQuantity: columns.nullable(columns.json(Unit.PositiveDecimal)),
      multiple: columns.nullable(columns.json(Unit.PositiveDecimal)),
      leadTimeDays: terms.leadTimeDays,
      prices: columns.json(terms.prices),
      lastPrice: columns.nullable(columns.json(SupplierProduct.LastPrice)),
      isPreferred: columns.boolean,
      priority: terms.priority,
    }),
    filterable: {
      supplierId: "id",
      productId: "id",
      variantId: "id",
      isPreferred: "boolean",
      priority: "number",
    },
  }) as const;

const list = PriceList.PriceList.fields;

/** How price lists are stored in `table`. */
export const priceListOptions = (table: string) =>
  ({
    table,
    entity: PriceListRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      name: list.name,
      currency: list.currency,
      isTaxInclusive: columns.boolean,
      validity: columns.json(Validity.Validity),
      audience: columns.json(Audience.Audience),
      priority: list.priority,
      base: columns.nullable(columns.json(PriceList.Base)),
    }),
    filterable: {
      companyId: "id",
      name: "text",
      currency: "text",
      isTaxInclusive: "boolean",
      priority: "number",
    },
    searchable: ["name"],
  }) as const;

/** How price list items are stored in `table`. */
export const priceListItemOptions = (table: string) =>
  ({
    table,
    entity: PriceListItemRepository.entity,
    fields: (columns: Column.Columns) => ({
      priceListId: PriceList.PriceListId,
      targetKind: PriceListItem.TargetKind,
      targetId: PriceListItem.PriceListItem.fields.targetId,
      unit: Quantity.UnitCode,
      breaks: columns.json(PriceListItem.Breaks),
    }),
    filterable: { priceListId: "id", targetKind: "text", targetId: "text", unit: "text" },
  }) as const;

const rule = DiscountRule.DiscountRule.fields;

/** How discount rules are stored in `table`. */
export const discountRuleOptions = (table: string) =>
  ({
    table,
    entity: DiscountRuleRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      name: rule.name,
      level: DiscountRule.Level,
      effect: columns.json(DiscountRule.Effect),
      targets: columns.json(DiscountRule.Targets),
      audience: columns.json(Audience.Audience),
      validity: columns.json(Validity.Validity),
      minimumQuantity: columns.nullable(columns.json(Unit.PositiveDecimal)),
      minimumAmount: columns.nullable(columns.json(SupplierProduct.Price)),
      cap: columns.nullable(columns.json(SupplierProduct.Price)),
      isStackable: columns.boolean,
      priority: rule.priority,
    }),
    filterable: {
      companyId: "id",
      name: "text",
      level: "text",
      isStackable: "boolean",
      priority: "number",
    },
    searchable: ["name"],
  }) as const;

/** What the statements of a migration are written with, on the current dialect. */
const writer = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { prefix } = yield* Tables.Current;
  const timestamp = sql.literal(dialect.timestampType);
  return {
    sql,
    prefix,
    isPostgres: dialect.name === "postgres",
    id: sql.literal(dialect.idType),
    json: sql.literal(dialect.jsonType),
    boolean: sql.literal(dialect.booleanType),
    /** The columns every table of an entity ends with. */
    audit: sql`version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}`,
  };
});

const createUnits: Migrator.Migration = {
  id: "0001_create_units",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, audit } = yield* writer();
    const { units } = yield* names;
    return [
      sql`CREATE TABLE ${sql(units)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        code text NOT NULL,
        name text NOT NULL,
        category text NOT NULL,
        factor ${json} NOT NULL,
        decimals integer NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(unitOptions(units), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}units_code_key`)} ON ${sql(units)} (tenant_id, code)`,
    ];
  }),
};

const createCategories: Migrator.Migration = {
  id: "0002_create_product_categories",
  statements: Effect.gen(function* () {
    const { sql, id, audit } = yield* writer();
    const { categories } = yield* names;
    return [
      sql`CREATE TABLE ${sql(categories)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        name text NOT NULL,
        parent_id ${id},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(categoryOptions(categories))),
    ];
  }),
};

const createAttributes: Migrator.Migration = {
  id: "0003_create_product_attributes",
  statements: Effect.gen(function* () {
    const { sql, id, json, audit } = yield* writer();
    const { attributes } = yield* names;
    return [
      sql`CREATE TABLE ${sql(attributes)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        name text NOT NULL,
        attribute_values ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(attributeOptions(attributes))),
    ];
  }),
};

const createProducts: Migrator.Migration = {
  id: "0004_create_products",
  statements: Effect.gen(function* () {
    const { sql, prefix, isPostgres, id, json, boolean, audit } = yield* writer();
    const { products, lookups } = yield* names;
    return [
      sql`CREATE TABLE ${sql(products)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        name text NOT NULL,
        description text,
        translations ${json} NOT NULL,
        kind text NOT NULL,
        status text NOT NULL,
        is_sellable ${boolean} NOT NULL,
        is_purchasable ${boolean} NOT NULL,
        is_manufacturable ${boolean} NOT NULL,
        category_id ${id},
        base_unit text NOT NULL,
        packs ${json} NOT NULL,
        sales_unit text,
        purchase_unit text,
        tracking ${json} NOT NULL,
        tax_category text,
        account_category text,
        axes ${json} NOT NULL,
        variants ${json} NOT NULL,
        kit ${json},
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(productOptions(products), ["name", "status"])),
      ...(isPostgres
        ? [
            sql`CREATE INDEX ${sql(`${prefix}products_extensions_idx`)} ON ${sql(products)} USING gin (extensions jsonb_path_ops)`,
          ]
        : []),
      sql`CREATE TABLE ${sql(lookups)} (
        tenant_id ${id} NOT NULL,
        product_id ${id} NOT NULL,
        kind text NOT NULL,
        qualifier text NOT NULL,
        value text NOT NULL
      )`,
      sql`CREATE INDEX ${sql(`${prefix}product_lookups_product_idx`)} ON ${sql(lookups)} (tenant_id, product_id)`,
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}product_lookups_key`)} ON ${sql(lookups)} (tenant_id, kind, value) WHERE kind IN ('barcode', 'sku', 'variant')`,
      // A Postgres index holds no value as long as every name and SKU of a product together may be.
      sql`CREATE INDEX ${sql(`${prefix}product_lookups_value_idx`)} ON ${sql(lookups)} (tenant_id, kind, value, qualifier)${sql.literal(isPostgres ? " WHERE kind <> 'text'" : "")}`,
      ...(isPostgres
        ? [
            sql`CREATE INDEX ${sql(`${prefix}product_lookups_text_idx`)} ON ${sql(lookups)} (tenant_id) WHERE kind = 'text'`,
          ]
        : []),
    ];
  }),
};

const createSupplierProducts: Migrator.Migration = {
  id: "0005_create_supplier_products",
  statements: Effect.gen(function* () {
    const { sql, id, json, boolean, audit } = yield* writer();
    const { supplierProducts } = yield* names;
    return [
      sql`CREATE TABLE ${sql(supplierProducts)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        supplier_id ${id} NOT NULL,
        product_id ${id} NOT NULL,
        variant_id ${id} NOT NULL,
        supplier_sku text,
        description text,
        unit text NOT NULL,
        contents ${json},
        minimum_quantity ${json},
        multiple ${json},
        lead_time_days integer,
        prices ${json} NOT NULL,
        last_price ${json},
        is_preferred ${boolean} NOT NULL,
        priority integer NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(supplierProductOptions(supplierProducts), [
        "supplierId",
        "productId",
        "variantId",
      ])),
    ];
  }),
};

const createPriceLists: Migrator.Migration = {
  id: "0006_create_price_lists",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, audit } = yield* writer();
    const { priceLists, priceListItems } = yield* names;
    return [
      sql`CREATE TABLE ${sql(priceLists)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        name text NOT NULL,
        currency text NOT NULL,
        is_tax_inclusive ${boolean} NOT NULL,
        validity ${json} NOT NULL,
        audience ${json} NOT NULL,
        priority integer NOT NULL,
        base ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(priceListOptions(priceLists), ["companyId"])),
      sql`CREATE TABLE ${sql(priceListItems)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        price_list_id ${id} NOT NULL,
        target_kind text NOT NULL,
        target_id text NOT NULL,
        unit text NOT NULL,
        breaks ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(priceListItemOptions(priceListItems), ["priceListId"])),
      sql`CREATE INDEX ${sql(`${prefix}price_list_items_target_idx`)} ON ${sql(priceListItems)} (tenant_id, target_id, price_list_id)`,
    ];
  }),
};

const createDiscountRules: Migrator.Migration = {
  id: "0007_create_discount_rules",
  statements: Effect.gen(function* () {
    const { sql, id, json, boolean, audit } = yield* writer();
    const { discountRules } = yield* names;
    return [
      sql`CREATE TABLE ${sql(discountRules)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        name text NOT NULL,
        level text NOT NULL,
        effect ${json} NOT NULL,
        targets ${json} NOT NULL,
        audience ${json} NOT NULL,
        validity ${json} NOT NULL,
        minimum_quantity ${json},
        minimum_amount ${json},
        cap ${json},
        is_stackable ${boolean} NOT NULL,
        priority integer NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(discountRuleOptions(discountRules), ["companyId"])),
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createUnits,
  createCategories,
  createAttributes,
  createProducts,
  createSupplierProducts,
  createPriceLists,
  createDiscountRules,
];
