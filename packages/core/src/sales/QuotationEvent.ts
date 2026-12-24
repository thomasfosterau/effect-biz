/**
 * The events recorded of quotations, each at version 1. A payload carries ids,
 * numbers and codes, never a name, an address or what somebody wrote.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as SalesOrder from "./SalesOrder.js";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";
import * as Fields from "./internal/fields.js";
import * as Quotation from "./Quotation.js";

/** The payload of every event: which it is, whose and of which opportunity. */
const Named = Schema.Struct({
  quotationId: Quotation.QuotationId,
  number: NumberSequence.DocumentNumber,
  revision: Audit.Version,
  companyId: Tenancy.CompanyId,
  customerId: Party.PartyId,
  opportunityId: Schema.OptionFromNullOr(Fields.OpportunityId),
});

/** What every event says of a quotation. */
export const payloadOf = (quotation: Quotation.Quotation): typeof Named.Type => ({
  quotationId: quotation.id,
  number: quotation.number,
  revision: quotation.revision,
  companyId: quotation.companyId,
  customerId: quotation.customerId,
  opportunityId: quotation.opportunityId,
});

/**
 * A quotation was drafted.
 *
 * @example
 * ```ts
 * import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
 *
 * console.log(QuotationEvent.Created.type); // "sales.quotation.created"
 * ```
 */
export const Created = DomainEvent.make("sales.quotation.created", Named);

/** A draft changed. */
export const Updated = DomainEvent.make("sales.quotation.updated", Named);

/** A quotation was sent. The host renders it and delivers it. */
export const Sent = DomainEvent.make("sales.quotation.sent", Named);

/** The customer accepted it. */
export const Accepted = DomainEvent.make("sales.quotation.accepted", Named);

/** The customer declined it. */
export const Declined = DomainEvent.make("sales.quotation.declined", Named);

/** Its last day passed without an answer. */
export const Expired = DomainEvent.make("sales.quotation.expired", Named);

/** It was reopened as a draft of a new revision. */
export const Revised = DomainEvent.make("sales.quotation.revised", Named);

/** It became an order. */
export const Converted = DomainEvent.make(
  "sales.quotation.converted",
  Schema.Struct({ ...Named.fields, orderId: Fields.SalesOrderId }),
);

/** It was archived. */
export const Archived = DomainEvent.make("sales.quotation.archived", Named);

/** It was restored. */
export const Restored = DomainEvent.make("sales.quotation.restored", Named);

/**
 * Every event of this module, for `AuditTrail.subscriber`: a conversion also
 * in the trail of the order it became.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Sent,
  Accepted,
  Declined,
  Expired,
  Revised,
  AuditTrail.tracked(Converted, {
    touches: ({ orderId }) => [{ entityKind: SalesOrder.ENTITY, entityId: orderId }],
  }),
  Archived,
  Restored,
]);
