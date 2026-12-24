/**
 * The events recorded of transfers, each at version 1. A payload carries ids
 * and amounts, in products' base units.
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
import * as StockRecord from "./StockRecord.js";
import * as StockTransfer from "./StockTransfer.js";

const Named = Schema.Struct({
  transferId: StockTransfer.TransferId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  fromWarehouseId: Location.WarehouseId,
  toWarehouseId: Location.WarehouseId,
});

/** What every event says of a transfer. */
export const payloadOf = (each: StockTransfer.StockTransfer): typeof Named.Type => ({
  transferId: each.id,
  number: each.number,
  companyId: each.companyId,
  fromWarehouseId: each.fromWarehouseId,
  toWarehouseId: each.toWarehouseId,
});

const Moved = Schema.Struct({
  lineId: StockRecord.LineId,
  variantId: Product.VariantId,
  quantity: StockRecord.Amount,
});

/**
 * Goods left for the other warehouse.
 *
 * @example
 * ```ts
 * import * as StockTransferEvent from "@thomasfosterau/effect-biz/inventory/StockTransferEvent";
 *
 * console.log(StockTransferEvent.Shipped.type); // "inventory.transfer.shipped"
 * ```
 */
export const Shipped = DomainEvent.make(
  "inventory.transfer.shipped",
  Schema.Struct({ ...Named.fields, lines: Schema.Array(Moved) }),
);

/** Goods arrived, and some may be lost. */
export const Received = DomainEvent.make(
  "inventory.transfer.received",
  Schema.Struct({
    ...Named.fields,
    lines: Schema.Array(Schema.Struct({ ...Moved.fields, missing: StockRecord.Amount })),
  }),
);

/** There is a new draft of a transfer. */
export const Created = DomainEvent.make("inventory.transfer.created", Named);

/** A draft of a transfer changed. */
export const Updated = DomainEvent.make("inventory.transfer.updated", Named);

/** A transfer is to go: its goods are set aside. */
export const Confirmed = DomainEvent.make("inventory.transfer.confirmed", Named);

/** Nothing more goes or comes of a transfer. */
export const Closed = DomainEvent.make("inventory.transfer.closed", Named);

/** A transfer was cancelled before anything went. */
export const Cancelled = DomainEvent.make("inventory.transfer.cancelled", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Shipped,
  Received,
  Created,
  Updated,
  Confirmed,
  Closed,
  Cancelled,
]);
