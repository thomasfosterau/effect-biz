/**
 * Stocktakes: what a warehouse has, counted, and put right.
 *
 * Opening one freezes what each location is said to have. What moves while it
 * is counted does not matter: only the difference between what was expected
 * and what was counted is posted. One that is blind does not tell those who
 * count what is expected until it is posted.
 *
 * See {@link Stocktake} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Category from "../catalogue/Category.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import { fieldsOf } from "../internal/copying.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of a stocktake in events, errors, policies and approvals. */
export const ENTITY = "Stocktake";

/** The kind of document that a company's `NumberSequence` numbers stocktakes by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("inventory.stocktake");

/** A stocktake's id. */
export const StocktakeId = Id.make("StocktakeId");

/** A stocktake's id. */
export type StocktakeId = typeof StocktakeId.Type;

/** Where a stocktake is in its life. */
export const Status = Schema.Literals(["counting", "submitted", "posted", "cancelled"]);

/** Where a stocktake is in its life. */
export type Status = typeof Status.Type;

/** One variant, of one lot, in one location. Every amount is in the product's base unit. */
export const CountLine = Schema.Struct({
  /** Its id. */
  id: StockRecord.LineId,
  /** Where. */
  locationId: Location.LocationId,
  /** What. */
  variantId: Product.VariantId,
  /** The lot or serial number of it. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** The product's base unit. */
  unit: Quantity.UnitCode,
  /** How much there was to be when it was opened; `None` to those who count blind. */
  expected: Schema.OptionFromNullOr(Decimal.Decimal),
  /** How much there was; `None` until it is counted. */
  counted: Schema.OptionFromNullOr(StockRecord.Amount),
  /** Who counted it, and when. */
  mark: Schema.OptionFromNullOr(StockRecord.Mark),
});

/** One variant, of one lot, in one location. */
export type CountLine = typeof CountLine.Type;

/** How much more there was than expected, or less when it is negative; `None` until it is known. */
export const varianceOf = ({
  expected,
  counted,
}: Pick<CountLine, "expected" | "counted">): Option.Option<BigDecimal.BigDecimal> =>
  Option.zipWith(counted, expected, BigDecimal.subtract);

/**
 * What a warehouse has, counted.
 *
 * @example
 * ```ts
 * import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
 *
 * console.log(Stocktake.documentType); // "inventory.stocktake"
 * ```
 */
export class Stocktake extends Schema.Class<Stocktake, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Stocktake/Stocktake",
)({
  /** Its id. */
  id: StocktakeId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** Where it is in its life. */
  status: Status,
  /** Whether those who count are not told what is expected. */
  isBlind: Schema.Boolean,
  /** What is counted. */
  lines: Schema.Array(CountLine),
  /** What the differences came to when it was submitted, more and less alike, in the base currency. */
  value: Schema.OptionFromNullOr(Money.Money),
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(StockRecord.Submission),
  /** What it was posted with. */
  postingId: Schema.OptionFromNullOr(StockMove.PostingId),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** A stocktake as those who count may see it. */
export const asCounted = (stocktake: Stocktake): Stocktake =>
  stocktake.isBlind && stocktake.status === "counting"
    ? new Stocktake({
        ...fieldsOf(stocktake),
        lines: stocktake.lines.map((line) => ({ ...line, expected: Option.none() })),
      })
    : stocktake;

/** What to count. Every condition given narrows it. */
export const OpenInput = Schema.Struct({
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** Only in these locations, and whatever is within them. */
  locationIds: Schema.optionalKey(Schema.NonEmptyArray(Location.LocationId)),
  /** Only products of these categories. */
  categoryIds: Schema.optionalKey(Schema.NonEmptyArray(Category.CategoryId)),
  /** Only these variants. */
  variantIds: Schema.optionalKey(Schema.NonEmptyArray(Product.VariantId)),
  /** Whether those who count are not told what is expected: no unless given. */
  isBlind: Schema.optionalKey(Schema.Boolean),
});

/** What to count. */
export type OpenInput = typeof OpenInput.Type;

/** What was counted. */
export const CountInput = Schema.Struct({
  /** Of what. A line that the stocktake does not have is added to it. */
  lines: Schema.NonEmptyArray(
    Schema.Struct({
      /** Where. */
      locationId: Location.LocationId,
      /** What. */
      variantId: Product.VariantId,
      /** The lot or serial number of it. */
      lotId: Schema.optionalKey(Lot.LotId),
      /** The lot by its code, in place of its id. One that is not known is registered. */
      lot: Schema.optionalKey(Lot.Named),
      /** How much there was, in any unit of the product's. */
      quantity: Quantity.NonNegativeQuantity,
    }),
  ).check(Schema.isMaxLength(StockRecord.maxLines)),
});

/** What was counted. */
export type CountInput = typeof CountInput.Type;

const Days = Schema.Int.check(Schema.isGreaterThan(0));

/** How often the stock of each class is to be counted. */
export const CycleInput = Schema.Struct({
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** Every how many days, by class: `a` is the few variants that most of the value goes out as. */
  every: Schema.Struct({ a: Days, b: Days, c: Days }),
  /** The most to count at once: 50 unless given. */
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: StockRecord.maxLines })),
  ),
  /** Whether those who count are not told what is expected: no unless given. */
  isBlind: Schema.optionalKey(Schema.Boolean),
});

/** How often the stock of each class is to be counted. */
export type CycleInput = typeof CycleInput.Type;
