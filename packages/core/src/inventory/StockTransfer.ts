/**
 * Stock transfers: goods on their way from one warehouse of a company to
 * another.
 *
 * A transfer is a draft until it is confirmed, which sets its goods aside
 * where they are. Once shipped they are in transit: nowhere to be picked from,
 * and expected where they go. What never arrives is written off when the rest
 * is received.
 *
 * See {@link StockTransfer} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of a transfer in events, errors and policies. */
export const ENTITY = "StockTransfer";

/** The kind of document that a company's `NumberSequence` numbers transfers by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("inventory.transfer");

/** A transfer's id. */
export const TransferId = Id.make("StockTransferId");

/** A transfer's id. */
export type TransferId = typeof TransferId.Type;

/** Where a transfer is in its life. */
export const Status = Schema.Literals([
  "draft",
  "confirmed",
  "in-transit",
  "received",
  "cancelled",
]);

/** Where a transfer is in its life. */
export type Status = typeof Status.Type;

/** Goods of one lot that are in transit. */
export const InTransit = Schema.Struct({
  /** The lot or serial number of them. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** How much, in the product's base unit. */
  quantity: StockRecord.PositiveAmount,
});

/** Goods of one lot that are in transit. */
export type InTransit = typeof InTransit.Type;

/** What of one variant is transferred. Every amount is in the product's base unit. */
export const TransferLine = Schema.Struct({
  /** Its id. */
  id: StockRecord.LineId,
  /** What goes. */
  variantId: Product.VariantId,
  /** The product's base unit. */
  unit: Quantity.UnitCode,
  /** How much is to go. */
  quantity: StockRecord.PositiveAmount,
  /** How much has gone. */
  shipped: StockRecord.Amount,
  /** How much has arrived. */
  received: StockRecord.Amount,
  /** How much was lost on the way. */
  missing: StockRecord.Amount,
  /** What is in transit now. */
  inTransit: Schema.Array(InTransit),
});

/** What of one variant is transferred. */
export type TransferLine = typeof TransferLine.Type;

/** How much of a line has still to go. */
export const openOf = ({
  quantity,
  shipped,
}: Pick<TransferLine, "quantity" | "shipped">): BigDecimal.BigDecimal =>
  BigDecimal.subtract(quantity, shipped);

/**
 * Goods on their way from one warehouse to another.
 *
 * @example
 * ```ts
 * import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
 *
 * console.log(StockTransfer.documentType); // "inventory.transfer"
 * ```
 */
export class StockTransfer extends Schema.Class<StockTransfer, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/StockTransfer/StockTransfer",
)({
  /** Its id. */
  id: TransferId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The warehouse the goods come from. */
  fromWarehouseId: Location.WarehouseId,
  /** The warehouse they go to. */
  toWarehouseId: Location.WarehouseId,
  /** Where it is in its life. */
  status: Status,
  /** When the goods are wanted. */
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** When they are to arrive. */
  expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What goes. */
  lines: Schema.Array(TransferLine),
  /** When it was cancelled, by whom, and why. */
  cancelled: Schema.OptionFromNullOr(StockRecord.Mark),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What of one variant to transfer. */
export const LineInput = Schema.Struct({
  /** What goes. */
  variantId: Product.VariantId,
  /** How much, in any unit of the product's. */
  quantity: StockRecord.PositiveQuantity,
});

/** What of one variant to transfer. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.Array(LineInput).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(StockRecord.maxLines),
);

/** A transfer to create. */
export const CreateInput = Schema.Struct({
  /** The warehouse the goods come from. */
  fromWarehouseId: Location.WarehouseId,
  /** The warehouse they go to. */
  toWarehouseId: Location.WarehouseId,
  /** When they are wanted. */
  requestedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** When they are to arrive. */
  expectedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What goes. */
  lines: Lines,
});

/** A transfer to create. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft. */
export const UpdateInput = Schema.Struct({
  /** When the goods are wanted; `None` for no day. */
  requestedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** When they are to arrive; `None` for no day. */
  expectedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** What goes, in place of what the draft says. */
  lines: Schema.optionalKey(Lines),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** What arrived of a transfer. */
export const ReceiveInput = Schema.Struct({
  /** What of each line: all that is in transit unless given. */
  lines: Schema.optionalKey(
    Schema.NonEmptyArray(
      Schema.Struct({
        /** The line. */
        lineId: StockRecord.LineId,
        /** The lot or serial number, where several of the line are in transit. */
        lotId: Schema.optionalKey(Lot.LotId),
        /** How much arrived, in the product's base unit. */
        received: Schema.optionalKey(StockRecord.Amount),
        /** How much is lost, in the product's base unit. */
        missing: Schema.optionalKey(StockRecord.Amount),
        /** Where it was put; where the warehouse keeps stock unless given. */
        locationId: Schema.optionalKey(Location.LocationId),
      }),
    ),
  ),
  /** Why some is missing: `lost-in-transit` unless given. */
  reason: Schema.optionalKey(StockRecord.ReasonCode),
});

/** What arrived of a transfer. */
export type ReceiveInput = typeof ReceiveInput.Type;
