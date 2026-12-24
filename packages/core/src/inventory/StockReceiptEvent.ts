/**
 * The events recorded of receipts, each at version 1. A payload carries ids
 * and amounts.
 *
 * See {@link Posted} for an example.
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
import * as StockReceipt from "./StockReceipt.js";
import * as StockRecord from "./StockRecord.js";

const Named = Schema.Struct({
  receiptId: StockReceipt.ReceiptId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
  origin: Schema.OptionFromNullOr(StockReceipt.Origin),
});

/** What every event says of a receipt. */
export const payloadOf = (each: StockReceipt.StockReceipt): typeof Named.Type => ({
  receiptId: each.id,
  number: each.number,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
  origin: each.origin,
});

/** Some goods, and what was found of them. */
const FoundLine = Schema.Struct({
  lineId: StockRecord.LineId,
  sourceLineId: Schema.OptionFromNullOr(StockRecord.Text),
  variantId: Product.VariantId,
  /** How much, in the product's base unit. */
  quantity: StockRecord.PositiveQuantity,
  outcome: StockReceipt.Outcome,
  reason: Schema.OptionFromNullOr(StockRecord.ReasonCode),
});

/** Some goods, and what was found of them. */
export type Found = typeof FoundLine.Type;

/**
 * Goods came in.
 *
 * @example
 * ```ts
 * import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
 *
 * console.log(StockReceiptEvent.Posted.type); // "inventory.receipt.posted"
 * ```
 */
export const Posted = DomainEvent.make(
  "inventory.receipt.posted",
  Schema.Struct({ ...Named.fields, lines: Schema.Array(FoundLine) }),
);

/** Goods that were held were inspected. */
export const Inspected = DomainEvent.make(
  "inventory.receipt.inspected",
  Schema.Struct({ ...Named.fields, lines: Schema.Array(FoundLine) }),
);

/** There is a new draft of a receipt. */
export const Created = DomainEvent.make("inventory.receipt.created", Named);

/** A draft of a receipt changed. */
export const Updated = DomainEvent.make("inventory.receipt.updated", Named);

/** A draft of a receipt was cancelled. */
export const Cancelled = DomainEvent.make("inventory.receipt.cancelled", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Posted,
  Inspected,
  Created,
  Updated,
  Cancelled,
]);
