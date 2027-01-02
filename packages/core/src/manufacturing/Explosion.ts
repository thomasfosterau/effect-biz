/**
 * What it takes to make some of a variant, down through the bills of its
 * components, and where a variant is used, up through the bills of what it
 * goes into.
 *
 * See {@link Explosion} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Quantity from "../Quantity.js";
import * as BillOfMaterials from "./BillOfMaterials.js";
import * as Routing from "./Routing.js";

/** The most lines that an explosion may come to. */
export const maxExploded = 10_000;

/** What to use where a bill leaves it open. */
export const Choice = Schema.Struct({
  /** The component. */
  componentId: BillOfMaterials.ComponentId,
  /** The alternate to use in its place; the component's own variant unless given. */
  variantId: Schema.optionalKey(Product.VariantId),
});

/** What to use where a bill leaves it open. */
export type Choice = typeof Choice.Type;

/** The optional components to use, and the alternates to use in place of others. */
export const Choices = Schema.Array(Choice).check(
  Schema.isMaxLength(BillOfMaterials.maxLines),
  Schema.makeFilter(
    (choices: ReadonlyArray<Choice>) =>
      Array.dedupe(Array.map(choices, ({ componentId }) => componentId)).length === choices.length,
    {
      identifier: "BillChoices",
      title: "Choices",
      description: "What to use where bills leave it open, once for each component",
      expected: "one choice for each component",
    },
  ),
);

/** The optional components to use, and the alternates to use in place of others. */
export type Choices = typeof Choices.Type;

/** What a question about a variant's recipe says, whatever it asks. */
const asked = {
  /** What is made. */
  variantId: Product.VariantId,
  /** The bill to make it by, whatever its status: the one in effect unless given. */
  billOfMaterialsId: Schema.optionalKey(BillOfMaterials.BillOfMaterialsId),
  /** The day whose bills count: today, in the company's time zone, unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What to use where the bills leave it open: no optional component, and no alternate, unless given. */
  choices: Schema.optionalKey(Choices),
};

/** What to explode. */
export const ExplodeInput = Schema.Struct({
  ...asked,
  /** How much of it, in any unit its product converts. */
  quantity: BillOfMaterials.PositiveQuantity,
  /**
   * How far down: `"all"` the way, unless given, or `"one"` level, which is
   * what an order to make it takes. Phantoms are gone through either way.
   */
  depth: Schema.optionalKey(Schema.Literals(["all", "one"])),
});

/** What to explode. */
export type ExplodeInput = typeof ExplodeInput.Type;

/** What to work out the cost of: one of the product's own unit. */
export const CostInput = Schema.Struct({
  ...asked,
  /** The routing to make it by, whatever its status: the one in effect unless given. */
  routingId: Schema.optionalKey(Routing.RoutingId),
});

/** What to work out the cost of. */
export type CostInput = typeof CostInput.Type;

/** Something that making it takes. */
export const Line = Schema.Struct({
  /** The component, after the components it is beneath, from the top. */
  path: Schema.NonEmptyArray(BillOfMaterials.ComponentId),
  /** What is used. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** How much of it, scrap included, in its product's own unit, rounded up to what the unit counts. */
  quantity: Quantity.Quantity,
  /** The bill that it is made by, if it is made: the lines that follow are what that takes. */
  billOfMaterialsId: Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterialsId),
  /** Whether it is only made on the way, so that none is ever taken from stock. */
  isPhantom: Schema.Boolean,
});

/** Something that making it takes. */
export type Line = typeof Line.Type;

/** Something else that comes of making it. */
export const LeftOver = Schema.Struct({
  /** The component whose making it comes of, after those it is beneath: nothing for the top. */
  path: Schema.Array(BillOfMaterials.ComponentId),
  /** What comes of it. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** How much of it, in its product's own unit, rounded down to what the unit counts. */
  quantity: Quantity.Quantity,
});

/** Something else that comes of making it. */
export type LeftOver = typeof LeftOver.Type;

/**
 * What it takes to make some of a variant.
 *
 * @example
 * ```ts
 * import { Array } from "effect";
 * import * as Explosion from "@thomasfosterau/effect-biz/manufacturing/Explosion";
 *
 * // What to take from stock or buy, when everything that can be made is.
 * export const bought = ({ lines }: Explosion.Explosion) =>
 *   Array.filter(lines, ({ billOfMaterialsId }) => billOfMaterialsId._tag === "None");
 *
 * console.log(Explosion.maxExploded); // 10000
 * ```
 */
export const Explosion = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** The bill that it is made by. */
  billOfMaterialsId: BillOfMaterials.BillOfMaterialsId,
  /** The day whose bills count. */
  on: CalendarDate.CalendarDate,
  /** How much of it is made, in its product's own unit. */
  quantity: Quantity.Quantity,
  /** What that takes: each component is followed by what it takes itself. */
  lines: Schema.Array(Line),
  /** What else comes of it. */
  byProducts: Schema.Array(LeftOver),
});

/** What it takes to make some of a variant. */
export type Explosion = typeof Explosion.Type;

/** What to find the uses of. */
export const WhereUsedInput = Schema.Struct({
  /** What is used. */
  variantId: Product.VariantId,
  /** The day whose bills count: today, in the company's time zone, unless given. */
  on: Schema.optionalKey(CalendarDate.CalendarDate),
  /** How far up: `"all"` the way, unless given, or `"one"` level. */
  depth: Schema.optionalKey(Schema.Literals(["all", "one"])),
});

/** What to find the uses of. */
export type WhereUsedInput = typeof WhereUsedInput.Type;

/** One use of a variant in a bill. */
export const Use = Schema.Struct({
  /** How far up it is: 1 for a bill that uses the variant itself. */
  level: Schema.Int.check(Schema.isGreaterThan(0)),
  /** What is used: the variant asked about, or something it goes into. */
  usedVariantId: Product.VariantId,
  /** The bill that uses it. */
  billOfMaterialsId: BillOfMaterials.BillOfMaterialsId,
  /** What that bill makes. */
  variantId: Product.VariantId,
  /** The component that it is of the bill. */
  componentId: BillOfMaterials.ComponentId,
  /** Whether it is only an alternate for the component. */
  isAlternate: Schema.Boolean,
});

/** One use of a variant in a bill. */
export type Use = typeof Use.Type;

/** Every use of a variant on a day. */
export const WhereUsed = Schema.Struct({
  /** The day whose bills count. */
  on: CalendarDate.CalendarDate,
  /** The uses, the nearest first. */
  uses: Schema.Array(Use),
});

/** Every use of a variant on a day. */
export type WhereUsed = typeof WhereUsed.Type;
