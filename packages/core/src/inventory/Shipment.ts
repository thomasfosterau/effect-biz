/**
 * A shipment: goods that leave a warehouse together for one address, for one
 * sales order or for several.
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is given to pickers, packed or cancelled |
 * | `picking` | what was picked is packed |
 * | `packed` | it leaves |
 * | `shipped` | it arrives |
 * | `delivered`, `cancelled` | for good |
 *
 * What was not picked stays promised to the order, for another shipment.
 *
 * See {@link Shipment} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import * as NumberSequence from "../NumberSequence.js";
import * as PartySnapshot from "../party/PartySnapshot.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as Reservation from "./Reservation.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";

/** The entity kind of a shipment in events, errors and policies. */
export const ENTITY = "Shipment";

/** The kind of document that a company's `NumberSequence` numbers shipments by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("inventory.shipment");

/** A shipment's id. */
export const ShipmentId = Id.make("ShipmentId");

/** A shipment's id. */
export type ShipmentId = typeof ShipmentId.Type;

/** Where a shipment is in its life. */
export const Status = Schema.Literals([
  "draft",
  "picking",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
]);

/** Where a shipment is in its life. */
export type Status = typeof Status.Type;

/** What of one reservation goes. Every amount is in the product's base unit. */
export const ShipmentLine = Schema.Struct({
  /** Its id. */
  id: StockRecord.LineId,
  /** What was promised. */
  reservationId: Reservation.ReservationId,
  /** The sales order it was promised to. */
  documentId: StockRecord.Text,
  /** The line of it. */
  documentLineId: StockRecord.Text,
  /** What goes. */
  variantId: Product.VariantId,
  /** The product's base unit. */
  unit: Quantity.UnitCode,
  /** How much is to go; once it is packed, how much was picked. */
  quantity: StockRecord.PositiveAmount,
  /** What was picked, and from where. */
  picks: Schema.Array(Reservation.Allocation),
});

/** What of one reservation goes. */
export type ShipmentLine = typeof ShipmentLine.Type;

/** How much of a line was picked. */
export const pickedOf = ({ picks }: Pick<ShipmentLine, "picks">): BigDecimal.BigDecimal =>
  BigDecimal.sumAll(picks.map(({ quantity }) => quantity));

/** A box, a pallet, or whatever carries some of a shipment. */
export const Package = Schema.Struct({
  /** What is written on it. */
  reference: Schema.OptionFromNullOr(StockRecord.Text),
  /** What it weighs. */
  weight: Schema.OptionFromNullOr(StockRecord.PositiveQuantity),
  /** How long, wide and high it is. */
  dimensions: Schema.OptionFromNullOr(
    Schema.Struct({
      length: StockRecord.PositiveQuantity,
      width: StockRecord.PositiveQuantity,
      height: StockRecord.PositiveQuantity,
    }),
  ),
  /** What is in it, in products' base units. */
  contents: Schema.Array(
    Schema.Struct({ lineId: StockRecord.LineId, quantity: StockRecord.PositiveAmount }),
  ),
  /** What the carrier tracks it by. */
  trackingNumber: Schema.OptionFromNullOr(StockRecord.Text),
});

/** A box, a pallet, or whatever carries some of a shipment. */
export type Package = typeof Package.Type;

/** Who carries a shipment, and how. */
export const Carriage = Schema.Struct({
  /** The carrier, by the host's code. */
  carrier: StockRecord.Text,
  /** Which of its services. */
  service: Schema.OptionFromNullOr(StockRecord.Text),
  /** What it tracks the whole shipment by. */
  trackingNumber: Schema.OptionFromNullOr(StockRecord.Text),
  /** Where its label is, as the carrier's or the host's reference. */
  label: Schema.OptionFromNullOr(StockRecord.Text),
});

/** Who carries a shipment, and how. */
export type Carriage = typeof Carriage.Type;

/**
 * A shipment.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
 *
 * console.log(Schema.is(Shipment.Status)("packed")); // true
 * ```
 */
export class Shipment extends Schema.Class<Shipment, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Shipment/Shipment",
)({
  /** Its id. */
  id: ShipmentId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The warehouse it leaves from. */
  warehouseId: Location.WarehouseId,
  /** Where it is in its life. */
  status: Status,
  /** Who it is for. */
  recipient: Schema.OptionFromNullOr(Reservation.Recipient),
  /** Their name and address as they were. */
  shipTo: Schema.OptionFromNullOr(PartySnapshot.PartySnapshot),
  /** When it is to leave. */
  plannedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What goes. */
  lines: Schema.Array(ShipmentLine),
  /** What it is packed in. */
  packages: Schema.Array(Package),
  /** Who carries it. */
  carriage: Schema.OptionFromNullOr(Carriage),
  /** What it left with. */
  postingId: Schema.OptionFromNullOr(StockMove.PostingId),
  /** When it left, and who said so. */
  shipped: Schema.OptionFromNullOr(StockRecord.Mark),
  /** When it arrived, and who said so. */
  delivered: Schema.OptionFromNullOr(StockRecord.Mark),
  /** When it was cancelled, by whom, and why. */
  cancelled: Schema.OptionFromNullOr(StockRecord.Mark),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** A shipment to create. */
export const CreateInput = Schema.Struct({
  /** The warehouse it leaves from. */
  warehouseId: Location.WarehouseId,
  /** Which sales orders it is for. They go to the same address. */
  documentIds: Schema.NonEmptyArray(StockRecord.Text).check(Schema.isMaxLength(50)),
  /** What of them goes, in products' base units: all that is set aside unless given. */
  lines: Schema.optionalKey(
    Schema.NonEmptyArray(
      Schema.Struct({
        /** What was promised. */
        reservationId: Reservation.ReservationId,
        /** How much of it. */
        quantity: StockRecord.PositiveAmount,
      }),
    ),
  ),
  /** Whom it goes to, and where: what the documents say unless given. */
  shipTo: Schema.optionalKey(PartySnapshot.PartySnapshot),
  /** When it is to leave. */
  plannedOn: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** A shipment to create. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a shipment that has yet to leave. */
export const UpdateInput = Schema.Struct({
  /** Whom it goes to, and where. */
  shipTo: Schema.optionalKey(PartySnapshot.PartySnapshot),
  /** When it is to leave; `None` for no day. */
  plannedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
});

/** What to change of a shipment that has yet to leave. */
export type UpdateInput = typeof UpdateInput.Type;

/** What was picked. */
export const PickInput = Schema.Struct({
  /** What, and from where: all that the pick list says unless given. */
  lines: Schema.optionalKey(
    Schema.NonEmptyArray(
      Schema.Struct({
        /** The line. */
        lineId: StockRecord.LineId,
        /** The location it was taken from. */
        locationId: Location.LocationId,
        /** The lot or serial number of it. */
        lotId: Schema.optionalKey(Lot.LotId),
        /** How much, in the product's base unit. None says that there was none. */
        quantity: StockRecord.Amount,
      }),
    ).check(Schema.isMaxLength(StockRecord.maxLines)),
  ),
});

/** What was picked. */
export type PickInput = typeof PickInput.Type;

/** What a shipment is packed in. */
export const PackInput = Schema.Struct({
  /** The packages: one with everything in it unless given. */
  packages: Schema.optionalKey(
    Schema.NonEmptyArray(
      Schema.Struct({
        /** What is written on it. */
        reference: Schema.optionalKey(StockRecord.Text),
        /** What it weighs. */
        weight: Schema.optionalKey(StockRecord.PositiveQuantity),
        /** How long, wide and high it is. */
        dimensions: Schema.optionalKey(
          Schema.Struct({
            length: StockRecord.PositiveQuantity,
            width: StockRecord.PositiveQuantity,
            height: StockRecord.PositiveQuantity,
          }),
        ),
        /** What is in it, in products' base units. */
        contents: Package.fields.contents,
      }),
    ),
  ),
});

/** What a shipment is packed in. */
export type PackInput = typeof PackInput.Type;

/** How a shipment leaves. */
export const ShipInput = Schema.Struct({
  /** The carrier, by the host's code. */
  carrier: Schema.optionalKey(StockRecord.Text),
  /** Which of its services. */
  service: Schema.optionalKey(StockRecord.Text),
  /** What it tracks the shipment by. */
  trackingNumber: Schema.optionalKey(StockRecord.Text),
});

/** How a shipment leaves. */
export type ShipInput = typeof ShipInput.Type;

/** Which service of a carrier to book. */
export const BookInput = Schema.Struct({
  /** The carrier, by the host's code. */
  carrier: StockRecord.Text,
  /** Which of its services. */
  service: StockRecord.Text,
});

/** Which service of a carrier to book. */
export type BookInput = typeof BookInput.Type;

/** Something to pick. */
export const Task = Schema.Struct({
  /** The shipment. */
  shipmentId: ShipmentId,
  /** The line of it. */
  lineId: StockRecord.LineId,
  /** Where to go. */
  locationId: Location.LocationId,
  /** That location's code. */
  location: Schema.String,
  /** What to take. */
  variantId: Product.VariantId,
  /** The lot or serial number to take. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** How much. */
  quantity: Quantity.Quantity,
});

/** Something to pick. */
export type Task = typeof Task.Type;

/** What to pick, by location: for one shipment, or for a wave of them. */
export const PickList = Schema.Struct({
  /** What to pick, in the order of the locations' codes. */
  tasks: Schema.Array(Task),
  /** What nothing is set aside for any more, in products' base units. */
  short: Schema.Array(
    Schema.Struct({
      shipmentId: ShipmentId,
      lineId: StockRecord.LineId,
      quantity: StockRecord.PositiveAmount,
    }),
  ),
});

/** What to pick, by location. */
export type PickList = typeof PickList.Type;

/** What a delivery note says. */
export const DeliveryNote = Schema.Struct({
  /** The shipment. */
  shipmentId: ShipmentId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** Whom it goes to, and where. */
  shipTo: Schema.OptionFromNullOr(PartySnapshot.PartySnapshot),
  /** Who carries it. */
  carriage: Schema.OptionFromNullOr(Carriage),
  /** How many packages there are. */
  packages: Schema.Int,
  /** What is in it. */
  lines: Schema.Array(
    Schema.Struct({
      /** The sales order it is for. */
      documentId: StockRecord.Text,
      /** The line of it. */
      documentLineId: StockRecord.Text,
      /** What it is. */
      variantId: Product.VariantId,
      /** The product's name. */
      name: Schema.String,
      /** The variant's stock-keeping unit. */
      sku: Schema.OptionFromNullOr(Product.Sku),
      /** How much goes. */
      quantity: Quantity.Quantity,
      /** How much the line is still owed after it. */
      outstanding: Quantity.Quantity,
      /** The lots and serial numbers of it. */
      lots: Schema.Array(Lot.LotCode),
    }),
  ),
});

/** What a delivery note says. */
export type DeliveryNote = typeof DeliveryNote.Type;

/** Which shipments to find: those that meet every condition given. */
export interface ShipmentQuery extends Query.Query<Shipment> {
  /** They have something for one of these documents. */
  readonly documentIds?: ReadonlyArray<string>;
}
