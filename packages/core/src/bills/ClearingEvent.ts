/**
 * The event recorded when goods turn out to have been billed for more or less
 * than they came at, for the accounts. A payload carries ids and amounts.
 *
 * See {@link Varied} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Product from "../catalogue/Product.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as PurchaseOrder from "../purchasing/PurchaseOrder.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of aggregate that says what of an order's goods is cleared: it is by the order's id. */
export const AGGREGATE = "OrderClearing";

/**
 * What an order's goods were billed for changed beside what they came at.
 *
 * @example
 * ```ts
 * import * as ClearingEvent from "@thomasfosterau/effect-biz/bills/ClearingEvent";
 *
 * console.log(ClearingEvent.Varied.type); // "bills.goods.varied"
 * ```
 */
export const Varied = DomainEvent.make(
  "bills.goods.varied",
  Schema.Struct({
    companyId: Tenancy.CompanyId,
    orderId: PurchaseOrder.PurchaseOrderId,
    /** The day it counts on. */
    date: CalendarDate.CalendarDate,
    /** By how much, in the company's base currency. */
    lines: Schema.Array(
      Schema.Struct({
        lineId: PurchaseOrder.LineId,
        variantId: Schema.OptionFromNullOr(Product.VariantId),
        /** What else the order's line is told apart by, such as a cost centre or a project. */
        dimensions: DimensionSet.Field,
        /** What is to be taken off what was received and not billed beyond what the bills did; less than zero to put back. */
        amount: Money.Money,
      }),
    ),
  }),
);

/** The event, for `AuditTrail.subscriber`: in the trail of its order too. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Varied, {
    touches: ({ orderId }) => [{ entityKind: PurchaseOrder.ENTITY, entityId: orderId }],
  }),
]);
