/** What the explosion and the roll-up of costs both read of bills. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import type * as Product from "../../catalogue/Product.js";
import * as Unit from "../../catalogue/Unit.js";
import type * as Quantity from "../../Quantity.js";
import type * as BillOfMaterials from "../BillOfMaterials.js";
import type * as Explosion from "../Explosion.js";
import * as Rules from "./rules.js";

/** The bills that count, each by what it makes, and what the catalogue says of what they name. */
export interface Recipes {
  readonly bills: HashMap.HashMap<Product.VariantId, BillOfMaterials.BillOfMaterials>;
  readonly products: Rules.Products;
  readonly units: Unit.Units;
}

/** What a question about the bills is refused with. */
export type Refusal = BizError.NotFound | BizError.BusinessRuleViolation;

/** What is used for a component, and how much of it. */
export interface Picked extends BillOfMaterials.Alternate {
  readonly component: BillOfMaterials.Component;
}

const picked = (
  component: BillOfMaterials.Component,
  choices: Explosion.Choices,
): Option.Option<Picked> => {
  const choice = Array.findFirst(choices, ({ componentId }) => componentId === component.id);
  if (component.isOptional && Option.isNone(choice)) return Option.none();
  const { variantId = component.variantId } = Option.getOrElse(
    choice,
    (): Partial<Explosion.Choice> => ({}),
  );
  return Option.map(
    Array.findFirst(Rules.choicesOf(component), (each) => each.variantId === variantId),
    (each) => ({ ...each, component }),
  );
};

/** What a bill uses, by the choices that were made. */
export const pickedOf = (
  { components }: BillOfMaterials.BillOfMaterials,
  choices: Explosion.Choices,
): ReadonlyArray<Picked> =>
  Array.getSomes(Array.map(components, (component) => picked(component, choices)));

/** Refuses a choice that no bill leaves open. */
export const checkChoices = (
  { bills }: Recipes,
  choices: Explosion.Choices,
): Result.Result<void, BizError.BusinessRuleViolation> => {
  const components = Array.flatMap(
    Array.fromIterable(HashMap.values(bills)),
    (bill) => bill.components,
  );
  const unknown = Array.findFirst(
    choices,
    ({ componentId, variantId }) =>
      !Array.some(
        components,
        (component) =>
          component.id === componentId &&
          (variantId === undefined ||
            Array.some(Rules.choicesOf(component), (each) => each.variantId === variantId)),
      ),
  );
  return Option.match(unknown, {
    onNone: () => Result.void,
    onSome: ({ componentId }) =>
      Result.fail(
        Rules.violation("choice", "No bill that is used leaves that open", { componentId }),
      ),
  });
};

/** How much of a variant's own unit a quantity is, exactly, and its product. */
export const inOwnUnit = (
  { products, units }: Pick<Recipes, "products" | "units">,
  variantId: Product.VariantId,
  { amount, unit }: Quantity.Quantity,
): Result.Result<Unit.Ratio & { readonly product: Product.Product }, Refusal> =>
  Result.gen(function* () {
    const product = yield* Rules.productIn(products, variantId);
    const ratio = yield* Result.fromOption(Unit.ratio(units, unit, product.baseUnit, product), () =>
      Unit.undefinedConversion(unit, product.baseUnit),
    );

    return {
      product,
      numerator: BigDecimal.multiply(amount, ratio.numerator),
      denominator: ratio.denominator,
    };
  });

const hundred = BigDecimal.fromBigInt(100n);

/** A quantity with the scrap on top of it, exactly. */
export const withScrap = (
  { numerator, denominator }: Unit.Ratio,
  { scrap }: BillOfMaterials.Component,
): Unit.Ratio => ({
  numerator: BigDecimal.multiply(numerator, BigDecimal.sum(hundred, scrap.value)),
  denominator: BigDecimal.multiply(denominator, hundred),
});
