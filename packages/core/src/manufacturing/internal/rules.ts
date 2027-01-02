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
import type * as DomainEvent from "../../DomainEvent.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import type * as Quantity from "../../Quantity.js";
import * as BillOfMaterials from "../BillOfMaterials.js";
import * as BillOfMaterialsEvent from "../BillOfMaterialsEvent.js";

/** A rule of the module that a command would break. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `manufacturing.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });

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

/**
 * Whether the catalogue can make of a bill what it says, given the products of
 * its variants and the tenant's units.
 */
export const check = (
  recipe: Recipe,
  products: Products,
  units: Unit.Units,
): Result.Result<Product.Product, BizError.NotFound | BizError.BusinessRuleViolation> => {
  const productOf = (
    variantId: Product.VariantId,
    { unit }: Quantity.Quantity,
  ): Result.Result<Product.Product, BizError.NotFound | BizError.BusinessRuleViolation> =>
    Result.gen(function* () {
      const product = yield* productIn(products, variantId);
      yield* Unit.definitionOf(units, unit);
      const ratio = Unit.ratio(units, unit, product.baseUnit, product);

      return Option.isSome(ratio)
        ? product
        : yield* Result.fail(Unit.undefinedConversion(unit, product.baseUnit));
    });
  const checkPart = ({
    variantId,
    quantity,
  }: BillOfMaterials.Alternate): Result.Result<
    void,
    BizError.NotFound | BizError.BusinessRuleViolation
  > =>
    Result.flatMap(productOf(variantId, quantity), ({ kind }) =>
      kind === "kit"
        ? Result.fail(
            violation("kit", "A kit is never in stock itself: name what is in it", { variantId }),
          )
        : Result.void,
    );

  return Result.gen(function* () {
    const { variantId, quantity, components, byProducts } = recipe;
    const made = yield* productOf(variantId, quantity);
    if (!made.isManufacturable || made.kind === "kit" || made.kind === "service") {
      return yield* Result.fail(
        violation("not-manufacturable", "The business does not make it", { variantId }),
      );
    }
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

/** A bill after a change, with what happened. */
const decided = (
  bill: BillOfMaterials.BillOfMaterials,
  changes: Partial<BillOfMaterials.BillOfMaterials>,
  event: DomainEvent.DomainEvent<string, BillOfMaterialsEvent.Payload, unknown>,
): Decided<BillOfMaterials.BillOfMaterials> => {
  const next = new BillOfMaterials.BillOfMaterials({ ...fieldsOf(bill), ...changes });
  return { next, events: [happened(event, BillOfMaterialsEvent.payloadOf(next))] };
};

/** A new draft. */
export const drafted = (
  next: BillOfMaterials.BillOfMaterials,
): Decided<BillOfMaterials.BillOfMaterials> => decided(next, {}, BillOfMaterialsEvent.Created);

/** A new draft with all that is on another bill but its days. */
export const revised = (
  bill: BillOfMaterials.BillOfMaterials,
  fresh: Pick<BillOfMaterials.BillOfMaterials, "id" | "revision" | "audit">,
): Decided<BillOfMaterials.BillOfMaterials> =>
  decided(
    bill,
    { ...fresh, status: "draft", validFrom: Option.none(), validUntil: Option.none() },
    BillOfMaterialsEvent.Created,
  );

/** A draft after a change. */
export const updated = (
  bill: BillOfMaterials.BillOfMaterials,
  changes: Partial<BillOfMaterials.BillOfMaterials>,
): Decided<BillOfMaterials.BillOfMaterials> => decided(bill, changes, BillOfMaterialsEvent.Updated);

/** A bill that is in effect from a day until another, if there is one. */
export const activated = (
  bill: BillOfMaterials.BillOfMaterials,
  from: CalendarDate.CalendarDate,
  until: Option.Option<CalendarDate.CalendarDate>,
): Result.Result<Decided<BillOfMaterials.BillOfMaterials>, BizError.BusinessRuleViolation> => {
  if (!Array.isReadonlyArrayNonEmpty(bill.components)) {
    return Result.fail(violation("no-components", "Nothing says what it is made from"));
  }
  return Option.exists(until, (last) => last < from)
    ? Result.fail(violation("days", "Its last day is before its first", { from }))
    : Result.succeed(
        decided(
          bill,
          { status: "active", validFrom: Option.some(from), validUntil: until },
          BillOfMaterialsEvent.Activated,
        ),
      );
};

/** A bill that is no longer in effect on any day. */
export const retired = (
  bill: BillOfMaterials.BillOfMaterials,
): Decided<BillOfMaterials.BillOfMaterials> =>
  decided(bill, { status: "obsolete" }, BillOfMaterialsEvent.Retired);
