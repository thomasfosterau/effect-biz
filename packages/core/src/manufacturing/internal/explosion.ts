/** What making something takes, and where something is used. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import * as Unit from "../../catalogue/Unit.js";
import * as Decimal from "../../Decimal.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import type * as BillOfMaterials from "../BillOfMaterials.js";
import * as Explosion from "../Explosion.js";
import * as Recipes from "./recipes.js";
import * as Rules from "./rules.js";

/** What was found so far. */
type Found = Pick<Explosion.Explosion, "lines" | "byProducts">;

/** What is to be made. */
interface Making {
  readonly bill: BillOfMaterials.BillOfMaterials;
  /** How much of it, in its own unit. */
  readonly need: Unit.Ratio;
  readonly path: ReadonlyArray<BillOfMaterials.ComponentId>;
  /** What it goes into. */
  readonly above: ReadonlyArray<Product.VariantId>;
}

/** How much of something takes so much for a batch. */
const shareOf = (need: Unit.Ratio, perBatch: Unit.Ratio, batch: Unit.Ratio): Unit.Ratio => ({
  numerator: BigDecimal.multiply(
    BigDecimal.multiply(need.numerator, perBatch.numerator),
    batch.denominator,
  ),
  denominator: BigDecimal.multiply(
    BigDecimal.multiply(need.denominator, perBatch.denominator),
    batch.numerator,
  ),
});

/** An amount of a product in its own unit, rounded to what the unit counts. */
export const counted = (
  units: Unit.Units,
  { baseUnit: unit }: Pick<Product.Product, "baseUnit">,
  { numerator, denominator }: Unit.Ratio,
  mode: "ceil" | "floor",
): Result.Result<Quantity.Quantity, Recipes.Refusal> =>
  Result.map(Unit.definitionOf(units, unit), ({ decimals }) => {
    const policy = new Rounding.RoundingPolicy({ mode, scale: decimals });
    // No unit is worth nothing, and no bill makes nothing.
    const amount = Option.getOrElse(
      Decimal.divide(numerator, denominator, policy),
      () => Decimal.zero,
    );
    return new Quantity.Quantity({ amount, unit });
  });

/** What it takes to make some of what one of the bills makes. */
export const explode = (
  recipes: Recipes.Recipes,
  bill: BillOfMaterials.BillOfMaterials,
  {
    quantity,
    choices = [],
    depth = "all",
  }: Pick<Explosion.ExplodeInput, "quantity" | "choices" | "depth">,
  on: CalendarDate.CalendarDate,
): Result.Result<Explosion.Explosion, Recipes.Refusal> => {
  /** One component of what is being made, and then what it takes itself. */
  const use = (
    found: Found,
    { variantId, quantity: each, component }: Recipes.Picked,
    { need, path, above }: Making,
    batch: Unit.Ratio,
  ): Result.Result<Found, Recipes.Refusal> =>
    Result.gen(function* () {
      if (Array.contains(above, variantId)) return yield* Result.fail(Rules.cycle(variantId));
      if (found.lines.length >= Explosion.maxExploded) {
        return yield* Result.fail(
          Rules.violation("too-many-lines", "It takes more lines than can be worked out at once"),
        );
      }
      const perBatch = yield* Recipes.inOwnUnit(recipes, variantId, each);
      const { product } = perBatch;
      const exact = shareOf(need, Recipes.withScrap(perBatch, component), batch);
      const taken = yield* counted(recipes.units, product, exact, "ceil");
      const beneath = HashMap.get(recipes.bills, variantId);
      const isPhantom = Option.exists(beneath, (made) => made.isPhantom);
      const line: Explosion.Line = {
        path: Array.append(path, component.id),
        variantId,
        productId: product.id,
        quantity: taken,
        billOfMaterialsId: Option.map(beneath, ({ id }) => id),
        isPhantom,
      };
      const so = { ...found, lines: Array.append(found.lines, line) };

      return yield* Option.match(
        Option.filter(beneath, () => isPhantom || depth === "all"),
        {
          onNone: () => Result.succeed(so),
          onSome: (made) =>
            make(so, {
              bill: made,
              // A phantom is never counted, so only what it takes is rounded.
              need: isPhantom ? exact : { numerator: taken.amount, denominator: Decimal.one },
              path: line.path,
              above,
            }),
        },
      );
    });

  const make = (found: Found, making: Making): Result.Result<Found, Recipes.Refusal> =>
    Result.gen(function* () {
      const { bill: recipe, need, path } = making;
      const batch = yield* Recipes.inOwnUnit(recipes, recipe.variantId, recipe.quantity);
      const inside = { ...making, above: Array.append(making.above, recipe.variantId) };
      const start: Result.Result<Found, Recipes.Refusal> = Result.succeed(found);
      const used = yield* Array.reduce(Recipes.pickedOf(recipe, choices), start, (before, pick) =>
        Result.flatMap(before, (so) => use(so, pick, inside, batch)),
      );
      const leftOver = yield* Result.all(
        Array.map(recipe.byProducts, ({ variantId, quantity: each }) =>
          Result.gen(function* () {
            const perBatch = yield* Recipes.inOwnUnit(recipes, variantId, each);
            const { product } = perBatch;
            const amount = shareOf(need, perBatch, batch);

            return {
              path,
              variantId,
              productId: product.id,
              quantity: yield* counted(recipes.units, product, amount, "floor"),
            };
          }),
        ),
      );

      return { ...used, byProducts: Array.appendAll(used.byProducts, leftOver) };
    });

  return Result.gen(function* () {
    yield* Recipes.checkChoices(recipes, choices);
    const wanted = yield* Recipes.inOwnUnit(recipes, bill.variantId, quantity);
    const made = yield* counted(recipes.units, wanted.product, wanted, "ceil");
    const found = yield* make(
      { lines: [], byProducts: [] },
      { bill, need: { numerator: made.amount, denominator: Decimal.one }, path: [], above: [] },
    );

    return {
      variantId: bill.variantId,
      billOfMaterialsId: bill.id,
      on,
      quantity: made,
      ...found,
    };
  });
};

/** Each use that a bill makes of some variants. */
export const usesIn =
  (used: ReadonlyArray<Product.VariantId>, level: number) =>
  ({ id, variantId, components }: BillOfMaterials.BillOfMaterials): ReadonlyArray<Explosion.Use> =>
    Array.flatMap(components, (component) =>
      Array.map(
        Array.filter(Rules.choicesOf(component), (each) => Array.contains(used, each.variantId)),
        (each) => ({
          level,
          usedVariantId: each.variantId,
          billOfMaterialsId: id,
          variantId,
          componentId: component.id,
          isAlternate: each.variantId !== component.variantId,
        }),
      ),
    );
