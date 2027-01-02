/**
 * The events recorded of returns to suppliers, each at version 1. A payload
 * carries ids, numbers, codes, quantities and amounts, never what somebody
 * wrote.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseReturn from "./PurchaseReturn.js";

/** The payload of every event: which it is, of which order, and whose. */
const Named = Schema.Struct({
  returnId: PurchaseReturn.PurchaseReturnId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  orderId: PurchaseOrder.PurchaseOrderId,
  supplierId: Party.PartyId,
});

/** What every event says of a return. */
export const payloadOf = (each: PurchaseReturn.PurchaseReturn): typeof Named.Type => ({
  returnId: each.id,
  number: each.number,
  companyId: each.companyId,
  orderId: each.orderId,
  supplierId: each.supplierId,
});

/**
 * A return was drafted.
 *
 * @example
 * ```ts
 * import * as PurchaseReturnEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseReturnEvent";
 *
 * console.log(PurchaseReturnEvent.Created.type); // "purchasing.return.created"
 * ```
 */
export const Created = DomainEvent.make("purchasing.return.created", Named);

/** A draft changed. */
export const Updated = DomainEvent.make("purchasing.return.updated", Named);

/** The goods left for the supplier: the order counts them as received no more. */
export const Sent = DomainEvent.make(
  "purchasing.return.sent",
  Schema.Struct({
    ...Named.fields,
    resolution: PurchaseReturn.Resolution,
    /** What the supplier is expected to credit, before tax. */
    credit: Money.Money,
    lines: Schema.Array(
      Schema.Struct({
        id: PurchaseReturn.ReturnLineId,
        lineId: PurchaseOrder.LineId,
        kind: PurchaseOrder.Kind,
        variantId: Schema.OptionFromNullOr(Product.VariantId),
        reason: Document.ReasonCode,
        /** How much: in the product's base unit, or a described line's own. */
        quantity: Quantity.Quantity,
      }),
    ),
  }),
);

/** A draft was cancelled: nothing goes back. */
export const Cancelled = DomainEvent.make("purchasing.return.cancelled", Named);

/** A credit note for a return counts, or no longer does. */
const Settled = Schema.Struct({
  ...Named.fields,
  /** Finance's reference of the credit note. */
  reference: Document.Text,
  /** Whether all of the return is credited now. */
  isCredited: Schema.Boolean,
});

/** Finance has a credit note of the supplier's for some of a return. */
export const Credited = DomainEvent.make("purchasing.return.credited", Settled);

/** A credit note for a return was voided. */
export const CreditVoided = DomainEvent.make("purchasing.return.credit-voided", Settled);

const touches = ({ orderId }: typeof Named.Type) => [
  { entityKind: PurchaseOrder.ENTITY, entityId: orderId },
];

/** Every event of returns, for `AuditTrail.subscriber`: each also in the trail of the order. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Created, { touches }),
  AuditTrail.tracked(Updated, { touches }),
  AuditTrail.tracked(Sent, { touches }),
  AuditTrail.tracked(Cancelled, { touches }),
  AuditTrail.tracked(Credited, { touches }),
  AuditTrail.tracked(CreditVoided, { touches }),
]);
