/** The tables of the catalogue, declared once. */

import * as Attribute from "@thomasfosterau/effect-biz/catalogue/Attribute";
import * as Audience from "@thomasfosterau/effect-biz/catalogue/Audience";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import * as DiscountRule from "@thomasfosterau/effect-biz/catalogue/DiscountRule";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceListItem from "@thomasfosterau/effect-biz/catalogue/PriceListItem";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Validity from "@thomasfosterau/effect-biz/catalogue/Validity";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const text = (declare: Tables.Declare) => declare.text(Schema.String);

const said = (declare: Tables.Declare) => declare.text(Schema.String).nullable();

const amount = (declare: Tables.Declare) => declare.json(Unit.PositiveDecimal).nullable();

const declareVocabulary = (declare: Tables.Declare) => {
  const units = declare.entity("units", Unit.UnitId, {
    code: declare.text(Quantity.UnitCode),
    name: declare.text(Unit.Unit.fields.name),
    category: declare.text(Unit.Category),
    factor: declare.json(Unit.PositiveDecimal),
    decimals: declare.integer(Unit.Unit.fields.decimals),
  });
  const categories = declare.entity("product_categories", Category.CategoryId, {
    name: declare.text(Category.Category.fields.name),
    parentId: declare.id(Category.CategoryId).nullable(),
  });
  const attributes = declare.entity("product_attributes", Attribute.AttributeId, {
    name: declare.text(Attribute.Attribute.fields.name),
    // `values` is a reserved word.
    values: declare.json(Attribute.Attribute.fields.values).named("attribute_values"),
  });
  return {
    units,
    categories,
    attributes,
    indexes: [
      ...declare.findIndexes(units, {}),
      declare.index(units, "code_key", [units.tenantId, units.code], { unique: true }),
      ...declare.findIndexes(categories, { name: "text" }),
      ...declare.findIndexes(attributes, { name: "text" }),
    ],
  };
};

const declareProducts = (declare: Tables.Declare) => {
  const { fields } = Product.Product;
  const products = declare.entity("products", Product.ProductId, {
    name: declare.text(fields.name),
    description: said(declare),
    translations: declare.json(Product.Translations),
    kind: declare.text(Product.Kind),
    status: declare.text(Product.Status),
    isSellable: declare.boolean(),
    isPurchasable: declare.boolean(),
    isManufacturable: declare.boolean(),
    categoryId: declare.id(Category.CategoryId).nullable(),
    baseUnit: declare.text(Quantity.UnitCode),
    packs: declare.json(fields.packs),
    salesUnit: declare.text(Quantity.UnitCode).nullable(),
    purchaseUnit: declare.text(Quantity.UnitCode).nullable(),
    tracking: declare.json(Product.Tracking),
    taxCategory: said(declare),
    accountCategory: said(declare),
    axes: declare.json(fields.axes),
    variants: declare.json(fields.variants),
    kit: declare.json(Product.Kit).nullable(),
    extensions: declare.json(Extension.Extensions),
  });
  // What a product is found by that is in no column of its row (`./lookups.ts`).
  const lookups = declare.table("product_lookups", {
    tenantId: declare.id(Tenancy.TenantId),
    productId: declare.id(Product.ProductId),
    kind: text(declare),
    qualifier: text(declare),
    value: text(declare),
  });
  const { tenantId, productId, kind, qualifier, value } = lookups;
  const isPostgres = declare.dialect.name === "postgres";
  return {
    products,
    lookups,
    indexes: [
      ...declare.findIndexes(products, { name: "text", status: "text" }),
      ...declare.extensionIndexes(products, products.extensions),
      declare.index(lookups, "product_idx", [tenantId, productId]),
      declare.index(lookups, "key", [tenantId, kind, value], {
        unique: true,
        where: sql`${kind} IN ('barcode', 'sku', 'variant')`.as(Schema.Boolean),
      }),
      ...(isPostgres
        ? [
            // A Postgres index holds no value as long as every name and SKU of a product together may be.
            declare.index(lookups, "value_idx", [tenantId, kind, value, qualifier], {
              where: sql`${kind} <> 'text'`.as(Schema.Boolean),
            }),
            declare.index(lookups, "text_idx", [tenantId], {
              where: sql`${kind} = 'text'`.as(Schema.Boolean),
            }),
          ]
        : [declare.index(lookups, "value_idx", [tenantId, kind, value, qualifier])]),
    ],
  };
};

const declareSupplies = (declare: Tables.Declare) => {
  const { fields } = SupplierProduct.SupplierProduct;
  const supplierProducts = declare.entity("supplier_products", SupplierProduct.SupplierProductId, {
    supplierId: declare.id(Party.PartyId),
    productId: declare.id(Product.ProductId),
    variantId: declare.id(Product.VariantId),
    supplierSku: said(declare),
    description: said(declare),
    unit: declare.text(Quantity.UnitCode),
    contents: amount(declare),
    minimumQuantity: amount(declare),
    multiple: amount(declare),
    leadTimeDays: declare.integer(Schema.Int).nullable(),
    prices: declare.json(fields.prices),
    lastPrice: declare.json(SupplierProduct.LastPrice).nullable(),
    isPreferred: declare.boolean(),
    priority: declare.integer(fields.priority),
  });
  return {
    supplierProducts,
    indexes: declare.findIndexes(supplierProducts, {
      supplierId: "id",
      productId: "id",
      variantId: "id",
    }),
  };
};

const declarePrices = (declare: Tables.Declare) => {
  const list = PriceList.PriceList.fields;
  const rule = DiscountRule.DiscountRule.fields;
  const priceLists = declare.entity("price_lists", PriceList.PriceListId, {
    companyId: declare.id(Tenancy.CompanyId),
    name: declare.text(list.name),
    currency: declare.text(list.currency),
    isTaxInclusive: declare.boolean(),
    validity: declare.json(Validity.Validity),
    audience: declare.json(Audience.Audience),
    priority: declare.integer(list.priority),
    base: declare.json(PriceList.Base).nullable(),
  });
  const priceListItems = declare.entity("price_list_items", PriceListItem.PriceListItemId, {
    priceListId: declare.id(PriceList.PriceListId),
    targetKind: declare.text(PriceListItem.TargetKind),
    targetId: declare.text(PriceListItem.PriceListItem.fields.targetId),
    unit: declare.text(Quantity.UnitCode),
    breaks: declare.json(PriceListItem.Breaks),
  });
  const discountRules = declare.entity("discount_rules", DiscountRule.DiscountRuleId, {
    companyId: declare.id(Tenancy.CompanyId),
    name: declare.text(rule.name),
    level: declare.text(DiscountRule.Level),
    effect: declare.json(DiscountRule.Effect),
    targets: declare.json(DiscountRule.Targets),
    audience: declare.json(Audience.Audience),
    validity: declare.json(Validity.Validity),
    minimumQuantity: amount(declare),
    minimumAmount: declare.json(SupplierProduct.Price).nullable(),
    cap: declare.json(SupplierProduct.Price).nullable(),
    isStackable: declare.boolean(),
    priority: declare.integer(rule.priority),
  });
  const { tenantId, targetId, priceListId } = priceListItems;
  return {
    priceLists,
    priceListItems,
    discountRules,
    indexes: [
      ...declare.findIndexes(priceLists, { companyId: "id" }),
      ...declare.findIndexes(priceListItems, { priceListId: "id" }),
      declare.index(priceListItems, "target_idx", [tenantId, targetId, priceListId]),
      ...declare.findIndexes(discountRules, { companyId: "id" }),
    ],
  };
};

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const vocabulary = declareVocabulary(declare);
  const products = declareProducts(declare);
  const supplies = declareSupplies(declare);
  const prices = declarePrices(declare);
  return {
    ...vocabulary,
    ...products,
    ...supplies,
    ...prices,
    indexes: [...vocabulary.indexes, ...products.indexes, ...supplies.indexes, ...prices.indexes],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "catalogue",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_catalogue",
      declared: Effect.map(tables, (all) => [
        all.units,
        all.categories,
        all.attributes,
        all.products,
        all.lookups,
        all.supplierProducts,
        all.priceLists,
        all.priceListItems,
        all.discountRules,
        ...all.indexes,
      ]),
    },
  ],
});
