/**
 * The event recorded of incoming stock, at version 1. Its payload carries ids
 * and quantities.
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
import * as IncomingStock from "./IncomingStock.js";
import * as Location from "./Location.js";

const Named = Schema.Struct({
  incomingId: IncomingStock.IncomingId,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
  variantId: Product.VariantId,
  supply: IncomingStock.Supply,
  documentId: Schema.String,
  lineId: Schema.String,
  status: IncomingStock.Status,
  /** How much is still to come. */
  open: Decimal.Decimal,
});

/** What the event says of incoming stock. */
export const payloadOf = (each: IncomingStock.IncomingStock): typeof Named.Type => ({
  incomingId: each.id,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
  variantId: each.variantId,
  supply: each.supply,
  documentId: each.documentId,
  lineId: each.lineId,
  status: each.status,
  open: IncomingStock.openOf(each),
});

/**
 * What a line of a document is to bring is new or different, or has come.
 *
 * @example
 * ```ts
 * import * as IncomingStockEvent from "@thomasfosterau/effect-biz/inventory/IncomingStockEvent";
 *
 * console.log(IncomingStockEvent.Changed.type); // "inventory.incoming.changed"
 * ```
 */
export const Changed = DomainEvent.make("inventory.incoming.changed", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Changed]);
