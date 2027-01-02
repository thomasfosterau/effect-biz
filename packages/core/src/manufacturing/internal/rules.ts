/** What the commands on a bill of materials decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import * as Unit from "../../catalogue/Unit.js";
import { fieldsOf } from "../../internal/copying.js";
import * as BillOfMaterials from "../BillOfMaterials.js";
import * as BillOfMaterialsEvent from "../BillOfMaterialsEvent.js";
import { decisions } from "./revisions.js";
import { violation } from "./violation.js";

export { violation };

/** What of a bill the rules look at. */
type Recipe = Pick<
  BillOfMaterials.BillOfMaterials,
  "variantId" | "quantity" | "components" | "byProducts"
>;

/** A component's own variant and then its alternates, each with how much of it does. */
export const choicesOf = ({
  variantId,
  quantity,
  alternates,
}: Pick<
  BillOfMaterials.Component,
  "variantId" | "quantity" | "alternates"
>): ReadonlyArray<BillOfMaterials.Alternate> => [{ variantId, quantity }, ...alternates];

/** Every variant that a bill may use, each once. */
export const usedBy = ({
  components,
}: Pick<BillOfMaterials.BillOfMaterials, "components">): ReadonlyArray<Product.VariantId> =>
  Array.dedupe(Array.map(Array.flatMap(components, choicesOf), ({ variantId }) => variantId));

/** Every variant that a bill names, for its products to be read. */
export const variantsOf = (recipe: Recipe): ReadonlyArray<Product.VariantId> =>
  Array.dedupe([
    recipe.variantId,
    ...usedBy(recipe),
    ...Array.map(recipe.byProducts, ({ variantId }) => variantId),
  ]);

/** A bill would make something part of itself. */
export const cycle = (variantId: Product.VariantId) =>
  violation("cycle", "It would be part of itself", { variantId });

const hundred = BigDecimal.fromBigInt(100n);

/** The products of some variants, by variant. */
export type Products = HashMap.HashMap<Product.VariantId, Product.Product>;

/** The product that a variant is of, or `NotFound`. */
export const productIn = (
  products: Products,
  variantId: Product.VariantId,
): Result.Result<Product.Product, BizError.NotFound> =>
  Result.fromOption(
    HashMap.get(products, variantId),
    () => new BizError.NotFound({ entity: "Variant", id: variantId }),
  );

type Refusal = BizError.NotFound | BizError.BusinessRuleViolation;

/** The product of a variant, which must convert the unit that it is counted in. */
const countedIn = (
  products: Products,
  units: Unit.Units,
  { variantId, quantity: { unit } }: BillOfMaterials.Alternate,
): Result.Result<Product.Product, Refusal> =>
  Result.gen(function* () {
    const product = yield* productIn(products, variantId);
    yield* Unit.definitionOf(units, unit);
    const ratio = Unit.ratio(units, unit, product.baseUnit, product);

    return Option.isSome(ratio)
      ? product
      : yield* Result.fail(Unit.undefinedConversion(unit, product.baseUnit));
  });

/** The product of what is to be made, which must be something that the business makes. */
export const checkMade = (
  products: Products,
  units: Unit.Units,
  made: BillOfMaterials.Alternate,
): Result.Result<Product.Product, Refusal> =>
  Result.flatMap(countedIn(products, units, made), (product) =>
    product.isManufacturable && product.kind !== "kit" && product.kind !== "service"
      ? Result.succeed(product)
      : Result.fail(
          violation("not-manufacturable", "The business does not make it", {
            variantId: made.variantId,
          }),
        ),
  );

/**
 * Whether the catalogue can make of a bill what it says, given the products of
 * its variants and the tenant's units.
 */
export const check = (
  recipe: Recipe,
  products: Products,
  units: Unit.Units,
): Result.Result<Product.Product, Refusal> => {
  const checkPart = (part: BillOfMaterials.Alternate): Result.Result<void, Refusal> =>
    Result.flatMap(countedIn(products, units, part), ({ kind }) =>
      kind === "kit"
        ? Result.fail(
            violation("kit", "A kit is never in stock itself: name what is in it", {
              variantId: part.variantId,
            }),
          )
        : Result.void,
    );

  return Result.gen(function* () {
    const { variantId, components, byProducts } = recipe;
    const made = yield* checkMade(products, units, recipe);
    yield* Result.all(
      Array.map([...Array.flatMap(components, choicesOf), ...byProducts], checkPart),
    );
    if (Array.contains(usedBy(recipe), variantId)) return yield* Result.fail(cycle(variantId));
    const shares = BigDecimal.sumAll(Array.map(byProducts, ({ costShare }) => costShare.value));
    if (BigDecimal.isGreaterThan(shares, hundred)) {
      return yield* Result.fail(
        violation("cost-shares", "The by-products bear more than all of the cost", {
          percentage: BigDecimal.format(shares),
        }),
      );
    }

    return made;
  });
};

/** Whether a bill is in effect on a day or on one after it; for no day, whether it is for good. */
export const isStillUsed = (
  { status, validUntil }: BillOfMaterials.BillOfMaterials,
  from: Option.Option<CalendarDate.CalendarDate>,
): boolean =>
  status === "active" &&
  Option.getOrElse(
    Option.map(validUntil, (until) => Option.exists(from, (day) => day <= until)),
    () => true,
  );

/** What the commands on a bill decide. */
export const decide = /* @__PURE__ */ decisions<
  BillOfMaterials.BillOfMaterials,
  BillOfMaterialsEvent.Payload
>({
  make: (bill, changes) => new BillOfMaterials.BillOfMaterials({ ...fieldsOf(bill), ...changes }),
  events: BillOfMaterialsEvent,
  payloadOf: BillOfMaterialsEvent.payloadOf,
  checkComplete: ({ components }) =>
    Array.isReadonlyArrayNonEmpty(components)
      ? Result.void
      : Result.fail(violation("no-components", "Nothing says what it is made from")),
});
