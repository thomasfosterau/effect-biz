/**
 * The events recorded of requests for quotation, each at version 1. A payload
 * carries ids and numbers, never a name or what somebody wrote.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as RequestForQuotation from "./RequestForQuotation.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  rfqId: RequestForQuotation.RequestForQuotationId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
});

/** What every event says of a request. */
export const payloadOf = (each: RequestForQuotation.RequestForQuotation): typeof Named.Type => ({
  rfqId: each.id,
  number: each.number,
  companyId: each.companyId,
});

/**
 * A request for quotation was drafted.
 *
 * @example
 * ```ts
 * import * as RequestForQuotationEvent from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationEvent";
 *
 * console.log(RequestForQuotationEvent.Created.type); // "purchasing.rfq.created"
 * ```
 */
export const Created = DomainEvent.make("purchasing.rfq.created", Named);

/** A draft changed. */
export const Updated = DomainEvent.make("purchasing.rfq.updated", Named);

/** A request is to go to the suppliers it invites. */
export const Sent = DomainEvent.make(
  "purchasing.rfq.sent",
  Schema.Struct({ ...Named.fields, supplierIds: Schema.Array(Party.PartyId) }),
);

/** A supplier's quotes were entered. */
export const Quoted = DomainEvent.make(
  "purchasing.rfq.quoted",
  Schema.Struct({ ...Named.fields, supplierId: Party.PartyId }),
);

/** A supplier won some lines, which are on a draft order. */
export const Awarded = DomainEvent.make(
  "purchasing.rfq.awarded",
  Schema.Struct({
    ...Named.fields,
    supplierId: Party.PartyId,
    orderId: Document.PurchaseOrderId,
    lineIds: Schema.Array(RequestForQuotation.LineId),
  }),
);

/** A request was closed, awarded or not. */
export const Closed = DomainEvent.make("purchasing.rfq.closed", Named);

/** A request that is over was archived. */
export const Archived = DomainEvent.make("purchasing.rfq.archived", Named);

/** A request was restored. */
export const Restored = DomainEvent.make("purchasing.rfq.restored", Named);

/**
 * Every event of this module, for `AuditTrail.subscriber`: an award also in
 * the trail of the order it became.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Sent,
  Quoted,
  AuditTrail.tracked(Awarded, {
    touches: ({ orderId }) => [{ entityKind: PurchaseOrder.ENTITY, entityId: orderId }],
  }),
  Closed,
  Archived,
  Restored,
]);
