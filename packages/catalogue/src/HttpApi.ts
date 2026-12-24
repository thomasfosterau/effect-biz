/**
 * The catalogue's services over JSON:API, a group for each part of it, so
 * that a host serves the parts it uses.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link pricingHandlers} for an example.
 *
 * @module
 */

import * as Api from "@thomasfosterau/effect-biz/Api";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Internal from "./internal/api.js";
import * as Attribute from "./Attribute.js";
import * as Category from "./Category.js";
import * as DiscountRule from "./DiscountRule.js";
import * as Kit from "./Kit.js";
import * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";
import * as Product from "./Product.js";
import * as Quote from "./Quote.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as Unit from "./Unit.js";
import type * as Attributes from "./Attributes.js";
import type * as Categories from "./Categories.js";
import type * as DiscountRules from "./DiscountRules.js";
import type * as Kits from "./Kits.js";
import type * as PriceListItems from "./PriceListItems.js";
import type * as PriceLists from "./PriceLists.js";
import type * as Pricing from "./Pricing.js";
import type * as Products from "./Products.js";
import type * as SupplierProducts from "./SupplierProducts.js";
import type * as Units from "./Units.js";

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

const unitOf = (unit: Unit.Unit) => ({
  type: "units" as const,
  id: unit.id,
  attributes: Struct.omit(unit, ["id", "audit"]),
  meta: JsonApi.metaOf(unit),
});

const CategoryResource = Resource.make("product-categories", {
  id: Category.CategoryId,
  attributes: {
    ...Struct.omit(Category.Category.fields, ["id", "audit"]),
    name: Category.Category.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const categoryOf = (category: Category.Category) => ({
  type: "product-categories" as const,
  id: category.id,
  attributes: Struct.omit(category, ["id", "audit"]),
  meta: JsonApi.metaOf(category),
});

const AttributeResource = Resource.make("product-attributes", {
  id: Attribute.AttributeId,
  attributes: {
    ...Struct.omit(Attribute.Attribute.fields, ["id", "audit"]),
    name: Attribute.Attribute.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const attributeOf = (attribute: Attribute.Attribute) => ({
  type: "product-attributes" as const,
  id: attribute.id,
  attributes: Struct.omit(attribute, ["id", "audit"]),
  meta: JsonApi.metaOf(attribute),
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

const productOf = (product: Product.Product) => ({
  type: "products" as const,
  id: product.id,
  attributes: Struct.omit(product, ["id", "audit"]),
  meta: JsonApi.metaOf(product),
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

const supplierProductOf = (supplierProduct: SupplierProduct.SupplierProduct) => ({
  type: "supplier-products" as const,
  id: supplierProduct.id,
  attributes: Struct.omit(supplierProduct, ["id", "audit"]),
  meta: JsonApi.metaOf(supplierProduct),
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

const priceListOf = (priceList: PriceList.PriceList) => ({
  type: "price-lists" as const,
  id: priceList.id,
  attributes: Struct.omit(priceList, ["id", "audit"]),
  meta: JsonApi.metaOf(priceList),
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

const priceListItemOf = (priceListItem: PriceListItem.PriceListItem) => ({
  type: "price-list-items" as const,
  id: priceListItem.id,
  attributes: Struct.omit(priceListItem, ["id", "audit"]),
  meta: JsonApi.metaOf(priceListItem),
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

const discountRuleOf = (discountRule: DiscountRule.DiscountRule) => ({
  type: "discount-rules" as const,
  id: discountRule.id,
  attributes: Struct.omit(discountRule, ["id", "audit"]),
  meta: JsonApi.metaOf(discountRule),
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

/** An action's payload: its input, in the document's `meta`. */
const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

/** The payload that creates a resource, with a command's input as its attributes. */
const createPayload = <const Type extends string, Input extends Schema.Top>(
  type: Type,
  attributes: Input,
) => Schema.Struct({ data: Schema.Struct({ type: Schema.Literal(type), attributes }) });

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

const unitsQuery = JsonApiQuery.schema(UnitResource, {
  filter: true,
  sort: ["name", "code"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

const categoriesQuery = JsonApiQuery.schema(CategoryResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

const attributesQuery = JsonApiQuery.schema(AttributeResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

const productsQuery = JsonApiQuery.schema(ProductResource, {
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

const supplierProductsQuery = JsonApiQuery.schema(SupplierProductResource, {
  filter: true,
  sort: ["priority"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const priceListsQuery = JsonApiQuery.schema(PriceListResource, {
  filter: true,
  sort: ["name", "priority"],
  page: JsonApi.page,
  parameters: { archivedState, searchText },
});

const priceListItemsQuery = JsonApiQuery.schema(PriceListItemResource, {
  filter: true,
  sort: ["targetId"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const discountRulesQuery = JsonApiQuery.schema(DiscountRuleResource, {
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
      payload: createPayload("units", Unit.CreateInput),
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
      success: actionPayload({ units: Schema.Array(Unit.Definition) }),
    }),
    Endpoint.collectionAction(UnitResource, "unit.convert", {
      path: "/units/convert",
      payload: actionPayload(Internal.ConvertRequest.fields),
      success: actionPayload({ quantity: Quantity.Quantity }),
      error: readErrors,
    }),
    Endpoint.create(CategoryResource, {
      identifier: "category.create",
      payload: createPayload("product-categories", Category.CreateInput),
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
      payload: createPayload("product-attributes", Attribute.CreateInput),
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
      payload: createPayload("products", Product.CreateInput),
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
      payload: Schema.Struct({ meta: Internal.SearchProducts }),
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
      payload: actionPayload({ ...Product.GenerateInput.fields, version }),
      success: ProductDocument,
      error: productErrors,
    }),
    Endpoint.collectionAction(ProductResource, "product.update-variant", {
      path: "/products/:id/variants/:variantId/update",
      params: { id: Product.ProductId, variantId: Product.VariantId },
      payload: actionPayload({ ...Product.VariantInput.fields, version }),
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
      payload: actionPayload(Kit.ExplodeRequest.fields),
      success: actionPayload({ lines: Schema.Array(Kit.Line) }),
      error: readErrors,
    }),
    Endpoint.collectionAction(ProductResource, "product.kit-availability", {
      path: "/products/kit-availability",
      payload: actionPayload(Internal.AvailabilityRequest.fields),
      success: actionPayload({ available: Internal.Available }),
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
      payload: createPayload("supplier-products", SupplierProduct.CreateInput),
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
      payload: actionPayload(SupplierProduct.OfferRequest.fields),
      success: actionPayload({ offers: Schema.Array(SupplierProduct.Offer) }),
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
      payload: createPayload("price-lists", PriceList.CreateInput),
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
      payload: createPayload("price-list-items", PriceListItem.CreateInput),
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
      payload: createPayload("discount-rules", DiscountRule.CreateInput),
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
      payload: actionPayload(Quote.Request.fields),
      success: actionPayload(Quote.Quote.fields),
      error: readErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** A handler for every endpoint of a group, with the services they need beside the request. */
type HandlersOf<Group extends HttpApiGroup.Constraint, R> = {
  readonly [
    Name in HttpApiGroup.Endpoints<Group>["identifier"]
  ]: HttpApiEndpoint.HandlerWithIdentifier<
    HttpApiGroup.Endpoints<Group>,
    Name,
    HttpApiEndpoint.MiddlewareError<
      HttpApiEndpoint.WithIdentifier<HttpApiGroup.Endpoints<Group>, Name>
    >,
    R
  >;
};

/** A page's resources as a collection document, with its links. */
const collectionOf = <A, R extends Parameters<typeof Handlers.collection>[0][number]>(
  page: Page.Page<A>,
  resourceOf: (item: A) => R,
  path: string,
  query: ReadonlyArray<JsonApiQuery.Pair>,
) =>
  Handlers.collection(Arr.map(page.items, resourceOf), {
    links: JsonApi.pageLinks(path, page, query),
  });

/** Runs an update, unless its document is of another resource than its address. */
const updateOf = <Id extends string, A, E, R>(
  params: { readonly id: Id },
  data: { readonly id: Id },
  update: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BizError.ValidationError, R> =>
  data.id === params.id
    ? update
    : Effect.fail(BizError.invalid(["id"], "Not the id of the resource at this address"));

const unitDocument = Effect.map((unit: Unit.Unit) => Handlers.data(unitOf(unit)));
const categoryDocument = Effect.map((category: Category.Category) =>
  Handlers.data(categoryOf(category)),
);
const attributeDocument = Effect.map((attribute: Attribute.Attribute) =>
  Handlers.data(attributeOf(attribute)),
);
const productDocument = Effect.map((product: Product.Product) => Handlers.data(productOf(product)));
const supplierProductDocument = Effect.map((supplierProduct: SupplierProduct.SupplierProduct) =>
  Handlers.data(supplierProductOf(supplierProduct)),
);
const priceListDocument = Effect.map((priceList: PriceList.PriceList) =>
  Handlers.data(priceListOf(priceList)),
);
const priceListItemDocument = Effect.map((priceListItem: PriceListItem.PriceListItem) =>
  Handlers.data(priceListItemOf(priceListItem)),
);
const discountRuleDocument = Effect.map((discountRule: DiscountRule.DiscountRule) =>
  Handlers.data(discountRuleOf(discountRule)),
);

/** The handlers of {@link CatalogueGroup}, over `Units`, `Categories`, `Attributes`, `Products` and `Kits`. */
export const catalogueHandlers: HandlersOf<
  typeof CatalogueGroup,
  | Units.Units
  | Categories.Categories
  | Attributes.Attributes
  | Products.Products
  | Kits.Kits
  | Api.CallerServices
> = {
  "unit.create": ({ payload }) =>
    Internal.withUnits((units) => units.create(payload.data.attributes)).pipe(unitDocument),
  "unit.get": ({ params }) =>
    Internal.withUnits((units) => units.get(params.id)).pipe(unitDocument),
  "unit.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListUnits, query);
      const page = yield* Internal.withUnits((units) => units.find(request.query, request.page));
      return collectionOf(page, unitOf, "/units", JsonApiQuery.canonicalPairs(unitsQuery)(query));
    }),
  "unit.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withUnits((units) => units.update(params.id, data.attributes, data.meta.version)),
    ).pipe(unitDocument),
  "unit.archive": ({ params, payload: { meta } }) =>
    Internal.withUnits((units) => units.archive(params.id, meta.version)).pipe(unitDocument),
  "unit.restore": ({ params, payload: { meta } }) =>
    Internal.withUnits((units) => units.restore(params.id, meta.version)).pipe(unitDocument),
  "unit.all": () =>
    Effect.map(
      Internal.withUnits((units) => units.all),
      (units) => ({ meta: { units } }),
    ),
  "unit.convert": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withUnits((units) => units.convert(meta.quantity, meta.to, meta.options)),
      (quantity) => ({ meta: { quantity } }),
    ),
  "category.create": ({ payload }) =>
    Internal.withCategories((categories) => categories.create(payload.data.attributes)).pipe(
      categoryDocument,
    ),
  "category.get": ({ params }) =>
    Internal.withCategories((categories) => categories.get(params.id)).pipe(categoryDocument),
  "category.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListCategories, query);
      const page = yield* Internal.withCategories((categories) =>
        categories.find(request.query, request.page),
      );
      return collectionOf(
        page,
        categoryOf,
        "/product-categories",
        JsonApiQuery.canonicalPairs(categoriesQuery)(query),
      );
    }),
  "category.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withCategories((categories) =>
        categories.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(categoryDocument),
  "category.archive": ({ params, payload: { meta } }) =>
    Internal.withCategories((categories) => categories.archive(params.id, meta.version)).pipe(
      categoryDocument,
    ),
  "category.restore": ({ params, payload: { meta } }) =>
    Internal.withCategories((categories) => categories.restore(params.id, meta.version)).pipe(
      categoryDocument,
    ),
  "attribute.create": ({ payload }) =>
    Internal.withAttributes((attributes) => attributes.create(payload.data.attributes)).pipe(
      attributeDocument,
    ),
  "attribute.get": ({ params }) =>
    Internal.withAttributes((attributes) => attributes.get(params.id)).pipe(attributeDocument),
  "attribute.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListAttributes, query);
      const page = yield* Internal.withAttributes((attributes) =>
        attributes.find(request.query, request.page),
      );
      return collectionOf(
        page,
        attributeOf,
        "/product-attributes",
        JsonApiQuery.canonicalPairs(attributesQuery)(query),
      );
    }),
  "attribute.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withAttributes((attributes) =>
        attributes.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(attributeDocument),
  "attribute.archive": ({ params, payload: { meta } }) =>
    Internal.withAttributes((attributes) => attributes.archive(params.id, meta.version)).pipe(
      attributeDocument,
    ),
  "attribute.restore": ({ params, payload: { meta } }) =>
    Internal.withAttributes((attributes) => attributes.restore(params.id, meta.version)).pipe(
      attributeDocument,
    ),
  "product.create": ({ payload }) =>
    Internal.withProducts((products) => products.create(payload.data.attributes)).pipe(
      productDocument,
    ),
  "product.get": ({ params }) =>
    Internal.withProducts((products) => products.get(params.id)).pipe(productDocument),
  "product.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListProducts, query);
      const page = yield* Internal.findProducts({
        ...request,
        holding: {
          ...Struct.pick(query, ["within"]),
          ...(query.sku !== undefined && { skus: [query.sku] }),
          ...(query.barcode !== undefined && { barcodes: [query.barcode] }),
        },
      });
      return collectionOf(
        page,
        productOf,
        "/products",
        JsonApiQuery.canonicalPairs(productsQuery)(query),
      );
    }),
  "product.search": ({ payload }) =>
    Effect.map(Internal.findProducts(payload.meta), ({ items, nextCursor }) => ({
      ...Handlers.collection(Arr.map(items, productOf)),
      meta: { nextCursor },
    })),
  "product.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withProducts((products) =>
        products.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(productDocument),
  "product.generate-variants": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) =>
      products.generateVariants(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(productDocument),
  "product.update-variant": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) =>
      products.updateVariant(
        params.id,
        params.variantId,
        Struct.omit(meta, ["version"]),
        meta.version,
      ),
    ).pipe(productDocument),
  "product.activate": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.activate(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.discontinue": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.discontinue(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.archive": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.archive(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.restore": ({ params, payload: { meta } }) =>
    Internal.withProducts((products) => products.restore(params.id, meta.version)).pipe(
      productDocument,
    ),
  "product.explode-kit": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withKits((kits) => kits.explode(meta)),
      (lines) => ({ meta: { lines } }),
    ),
  "product.kit-availability": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withKits((kits) => kits.available(meta.variantId, meta.selections)),
      (available) => ({ meta: { available } }),
    ),
};

/** The handlers of {@link SupplierProductGroup}, over `SupplierProducts`. */
export const supplierProductHandlers: HandlersOf<
  typeof SupplierProductGroup,
  SupplierProducts.SupplierProducts | Api.CallerServices
> = {
  "supplier-product.create": ({ payload }) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.create(payload.data.attributes),
    ).pipe(supplierProductDocument),
  "supplier-product.get": ({ params }) =>
    Internal.withSupplierProducts((supplierProducts) => supplierProducts.get(params.id)).pipe(
      supplierProductDocument,
    ),
  "supplier-product.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListSupplierProducts, query);
      const page = yield* Internal.withSupplierProducts((supplierProducts) =>
        supplierProducts.find(request.query, request.page),
      );
      return collectionOf(
        page,
        supplierProductOf,
        "/supplier-products",
        JsonApiQuery.canonicalPairs(supplierProductsQuery)(query),
      );
    }),
  "supplier-product.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withSupplierProducts((supplierProducts) =>
        supplierProducts.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(supplierProductDocument),
  "supplier-product.archive": ({ params, payload: { meta } }) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.archive(params.id, meta.version),
    ).pipe(supplierProductDocument),
  "supplier-product.restore": ({ params, payload: { meta } }) =>
    Internal.withSupplierProducts((supplierProducts) =>
      supplierProducts.restore(params.id, meta.version),
    ).pipe(supplierProductDocument),
  "supplier-product.for-variant": ({ params }) =>
    Effect.map(
      Internal.withSupplierProducts((supplierProducts) => supplierProducts.forVariant(params.id)),
      (terms) => Handlers.collection(Arr.map(terms, supplierProductOf)),
    ),
  "supplier-product.offers": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withSupplierProducts((supplierProducts) => supplierProducts.offers(meta)),
      (offers) => ({ meta: { offers } }),
    ),
};

/**
 * The handlers of {@link PricingGroup}, over `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing`. The host implements
 * the group in its own API with them, as it does each group here with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as CatalogueHttpApi from "@thomasfosterau/effect-biz-catalogue/HttpApi";
 *
 * // The host's API: its other groups, then the parts of the catalogue it uses.
 * const HostApi = HttpApi.make("host").add(CatalogueHttpApi.PricingGroup);
 *
 * // Give it the pricing services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PricingLive = HttpApiBuilder.group(HostApi, "pricing", (handlers) =>
 *   handlers.handleAll(CatalogueHttpApi.pricingHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/pricing/quote"]?.post?.operationId); // "pricing.quote"
 * ```
 */
export const pricingHandlers: HandlersOf<
  typeof PricingGroup,
  | PriceLists.PriceLists
  | PriceListItems.PriceListItems
  | DiscountRules.DiscountRules
  | Pricing.Pricing
  | Api.CallerServices
> = {
  "price-list.create": ({ payload }) =>
    Internal.withPriceLists((priceLists) => priceLists.create(payload.data.attributes)).pipe(
      priceListDocument,
    ),
  "price-list.get": ({ params }) =>
    Internal.withPriceLists((priceLists) => priceLists.get(params.id)).pipe(priceListDocument),
  "price-list.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPriceLists, query);
      const page = yield* Internal.withPriceLists((priceLists) =>
        priceLists.find(request.query, request.page),
      );
      return collectionOf(
        page,
        priceListOf,
        "/price-lists",
        JsonApiQuery.canonicalPairs(priceListsQuery)(query),
      );
    }),
  "price-list.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withPriceLists((priceLists) =>
        priceLists.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(priceListDocument),
  "price-list.archive": ({ params, payload: { meta } }) =>
    Internal.withPriceLists((priceLists) => priceLists.archive(params.id, meta.version)).pipe(
      priceListDocument,
    ),
  "price-list.restore": ({ params, payload: { meta } }) =>
    Internal.withPriceLists((priceLists) => priceLists.restore(params.id, meta.version)).pipe(
      priceListDocument,
    ),
  "price-list-item.create": ({ payload }) =>
    Internal.withPriceListItems((priceListItems) =>
      priceListItems.create(payload.data.attributes),
    ).pipe(priceListItemDocument),
  "price-list-item.get": ({ params }) =>
    Internal.withPriceListItems((priceListItems) => priceListItems.get(params.id)).pipe(
      priceListItemDocument,
    ),
  "price-list-item.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPriceListItems, query);
      const page = yield* Internal.withPriceListItems((priceListItems) =>
        priceListItems.find(request.query, request.page),
      );
      return collectionOf(
        page,
        priceListItemOf,
        "/price-list-items",
        JsonApiQuery.canonicalPairs(priceListItemsQuery)(query),
      );
    }),
  "price-list-item.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withPriceListItems((priceListItems) =>
        priceListItems.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(priceListItemDocument),
  "price-list-item.archive": ({ params, payload: { meta } }) =>
    Internal.withPriceListItems((priceListItems) =>
      priceListItems.archive(params.id, meta.version),
    ).pipe(priceListItemDocument),
  "price-list-item.restore": ({ params, payload: { meta } }) =>
    Internal.withPriceListItems((priceListItems) =>
      priceListItems.restore(params.id, meta.version),
    ).pipe(priceListItemDocument),
  "discount-rule.create": ({ payload }) =>
    Internal.withDiscountRules((discountRules) =>
      discountRules.create(payload.data.attributes),
    ).pipe(discountRuleDocument),
  "discount-rule.get": ({ params }) =>
    Internal.withDiscountRules((discountRules) => discountRules.get(params.id)).pipe(
      discountRuleDocument,
    ),
  "discount-rule.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListDiscountRules, query);
      const page = yield* Internal.withDiscountRules((discountRules) =>
        discountRules.find(request.query, request.page),
      );
      return collectionOf(
        page,
        discountRuleOf,
        "/discount-rules",
        JsonApiQuery.canonicalPairs(discountRulesQuery)(query),
      );
    }),
  "discount-rule.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withDiscountRules((discountRules) =>
        discountRules.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(discountRuleDocument),
  "discount-rule.archive": ({ params, payload: { meta } }) =>
    Internal.withDiscountRules((discountRules) =>
      discountRules.archive(params.id, meta.version),
    ).pipe(discountRuleDocument),
  "discount-rule.restore": ({ params, payload: { meta } }) =>
    Internal.withDiscountRules((discountRules) =>
      discountRules.restore(params.id, meta.version),
    ).pipe(discountRuleDocument),
  quote: ({ payload: { meta } }) =>
    Effect.map(
      Internal.withPricing((pricing) => pricing.quote(meta)),
      (quote) => ({ meta: quote }),
    ),
};
