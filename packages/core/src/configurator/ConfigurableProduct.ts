/**
 * A product that is made to order from choices: its groups of options and
 * numbers, what each adds to the price, the materials and the work, and the
 * rules between them.
 *
 * See {@link ConfigurableProduct} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Routing from "../manufacturing/Routing.js";
import * as WorkCentre from "../manufacturing/WorkCentre.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Formula from "./Formula.js";
import * as Model from "./internal/model.js";
import * as Rule from "./Rule.js";

/** The kind of entity a configurable product is: what errors, events and policies name. */
export const ENTITY = "ConfigurableProduct";

/** The id of a configurable product. */
export const ConfigurableProductId = Id.make("ConfigurableProductId");

/** The id of a configurable product. */
export type ConfigurableProductId = typeof ConfigurableProductId.Type;

/** The most groups of choices a product may have. */
export const maxGroups = 100;

/** The most options a group may have. */
export const maxOptions = 200;

/** The most rules a product may have. */
export const maxRules = 500;

/** The most prices, components or operations that one choice may add. */
export const maxEffects = 100;

/** Text somebody wrote. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** What a choice adds to the price of one of the product's base unit. */
export const PriceEffect = Schema.Struct({
  /** What it is called where a price is explained: what was chosen unless given. */
  name: Schema.optionalKey(Text),
  /** How much, in each currency the product is sold in. Less than nothing takes it off. */
  amounts: Schema.NonEmptyArray(Money.Money).check(
    Schema.isMaxLength(50),
    Schema.makeFilter(
      (amounts: ReadonlyArray<Money.Money>) =>
        Array.dedupe(Array.map(amounts, ({ currency }) => currency)).length === amounts.length,
      {
        identifier: "ConfiguratorAmounts",
        title: "Amounts",
        description: "An amount in each of some currencies",
        expected: "one amount in each currency",
      },
    ),
  ),
  /** How many times over, such as for each square metre: once unless given. */
  times: Schema.optionalKey(Formula.Formula),
});

/** What a choice adds to the price of one of the product's base unit. */
export type PriceEffect = typeof PriceEffect.Type;

/** What a choice has one of the product's base unit made from. */
export const ComponentEffect = Schema.Struct({
  /** What is used. */
  variantId: Product.VariantId,
  /** How much of it: where that comes to nothing, none is used. */
  quantity: Formula.Formula,
  /** The unit that is in. */
  unit: Quantity.UnitCode,
  /** How much more than that is used up, as a percentage of it: none unless given. */
  scrap: Schema.optionalKey(Product.Fraction),
  /** The code of the product's operation that uses it, which is then done. */
  operation: Schema.optionalKey(Formula.Code),
});

/** What a choice has one of the product's base unit made from. */
export type ComponentEffect = typeof ComponentEffect.Type;

/** The work a choice adds to one of the product's operations, which is then done. */
export const OperationEffect = Schema.Struct({
  /** The operation. */
  code: Formula.Code,
  /** How many more minutes it takes to get ready. */
  setupMinutes: Schema.optionalKey(Formula.Formula),
  /** How many more minutes the work itself takes. */
  runMinutes: Schema.optionalKey(Formula.Formula),
});

/** The work a choice adds to one of the product's operations. */
export type OperationEffect = typeof OperationEffect.Type;

const limited = <S extends Schema.Top>(item: S) =>
  Schema.optionalKey(Schema.Array(item).check(Schema.isMaxLength(maxEffects)));

/** What a choice comes to, in money, materials and work. */
export const Effects = Schema.Struct({
  /** What it adds to the price. */
  prices: limited(PriceEffect),
  /** What it is made from. */
  components: limited(ComponentEffect),
  /** The work it takes. */
  operations: limited(OperationEffect),
});

/** What a choice comes to, in money, materials and work. */
export type Effects = typeof Effects.Type;

/** One thing that may be chosen. */
export const Option = Schema.Struct({
  /** What it is named by, which no other option of its group is. */
  code: Formula.Code,
  /** What a customer sees: `"Oak"`. */
  name: Text,
  /** Whether it is chosen when nobody chose in its group: no unless given. */
  isDefault: Schema.optionalKey(Schema.Boolean),
  /** What choosing it comes to. */
  effects: Schema.optionalKey(Effects),
});

/** One thing that may be chosen. */
export type Option = typeof Option.Type;

/** Options to choose from: one of them, or several. */
export const OptionGroup = Schema.TaggedStruct("Options", {
  /** What it is named by, which no other group of the product is. */
  code: Formula.Code,
  /** What a customer sees: `"Top"`. */
  name: Text,
  /** Whether more than one may be chosen: no unless given. */
  isMultiple: Schema.optionalKey(Schema.Boolean),
  /** Whether one must be chosen: no unless given. */
  isRequired: Schema.optionalKey(Schema.Boolean),
  /** What there is, in the order to show them. */
  options: Schema.NonEmptyArray(Option).check(Schema.isMaxLength(maxOptions)),
});

/** Options to choose from. */
export type OptionGroup = typeof OptionGroup.Type;

/** A number to choose, such as a width. */
export const NumberGroup = Schema.TaggedStruct("Number", {
  /** What it is named by, which no other group of the product is. */
  code: Formula.Code,
  /** What a customer sees: `"Width"`. */
  name: Text,
  /** What is written after the number: `"mm"`. */
  unit: Schema.optionalKey(Text),
  /** The least it may be. */
  minimum: Decimal.Decimal,
  /** The most it may be. */
  maximum: Decimal.Decimal,
  /** What it goes up by from the least: any decimal in between unless given. */
  step: Schema.optionalKey(Formula.Positive),
  /** What it is when nobody chose: the least unless given. */
  default: Schema.optionalKey(Decimal.Decimal),
  /** What it comes to, whatever the number: its formulas take the number in. */
  effects: Schema.optionalKey(Effects),
});

/** A number to choose. */
export type NumberGroup = typeof NumberGroup.Type;

/** Something to choose about a product. */
export const Group = Schema.Union([OptionGroup, NumberGroup]);

/** Something to choose about a product. */
export type Group = typeof Group.Type;

/** An operation of the work, which some choices or all of them need. */
export const Operation = Schema.Struct({
  /** What effects name it by, which no other operation of the product is. */
  code: Formula.Code,
  /** Where it is done. */
  workCentreId: WorkCentre.WorkCentreId,
  /** Whether it is done only when what was chosen needs it: no unless given. */
  isOptional: Schema.optionalKey(Schema.Boolean),
  /** How many minutes it takes to get ready, before what choices add. */
  setupMinutes: Schema.optionalKey(Formula.Formula),
  /** How many minutes the work itself takes, before what choices add. */
  runMinutes: Schema.optionalKey(Formula.Formula),
  /** How many minutes the work waits at the work centre first. */
  queueMinutes: Schema.optionalKey(Routing.Minutes),
  /** How many minutes it takes to go on to the next. */
  moveMinutes: Schema.optionalKey(Routing.Minutes),
  /** How it is done. */
  instructions: Schema.optionalKey(Schema.Trimmed.check(Schema.isNonEmpty())),
});

/** An operation of the work. */
export type Operation = typeof Operation.Type;

/**
 * What the SKU of each configuration begins with, before a hyphen and ten
 * letters and digits of its own.
 */
export const SkuPrefix = Schema.String.check(
  Schema.isMaxLength(40),
  Schema.isPattern(/^[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9])?$/),
);

/** What the SKU of each configuration begins with. */
export type SkuPrefix = typeof SkuPrefix.Type;

const model = {
  /** What is chosen about it, in the order to ask. */
  groups: Schema.NonEmptyArray(Group).check(Schema.isMaxLength(maxGroups)),
  /** What may be chosen together. */
  rules: Schema.Array(Rule.Rule).check(Schema.isMaxLength(maxRules)),
  /** What it comes to whatever is chosen. */
  effects: Effects,
  /** The work of it, in order. */
  operations: Schema.Array(Operation).check(Schema.isMaxLength(Routing.maxOperations)),
};

/**
 * How a company's product is configured.
 *
 * @example
 * ```ts
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
 *
 * const width: ConfigurableProduct.Group = {
 *   _tag: "Number",
 *   code: "width",
 *   name: "Width",
 *   unit: "mm",
 *   minimum: Decimal.make("900"),
 *   maximum: Decimal.make("2400"),
 *   step: Decimal.make("100"),
 * };
 * const top: ConfigurableProduct.Group = {
 *   _tag: "Options",
 *   code: "top",
 *   name: "Top",
 *   isRequired: true,
 *   options: [
 *     { code: "oak", name: "Oak", isDefault: true },
 *     { code: "glass", name: "Glass" },
 *   ],
 * };
 * console.log([width, top].map(({ name }) => name).join(", ")); // "Width, Top"
 * ```
 */
export class ConfigurableProduct extends Schema.Class<
  ConfigurableProduct,
  { readonly brand: unique symbol }
>("@effect-biz/configurator/ConfigurableProduct/ConfigurableProduct")({
  /** Its id. */
  id: ConfigurableProductId,
  /** The company that sells and makes it. */
  companyId: Tenancy.CompanyId,
  /** The product, which no other of the company's has. It never changes. */
  productId: Product.ProductId,
  ...model,
  /** What the SKU of each configuration begins with; none has a SKU without one. */
  skuPrefix: Schema.OptionFromNullOr(SkuPrefix),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new configurable product is made of. */
export const CreateInput = Schema.Struct({
  /** The product. */
  productId: Product.ProductId,
  /** What is chosen about it, in the order to ask. */
  groups: model.groups,
  /** What may be chosen together: anything unless given. */
  rules: Schema.optionalKey(model.rules),
  /** What it comes to whatever is chosen. */
  effects: Schema.optionalKey(model.effects),
  /** The work of it, in order. */
  operations: Schema.optionalKey(model.operations),
  /** What the SKU of each configuration begins with. */
  skuPrefix: Schema.optionalKey(SkuPrefix),
});

/** What a new configurable product is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a configurable product: a field left out stays as it is, and a list replaces the one there is. */
export const UpdateInput = Schema.Struct({
  /** What is chosen about it, in the order to ask. */
  groups: Schema.optionalKey(model.groups),
  /** What may be chosen together. */
  rules: Schema.optionalKey(model.rules),
  /** What it comes to whatever is chosen. */
  effects: Schema.optionalKey(model.effects),
  /** The work of it, in order. */
  operations: Schema.optionalKey(model.operations),
  /** What the SKU of each configuration begins with; `None` for no SKUs. */
  skuPrefix: Schema.optionalKey(Schema.OptionFromNullOr(SkuPrefix)),
});

/** What to change of a configurable product. */
export type UpdateInput = typeof UpdateInput.Type;

/**
 * Refuses one that does not hang together: two things with one code, a
 * default out of range, or a formula, a rule or an effect that names what
 * the product does not have. It names every such fault at once.
 */
export const check = (
  product: Pick<ConfigurableProduct, "groups" | "rules" | "effects" | "operations">,
): Result.Result<void, BizError.ValidationError> => Model.check(product);

/** Everything a configurable product is made from, whatever is chosen: for a provider to look up. */
export const componentsOf = (
  product: Pick<ConfigurableProduct, "groups" | "effects">,
): ReadonlyArray<ComponentEffect> =>
  Array.flatMap(Model.effectsOf(product), ({ effects }) => effects.components ?? []);
