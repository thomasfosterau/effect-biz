/**
 * What it costs to make a variant, from what its components cost: those that
 * are made from their own bills, and the rest as the catalogue's
 * `ProductCosts` says. The work itself is not in it.
 *
 * See {@link RolledUpCost} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as BillOfMaterials from "./BillOfMaterials.js";

/** What a component comes to. */
export const ComponentCost = Schema.Struct({
  /** The component. */
  componentId: BillOfMaterials.ComponentId,
  /** What is used. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** The bill that it is made by; `None` when it is not made, and costs what the catalogue says. */
  billOfMaterialsId: Schema.OptionFromNullOr(BillOfMaterials.BillOfMaterialsId),
  /** How much of it the bill's whole quantity takes, scrap included, in its product's own unit. */
  quantity: Quantity.Quantity,
  /** What one of that unit costs. */
  unitCost: Money.Money,
  /** What all of it costs. */
  cost: Money.Money,
});

/** What a component comes to. */
export type ComponentCost = typeof ComponentCost.Type;

/** What a by-product bears of the cost. */
export const BorneCost = Schema.Struct({
  /** The by-product. */
  variantId: Product.VariantId,
  /** What it bears. */
  cost: Money.Money,
});

/** What a by-product bears of the cost. */
export type BorneCost = typeof BorneCost.Type;

/**
 * What it costs to make what a bill makes. Every amount is in the company's
 * base currency, and is rounded half-even to {@link scale} decimals.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as RolledUpCost from "@thomasfosterau/effect-biz/manufacturing/RolledUpCost";
 *
 * export const describe = ({ unitCost }: RolledUpCost.RolledUpCost) =>
 *   `${BigDecimal.format(unitCost.amount)} ${unitCost.currency} each`;
 *
 * console.log(RolledUpCost.scale); // 8
 * ```
 */
export const RolledUpCost = Schema.Struct({
  /** What is made. */
  variantId: Product.VariantId,
  /** The bill that it is made by. */
  billOfMaterialsId: BillOfMaterials.BillOfMaterialsId,
  /** The day whose bills and costs count. */
  on: CalendarDate.CalendarDate,
  /** What its components cost, for the bill's whole quantity. */
  components: Schema.Array(ComponentCost),
  /** What its by-products bear of that. */
  byProducts: Schema.Array(BorneCost),
  /** What is left for the bill's whole quantity. */
  cost: Money.Money,
  /** What that is for one of the product's own unit. */
  unitCost: Money.Money,
});

/** What it costs to make what a bill makes. */
export type RolledUpCost = typeof RolledUpCost.Type;

/** How many decimals an amount has. */
export const scale = 8;
