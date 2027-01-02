/**
 * The catalogue's JSON:API groups, without their handlers: what a client shares
 * with the host.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Api from "../../Api.js";
import * as Currency from "../../Currency.js";
import * as JsonApi from "../../JsonApi.js";
import * as Page from "../../Page.js";
import * as Quantity from "../../Quantity.js";
import * as Tenancy from "../../Tenancy.js";
import * as Party from "../../party/Party.js";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Attribute from "../Attribute.js";
import * as Category from "../Category.js";
import * as DiscountRule from "../DiscountRule.js";
import * as Kit from "../Kit.js";
import * as PriceList from "../PriceList.js";
import * as PriceListItem from "../PriceListItem.js";
import * as Product from "../Product.js";
import * as Quote from "../Quote.js";
import * as SupplierProduct from "../SupplierProduct.js";
import * as Unit from "../Unit.js";
import * as Requests from "./requests.js";

const equality = Filter.able(["eq", "in"]);

const UnitResource = Resource.make("units", {
  id: Unit.UnitId,
  attributes: {
    ...Struct.omit(Unit.Unit.fields, ["id", "audit"]),
    code: Quantity.UnitCode.pipe(equality),
    name: Unit.Unit.fields.name.pipe(equality),
    category: Unit.Category.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const CategoryResource = Resource.make("product-categories", {
  id: Category.CategoryId,
  attributes: {
    ...Struct.omit(Category.Category.fields, ["id", "audit"]),
    name: Category.Category.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const AttributeResource = Resource.make("product-attributes", {
  id: Attribute.AttributeId,
  attributes: {
    ...Struct.omit(Attribute.Attribute.fields, ["id", "audit"]),
    name: Attribute.Attribute.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const ProductResource = Resource.make("products", {
  id: Product.ProductId,
  attributes: {
    ...Struct.omit(Product.Product.fields, ["id", "audit"]),
    kind: Product.Kind.pipe(equality),
    status: Product.Status.pipe(equality),
    isSellable: Schema.Boolean.pipe(equality),
    isPurchasable: Schema.Boolean.pipe(equality),
    isManufacturable: Schema.Boolean.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const SupplierProductResource = Resource.make("supplier-products", {
  id: SupplierProduct.SupplierProductId,
  attributes: {
    ...Struct.omit(SupplierProduct.SupplierProduct.fields, ["id", "audit"]),
    supplierId: Party.PartyId.pipe(equality),
    productId: Product.ProductId.pipe(equality),
    variantId: Product.VariantId.pipe(equality),
    isPreferred: Schema.Boolean.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const PriceListResource = Resource.make("price-lists", {
  id: PriceList.PriceListId,
  attributes: {
    ...Struct.omit(PriceList.PriceList.fields, ["id", "audit"]),
    companyId: Tenancy.CompanyId.pipe(equality),
    name: PriceList.PriceList.fields.name.pipe(equality),
    currency: Currency.CurrencyCode.pipe(equality),
    isTaxInclusive: Schema.Boolean.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const PriceListItemResource = Resource.make("price-list-items", {
  id: PriceListItem.PriceListItemId,
  attributes: {
    ...Struct.omit(PriceListItem.PriceListItem.fields, ["id", "audit"]),
    priceListId: PriceList.PriceListId.pipe(equality),
    targetKind: PriceListItem.TargetKind.pipe(equality),
    targetId: PriceListItem.PriceListItem.fields.targetId.pipe(equality),
    unit: Quantity.UnitCode.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const DiscountRuleResource = Resource.make("discount-rules", {
  id: DiscountRule.DiscountRuleId,
  attributes: {
    ...Struct.omit(DiscountRule.DiscountRule.fields, ["id", "audit"]),
    companyId: Tenancy.CompanyId.pipe(equality),
    name: DiscountRule.DiscountRule.fields.name.pipe(equality),
    level: DiscountRule.Level.pipe(equality),
    isStackable: Schema.Boolean.pipe(equality),
  },
  meta: JsonApi.Meta,
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const UnitDocument = responseOf("UnitDocument", UnitResource.document());
const CategoryDocument = responseOf("CategoryDocument", CategoryResource.document());
const AttributeDocument = responseOf("AttributeDocument", AttributeResource.document());
const ProductDocument = responseOf("ProductDocument", ProductResource.document());
const SupplierProductDocument = responseOf(
  "SupplierProductDocument",
  SupplierProductResource.document(),
);
const PriceListDocument = responseOf("PriceListDocument", PriceListResource.document());
const PriceListItemDocument = responseOf("PriceListItemDocument", PriceListItemResource.document());
const DiscountRuleDocument = responseOf("DiscountRuleDocument", DiscountRuleResource.document());

/** The payload that updates a resource, with the version it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What a search answers with beside its page: a `POST` has no link to the next one. */
const SearchMeta = Schema.Struct({ nextCursor: Schema.OptionFromNullOr(Page.Cursor) });

const { archivedState, searchText } = JsonApi.listParameters;

export const unitsQuery = JsonApiQuery.schema(UnitResource, {
  filter: true,
  sort: ["name", "code"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

export const categoriesQuery = JsonApiQuery.schema(CategoryResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

export const attributesQuery = JsonApiQuery.schema(AttributeResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

export const productsQuery = JsonApiQuery.schema(ProductResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    searchText,
    within: Schema.optionalKey(Category.CategoryId),
    sku: Schema.optionalKey(Schema.String),
    barcode: Schema.optionalKey(Schema.String),
  },
});

export const supplierProductsQuery = JsonApiQuery.schema(SupplierProductResource, {
  filter: true,
  sort: ["priority"],
  page: JsonApi.page,
  parameters: { archivedState },
});

export const priceListsQuery = JsonApiQuery.schema(PriceListResource, {
  filter: true,
  sort: ["name", "priority"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

export const priceListItemsQuery = JsonApiQuery.schema(PriceListItemResource, {
  filter: true,
  sort: ["targetId"],
  page: JsonApi.page,
  parameters: { archivedState },
});

export const discountRulesQuery = JsonApiQuery.schema(DiscountRuleResource, {
  filter: true,
  sort: ["name", "priority"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

/** What entering something new is refused with. */
const createErrors = [JsonApi.ValidationError, JsonApi.ConcurrencyConflict] as const;

/** What a command on something stored is refused with. */
const commandErrors = [JsonApi.NotFound, ...createErrors, JsonApi.InvalidTransition] as const;

/** What a command with rules of its own is refused with. */
const ruleErrors = [...commandErrors, JsonApi.BusinessRuleViolation] as const;

/** What a command that may take another product's SKU or barcode is refused with. */
const productErrors = [...ruleErrors, JsonApi.AlreadyExists] as const;

/** What a question about what is stored is refused with. */
const readErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of `Units`, `Categories`, `Attributes`, `Products` and `Kits`. */
export const CatalogueGroup = Group.make("catalogue")
  .add(
    Endpoint.create(UnitResource, {
      identifier: "unit.create",
      payload: JsonApi.createPayload("units", Unit.CreateInput),
      idempotency: true,
      error: [...createErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(UnitResource, { identifier: "unit.get", error: JsonApi.NotFound }),
    Endpoint.list(UnitResource, {
      identifier: "unit.list",
      query: unitsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(UnitResource, {
      identifier: "unit.update",
      payload: updatePayload("units", Unit.UnitId, Unit.UpdateInput),
      error: commandErrors,
    }),
    Endpoint.action(UnitResource, "unit.archive", {
      path: "/units/:id/archive",
      payload: JsonApi.VersionPayload,
      success: UnitDocument,
      error: commandErrors,
    }),
    Endpoint.action(UnitResource, "unit.restore", {
      path: "/units/:id/restore",
      payload: JsonApi.VersionPayload,
      success: UnitDocument,
      error: commandErrors,
    }),
    Endpoint.collectionAction(UnitResource, "unit.all", {
      path: "/units/all",
      success: JsonApi.actionPayload({ units: Schema.Array(Unit.Definition) }),
    }),
    Endpoint.collectionAction(UnitResource, "unit.convert", {
      path: "/units/convert",
      payload: JsonApi.actionPayload(Requests.ConvertRequest.fields),
      success: JsonApi.actionPayload({ quantity: Quantity.Quantity }),
      error: readErrors,
    }),
    Endpoint.create(CategoryResource, {
      identifier: "category.create",
      payload: JsonApi.createPayload("product-categories", Category.CreateInput),
      idempotency: true,
      error: [...createErrors, JsonApi.NotFound],
    }),
    Endpoint.get(CategoryResource, { identifier: "category.get", error: JsonApi.NotFound }),
    Endpoint.list(CategoryResource, {
      identifier: "category.list",
      query: categoriesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(CategoryResource, {
      identifier: "category.update",
      payload: updatePayload("product-categories", Category.CategoryId, Category.UpdateInput),
      error: [...commandErrors, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.action(CategoryResource, "category.archive", {
      path: "/product-categories/:id/archive",
      payload: JsonApi.VersionPayload,
      success: CategoryDocument,
      error: commandErrors,
    }),
    Endpoint.action(CategoryResource, "category.restore", {
      path: "/product-categories/:id/restore",
      payload: JsonApi.VersionPayload,
      success: CategoryDocument,
      error: commandErrors,
    }),
    Endpoint.create(AttributeResource, {
      identifier: "attribute.create",
      payload: JsonApi.createPayload("product-attributes", Attribute.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.get(AttributeResource, { identifier: "attribute.get", error: JsonApi.NotFound }),
    Endpoint.list(AttributeResource, {
      identifier: "attribute.list",
      query: attributesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(AttributeResource, {
      identifier: "attribute.update",
      payload: updatePayload("product-attributes", Attribute.AttributeId, Attribute.UpdateInput),
      error: [...commandErrors, JsonApi.BusinessRuleViolation],
    }),
    Endpoint.action(AttributeResource, "attribute.archive", {
      path: "/product-attributes/:id/archive",
      payload: JsonApi.VersionPayload,
      success: AttributeDocument,
      error: commandErrors,
    }),
    Endpoint.action(AttributeResource, "attribute.restore", {
      path: "/product-attributes/:id/restore",
      payload: JsonApi.VersionPayload,
      success: AttributeDocument,
      error: commandErrors,
    }),
    Endpoint.create(ProductResource, {
      identifier: "product.create",
      payload: JsonApi.createPayload("products", Product.CreateInput),
      idempotency: true,
      error: productErrors,
    }),
    Endpoint.get(ProductResource, { identifier: "product.get", error: JsonApi.NotFound }),
    Endpoint.list(ProductResource, {
      identifier: "product.list",
      query: productsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(ProductResource, "product.search", {
      path: "/products/search",
      payload: Schema.Struct({ meta: Requests.SearchProducts }),
      success: ProductResource.collection({ meta: SearchMeta }),
      error: JsonApi.ValidationError,
    }),
    Endpoint.update(ProductResource, {
      identifier: "product.update",
      payload: updatePayload("products", Product.ProductId, Product.UpdateInput),
      error: productErrors,
    }),
    Endpoint.action(ProductResource, "product.generate-variants", {
      path: "/products/:id/generate-variants",
      payload: JsonApi.actionPayload({ ...Product.GenerateInput.fields, version }),
      success: ProductDocument,
      error: productErrors,
    }),
    Endpoint.action(ProductResource, "product.add-configured", {
      path: "/products/:id/configured-variants",
      payload: JsonApi.actionPayload({ ...Product.ConfiguredInput.fields, version }),
      success: ProductDocument,
      error: productErrors,
    }),
    Endpoint.collectionAction(ProductResource, "product.update-variant", {
      path: "/products/:id/variants/:variantId/update",
      params: { id: Product.ProductId, variantId: Product.VariantId },
      payload: JsonApi.actionPayload({ ...Product.VariantInput.fields, version }),
      success: ProductDocument,
      error: productErrors,
    }),
    Endpoint.action(ProductResource, "product.activate", {
      path: "/products/:id/activate",
      payload: JsonApi.VersionPayload,
      success: ProductDocument,
      error: commandErrors,
    }),
    Endpoint.action(ProductResource, "product.discontinue", {
      path: "/products/:id/discontinue",
      payload: JsonApi.VersionPayload,
      success: ProductDocument,
      error: commandErrors,
    }),
    Endpoint.action(ProductResource, "product.archive", {
      path: "/products/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ProductDocument,
      error: commandErrors,
    }),
    Endpoint.action(ProductResource, "product.restore", {
      path: "/products/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ProductDocument,
      error: commandErrors,
    }),
    Endpoint.collectionAction(ProductResource, "product.explode-kit", {
      path: "/products/explode-kit",
      payload: JsonApi.actionPayload(Kit.ExplodeRequest.fields),
      success: JsonApi.actionPayload({ lines: Schema.Array(Kit.Line) }),
      error: readErrors,
    }),
    Endpoint.collectionAction(ProductResource, "product.kit-availability", {
      path: "/products/kit-availability",
      payload: JsonApi.actionPayload(Requests.AvailabilityRequest.fields),
      success: JsonApi.actionPayload({ available: Requests.Available }),
      error: readErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `SupplierProducts`. */
export const SupplierProductGroup = Group.make("supplier-products")
  .add(
    Endpoint.create(SupplierProductResource, {
      identifier: "supplier-product.create",
      payload: JsonApi.createPayload("supplier-products", SupplierProduct.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(SupplierProductResource, {
      identifier: "supplier-product.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(SupplierProductResource, {
      identifier: "supplier-product.list",
      query: supplierProductsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(SupplierProductResource, {
      identifier: "supplier-product.update",
      payload: updatePayload(
        "supplier-products",
        SupplierProduct.SupplierProductId,
        SupplierProduct.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(SupplierProductResource, "supplier-product.archive", {
      path: "/supplier-products/:id/archive",
      payload: JsonApi.VersionPayload,
      success: SupplierProductDocument,
      error: commandErrors,
    }),
    Endpoint.action(SupplierProductResource, "supplier-product.restore", {
      path: "/supplier-products/:id/restore",
      payload: JsonApi.VersionPayload,
      success: SupplierProductDocument,
      error: commandErrors,
    }),
    Endpoint.list(SupplierProductResource, {
      identifier: "supplier-product.for-variant",
      path: "/variants/:id/supplier-products",
      params: { id: Product.VariantId },
    }),
    Endpoint.collectionAction(SupplierProductResource, "supplier-product.offers", {
      path: "/supplier-products/offers",
      payload: JsonApi.actionPayload(SupplierProduct.OfferRequest.fields),
      success: JsonApi.actionPayload({ offers: Schema.Array(SupplierProduct.Offer) }),
      error: readErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing`. */
export const PricingGroup = Group.make("pricing")
  .add(
    Endpoint.create(PriceListResource, {
      identifier: "price-list.create",
      payload: JsonApi.createPayload("price-lists", PriceList.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(PriceListResource, { identifier: "price-list.get", error: JsonApi.NotFound }),
    Endpoint.list(PriceListResource, {
      identifier: "price-list.list",
      query: priceListsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(PriceListResource, {
      identifier: "price-list.update",
      payload: updatePayload("price-lists", PriceList.PriceListId, PriceList.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(PriceListResource, "price-list.archive", {
      path: "/price-lists/:id/archive",
      payload: JsonApi.VersionPayload,
      success: PriceListDocument,
      error: commandErrors,
    }),
    Endpoint.action(PriceListResource, "price-list.restore", {
      path: "/price-lists/:id/restore",
      payload: JsonApi.VersionPayload,
      success: PriceListDocument,
      error: commandErrors,
    }),
    Endpoint.create(PriceListItemResource, {
      identifier: "price-list-item.create",
      payload: JsonApi.createPayload("price-list-items", PriceListItem.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(PriceListItemResource, {
      identifier: "price-list-item.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(PriceListItemResource, {
      identifier: "price-list-item.list",
      query: priceListItemsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(PriceListItemResource, {
      identifier: "price-list-item.update",
      payload: updatePayload(
        "price-list-items",
        PriceListItem.PriceListItemId,
        PriceListItem.UpdateInput,
      ),
      error: ruleErrors,
    }),
    Endpoint.action(PriceListItemResource, "price-list-item.archive", {
      path: "/price-list-items/:id/archive",
      payload: JsonApi.VersionPayload,
      success: PriceListItemDocument,
      error: commandErrors,
    }),
    Endpoint.action(PriceListItemResource, "price-list-item.restore", {
      path: "/price-list-items/:id/restore",
      payload: JsonApi.VersionPayload,
      success: PriceListItemDocument,
      error: commandErrors,
    }),
    Endpoint.create(DiscountRuleResource, {
      identifier: "discount-rule.create",
      payload: JsonApi.createPayload("discount-rules", DiscountRule.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.get(DiscountRuleResource, {
      identifier: "discount-rule.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(DiscountRuleResource, {
      identifier: "discount-rule.list",
      query: discountRulesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(DiscountRuleResource, {
      identifier: "discount-rule.update",
      payload: updatePayload(
        "discount-rules",
        DiscountRule.DiscountRuleId,
        DiscountRule.UpdateInput,
      ),
      error: commandErrors,
    }),
    Endpoint.action(DiscountRuleResource, "discount-rule.archive", {
      path: "/discount-rules/:id/archive",
      payload: JsonApi.VersionPayload,
      success: DiscountRuleDocument,
      error: commandErrors,
    }),
    Endpoint.action(DiscountRuleResource, "discount-rule.restore", {
      path: "/discount-rules/:id/restore",
      payload: JsonApi.VersionPayload,
      success: DiscountRuleDocument,
      error: commandErrors,
    }),
    Endpoint.collectionAction(PriceListResource, "quote", {
      path: "/pricing/quote",
      payload: JsonApi.actionPayload(Quote.Request.fields),
      success: JsonApi.actionPayload(Quote.Quote.fields),
      error: readErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every group of the catalogue in one API, for a client of all of it. */
export const CatalogueApi: HttpApi.HttpApi<
  "catalogue",
  typeof CatalogueGroup | typeof PricingGroup | typeof SupplierProductGroup
> = HttpApi.make("catalogue").add(CatalogueGroup).add(SupplierProductGroup).add(PricingGroup);
