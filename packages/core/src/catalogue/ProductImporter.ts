/**
 * Brings products and the ways they come in from files.
 *
 * See {@link products} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as BizError from "../BizError.js";
import * as Importer from "../imports/Importer.js";
import * as Quantity from "../Quantity.js";
import * as Attribute from "./Attribute.js";
import * as AttributeImporter from "./AttributeImporter.js";
import * as Category from "./Category.js";
import * as CategoryImporter from "./CategoryImporter.js";
import { Barcodes, type Has, over, Packs } from "./internal/importing.js";
import * as Product from "./Product.js";
import * as Products from "./Products.js";
import * as Unit from "./Unit.js";

/** What {@link products} is known by. */
export const NAME = "catalogue.products";

/** What {@link variants} is known by. */
export const VARIANTS = "catalogue.variants";

const { fields } = Product.CreateInput;

/** What is true of a variant, whichever file says it. */
const variantCells = {
  sku: fields.sku,
  barcodes: Schema.optionalKey(Barcodes),
  weight: Schema.optionalKey(Unit.PositiveDecimal),
  weightUnit: Schema.optionalKey(Quantity.UnitCode),
};

const VariantCells = Schema.Struct(variantCells);

type VariantCells = typeof VariantCells.Type;

const AxisValues = Schema.optionalKey(
  Importer.several(Attribute.ValueCode).check(Schema.isMinLength(1)),
);

const Cells = Schema.Struct({
  id: Schema.NonEmptyString,
  name: fields.name,
  description: fields.description,
  kind: Schema.optionalKey(Schema.Literals(["stocked", "consumable", "service"])),
  isActive: Schema.optionalKey(Importer.YesOrNo),
  isSellable: Schema.optionalKey(Importer.YesOrNo),
  isPurchasable: Schema.optionalKey(Importer.YesOrNo),
  isManufacturable: Schema.optionalKey(Importer.YesOrNo),
  category: Schema.optionalKey(Schema.NonEmptyString),
  baseUnit: Schema.optionalKey(Quantity.UnitCode),
  packs: Schema.optionalKey(Packs),
  salesUnit: fields.salesUnit,
  purchaseUnit: fields.purchaseUnit,
  tracking: Schema.optionalKey(Product.Tracking.fields.mode),
  hasExpiry: Schema.optionalKey(Importer.YesOrNo),
  taxCategory: fields.taxCategory,
  accountCategory: fields.accountCategory,
  ...variantCells,
  skuPrefix: fields.skuPrefix,
  attribute1: Schema.optionalKey(Schema.NonEmptyString),
  values1: AxisValues,
  attribute2: Schema.optionalKey(Schema.NonEmptyString),
  values2: AxisValues,
  attribute3: Schema.optionalKey(Schema.NonEmptyString),
  values3: AxisValues,
});

type Cells = typeof Cells.Type;

/** What each variant has of its own. */
const ownToVariant = ["sku", "barcodes", "weight"] as const;

const severalWays = "One that comes several ways has none of its own";

/** What is missing beside a weight, if anything is. */
const weightIssues = ({ weight, weightUnit }: VariantCells) =>
  weight !== undefined && weightUnit === undefined
    ? [{ path: ["weightUnit"], issue: "A weight needs a unit" }]
    : [];

const axisColumns = [
  ["attribute1", "values1"],
  ["attribute2", "values2"],
  ["attribute3", "values3"],
] as const;

const Row = Cells.check(
  Schema.makeFilter(
    (row) => [
      ...weightIssues(row),
      ...(row.hasExpiry === true && (row.tracking ?? "none") === "none"
        ? [{ path: ["tracking"], issue: "Only lots and serial numbers have an expiry date" }]
        : []),
      ...Array.map(
        Array.filter(
          ownToVariant,
          (field) => row[field] !== undefined && row.attribute1 !== undefined,
        ),
        (field) => ({ path: [field], issue: severalWays }),
      ),
      ...Array.flatMap(axisColumns, ([attribute, values]) =>
        (row[attribute] === undefined) === (row[values] === undefined)
          ? []
          : [{ path: [values], issue: "An attribute and its values go together" }],
      ),
    ],
    {
      identifier: "ProductCells",
      title: "Product",
      description: "What there is to say of a product, which fits together",
      expected: "columns that fit together",
    },
  ),
);

const attribute = Importer.reference(AttributeImporter.NAME, Attribute.AttributeId);

const References = Schema.Struct({
  category: Importer.reference(CategoryImporter.NAME, Category.CategoryId),
  attribute1: attribute,
  attribute2: attribute,
  attribute3: attribute,
});

type References = typeof References.Type;

/** What a row says that the variants differ in. */
const axesOf = (row: Cells, ids: References): ReadonlyArray<Product.Axis> =>
  Array.getSomes(
    Array.map(axisColumns, ([name, values]) =>
      Option.zipWith(
        ids[name],
        Option.filter(Option.fromUndefinedOr(row[values]), Array.isReadonlyArrayNonEmpty),
        (attributeId, codes) => ({ attributeId, values: codes }),
      ),
    ),
  );

const weightOf = ({ weight, weightUnit }: VariantCells): Option.Option<Quantity.Quantity> =>
  Option.map(
    Option.all({
      amount: Option.fromUndefinedOr(weight),
      unit: Option.fromUndefinedOr(weightUnit),
    }),
    (given) => new Quantity.Quantity(given),
  );

const trackingOf = ({ tracking, hasExpiry }: Cells): Product.Tracking => ({
  mode: tracking ?? "none",
  hasExpiry: hasExpiry ?? false,
});

/** What a row says of the only variant that a product comes in, or of one of several. */
const variantChange = (row: VariantCells, has: Has<VariantCells>): Product.VariantInput => ({
  ...over<VariantCells>(row, has)("sku"),
  ...(has("barcodes") && { barcodes: row.barcodes ?? [] }),
  ...(has("weight") && { weight: weightOf(row) }),
});

/** What is so of a product until a file says otherwise. */
const flags = ["isSellable", "isPurchasable", "isManufacturable"] as const;

const create = Effect.fnUntraced(function* (row: Cells, ids: References) {
  const axes = axesOf(row, ids);
  const service = yield* Products.Products;
  const { id } = yield* service.create({
    name: row.name,
    kind: row.kind ?? "stocked",
    baseUnit: row.baseUnit ?? Quantity.UnitCode.make("EA"),
    isActive: row.isActive ?? true,
    packs: row.packs ?? [],
    tracking: trackingOf(row),
    ...Record.getSomes({ categoryId: ids.category }),
    ...Record.getSomes({ weight: weightOf(row) }),
    ...Struct.pick(row, [
      ...flags,
      "description",
      "salesUnit",
      "purchaseUnit",
      "taxCategory",
      "accountCategory",
      "sku",
      "barcodes",
      "skuPrefix",
    ]),
    ...(Array.isReadonlyArrayNonEmpty(axes) && { axes }),
  });

  return id;
});

/** Moves a product on in its life where a row says that it is elsewhere. */
const settle = ({ id, status }: Product.Product, isActive: boolean) =>
  Products.Products.use((service) => {
    if (isActive) return status === "active" ? Effect.void : service.activate(id);
    return status === "active" ? service.discontinue(id) : Effect.void;
  });

/** Refuses a row that says what the product can't become, before any of it is changed. */
const checkChange = (row: Cells, { kind, axes }: Product.Product) => {
  if (row.kind !== undefined && row.kind !== kind) {
    return Effect.fail(BizError.invalid(["kind"], "It never changes"));
  }
  const own = Array.isReadonlyArrayEmpty(axes)
    ? Option.none()
    : Array.findFirst(ownToVariant, (field) => row[field] !== undefined);

  return Option.match(own, {
    onNone: () => Effect.void,
    onSome: (field) => Effect.fail(BizError.invalid([field], severalWays)),
  });
};

/** Changes the product that a row is, a command at a time. */
const change = Effect.fnUntraced(function* (
  id: Product.ProductId,
  row: Cells,
  ids: References,
  { has }: { readonly has: Has<Cells> },
) {
  const service = yield* Products.Products;
  yield* checkChange(row, yield* service.get(id));
  const optional = over(row, has);
  const product = yield* service.update(id, {
    name: row.name,
    ...Struct.pick(row, [...flags, "baseUnit"]),
    ...optional("description"),
    ...optional("salesUnit"),
    ...optional("purchaseUnit"),
    ...optional("taxCategory"),
    ...optional("accountCategory"),
    ...(has("category") && { categoryId: ids.category }),
    ...(has("packs") && { packs: row.packs ?? [] }),
    ...(has("tracking") && { tracking: trackingOf(row) }),
  });
  const axes = axesOf(row, ids);
  if (Array.isReadonlyArrayNonEmpty(axes) && !Equal.equals(axes, product.axes)) {
    yield* service.generateVariants(id, {
      axes,
      ...Struct.pick(row, ["skuPrefix"]),
    });
  }
  // What a file says of one variant is of the only one.
  if (Array.isReadonlyArrayEmpty(axes) && Array.isReadonlyArrayEmpty(product.axes)) {
    yield* service.updateVariant(id, product.variants[0].id, variantChange(row, has));
  }
  if (row.isActive !== undefined) yield* settle(product, row.isActive);
});

/**
 * The tenant's products, each under the `id` that the source knows it by,
 * which may be its SKU.
 *
 * - `name` is needed. `description`, `taxCategory` and `accountCategory` are
 *   as the product has them.
 * - `kind` is `stocked`, `consumable` or `service`: `stocked` by default. It
 *   never changes. Kits are not brought in.
 * - `isActive` is `yes` by default, and `no` leaves it a draft. `isSellable`,
 *   `isPurchasable` and `isManufacturable` are `yes` or `no` too.
 * - `category` is the `id` of one that `./CategoryImporter` brought in.
 * - `baseUnit` is the code of the unit that its stock is counted in, `EA` by
 *   default; `packs` the others that it comes in, and how many each holds,
 *   `XBX=12; XPX=480`; and `salesUnit` and `purchaseUnit` what it is usually
 *   sold and bought in.
 * - `sku`, and `barcodes`: `9312345678907; XBX=19312345678904` has the box's
 *   too. One that is no valid GTIN is kept as an internal one. `weight` has a
 *   `weightUnit`.
 * - `tracking` is `lot` or `serial`, and `hasExpiry` is `yes` or `no`.
 * - One that comes several ways has the `id` of an attribute that
 *   `./AttributeImporter` brought in as its `attribute1`, and the codes of its
 *   values as `values1`, `S; M; L`, and so on up to `attribute3`. It has a
 *   variant for every combination. `skuPrefix` is what their SKUs start with,
 *   and {@link variants} says what is true of each.
 *
 * A product that is here already with one of its SKUs or barcodes is a likely
 * match, for somebody to choose. It takes `product:list`, `product:create`,
 * `product:read` and `product:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
 *
 * // Give it to `Importer.layer`, beside `CategoryImporter.categories` and `AttributeImporter.attributes`.
 * console.log(Effect.isEffect(ProductImporter.products)); // true
 * ```
 */
export const products: Effect.Effect<Importer.Importer, never, Products.Products> = Importer.make({
  name: NAME,
  entity: Product.ENTITY,
  id: Product.ProductId,
  scope: "tenant",
  row: Row,
  key: ["id"],
  unique: ["sku"],
  references: References,
  create,
  match: Effect.fnUntraced(function* ({ sku, barcodes = [] }) {
    const service = yield* Products.Products;
    const ask = (query: Products.FindQuery) =>
      Effect.map(service.find(query), ({ items }) => Array.map(items, ({ id }) => id));
    const bySku = sku === undefined ? [] : yield* ask({ skus: [sku] });
    const byBarcode = Array.isReadonlyArrayEmpty(barcodes)
      ? []
      : yield* ask({ barcodes: Array.map(barcodes, ({ value }) => value) });

    return Array.union(bySku, byBarcode);
  }),
  ownCommits: "updates",
  update: change,
});

const VariantRow = Schema.Struct({
  id: Schema.NonEmptyString,
  product: Schema.NonEmptyString,
  options: Schema.optionalKey(Importer.several(Attribute.ValueCode)),
  isRetired: Schema.optionalKey(Importer.YesOrNo),
  ...variantCells,
}).check(
  Schema.makeFilter(weightIssues, {
    identifier: "VariantCells",
    title: "Variant",
    description: "What there is to say of a variant, which fits together",
    expected: "columns that fit together",
  }),
);

type VariantRow = typeof VariantRow.Type;

/** The one way that a product comes with these options, in any order. */
const variantOf = (product: Product.Product, options: ReadonlyArray<Attribute.ValueCode>) => {
  const wanted = HashSet.fromIterable(options);
  const found = Array.filter(
    product.variants,
    (variant) =>
      variant.options.length === options.length &&
      Array.every(variant.options, ({ value }) => HashSet.has(wanted, value)),
  );
  return Array.isReadonlyArrayNonEmpty(found) && found.length === 1
    ? Effect.succeed(found[0])
    : Effect.fail(
        BizError.invalid(["options"], "It is not clear which of the product's variants has these"),
      );
};

const changeVariant = Effect.fnUntraced(function* (
  row: VariantRow,
  productId: Product.ProductId,
  before: Option.Option<Product.VariantId>,
  has: Has<VariantRow>,
) {
  const service = yield* Products.Products;
  const product = yield* service.get(productId);
  const { id } = yield* variantOf(product, row.options ?? []);
  // Whatever named it by its key would else go on naming the other.
  if (Option.exists(before, (known) => known !== id)) {
    return yield* BizError.invalid(["options"], "It was another variant before");
  }
  yield* service.updateVariant(productId, id, {
    ...variantChange(row, has),
    ...Struct.pick(row, ["isRetired"]),
  });

  return id;
});

/**
 * The ways that products come, for whatever names one: a price, a supplier's
 * terms, stock or an order. Each has an `id`, which may be its SKU, and the
 * `product` that it is one of, which {@link products} brought in.
 *
 * - `options` are the codes of its values, in any order: `L; RED`. Leave
 *   them out for a product that comes one way, whose `id` may be the same as
 *   its `product`, from one file for both.
 * - `sku`, `barcodes`, `weight` and `weightUnit` are as {@link products} has
 *   them.
 * - `isRetired` is `yes` for a combination that the product doesn't come in.
 *
 * It takes `product:read` and `product:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
 *
 * // Give it to `Importer.layer`, beside `ProductImporter.products`.
 * console.log(Effect.isEffect(ProductImporter.variants)); // true
 * ```
 */
export const variants: Effect.Effect<Importer.Importer, never, Products.Products> = Importer.make({
  name: VARIANTS,
  entity: "Variant",
  id: Product.VariantId,
  scope: "tenant",
  row: VariantRow,
  key: ["id"],
  unique: ["sku"],
  references: Schema.Struct({
    product: Importer.requiredReference(NAME, Product.ProductId),
  }),
  create: (row, { product }) =>
    changeVariant(row, product, Option.none(), (field) => row[field] !== undefined),
  update: (id, row, { product }, { has }) => changeVariant(row, product, Option.some(id), has),
});

/**
 * The unit that a row counts something in: the one that it names, or else the
 * one that the product is counted in, which takes `product:list`. A variant of
 * an archived product is refused at the field `variant`. It is for the
 * importers of whatever names a variant.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 * import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
 *
 * const variant = Product.VariantId.make("01890a5d-ac96-774b-bcce-b302099a8057");
 *
 * // It needs `Products`.
 * console.log(Effect.isEffect(ProductImporter.unitOf(variant))); // true
 * ```
 */
export const unitOf = Effect.fnUntraced(function* (
  variantId: Product.VariantId,
  unit?: Quantity.UnitCode,
  path: ReadonlyArray<string> = ["variant"],
) {
  if (unit !== undefined) return unit;
  const { items } = yield* Products.Products.use((service) =>
    service.find({ variantIds: [variantId] }),
  );
  return yield* Effect.fromOption(
    Option.map(Array.head(items), ({ baseUnit }) => baseUnit),
    () => BizError.invalid(path, "Its product is archived"),
  );
});

/**
 * What a line of a document is of, and how much of it: the variant that its
 * row names, in the row's unit or else the product's own, or what the row
 * describes, which needs a unit. It is for the `create` of an
 * `Importer.makeDocument`, and what it refuses is told at the line's row.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
 *
 * const row = { description: "Engraving", quantity: Decimal.make("2") };
 *
 * // It fails, as the row has no unit, and needs `Products`.
 * console.log(Effect.isEffect(ProductImporter.itemOf(0, row, Option.none()))); // true
 * ```
 */
export const itemOf = Effect.fnUntraced(function* (
  index: number,
  row: {
    readonly description?: string;
    readonly quantity: Quantity.Quantity["amount"];
    readonly unit?: Quantity.UnitCode;
  },
  variant: Option.Option<Product.VariantId>,
) {
  const at = (field: string) => ["lines", String(index), field];
  const quantityIn = (unit: Quantity.UnitCode) =>
    new Quantity.Quantity({ amount: row.quantity, unit });
  if (Option.isSome(variant)) {
    const unit = yield* unitOf(variant.value, row.unit, at("variant"));

    return { variantId: variant.value, quantity: quantityIn(unit) };
  }
  if (row.description === undefined) {
    return yield* BizError.invalid(at("variant"), "Say what it is, or describe it");
  }
  if (row.unit === undefined) {
    return yield* BizError.invalid(at("unit"), "Say what it is counted in");
  }

  return { description: row.description, quantity: quantityIn(row.unit) };
});
