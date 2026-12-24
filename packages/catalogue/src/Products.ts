/**
 * The product service: the commands that change a product and its variants,
 * and the queries that find them.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./ProductEvent`)
 * in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Attribute from "./Attribute.js";
import * as AttributeRepository from "./AttributeRepository.js";
import * as Barcode from "./Barcode.js";
import * as Category from "./Category.js";
import * as CategoryRepository from "./CategoryRepository.js";
import * as Commands from "./internal/products.js";
import { reachable, treeIn, unitsIn } from "./internal/reads.js";
import {
  type Crud,
  crud,
  patched,
  toolkit,
  validated,
  type Verb,
  verbs,
} from "./internal/service.js";
import * as InventoryUsage from "./InventoryUsage.js";
import * as Product from "./Product.js";
import * as ProductEvent from "./ProductEvent.js";
import * as ProductRepository from "./ProductRepository.js";
import * as Unit from "./Unit.js";
import * as UnitRepository from "./UnitRepository.js";

/** The actions this service authorises, on `Product::"<id>"` or `Product::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"product", Verb> = Authorization.catalogue({
  resource: "product",
  entityType: Product.ENTITY,
  verbs,
});

/** What {@link Service.find} takes: a `ProductQuery`, and a whole branch of the category tree. */
export interface FindQuery extends ProductRepository.ProductQuery {
  /** Products in this category or any within it, in place of `categoryIds`. */
  readonly within?: Category.CategoryId;
}

/** What a command on a stored product fails with. */
export type ChangeError =
  | Parties.CommandError
  | BizError.AlreadyExists
  | BizError.BusinessRuleViolation;

/** The product service's shape. */
export interface Service extends Crud<Product.Product, Product.ProductId, FindQuery> {
  /**
   * Creates a draft product. With `axes` it has a variant for every
   * combination of their values; without, one variant with no options. A SKU
   * or barcode another product has is `AlreadyExists`.
   */
  readonly create: (
    input: Product.CreateInput,
  ) => Effect.Effect<
    Product.Product,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /**
   * Changes the fields given. The base unit and the tracking are fixed once
   * inventory has any of it (`catalogue.stock-exists`).
   */
  readonly update: (
    id: Product.ProductId,
    input: Product.UpdateInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /**
   * Sets what the variants differ in, and adds a variant for every
   * combination there is none of. Those it had keep their ids; one that is no
   * longer a combination is retired, not removed.
   */
  readonly generateVariants: (
    id: Product.ProductId,
    input: Product.GenerateInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /** Changes one variant. */
  readonly updateVariant: (
    id: Product.ProductId,
    variantId: Product.VariantId,
    input: Product.VariantInput,
    version?: number,
  ) => Effect.Effect<Product.Product, ChangeError, Parties.CallContext>;
  /** Makes a draft or a discontinued product active. */
  readonly activate: (
    id: Product.ProductId,
    version?: number,
  ) => Effect.Effect<Product.Product, Parties.CommandError, Parties.CallContext>;
  /** Discontinues an active product: what there is of it may go, and no more is to come. */
  readonly discontinue: (
    id: Product.ProductId,
    version?: number,
  ) => Effect.Effect<Product.Product, Parties.CommandError, Parties.CallContext>;
}

/**
 * The product service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Products extends Context.Service<Products, Service>()(
  "@effect-biz-catalogue/Products/Products",
) {}

const dependencies = Effect.all(
  {
    products: Effect.service(ProductRepository.ProductRepository),
    categories: Effect.service(CategoryRepository.CategoryRepository),
    attributes: Effect.service(AttributeRepository.AttributeRepository),
    units: Effect.service(UnitRepository.UnitRepository),
    inventory: Effect.service(InventoryUsage.InventoryUsage),
    registry: Effect.service(Extension.ExtensionRegistry),
    tools: toolkit,
  },
  { concurrency: 1 },
);

/** A query for the products with any of some codes. */
type Codes = Pick<ProductRepository.ProductQuery, "skus" | "barcodes">;

const given = Option.fromUndefinedOr;

const variantIdsOf = ({ variants }: Pick<Product.Product, "variants">) =>
  Arr.map(variants, ({ id }) => id);

/** Refuses the first text there is two of. */
const checkUnique = (path: string, keys: ReadonlyArray<string>) =>
  Arr.dedupe(keys).length === keys.length
    ? Effect.void
    : Effect.fail(BizError.invalid([path], "Two of the product's are the same"));

/** The variants, which the combinations of some axes never leave none of. */
const some = (variants: ReadonlyArray<Product.Variant>) =>
  Effect.fromOption(Option.liftPredicate(variants, Arr.isReadonlyArrayNonEmpty), () =>
    BizError.invalid(["axes"], "Make no variant"),
  );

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
}: Effect.Success<typeof dependencies>): Service => {
  const { authorize, transact, insert, change, generate, find, ...common } = crud(tools, {
    entity: Product.ENTITY,
    actions,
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
    const packUnits = Arr.map(packs, ({ unit }) => unit);
    yield* checkUnique("packs", [baseUnit, ...packUnits]);
    const used: ReadonlyArray<Quantity.UnitCode> = [
      ...packUnits,
      ...Option.toArray(product.salesUnit),
      ...Option.toArray(product.purchaseUnit),
      ...Arr.flatMap(product.variants, ({ barcodes }) =>
        Arr.flatMap(barcodes, ({ unit }) => Arr.fromNullishOr(unit)),
      ),
    ];
    yield* Effect.forEach(
      Arr.dedupe(used),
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
    const skus = Arr.getSomes(Arr.map(variants, ({ sku }) => sku));
    const barcodes = Arr.flatMap(variants, (variant) =>
      Arr.map(variant.barcodes, ({ value }) => value),
    );
    yield* checkUnique("sku", Arr.map(skus, Product.skuKey));
    yield* checkUnique("barcodes", Arr.map(barcodes, Barcode.keyOf));
    const taken = (keys: ReadonlyArray<string>, queryOf: (keys: ReadonlyArray<string>) => Codes) =>
      Arr.match(keys, {
        onEmpty: () => Effect.void,
        onNonEmpty: () =>
          Effect.gen(function* () {
            const { items } = yield* products.find(
              { ...queryOf(keys), archived: "include" },
              { limit: 2 },
            );
            const key = Arr.findFirst(keys, (each) =>
              Arr.some(
                items,
                (other) => other.id !== id && ProductRepository.matches(other, queryOf([each])),
              ),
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
    const choices = Arr.flatMap(Option.toArray(product.kit), ({ components }) =>
      Arr.flatMap(components, (component) => component.choices),
    );
    const found = yield* reachable(
      products,
      Arr.map(choices, ({ variantId }) => variantId),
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
      ? yield* Commands.violation("kit-cycle", "A kit cannot be a component of itself")
      : product;
  });

  /** Refuses axes of attributes there are none of, or values an attribute has not. */
  const checkAxes = Effect.fnUntraced(function* (axes: ReadonlyArray<Product.Axis>) {
    yield* checkUnique(
      "axes",
      Arr.map(axes, ({ attributeId }) => attributeId),
    );
    yield* Effect.forEach(
      axes,
      ({ attributeId, values }) =>
        Effect.flatMap(attributes.get(attributeId), (attribute) =>
          Arr.every(values, (value) => Option.isSome(Attribute.valueOf(attribute, value)))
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
    const count = Arr.reduce(axes, 1, (product, { values }) => product * values.length);
    if (count + held.length > Product.maxVariants) {
      return yield* Commands.violation(
        "too-many-variants",
        `A product has at most ${Product.maxVariants} variants`,
      );
    }
    const wanted = Commands.combinations(axes);
    const isWanted = ({ options }: Product.Variant) =>
      Arr.some(wanted, (each) => Commands.hasOptions(each, options));
    const added = yield* Effect.forEach(
      Arr.filter(
        wanted,
        (options) => !Arr.some(held, (variant) => Commands.hasOptions(options, variant.options)),
      ),
      (options) =>
        Effect.map(
          generate(Product.VariantId),
          (id) =>
            new Product.Variant({
              ...details,
              id,
              sku: Option.map(given(skuPrefix), (prefix) =>
                [prefix, ...Arr.map(options, ({ value }) => value)].join("-"),
              ),
              options,
              barcodes: [],
              isRetired: false,
            }),
        ),
      { concurrency: 1 },
    );
    return [
      ...Arr.map(
        held,
        (variant) => new Product.Variant(patched(variant, { isRetired: !isWanted(variant) })),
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
    Effect.andThen(
      authorize("update", id),
      change(
        id,
        version,
        (product) =>
          Arr.contains(from, product.status)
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
      ),
    );

  return {
    ...common,
    find: Effect.fn("Products.find")(function* ({ within, ...query }, request) {
      yield* registry.checkConditions(Product.ENTITY, query.extensions);
      if (within === undefined) return yield* find(query, request);
      const tree = yield* treeIn(categories);
      const categoryIds = Arr.filter(Arr.fromIterable(HashMap.keys(tree)), (id) =>
        Arr.contains(Category.pathOf(tree, id), within),
      );
      return yield* find({ ...query, categoryIds }, request);
    }),
    create: Effect.fn("Products.create")(function* (raw) {
      const input = yield* validated(Product.CreateInput, raw);
      yield* authorize("create", "*");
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
          return yield* insert(
            yield* checked(
              new Product.Product({
                id,
                name: input.name,
                description: given(input.description),
                translations: input.translations ?? {},
                kind: input.kind,
                status: "draft",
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
        }),
      );
    }),
    update: Effect.fn("Products.update")(function* (id, raw, version) {
      const { kit, extensions, removeExtensions, ...input } = yield* validated(
        Product.UpdateInput,
        raw,
      );
      yield* authorize("update", id);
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
            return yield* Commands.violation(
              "stock-exists",
              "The base unit and the tracking are fixed once there is stock",
            );
          }
          return next;
        }),
      );
    }),
    generateVariants: Effect.fn("Products.generateVariants")(function* (id, raw, version) {
      const input = yield* validated(Product.GenerateInput, raw);
      yield* authorize("update", id);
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
    updateVariant: Effect.fn("Products.updateVariant")(function* (id, variantId, raw, version) {
      const input = yield* validated(Product.VariantInput, raw);
      yield* authorize("update", id);
      return yield* change(id, given(version), (product) =>
        Option.isNone(Product.variantOf(product, variantId))
          ? Effect.fail(new BizError.NotFound({ entity: "Variant", id: variantId }))
          : checked(
              new Product.Product(
                patched(product, {
                  variants: Arr.map(product.variants, (variant) =>
                    variant.id === variantId
                      ? new Product.Variant(patched(variant, input))
                      : variant,
                  ),
                }),
              ),
            ),
      );
    }),
    activate: Effect.fn("Products.activate")(function* (id, version) {
      return yield* move(id, given(version), "activate", ["draft", "discontinued"], "active");
    }),
    discontinue: Effect.fn("Products.discontinue")(function* (id, version) {
      return yield* move(id, given(version), "discontinue", ["active"], "discontinued");
    }),
  };
};

/**
 * The {@link Products} service. It asks inventory whether there is stock:
 * `InventoryUsage.layerNone` for a host that keeps none.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as AttributeRepository from "@thomasfosterau/effect-biz-catalogue/AttributeRepository";
 * import * as Attributes from "@thomasfosterau/effect-biz-catalogue/Attributes";
 * import * as CategoryRepository from "@thomasfosterau/effect-biz-catalogue/CategoryRepository";
 * import * as InventoryUsage from "@thomasfosterau/effect-biz-catalogue/InventoryUsage";
 * import * as ProductRepository from "@thomasfosterau/effect-biz-catalogue/ProductRepository";
 * import * as Products from "@thomasfosterau/effect-biz-catalogue/Products";
 * import * as UnitRepository from "@thomasfosterau/effect-biz-catalogue/UnitRepository";
 *
 * const program = Effect.gen(function* () {
 *   const attributes = yield* Attributes.Attributes;
 *   const products = yield* Products.Products;
 *   const size = yield* attributes.create({
 *     name: "Size",
 *     values: [{ code: "S", name: "Small" }, { code: "L", name: "Large" }],
 *   });
 *   const { variants } = yield* products.create({
 *     name: "T-shirt",
 *     kind: "stocked",
 *     baseUnit: Quantity.UnitCode.make("EA"),
 *     axes: [{ attributeId: size.id, values: ["S", "L"] }],
 *     skuPrefix: "TEE",
 *   });
 *   return variants.map(({ sku }) => Option.getOrElse(sku, () => ""));
 * });
 *
 * const layer = Layer.merge(Products.layer, Attributes.layer).pipe(
 *   Layer.provide([
 *     ProductRepository.layerMemory,
 *     CategoryRepository.layerMemory,
 *     AttributeRepository.layerMemory,
 *     UnitRepository.layerMemory,
 *     InventoryUsage.layerNone,
 *     Extension.layerEmpty,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // ["TEE-S", "TEE-L"]
 * ```
 */
export const layer: Layer.Layer<
  Products,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Products, Effect.map(dependencies, serviceOf));
