/**
 * The events recorded of shipments, each at version 1. A payload carries ids
 * and amounts, in products' base units, and never whom it goes to.
 *
 * See {@link Shipped} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Shipment from "./Shipment.js";
import * as StockRecord from "./StockRecord.js";

const Named = Schema.Struct({
  shipmentId: Shipment.ShipmentId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
});

/** What every event says of a shipment. */
export const payloadOf = (each: Shipment.Shipment): typeof Named.Type => ({
  shipmentId: each.id,
  number: each.number,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
});

const Filled = Schema.Struct({
  ...Named.fields,
  /** What of which documents. */
  lines: Schema.Array(
    Schema.Struct({
      documentId: StockRecord.Text,
      documentLineId: StockRecord.Text,
      variantId: Product.VariantId,
      quantity: StockRecord.PositiveAmount,
    }),
  ),
});

/** What an event says of a shipment with what is in it. */
export const filledOf = (each: Shipment.Shipment): typeof Filled.Type => ({
  ...payloadOf(each),
  lines: each.lines.map(({ documentId, documentLineId, variantId, quantity }) => ({
    documentId,
    documentLineId,
    variantId,
    quantity,
  })),
});

/**
 * Goods left for whom they are for: the document they were promised to is
 * fulfilled by so much.
 *
 * @example
 * ```ts
 * import * as ShipmentEvent from "@thomasfosterau/effect-biz/inventory/ShipmentEvent";
 *
 * console.log(ShipmentEvent.Shipped.type); // "inventory.shipment.shipped"
 * ```
 */
export const Shipped = DomainEvent.make("inventory.shipment.shipped", Filled);

/** There is a new draft of a shipment. */
export const Created = DomainEvent.make("inventory.shipment.created", Named);

/** Who carries a shipment, or what was picked of it so far, changed. */
export const Updated = DomainEvent.make("inventory.shipment.updated", Named);

/** Goods are to be picked. */
export const PickingStarted = DomainEvent.make("inventory.shipment.picking-started", Named);

/** Goods were picked and packed. What was not picked is no part of it any more. */
export const Packed = DomainEvent.make("inventory.shipment.packed", Filled);

/** Goods arrived. */
export const Delivered = DomainEvent.make("inventory.shipment.delivered", Filled);

/** A shipment was cancelled before it left: what it was to carry stays promised. */
export const Cancelled = DomainEvent.make("inventory.shipment.cancelled", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Shipped,
  Created,
  Updated,
  PickingStarted,
  Packed,
  Delivered,
  Cancelled,
]);
