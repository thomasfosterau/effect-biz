/** What `Products` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Attribute from "@thomasfosterau/effect-biz/catalogue/Attribute";
import * as Barcode from "@thomasfosterau/effect-biz/catalogue/Barcode";
import * as Category from "@thomasfosterau/effect-biz/catalogue/Category";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import { Variants, violation } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { reachable, treeIn, unitsIn } from "./reads.js";
import { matches } from "./lookups.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    products: CatalogueStores.from("products"),
    categories: CatalogueStores.from("categories"),
    attributes: CatalogueStores.from("attributes"),
    units: CatalogueStores.from("units"),
    inventory: Effect.service(InventoryUsage.InventoryUsage),
    registry: Effect.service(Extension.ExtensionRegistry),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

/** A query for the products with any of some codes. */
type Codes = Pick<Product.ProductQuery, "skus" | "barcodes">;

const given = Option.fromUndefinedOr;

const variantIdsOf = ({ variants }: Pick<Product.Product, "variants">) =>
  Array.map(variants, ({ id }) => id);

/** Refuses the first text there is two of. */
const checkUnique = (path: string, keys: ReadonlyArray<string>) =>
  Array.dedupe(keys).length === keys.length
    ? Effect.void
    : Effect.fail(BizError.invalid([path], "Two of the product's are the same"));

/** The variants, which the combinations of some axes never leave none of. */
const some = (variants: ReadonlyArray<Product.Variant>) =>
  Effect.fromOption(Option.liftPredicate(variants, Array.isReadonlyArrayNonEmpty), () =>
    BizError.invalid(["axes"], "Make no variant"),
  );

const tooMany = () =>
  violation("too-many-variants", `A product has at most ${Product.maxVariants} variants`);

/** Whether a change is to what stock is recorded by. */
const restates = (current: Product.Product, next: Product.Product) =>
  current.baseUnit !== next.baseUnit ||
  current.tracking.mode !== next.tracking.mode ||
  current.tracking.hasExpiry !== next.tracking.hasExpiry;

const serviceOf = ({
  products,
  categories,
  attributes,
  units,
  inventory,
  registry,
  tools,
}: Effect.Success<typeof dependencies>): Products.Implementation => {
  const { transact, record, insert, change, generate, find, ...common } = lifecycle(tools, {
    entity: Product.ENTITY,
    repository: products,
    events: ProductEvent,
    payload: (product: Product.Product) => ({
      productId: product.id,
      variantIds: variantIdsOf(product),
    }),
  });

  /** Refuses units the tenant has not, or that say nothing of the product's base unit. */
  const checkUnits = Effect.fnUntraced(function* (product: Product.Product) {
    const known = yield* unitsIn(units);
    const { baseUnit, packs } = product;
    yield* Effect.fromResult(Unit.definitionOf(known, baseUnit));
    const packUnits = Array.map(packs, ({ unit }) => unit);
    yield* checkUnique("packs", [baseUnit, ...packUnits]);
    const used: ReadonlyArray<Quantity.UnitCode> = [
      ...packUnits,
      ...Option.toArray(product.salesUnit),
      ...Option.toArray(product.purchaseUnit),
      ...Array.flatMap(product.variants, ({ barcodes }) =>
        Array.flatMap(barcodes, ({ unit }) => Array.fromNullishOr(unit)),
      ),
    ];
    yield* Effect.forEach(
      Array.dedupe(used),
      (unit) =>
        Effect.andThen(
          Effect.fromResult(Unit.definitionOf(known, unit)),
          Effect.fromOption(Unit.ratio(known, unit, baseUnit, product), () =>
            Unit.undefinedConversion(unit, baseUnit),
          ),
        ),
      { concurrency: 1, discard: true },
    );
  });

  /** Refuses a SKU or a barcode that another product, or two variants, have. */
  const checkCodes = Effect.fnUntraced(function* ({ id, variants }: Product.Product) {
    const skus = Array.getSomes(Array.map(variants, ({ sku }) => sku));
    const barcodes = Array.flatMap(variants, (variant) =>
      Array.map(variant.barcodes, ({ value }) => value),
    );
    yield* checkUnique("sku", Array.map(skus, Product.skuKey));
    yield* checkUnique("barcodes", Array.map(barcodes, Barcode.keyOf));
    const taken = (keys: ReadonlyArray<string>, queryOf: (keys: ReadonlyArray<string>) => Codes) =>
      Array.match(keys, {
        onEmpty: () => Effect.void,
        onNonEmpty: () =>
          Effect.gen(function* () {
            const { items } = yield* products.find(
              { ...queryOf(keys), archived: "include" },
              { limit: 2 },
            );
            const key = Array.findFirst(keys, (each) =>
              Array.some(items, (other) => other.id !== id && matches(other, queryOf([each]))),
            );
            yield* Effect.forEach(
              Option.toArray(key),
              (each) =>
                Effect.fail(new BizError.AlreadyExists({ entity: Product.ENTITY, key: each })),
              { concurrency: 1, discard: true },
            );
          }),
      });
    yield* taken(skus, (each) => ({ skus: each }));
    yield* taken(barcodes, (each) => ({ barcodes: each }));
  });

  /** Refuses a kit of what is not there, of what cannot be counted so, or of itself. */
  const checkKit = Effect.fnUntraced(function* (product: Product.Product) {
    if ((product.kind === "kit") !== Option.isSome(product.kit)) {
      return yield* BizError.invalid(["kit"], "A kit has components, and nothing else does");
    }
    const choices = Array.flatMap(Option.toArray(product.kit), ({ components }) =>
      Array.flatMap(components, (component) => component.choices),
    );
    const found = yield* reachable(
      products,
      Array.map(choices, ({ variantId }) => variantId),
    );
    const known = yield* unitsIn(units);
    yield* Effect.forEach(
      choices,
      ({ variantId, quantity }) =>
        Effect.gen(function* () {
          const part = yield* Effect.fromOption(
            HashMap.get(found, variantId),
            () => new BizError.NotFound({ entity: "Variant", id: variantId }),
          );
          yield* Effect.fromOption(Unit.ratio(known, quantity.unit, part.baseUnit, part), () =>
            Unit.undefinedConversion(quantity.unit, part.baseUnit),
          );
        }),
      { concurrency: 1, discard: true },
    );

    return HashMap.some(found, ({ id }) => id === product.id)
      ? yield* violation("kit-cycle", "A kit cannot be a component of itself")
      : product;
  });

  /** Refuses axes of attributes there are none of, or values an attribute has not. */
  const checkAxes = Effect.fnUntraced(function* (axes: ReadonlyArray<Product.Axis>) {
    yield* checkUnique(
      "axes",
      Array.map(axes, ({ attributeId }) => attributeId),
    );
    yield* Effect.forEach(
      axes,
      ({ attributeId, values }) =>
        Effect.flatMap(attributes.get(attributeId), (attribute) =>
          Array.every(values, (value) => Option.isSome(Attribute.valueOf(attribute, value)))
            ? Effect.void
            : Effect.fail(BizError.invalid(["axes"], `${attribute.name} has no such value`)),
        ),
      { concurrency: 1, discard: true },
    );
  });

  /** Refuses a product that breaks a rule, or names what is not there; the caller opens the transaction. */
  const checked = Effect.fnUntraced(function* (product: Product.Product) {
    if (product.kind !== "stocked" && product.tracking.mode !== "none") {
      return yield* BizError.invalid(["tracking"], "Only stock has lots or serial numbers");
    }
    yield* checkUnits(product);
    yield* Effect.forEach(Option.toArray(product.categoryId), categories.get, {
      concurrency: 1,
      discard: true,
    });
    yield* checkKit(product);
    yield* checkCodes(product);

    return product;
  });

  /** A kit as it is stored, each component with an id of its own. */
  const settleKit = ({ components, pricing }: Product.KitInput) =>
    Effect.map(
      Effect.forEach(
        components,
        ({ id, choices, isOptional }) =>
          Effect.map(
            id === undefined ? generate(Product.ComponentId) : Effect.succeed(id),
            (componentId) => ({ id: componentId, choices, isOptional: isOptional ?? false }),
          ),
        { concurrency: 1 },
      ),
      (settled): Product.Kit => ({ components: settled, pricing }),
    );

  /** The variants the axes make: those there are already, and new ones for the rest. */
  const combine = Effect.fnUntraced(function* (
    { axes, skuPrefix }: Product.GenerateInput,
    held: ReadonlyArray<Product.Variant>,
    details: Pick<Product.Variant, "weight" | "dimensions">,
  ) {
    yield* checkAxes(axes);
    const count = Array.reduce(axes, 1, (product, { values }) => product * values.length);
    if (count + held.length > Product.maxVariants) {
      return yield* tooMany();
    }
    const wanted = Variants.combinations(axes);
    const isWanted = ({ options }: Product.Variant) =>
      Array.some(wanted, (each) => Variants.hasOptions(each, options));
    const added = yield* Effect.forEach(
      Array.filter(
        wanted,
        (options) => !Array.some(held, (variant) => Variants.hasOptions(options, variant.options)),
      ),
      (options) =>
        Effect.map(
          generate(Product.VariantId),
          (id) =>
            new Product.Variant({
              ...details,
              id,
              sku: Option.map(given(skuPrefix), (prefix) =>
                [prefix, ...Array.map(options, ({ value }) => value)].join("-"),
              ),
              options,
              barcodes: [],
              isRetired: false,
            }),
        ),
      { concurrency: 1 },
    );

    return [
      ...Array.map(held, (variant) =>
        Option.isSome(variant.configuration)
          ? variant
          : new Product.Variant(patched(variant, { isRetired: !isWanted(variant) })),
      ),
      ...added,
    ];
  });

  const move = (
    id: Product.ProductId,
    version: Option.Option<number>,
    command: "activate" | "discontinue",
    from: ReadonlyArray<Product.Status>,
    to: Product.Status,
  ) =>
    change(
      id,
      version,
      (product) =>
        Array.contains(from, product.status)
          ? Effect.succeed(new Product.Product(patched(product, { status: to })))
          : Effect.fail(
              new BizError.InvalidTransition({
                entity: Product.ENTITY,
                id,
                from: product.status,
                command,
              }),
            ),
      command === "activate" ? ProductEvent.Activated : ProductEvent.Discontinued,
    );

  return {
    ...common,
    find: Effect.fnUntraced(function* ({ within, ...query }, request) {
      yield* registry.checkConditions(Product.ENTITY, query.extensions);
      if (within === undefined) return yield* find(query, request);
      const tree = yield* treeIn(categories);
      const categoryIds = Array.filter(Array.fromIterable(HashMap.keys(tree)), (id) =>
        Array.contains(Category.pathOf(tree, id), within),
      );
      return yield* find({ ...query, categoryIds }, request);
    }),
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(Product.ProductId);
      const extensions = yield* registry.validate(Product.ENTITY, input.extensions ?? {});
      const { axes, skuPrefix, sku, barcodes } = input;
      if (axes === undefined ? skuPrefix !== undefined : (sku ?? barcodes) !== undefined) {
        return yield* BizError.invalid(
          ["axes"],
          "A product with axes takes a skuPrefix, and one without a sku and barcodes",
        );
      }
      const details = { weight: given(input.weight), dimensions: given(input.dimensions) };
      return yield* transact(
        Effect.gen(function* () {
          const variants =
            axes === undefined
              ? [
                  new Product.Variant({
                    ...details,
                    id: yield* generate(Product.VariantId),
                    sku: given(sku),
                    options: [],
                    barcodes: barcodes ?? [],
                    isRetired: false,
                  }),
                ]
              : yield* combine(
                  { axes, ...(skuPrefix !== undefined && { skuPrefix }) },
                  [],
                  details,
                );
          const product = yield* insert(
            yield* checked(
              new Product.Product({
                id,
                name: input.name,
                description: given(input.description),
                translations: input.translations ?? {},
                kind: input.kind,
                status: input.isActive === true ? "active" : "draft",
                isSellable: input.isSellable ?? true,
                isPurchasable: input.isPurchasable ?? input.kind !== "kit",
                isManufacturable: input.isManufacturable ?? false,
                categoryId: given(input.categoryId),
                baseUnit: input.baseUnit,
                packs: input.packs ?? [],
                salesUnit: given(input.salesUnit),
                purchaseUnit: given(input.purchaseUnit),
                tracking: input.tracking ?? { mode: "none", hasExpiry: false },
                taxCategory: given(input.taxCategory),
                accountCategory: given(input.accountCategory),
                axes: axes ?? [],
                variants: yield* some(variants),
                kit:
                  input.kit === undefined
                    ? Option.none()
                    : Option.some(yield* settleKit(input.kit)),
                extensions,
                audit: yield* Audit.created,
              }),
            ),
          );
          if (product.status === "active") yield* record(ProductEvent.Activated, product);

          return product;
        }),
      );
    }),
    update: Effect.fnUntraced(function* (
      id,
      { kit, extensions, removeExtensions, ...input },
      version,
    ) {
      const added = yield* registry.validate(Product.ENTITY, extensions ?? {});
      const settled = kit === undefined ? {} : { kit: Option.some(yield* settleKit(kit)) };
      return yield* change(id, given(version), (product) =>
        Effect.gen(function* () {
          const next = yield* checked(
            new Product.Product(
              patched(product, {
                ...input,
                ...settled,
                extensions: {
                  ...Struct.omit(product.extensions, removeExtensions ?? []),
                  ...added,
                },
              }),
            ),
          );
          if (restates(product, next) && (yield* inventory.hasStock(variantIdsOf(product)))) {
            return yield* violation(
              "stock-exists",
              "The base unit and the tracking are fixed once there is stock",
            );
          }

          return next;
        }),
      );
    }),
    generateVariants: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, given(version), (product) =>
        Effect.gen(function* () {
          const variants = yield* combine(input, product.variants, {
            weight: Option.none(),
            dimensions: Option.none(),
          });
          return yield* checked(
            new Product.Product(
              patched(product, { axes: input.axes, variants: yield* some(variants) }),
            ),
          );
        }),
      );
    }),
    addConfigured: Effect.fnUntraced(function* (
      id,
      { configuration, sku, barcodes, weight, dimensions },
      version,
    ) {
      const variant = new Product.Variant({
        id: yield* generate(Product.VariantId),
        sku: given(sku),
        options: [],
        configuration: Option.some(configuration),
        barcodes: barcodes ?? [],
        weight: given(weight),
        dimensions: given(dimensions),
        isRetired: false,
      });
      return yield* change(id, given(version), (product) =>
        product.kind === "kit"
          ? Effect.fail(violation("configured-kit", "A kit is chosen, not configured"))
          : product.variants.length >= Product.maxVariants
            ? tooMany()
            : checked(
                new Product.Product(
                  patched(product, { variants: Array.append(product.variants, variant) }),
                ),
              ),
      );
    }),
    updateVariant: Effect.fnUntraced(function* (id, variantId, input, version) {
      return yield* change(id, given(version), (product) =>
        Option.isNone(Product.variantOf(product, variantId))
          ? Effect.fail(new BizError.NotFound({ entity: "Variant", id: variantId }))
          : checked(
              new Product.Product(
                patched(product, {
                  variants: Array.map(product.variants, (variant) =>
                    variant.id === variantId
                      ? new Product.Variant(patched(variant, input))
                      : variant,
                  ),
                }),
              ),
            ),
      );
    }),
    activate: Effect.fnUntraced(function* (id, version) {
      return yield* move(id, given(version), "activate", ["draft", "discontinued"], "active");
    }),
    discontinue: Effect.fnUntraced(function* (id, version) {
      return yield* move(id, given(version), "discontinue", ["active"], "discontinued");
    }),
  };
};

/** What `Products` calls. */
export const products = Effect.map(dependencies, serviceOf);
