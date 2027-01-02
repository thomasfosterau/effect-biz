/** What a kit is picked as, worked out from products read already. */
import * as Quantity from "../../Quantity.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { BusinessRuleViolation } from "../../BizError.js";
import type * as Kit from "../Kit.js";
import type * as Product from "../Product.js";
import * as Unit from "../Unit.js";
import { violation } from "./violation.js";

/** Products by the ids of their variants. */
export type ByVariant = HashMap.HashMap<Product.VariantId, Product.Product>;

/** The product a variant is of, or a violation. */
export const productIn = (found: ByVariant, variantId: Product.VariantId) =>
  Result.fromOption(HashMap.get(found, variantId), () =>
    violation("unknown-variant", "There is no such variant", { variantId }),
  );

/** One component of a kit as it was chosen, and how much of it one kit has. */
export interface Part {
  readonly componentId: Product.ComponentId;
  readonly choice: Product.Choice;
}

/** What a buyer's selections make of a kit's components, a level deep. */
export const partsOf = (
  { components }: Pick<Product.Kit, "components">,
  selections: ReadonlyArray<Kit.Selection>,
): Result.Result<ReadonlyArray<Part>, BusinessRuleViolation> =>
  Result.map(
    Result.all(
      Array.map(components, ({ id, choices, isOptional }) => {
        const selection = Array.findFirst(selections, ({ componentId }) => componentId === id);
        if (isOptional && Option.isNone(selection)) return Result.succeed([]);
        const wanted = Option.flatMap(selection, ({ variantId }) =>
          Option.fromUndefinedOr(variantId),
        );
        return Option.match(wanted, {
          onNone: () =>
            choices.length === 1
              ? Result.succeed([{ componentId: id, choice: choices[0] }])
              : Result.fail(
                  violation("choice-required", "A component of the kit is still to be chosen", {
                    componentId: id,
                  }),
                ),
          onSome: (variantId) =>
            Option.match(
              Array.findFirst(choices, (choice) => choice.variantId === variantId),
              {
                onNone: () =>
                  Result.fail(
                    violation("not-a-choice", "That is not one of the component's choices", {
                      componentId: id,
                      variantId,
                    }),
                  ),
                onSome: (choice) => Result.succeed([{ componentId: id, choice }]),
              },
            ),
        });
      }),
    ),
    Array.flatten,
  );

/** So many times a quantity. */
export const scaled = ({ amount, unit }: Quantity.Quantity, by: BigDecimal.BigDecimal) =>
  new Quantity.Quantity({ amount: BigDecimal.multiply(amount, by), unit });

/** What to pick for so much of a variant, in its product's base unit: itself, unless it is a kit. */
export const explode = (
  found: ByVariant,
  units: Unit.Units,
  variantId: Product.VariantId,
  quantity: Quantity.Quantity,
  selections: ReadonlyArray<Kit.Selection>,
  path: ReadonlyArray<Product.ProductId> = [],
): Result.Result<ReadonlyArray<Kit.Line>, BusinessRuleViolation> =>
  Result.gen(function* () {
    const product = yield* productIn(found, variantId);
    if (Array.contains(path, product.id)) {
      return yield* Result.fail(violation("kit-cycle", "A kit is a component of itself"));
    }
    const based = yield* Unit.convert(units, quantity, product.baseUnit, { packaging: product });
    if (Option.isNone(product.kit)) {
      return [{ variantId, productId: product.id, quantity: based }];
    }
    const parts = yield* partsOf(product.kit.value, selections);
    const lines = yield* Result.all(
      Array.map(parts, ({ choice }) =>
        explode(found, units, choice.variantId, scaled(choice.quantity, based.amount), selections, [
          ...path,
          product.id,
        ]),
      ),
    );

    return Array.flatten(lines);
  });
