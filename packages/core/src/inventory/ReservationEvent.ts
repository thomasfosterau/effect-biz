/**
 * The events recorded of reservations, each at version 1. A payload carries
 * ids and quantities.
 *
 * See {@link Changed} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Reservation from "./Reservation.js";

const Named = Schema.Struct({
  reservationId: Reservation.ReservationId,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
  variantId: Product.VariantId,
  demand: Reservation.Demand,
  documentId: Schema.String,
  lineId: Schema.String,
  status: Reservation.Status,
  /** How much is promised, with what has left. */
  quantity: Decimal.Decimal,
  /** How much is set aside now. */
  reserved: Decimal.Decimal,
  /** How much has left. */
  fulfilled: Decimal.Decimal,
  /** How much is still to leave and not set aside. */
  backordered: Decimal.Decimal,
});

/** What every event says of a reservation. */
export const payloadOf = (each: Reservation.Reservation): typeof Named.Type => ({
  reservationId: each.id,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
  variantId: each.variantId,
  demand: each.demand,
  documentId: each.documentId,
  lineId: each.lineId,
  status: each.status,
  quantity: each.quantity,
  reserved: Reservation.reservedOf(each),
  fulfilled: each.fulfilled,
  backordered: Reservation.backorderedOf(each),
});

/**
 * What a line needs, or what is set aside for it, is new or different, or
 * was released.
 *
 * @example
 * ```ts
 * import * as ReservationEvent from "@thomasfosterau/effect-biz/inventory/ReservationEvent";
 *
 * console.log(ReservationEvent.Changed.type); // "inventory.reservation.changed"
 * ```
 */
export const Changed = DomainEvent.make(
  "inventory.reservation.changed",
  Schema.Struct({
    ...Named.fields,
    /** How much more is set aside than before; less than nothing for less. */
    by: Decimal.Decimal,
  }),
);

/** Some of what is promised left the warehouse, or all of it. */
export const Fulfilled = DomainEvent.make(
  "inventory.reservation.fulfilled",
  Schema.Struct({
    ...Named.fields,
    /** How much left. */
    left: Decimal.Decimal,
  }),
);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Changed,
  Fulfilled,
]);
