/**
 * Stock that is on its way to a warehouse: what a line of a purchase order, a
 * transfer or a work order is to bring.
 *
 * See {@link IncomingStock} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of incoming stock in events, errors and policies. */
export const ENTITY = "IncomingStock";

/** The id of incoming stock. */
export const IncomingId = Id.make("IncomingStockId");

/** The id of incoming stock. */
export type IncomingId = typeof IncomingId.Type;

/** The kind of document that brings stock. */
export const Supply = Schema.Literals(["purchase-order", "transfer", "work-order"]);

/** The kind of document that brings stock. */
export type Supply = typeof Supply.Type;

/** Whether more is to come. */
export const Status = Schema.Literals(["expected", "closed"]);

/** Whether more is to come. */
export type Status = typeof Status.Type;

/**
 * What a line of a document is to bring.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
 *
 * console.log(Schema.is(IncomingStock.Supply)("purchase-order")); // true
 * ```
 */
export class IncomingStock extends Schema.Class<IncomingStock, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/IncomingStock/IncomingStock",
)({
  /** Its id. */
  id: IncomingId,
  /** The company whose stock it is to be. */
  companyId: Tenancy.CompanyId,
  /** The warehouse it is on its way to. */
  warehouseId: Location.WarehouseId,
  /** What is on its way. */
  variantId: Product.VariantId,
  /** The kind of document that brings it. */
  supply: Supply,
  /** That document. */
  documentId: StockRecord.Text,
  /** The line of it. */
  lineId: StockRecord.Text,
  /** The product's base unit, which every amount is in. */
  unit: Quantity.UnitCode,
  /** How much is to come, with what has. */
  quantity: StockRecord.Amount,
  /** How much has come. */
  arrived: StockRecord.Amount,
  /** When it is to come. */
  expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What one of the base unit costs. */
  unitCost: Schema.OptionFromNullOr(StockRecord.Cost),
  /** Whether more is to come. */
  status: Status,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** How much is still to come. */
export const openOf = ({
  quantity,
  arrived,
  status,
}: Pick<IncomingStock, "quantity" | "arrived" | "status">): BigDecimal.BigDecimal =>
  status === "closed"
    ? BigDecimal.fromBigInt(0n)
    : BigDecimal.max(BigDecimal.subtract(quantity, arrived), BigDecimal.fromBigInt(0n));

/** What a line of a document is to bring. */
export const SupplyLine = Schema.Struct({
  /** The line. */
  lineId: StockRecord.Text,
  /** What it brings. */
  variantId: Product.VariantId,
  /** The warehouse it goes to. */
  warehouseId: Location.WarehouseId,
  /** How much, in any unit of the product's, with what has come already. */
  quantity: Quantity.NonNegativeQuantity,
  /** When it is to come. */
  expectedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What one of the unit given costs. */
  unitCost: Schema.optionalKey(StockRecord.Cost),
});

/** What a line of a document is to bring. */
export type SupplyLine = typeof SupplyLine.Type;

/** All that a document is to bring now. What it brought before and does not name any more is closed. */
export const ExpectInput = Schema.Struct({
  /** The company whose stock it is to be. */
  companyId: Tenancy.CompanyId,
  /** The kind of document. */
  supply: Supply,
  /** The document. */
  documentId: StockRecord.Text,
  /** What its lines bring. */
  lines: Schema.Array(SupplyLine).check(Schema.isMaxLength(StockRecord.maxLines)),
});

/** All that a document is to bring now. */
export type ExpectInput = typeof ExpectInput.Type;
