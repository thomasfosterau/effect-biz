/**
 * What approved bills have of each order, so that a bill is matched to what is
 * left of it. Two bills of one order that are approved at once both change
 * this, so the second is matched again once the first counts.
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Schema from "effect/Schema";

/** The entity kind in errors. */
export const ENTITY = "BilledOrder";

/** What approved bills have of an order, whose id it has. */
export class BilledOrder extends Schema.Class<BilledOrder, { readonly brand: unique symbol }>(
  "@effect-biz/orm/bills/internal/billedOrder/BilledOrder",
)({
  id: PurchaseOrder.PurchaseOrderId,
  lines: Schema.Array(
    Schema.Struct({
      lineId: PurchaseOrder.LineId,
      quantity: Decimal.Decimal,
      freight: Decimal.Decimal,
    }),
  ),
  audit: Audit.AuditFields,
}) {}
