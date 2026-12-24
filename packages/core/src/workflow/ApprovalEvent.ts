/**
 * The events approvals record, each at version 1. They carry ids, and never a
 * comment.
 *
 * The module that owns a document subscribes to {@link Approved},
 * {@link Rejected} and {@link Withdrawn}, and reads `document` to find what to
 * release. Who acted is the envelope's `actor`.
 *
 * See {@link Approved} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as EntityRef from "../EntityRef.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Account from "./Account.js";
import * as ApprovalPolicy from "./ApprovalPolicy.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import * as Delegation from "./Delegation.js";

const named = {
  /** The request. */
  requestId: ApprovalRequest.RequestId,
  /** The company whose document it is. */
  companyId: Tenancy.CompanyId,
  /** The document. */
  document: EntityRef.EntityRef,
};

/** The payload of what happens at a step, counted from 0. */
const AtStep = Schema.Struct({ ...named, step: Schema.Int });

/** The payload of a change of who may answer. */
const Assigned = Schema.Struct({
  ...AtStep.fields,
  /** Who may answer because of it: the accounts to notify. */
  to: Schema.Array(Account.Account),
});

/** A document was submitted for approval, and waits for the accounts in `to`: nobody, when it was approved at once. */
export const Requested = DomainEvent.make("approval.requested", Assigned);

/** An approver, or a delegate, approved their part of a step. */
export const Given = DomainEvent.make("approval.given", AtStep);

/** A step was approved, and the next one waits for the accounts in `to`. `step` is the one approved. */
export const StepApproved = DomainEvent.make("approval.step-approved", Assigned);

/**
 * Every step was approved, or none was needed: the document may go on.
 * `step` is the last one, and `None` when there was none.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
 *
 * const release = Subscriber.make(
 *   "purchasing.release-approved",
 *   [ApprovalEvent.Approved],
 *   ({ payload: { document } }) =>
 *     document.entityKind === "PurchaseOrder"
 *       ? Effect.log(`Release ${document.entityId}`) // your own command instead
 *       : Effect.void,
 * );
 *
 * const layer = Layer.merge(Subscriber.layerInboxMemory, UnitOfWork.layerMemory);
 * console.log(Effect.runSync(release.pipe(Effect.provide(layer))).types); // [ "approval.approved" ]
 * ```
 */
export const Approved = DomainEvent.make(
  "approval.approved",
  Schema.Struct({ ...named, step: Schema.OptionFromNullOr(Schema.Int) }),
);

/** An approver rejected the document. */
export const Rejected = DomainEvent.make("approval.rejected", AtStep);

/** The request was withdrawn before it was decided. */
export const Withdrawn = DomainEvent.make("approval.withdrawn", AtStep);

/** A step took too long, and may now be approved by the accounts in `to` too. */
export const Escalated = DomainEvent.make("approval.escalated", Assigned);

/** An approver's part of a step went to the account in `to`. */
export const Reassigned = DomainEvent.make("approval.reassigned", Assigned);

/** Which policy, and whose. */
const NamedPolicy = Schema.Struct({
  policyId: ApprovalPolicy.PolicyId,
  companyId: Tenancy.CompanyId,
  documentType: Schema.NonEmptyString,
});

/** A policy was created. */
export const PolicyCreated = DomainEvent.make("approval.policy.created", NamedPolicy);

/** A policy's rules changed, or who may approve. */
export const PolicyUpdated = DomainEvent.make("approval.policy.updated", NamedPolicy);

/** A policy was archived: its documents can't be submitted until there is another. */
export const PolicyArchived = DomainEvent.make("approval.policy.archived", NamedPolicy);

/** An archived policy was restored. */
export const PolicyRestored = DomainEvent.make("approval.policy.restored", NamedPolicy);

/** Which delegation, and between whom. */
const NamedDelegation = Schema.Struct({
  delegationId: Delegation.DelegationId,
  from: Account.Account,
  to: Account.Account,
});

/** An approver, or somebody for them, delegated their approvals. */
export const Delegated = DomainEvent.make("approval.delegation.created", NamedDelegation);

/** A delegation was ended. */
export const DelegationEnded = DomainEvent.make("approval.delegation.ended", NamedDelegation);

const touches = ({ document }: { readonly document: EntityRef.EntityRef }) => [document];

/**
 * Every event of this module, for `AuditTrail.subscriber`: a request's also in
 * the trail of its document.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Requested, { touches }),
  AuditTrail.tracked(Given, { touches }),
  AuditTrail.tracked(StepApproved, { touches }),
  AuditTrail.tracked(Approved, { touches }),
  AuditTrail.tracked(Rejected, { touches }),
  AuditTrail.tracked(Withdrawn, { touches }),
  AuditTrail.tracked(Escalated, { touches }),
  AuditTrail.tracked(Reassigned, { touches }),
  PolicyCreated,
  PolicyUpdated,
  PolicyArchived,
  PolicyRestored,
  Delegated,
  DelegationEnded,
]);
