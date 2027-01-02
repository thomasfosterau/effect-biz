/**
 * Stock receipts: goods that came to a warehouse, what was found of them, and
 * where they went.
 *
 * A receipt is a draft until it is posted, which is when stock comes in. What
 * is accepted goes to stock, what is held waits in quality until it is
 * inspected, and what is rejected never comes in.
 *
 * See {@link StockReceipt} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Product from "../catalogue/Product.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as Schema from "effect/Schema";

/** The entity kind of a receipt in events, errors and policies. */
export const ENTITY = "StockReceipt";

/** The kind of document that a company's `NumberSequence` numbers receipts by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("inventory.receipt");

/** A receipt's id. */
export const ReceiptId = Id.make("StockReceiptId");

/** A receipt's id. */
export type ReceiptId = typeof ReceiptId.Type;

/** Where a receipt is in its life. */
export const Status = Schema.Literals(["draft", "posted", "cancelled"]);

/** Where a receipt is in its life. */
export type Status = typeof Status.Type;

/** What was found of goods when they came. */
export const Outcome = Schema.Literals(["accepted", "held", "rejected"]);

/** What was found of goods when they came. */
export type Outcome = typeof Outcome.Type;

/** What goods came from: an order of a supplier, a customer's return, or a transfer. */
export const Origin = Schema.Struct({
  /** The kind of document. */
  kind: Schema.Literals(["purchase-order", "sales-return", "work-order"]),
  /** Its id. */
  id: StockRecord.Text,
});

/** What goods came from. */
export type Origin = typeof Origin.Type;

/** What came of an inspection so far, in the line's unit. */
export const Inspected = Schema.Struct({
  /** How much was good after all. */
  accepted: StockRecord.Amount,
  /** How much was not. */
  rejected: StockRecord.Amount,
});

/** What came of an inspection so far. */
export type Inspected = typeof Inspected.Type;

/** Some goods of one lot that came. */
export const ReceiptLine = Schema.Struct({
  /** Its id. */
  id: StockRecord.LineId,
  /** The line of the document they came from. */
  sourceLineId: Schema.OptionFromNullOr(StockRecord.Text),
  /** What came. */
  variantId: Product.VariantId,
  /** How much. */
  quantity: StockRecord.PositiveQuantity,
  /** The lot or serial number of it. */
  lot: Schema.OptionFromNullOr(Lot.Named),
  /** What was found of it. */
  outcome: Outcome,
  /** Why it was held or rejected. */
  reason: Schema.OptionFromNullOr(StockRecord.ReasonCode),
  /** Where it was put; where the warehouse keeps such goods unless given. */
  locationId: Schema.OptionFromNullOr(Location.LocationId),
  /** What one of the unit cost; what the document says unless given. */
  unitCost: Schema.OptionFromNullOr(StockRecord.Cost),
  /** The dimensions of what a customer sent back. */
  dimensions: DimensionSet.Field,
  /** What came of the inspection of what was held. */
  inspected: Inspected,
});

/** Some goods of one lot that came. */
export type ReceiptLine = typeof ReceiptLine.Type;

/**
 * Goods that came to a warehouse.
 *
 * @example
 * ```ts
 * import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
 *
 * console.log(StockReceipt.documentType); // "inventory.receipt"
 * ```
 */
export class StockReceipt extends Schema.Class<StockReceipt, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/StockReceipt/StockReceipt",
)({
  /** Its id. */
  id: ReceiptId,
  /** The company the goods came to. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The warehouse they came to. */
  warehouseId: Location.WarehouseId,
  /** Where it is in its life. */
  status: Status,
  /** What they came from. */
  origin: Schema.OptionFromNullOr(Origin),
  /** The sender's own reference, such as a delivery note's number. */
  reference: Schema.OptionFromNullOr(StockRecord.Text),
  /** What came. */
  lines: Schema.Array(ReceiptLine),
  /** What it was posted with. */
  postingId: Schema.OptionFromNullOr(StockMove.PostingId),
  /** When it was posted, and by whom. */
  posted: Schema.OptionFromNullOr(StockRecord.Mark),
  /** When it was cancelled, by whom, and why. */
  cancelled: Schema.OptionFromNullOr(StockRecord.Mark),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** Some goods of one lot, as a command gives them. */
export const LineInput = Schema.Struct({
  /** The line of the document they came from. */
  sourceLineId: Schema.optionalKey(StockRecord.Text),
  /** What came. */
  variantId: Product.VariantId,
  /** How much. */
  quantity: StockRecord.PositiveQuantity,
  /** The lot or serial number of it. */
  lot: Schema.optionalKey(Lot.Named),
  /** What was found of it: `accepted` unless given. */
  outcome: Schema.optionalKey(Outcome),
  /** Why it was held or rejected. */
  reason: Schema.optionalKey(StockRecord.ReasonCode),
  /** Where it was put. */
  locationId: Schema.optionalKey(Location.LocationId),
  /** What one of the unit cost. */
  unitCost: Schema.optionalKey(StockRecord.Cost),
  /** What is told apart of what it cost, such as a cost centre or a project. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
});

/** Some goods of one lot, as a command gives them. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.Array(LineInput).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(StockRecord.maxLines),
);

/** A receipt to create. */
export const CreateInput = Schema.Struct({
  /** The warehouse the goods came to. */
  warehouseId: Location.WarehouseId,
  /** What they came from. */
  origin: Schema.optionalKey(Origin),
  /** The sender's own reference. */
  reference: Schema.optionalKey(StockRecord.Text),
  /** What came: all that the document is still to bring unless given. */
  lines: Schema.optionalKey(Lines),
});

/** A receipt to create. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft. */
export const UpdateInput = Schema.Struct({
  /** The sender's own reference; `None` for none. */
  reference: Schema.optionalKey(Schema.OptionFromNullOr(StockRecord.Text)),
  /** What came, in place of what the draft says. */
  lines: Schema.optionalKey(Lines),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** What came of an inspection of what was held. */
export const InspectInput = Schema.Struct({
  /** Of which lines. */
  lines: Schema.NonEmptyArray(
    Schema.Struct({
      /** The line. */
      lineId: StockRecord.LineId,
      /** How much was good, in the line's unit: none unless given. */
      accepted: Schema.optionalKey(StockRecord.Amount),
      /** How much was not, in the line's unit: none unless given. */
      rejected: Schema.optionalKey(StockRecord.Amount),
      /** Where the good ones go; where the warehouse keeps stock unless given. */
      locationId: Schema.optionalKey(Location.LocationId),
      /** Why some were not good. */
      reason: Schema.optionalKey(StockRecord.ReasonCode),
    }),
  ),
});

/** What came of an inspection of what was held. */
export type InspectInput = typeof InspectInput.Type;

/** Where to put goods that were received elsewhere, such as at a dock. */
export const PutAwayInput = Schema.Struct({
  /** Which lines. */
  lines: Schema.NonEmptyArray(
    Schema.Struct({
      /** The line. */
      lineId: StockRecord.LineId,
      /** Where it goes; where the warehouse keeps stock unless given. */
      locationId: Schema.optionalKey(Location.LocationId),
      /** How much: all of the line unless given. */
      quantity: Schema.optionalKey(StockRecord.PositiveQuantity),
    }),
  ),
});

/** Where to put goods that were received elsewhere. */
export type PutAwayInput = typeof PutAwayInput.Type;

/** Which receipts to find: those that meet every condition given. */
export interface StockReceiptQuery extends Query.Query<StockReceipt> {
  /** They are of one of these documents. */
  readonly originIds?: ReadonlyArray<string>;
}
