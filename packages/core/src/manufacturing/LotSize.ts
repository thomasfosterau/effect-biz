/**
 * The lot size: how much of a variant is made or bought at once for a
 * warehouse, when more is needed. Without one, planning gets what is needed
 * and no more: lot for lot.
 *
 * See {@link lotsOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Location from "../inventory/Location.js";
import * as StockRecord from "../inventory/StockRecord.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a lot size is: what errors, events and policies name. */
export const ENTITY = "LotSize";

/** The id of a lot size. */
export const LotSizeId = Id.make("LotSizeId");

/** The id of a lot size. */
export type LotSizeId = typeof LotSizeId.Type;

/** So much at once, such as what fills an oven: what is needed is got in as many lots as it takes. */
export const Fixed = Schema.TaggedStruct("Fixed", {
  /** How much is in a lot. */
  quantity: StockRecord.PositiveAmount,
});

/** So much at once. */
export type Fixed = typeof Fixed.Type;

/** At least so much at once, and a whole number of something, such as of boxes. */
export const MinMultiple = Schema.TaggedStruct("MinMultiple", {
  /** The least there is in a lot. */
  minimum: StockRecord.Amount,
  /** What a lot is a multiple of. */
  multiple: Schema.optionalKey(StockRecord.PositiveAmount),
});

/** At least so much at once, and a whole number of something. */
export type MinMultiple = typeof MinMultiple.Type;

/** How much is got at once, in the product's own unit. */
export const Policy = Schema.Union([Fixed, MinMultiple]);

/** How much is got at once. */
export type Policy = typeof Policy.Type;

/** How much of a variant is got at once. A warehouse has one for each variant, at most. */
export class LotSize extends Schema.Class<LotSize, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/LotSize/LotSize",
)({
  /** Its id. */
  id: LotSizeId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** The warehouse that gets it. */
  warehouseId: Location.WarehouseId,
  /** What is made or bought. */
  variantId: Product.VariantId,
  /** The product's own unit, which every amount is in. */
  unit: Quantity.UnitCode,
  /** How much is got at once. */
  policy: Policy,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new lot size is made of. */
export const CreateInput = Schema.Struct({
  /** The warehouse, which is the current company's. */
  warehouseId: Location.WarehouseId,
  /** What is made or bought, which is kept in stock. */
  variantId: Product.VariantId,
  /** How much is got at once, in the product's own unit. */
  policy: Policy,
});

/** What a new lot size is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a lot size. */
export const UpdateInput = Schema.Struct({
  /** How much is got at once. */
  policy: Policy,
});

/** What to change of a lot size. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which lot sizes to find: those that meet every condition given. */
export type LotSizeQuery = Query.Query<LotSize>;

/** How many lots of a fixed size one need is got in, at most. */
export const maxLots = 100;

const most = /* @__PURE__ */ BigDecimal.fromBigInt(globalThis.BigInt(maxLots));

const whole = /* @__PURE__ */ new Rounding.RoundingPolicy({ mode: "ceil", scale: 0 });

/** How many of a size there are in an amount, the last one not necessarily full. */
const timesOf = (amount: BigDecimal.BigDecimal, size: BigDecimal.BigDecimal) =>
  Option.getOrElse(Decimal.divide(amount, size, whole), () => Decimal.zero);

/**
 * The lots in which an amount is got, which come to that or more. They are
 * `None` when it takes more than {@link maxLots} of a fixed size.
 *
 * @example
 * ```ts
 * import { Array, BigDecimal, Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as LotSize from "@thomasfosterau/effect-biz/manufacturing/LotSize";
 *
 * const lots = (policy: LotSize.Policy) =>
 *   Option.map(LotSize.lotsOf(policy, Decimal.make("25")), Array.map(BigDecimal.format));
 *
 * console.log(lots({ _tag: "Fixed", quantity: Decimal.make("10") })); // Some(["10", "10", "10"])
 * console.log(
 *   lots({ _tag: "MinMultiple", minimum: Decimal.make("20"), multiple: Decimal.make("12") }),
 * ); // Some(["36"])
 * ```
 */
export const lotsOf = (
  policy: Policy,
  amount: BigDecimal.BigDecimal,
): Option.Option<ReadonlyArray<BigDecimal.BigDecimal>> =>
  Match.valueTags(policy, {
    Fixed: ({ quantity }) => {
      const times = timesOf(amount, quantity);
      return BigDecimal.isGreaterThan(times, most)
        ? Option.none()
        : Option.some(Array.replicate(quantity, BigDecimal.toNumberUnsafe(times)));
    },
    MinMultiple: ({ minimum, multiple }) => {
      const least = Order.max(BigDecimal.Order)(amount, minimum);
      return Option.some([
        multiple === undefined ? least : BigDecimal.multiply(multiple, timesOf(least, multiple)),
      ]);
    },
  });
