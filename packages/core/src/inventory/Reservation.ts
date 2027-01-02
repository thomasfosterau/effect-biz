/**
 * A reservation: stock of a warehouse that is promised to a line of a sales
 * order, a transfer or a work order. What there is not enough of is a
 * backorder, and is set aside when more arrives.
 *
 * | Status | Until |
 * | --- | --- |
 * | `active` | some of it leaves, or it is released |
 * | `partially-fulfilled` | the rest leaves, or is released |
 * | `fulfilled` | for good, unless the line asks for more |
 * | `released` | for good, unless the line asks for it again |
 *
 * See {@link Reservation} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of a reservation in events, errors and policies. */
export const ENTITY = "StockReservation";

/** A reservation's id. */
export const ReservationId = Id.make("StockReservationId");

/** A reservation's id. */
export type ReservationId = typeof ReservationId.Type;

/** Where a reservation is in its life. */
export const Status = Schema.Literals(["active", "partially-fulfilled", "fulfilled", "released"]);

/** Where a reservation is in its life. */
export type Status = typeof Status.Type;

/** The kind of document that needs the stock. */
export const Demand = Schema.Literals(["sales-order", "transfer", "work-order"]);

/** The kind of document that needs the stock. */
export type Demand = typeof Demand.Type;

/** Stock that is set aside: where, which lot, and how much. */
export const Allocation = Schema.Struct({
  /** The location it is in. */
  locationId: Location.LocationId,
  /** The lot or serial number of it. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** How much, in the product's base unit. */
  quantity: StockRecord.PositiveAmount,
});

/** Stock that is set aside. */
export type Allocation = typeof Allocation.Type;

/** Who the stock is for, and which of their addresses it goes to. */
export const Recipient = Schema.Struct({
  /** The party. */
  partyId: StockRecord.Text,
  /** What tells the address from their others: its id, or a key of the host's. */
  addressKey: Schema.optionalKey(StockRecord.Text),
});

/** Who the stock is for. */
export type Recipient = typeof Recipient.Type;

/**
 * Stock promised to a line of a document.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
 *
 * console.log(Schema.is(Reservation.Demand)("sales-order")); // true
 * ```
 */
export class Reservation extends Schema.Class<Reservation, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Reservation/Reservation",
)({
  /** Its id. */
  id: ReservationId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The warehouse it is to come from. */
  warehouseId: Location.WarehouseId,
  /** What is promised. */
  variantId: Product.VariantId,
  /** The kind of document that needs it. */
  demand: Demand,
  /** That document. */
  documentId: StockRecord.Text,
  /** The line of it. */
  lineId: StockRecord.Text,
  /** The only lot that will do, if one was asked for. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** The only location it may come from, if one was asked for. */
  locationId: Schema.OptionFromNullOr(Location.LocationId),
  /** When it is wanted. */
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** How much it matters: more is served sooner, by a strategy that looks. */
  priority: Schema.Int,
  /** Who it is for. */
  recipient: Schema.OptionFromNullOr(Recipient),
  /** Whether the document is to go out all at once. */
  shipsComplete: Schema.Boolean,
  /** The dimensions of the line, which the move that takes the stock has. */
  dimensions: DimensionSet.OptionalField,
  /** The product's base unit, which every amount is in. */
  unit: Quantity.UnitCode,
  /** How much is promised, with what has left. */
  quantity: StockRecord.Amount,
  /** How much has left. */
  fulfilled: StockRecord.Amount,
  /** What is set aside for it. */
  allocations: Schema.Array(Allocation),
  /** Whether less is set aside than is still to leave. */
  isShort: Schema.Boolean,
  /** Where it is in its life. */
  status: Status,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** Which reservations to find: those that meet every condition given. */
export interface ReservationQuery extends Query.Query<Reservation> {
  /**
   * They are wanted on this day or later. One that has no day counts by when
   * it was made, in UTC.
   */
  readonly wantedSince?: CalendarDate.CalendarDate;
}

/** How much is set aside. */
export const reservedOf = ({
  allocations,
}: Pick<Reservation, "allocations">): BigDecimal.BigDecimal =>
  BigDecimal.sumAll(allocations.map(({ quantity }) => quantity));

/** How much has still to leave. */
export const openOf = ({
  quantity,
  fulfilled,
}: Pick<Reservation, "quantity" | "fulfilled">): BigDecimal.BigDecimal =>
  BigDecimal.subtract(quantity, fulfilled);

/** How much is still to leave and not set aside. */
export const backorderedOf = (
  self: Pick<Reservation, "quantity" | "fulfilled" | "allocations">,
): BigDecimal.BigDecimal => BigDecimal.subtract(openOf(self), reservedOf(self));

/** What a line of a document needs. */
export const DemandLine = Schema.Struct({
  /** The line. */
  lineId: StockRecord.Text,
  /** What it needs. A line that needs several variants, as a kit does, is given once for each. */
  variantId: Product.VariantId,
  /** How much, in any unit of the product's, with what has left already. */
  quantity: Quantity.NonNegativeQuantity,
  /** The warehouse it is to come from. */
  warehouseId: Location.WarehouseId,
  /** The only lot that will do. */
  lotId: Schema.optionalKey(Lot.LotId),
  /** The only location it may come from. */
  locationId: Schema.optionalKey(Location.LocationId),
  /** When it is wanted. */
  requestedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The dimensions of the line: none unless given. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
});

/** What a line of a document needs. */
export type DemandLine = typeof DemandLine.Type;

/**
 * All that a document needs now. What it needed before and does not name any
 * more is released.
 */
export const RequestInput = Schema.Struct({
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The kind of document. */
  demand: Demand,
  /** The document. */
  documentId: StockRecord.Text,
  /** How much it matters: 0 unless given. */
  priority: Schema.optionalKey(Schema.Int),
  /** Who it is for. */
  recipient: Schema.optionalKey(Recipient),
  /** Whether it is to go out all at once: no unless given. */
  shipsComplete: Schema.optionalKey(Schema.Boolean),
  /** What its lines need. */
  lines: Schema.Array(DemandLine).check(Schema.isMaxLength(StockRecord.maxLines)),
});

/** All that a document needs now. */
export type RequestInput = typeof RequestInput.Type;

/** The document whose reservations to release. */
export const ReleaseInput = Schema.Struct({
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The kind of document. */
  demand: Demand,
  /** The document. */
  documentId: StockRecord.Text,
});

/** The document whose reservations to release. */
export type ReleaseInput = typeof ReleaseInput.Type;

/** What to share out again. */
export const AllocateInput = Schema.Struct({
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** Of what. */
  variantIds: Schema.Array(Product.VariantId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(StockRecord.maxLines),
  ),
});

/** What to share out again. */
export type AllocateInput = typeof AllocateInput.Type;
