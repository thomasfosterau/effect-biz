/**
 * What is taken out of stock for the company itself, to be something else in
 * its books from then on, such as an asset.
 *
 * See {@link Goods} for an example.
 *
 * @module
 */

import * as CalendarDate from "../CalendarDate.js";
import * as Money from "../Money.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockMove from "./StockMove.js";
import * as StockReceipt from "./StockReceipt.js";
import * as StockRecord from "./StockRecord.js";
import * as Schema from "effect/Schema";

const { fields: moving } = StockMove.Line;

/**
 * What to take: all that was accepted of a line of a stock receipt, or some
 * of what is in a location.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Withdrawal from "@thomasfosterau/effect-biz/inventory/Withdrawal";
 *
 * const isGoods = Schema.is(Withdrawal.Goods);
 * console.log(isGoods({ kind: "receipt" })); // false: of which?
 * ```
 */
export const Goods = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("receipt"),
    /** The receipt that they came on, which is posted. */
    receiptId: StockReceipt.ReceiptId,
    /** Its line. */
    lineId: StockRecord.LineId,
    /** Where they are, if they were put elsewhere since. */
    locationId: Schema.optionalKey(Location.LocationId),
  }),
  Schema.Struct({
    kind: Schema.Literal("stock"),
    /** What they are. */
    variantId: moving.variantId,
    /** How much, in any unit of the product's. */
    quantity: moving.quantity,
    /** The warehouse they are in. */
    warehouseId: Location.WarehouseId,
    /** The location they are in. */
    locationId: Location.LocationId,
    /** Their lot or serial number, where the product's stock is told apart. */
    lotId: moving.lotId,
  }),
]);

/** What to take. */
export type Goods = typeof Goods.Type;

/** What to take, and what for. */
export const Input = Schema.Struct({
  /** What they become. */
  source: StockRecord.Source,
  /** What to take. */
  goods: Goods,
});

/** What to take, and what for. */
export type Input = typeof Input.Type;

/** What was taken. */
export const Withdrawn = Schema.Struct({
  /** The id of the move, and of what it did to what stock is worth. */
  postingId: StockMove.PostingId,
  /** The day it left. */
  on: CalendarDate.CalendarDate,
  /** What it was worth, in the company's base currency: what inventory is worth less. */
  cost: Money.Money,
  /** Its serial number, if it is one thing that has one. */
  serialNumber: Schema.OptionFromNullOr(Lot.LotCode),
  /** The day it came, for goods of a receipt. */
  receivedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
});

/** What was taken. */
export type Withdrawn = typeof Withdrawn.Type;
