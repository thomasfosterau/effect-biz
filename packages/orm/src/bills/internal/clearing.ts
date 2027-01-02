/**
 * What came of each order and what that was posted at, with what was put right
 * of it since, so that goods that were all billed leave nothing received and
 * not billed.
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Schema from "effect/Schema";

/** What came of one line, in the product's base unit and the company's base currency. */
const ClearingLine = Schema.Struct({
  lineId: PurchaseOrder.LineId,
  received: Decimal.Decimal,
  /** What that was posted at. */
  value: Decimal.Decimal,
  /** What was added so far to what the bills themselves clear. */
  adjusted: Decimal.Decimal,
});

/** What came of one line. */
export type ClearingLine = typeof ClearingLine.Type;

/** What came of an order, whose id it has. */
export class OrderClearing extends Schema.Class<OrderClearing, { readonly brand: unique symbol }>(
  "@effect-biz/orm/bills/internal/clearing/OrderClearing",
)({
  id: PurchaseOrder.PurchaseOrderId,
  lines: Schema.Array(ClearingLine),
  audit: Audit.AuditFields,
}) {}
