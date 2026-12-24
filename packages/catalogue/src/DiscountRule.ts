/**
 * What a discount rule is: how much comes off a line or an order, when, and
 * what else may come off with it.
 *
 * See {@link problemOf} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Audience from "./Audience.js";
import * as Category from "./Category.js";
import * as Product from "./Product.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as Unit from "./Unit.js";
import * as Validity from "./Validity.js";

/** The kind of entity a discount rule is: what errors, events and policies name. */
export const ENTITY = "DiscountRule";

/** A discount rule's id. */
export const DiscountRuleId = Id.make("DiscountRuleId");

/** A discount rule's id. */
export type DiscountRuleId = typeof DiscountRuleId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Which of several is looked at first: the lowest. */
const Priority = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** What a rule takes off: each line it holds for, or all of those in an order together. */
export const Level = Schema.Literals(["line", "order"]);

/** What a rule takes off. */
export type Level = typeof Level.Type;

/** How much comes off. */
export const Effect = Schema.Union([
  Schema.TaggedStruct("Percentage", {
    /** The part of the price that comes off. */
    percentage: Product.Fraction,
  }),
  Schema.TaggedStruct("Amount", {
    /** What comes off the line, or the order, once. */
    amount: SupplierProduct.Price,
  }),
  Schema.TaggedStruct("BuyGet", {
    /** How many are paid for in full, in the product's base unit. */
    buy: Unit.PositiveDecimal,
    /** How many then come at a discount. */
    get: Unit.PositiveDecimal,
    /** The part of their price that comes off: 100 for free. */
    discount: Product.Fraction,
  }),
]);

/** How much comes off. */
export type Effect = typeof Effect.Type;

/** What a rule is for: everything when it names nothing, else whatever is one of these or in one of the categories. */
export const Targets = Schema.Struct({
  /** Variants. */
  variantIds: Schema.optionalKey(Schema.Array(Product.VariantId)),
  /** Products. */
  productIds: Schema.optionalKey(Schema.Array(Product.ProductId)),
  /** Categories, and all within them. */
  categoryIds: Schema.optionalKey(Schema.Array(Category.CategoryId)),
});

/** What a rule is for. */
export type Targets = typeof Targets.Type;

/** How much comes off a line or an order, and when. */
export class DiscountRule extends Schema.Class<DiscountRule, { readonly brand: unique symbol }>(
  "@effect-biz-catalogue/DiscountRule/DiscountRule",
)({
  /** Its id. */
  id: DiscountRuleId,
  /** The company whose rule it is. */
  companyId: Tenancy.CompanyId,
  /** What it is called, which explains a price: `"End of year sale"`. */
  name: Text,
  /** What it takes off. */
  level: Level,
  /** How much comes off. */
  effect: Effect,
  /** What it is for. */
  targets: Targets,
  /** Whom it is for. */
  audience: Audience.Audience,
  /** The days it holds. */
  validity: Validity.Validity,
  /** The least of a line's product to buy, in its base unit. */
  minimumQuantity: Schema.OptionFromNullOr(Unit.PositiveDecimal),
  /** The least to spend on what it is for: on the line, or in the order after the lines' discounts. */
  minimumAmount: Schema.OptionFromNullOr(SupplierProduct.Price),
  /** The most that comes off. */
  cap: Schema.OptionFromNullOr(SupplierProduct.Price),
  /** Whether others may come off as well. */
  isStackable: Schema.Boolean,
  /** Which is taken off first: the lowest. */
  priority: Priority,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What creating a rule takes, for the current company. */
export const CreateInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** What it takes off. */
  level: Level,
  /** How much comes off. */
  effect: Effect,
  /** What it is for: everything by default. */
  targets: Schema.optionalKey(Targets),
  /** Whom it is for: everyone by default. */
  audience: Schema.optionalKey(Audience.AudienceInput),
  /** The days it holds: every day by default. */
  validity: Schema.optionalKey(Validity.Validity),
  /** The least of a line's product to buy, in its base unit. */
  minimumQuantity: Schema.optionalKey(Unit.PositiveDecimal),
  /** The least to spend on what it is for. */
  minimumAmount: Schema.optionalKey(SupplierProduct.Price),
  /** The most that comes off. */
  cap: Schema.optionalKey(SupplierProduct.Price),
  /** Whether others may come off as well: no by default. */
  isStackable: Schema.optionalKey(Schema.Boolean),
  /** Which is taken off first: 0 by default. */
  priority: Schema.optionalKey(Priority),
});

/** What creating a rule takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a rule takes. What is left out stays; `None` clears. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** How much comes off. */
  effect: Schema.optionalKey(Effect),
  /** What it is for, in place of what it was. */
  targets: Schema.optionalKey(Targets),
  /** Whom it is for, in place of whom it was. */
  audience: Schema.optionalKey(Audience.AudienceInput),
  /** The days it holds. */
  validity: Schema.optionalKey(Validity.Validity),
  /** The least of a line's product to buy, in its base unit. */
  minimumQuantity: Schema.optionalKey(Schema.OptionFromNullOr(Unit.PositiveDecimal)),
  /** The least to spend on what it is for. */
  minimumAmount: Schema.optionalKey(Schema.OptionFromNullOr(SupplierProduct.Price)),
  /** The most that comes off. */
  cap: Schema.optionalKey(Schema.OptionFromNullOr(SupplierProduct.Price)),
  /** Whether others may come off as well. */
  isStackable: Schema.optionalKey(Schema.Boolean),
  /** Which is taken off first. */
  priority: Schema.optionalKey(Priority),
});

/** What updating a rule takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** What a rule's money is in, and what decides whether it makes sense. */
type Terms = Pick<DiscountRule, "effect" | "minimumAmount" | "cap">;

/** The currencies a rule's amounts are in: none for one that has no amounts, which holds in any. */
export const currenciesOf = ({
  effect,
  minimumAmount,
  cap,
}: Terms): ReadonlyArray<Currency.CurrencyCode> =>
  Arr.dedupe([
    ...(P.isTagged(effect, "Amount") ? [effect.amount.currency] : []),
    ...Arr.map(
      [...Option.toArray(minimumAmount), ...Option.toArray(cap)],
      ({ currency }) => currency,
    ),
  ]);

/**
 * What is wrong with a rule, if anything: amounts in two currencies, or a
 * rule on an order that counts how much of a product a line has.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as DiscountRule from "@thomasfosterau/effect-biz-catalogue/DiscountRule";
 *
 * const free = new Percentage.Percentage({ value: Decimal.make("100") });
 * const problem = DiscountRule.problemOf({
 *   level: "order",
 *   effect: { _tag: "BuyGet", buy: Decimal.make("2"), get: Decimal.make("1"), discount: free },
 *   minimumQuantity: Option.none(),
 *   minimumAmount: Option.none(),
 *   cap: Option.none(),
 * });
 * console.log(Option.isSome(problem)); // true
 * ```
 */
export const problemOf = (
  rule: Terms & Pick<DiscountRule, "level" | "minimumQuantity">,
): Option.Option<{ readonly path: string; readonly message: string }> => {
  if (rule.level === "order" && P.isTagged(rule.effect, "BuyGet")) {
    return Option.some({ path: "effect", message: "Buying some to get others is for a line" });
  }
  if (rule.level === "order" && Option.isSome(rule.minimumQuantity)) {
    return Option.some({ path: "minimumQuantity", message: "A least quantity is for a line" });
  }
  return currenciesOf(rule).length > 1
    ? Option.some({ path: "cap", message: "A rule's amounts must be in one currency" })
    : Option.none();
};
