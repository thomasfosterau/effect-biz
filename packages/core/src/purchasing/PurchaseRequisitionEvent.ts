/**
 * The events recorded of requisitions, each at version 1. A payload carries
 * ids, numbers and codes, never a name or what somebody wrote.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";

/** The payload of every event: which it is, and what it came of. */
const Named = Schema.Struct({
  requisitionId: PurchaseRequisition.PurchaseRequisitionId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  source: PurchaseRequisition.Source,
});

/** What every event says of a requisition. */
export const payloadOf = (each: PurchaseRequisition.PurchaseRequisition): typeof Named.Type => ({
  requisitionId: each.id,
  number: each.number,
  companyId: each.companyId,
  source: each.source,
});

/**
 * A requisition was drafted.
 *
 * @example
 * ```ts
 * import * as PurchaseRequisitionEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionEvent";
 *
 * console.log(PurchaseRequisitionEvent.Created.type); // "purchasing.requisition.created"
 * ```
 */
export const Created = DomainEvent.make("purchasing.requisition.created", Named);

/** A draft changed, or a requisition is a draft again. */
export const Updated = DomainEvent.make("purchasing.requisition.updated", Named);

/** A requisition waits for approval. */
export const Submitted = DomainEvent.make(
  "purchasing.requisition.submitted",
  Schema.Struct({ ...Named.fields, requestId: ApprovalRequest.RequestId }),
);

/** A requisition was approved: it may be bought. */
export const Approved = DomainEvent.make("purchasing.requisition.approved", Named);

/** An approver rejected a requisition. */
export const Rejected = DomainEvent.make("purchasing.requisition.rejected", Named);

/** Every line of a requisition is on a purchase order. */
export const Sourced = DomainEvent.make("purchasing.requisition.sourced", Named);

/** A requisition was closed. */
export const Closed = DomainEvent.make("purchasing.requisition.closed", Named);

/** A requisition was archived. */
export const Archived = DomainEvent.make("purchasing.requisition.archived", Named);

/** A requisition was restored. */
export const Restored = DomainEvent.make("purchasing.requisition.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Submitted,
  Approved,
  Rejected,
  Sourced,
  Closed,
  Archived,
  Restored,
]);
