/**
 * The events a lead's commands record, each at version 1.
 *
 * A payload carries ids and codes, never a name, an address or what somebody
 * wrote: a subscriber that needs them loads the lead.
 *
 * See {@link Captured} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Extension from "../Extension.js";
import * as Tenancy from "../Tenancy.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Lead from "./Lead.js";

const leadId = Lead.LeadId;

/**
 * A lead was entered or captured. Its extensions are those whose schema holds
 * no personal data.
 *
 * @example
 * ```ts
 * import * as LeadEvent from "@thomasfosterau/effect-biz/crm/LeadEvent";
 *
 * console.log(LeadEvent.Captured.type, LeadEvent.Captured.version); // "crm.lead.captured" 1
 * ```
 */
export const Captured = DomainEvent.make(
  "crm.lead.captured",
  Schema.Struct({
    leadId,
    companyId: Tenancy.CompanyId,
    source: Lead.Source,
    score: Lead.Score,
    owner: Schema.OptionFromNullOr(Party.Account),
    extensions: Extension.Extensions,
  }),
);

/** Somebody who is an open lead already got in touch again. */
export const Enquired = DomainEvent.make(
  "crm.lead.enquired",
  Schema.Struct({ leadId, source: Lead.Source, score: Lead.Score }),
);

/** The fields {@link Updated} names. */
const UpdatedField = Schema.Literals([
  "person",
  "organisationName",
  "email",
  "phone",
  "source",
  "extensions",
  "score",
]);

/**
 * A lead's own fields or its score changed; `changed` names them. Its
 * extensions are those set whose schema holds no personal data.
 */
export const Updated = DomainEvent.make(
  "crm.lead.updated",
  Schema.Struct({
    leadId,
    changed: Schema.Array(UpdatedField),
    score: Lead.Score,
    extensions: Extension.Extensions,
  }),
);

/** A lead was given to a staff account, or (null) to nobody. */
export const Assigned = DomainEvent.make(
  "crm.lead.assigned",
  Schema.Struct({ leadId, owner: Schema.OptionFromNullOr(Party.Account) }),
);

/** A lead moved between open statuses, or was taken up again after being given up. */
export const StatusChanged = DomainEvent.make(
  "crm.lead.status-changed",
  Schema.Struct({ leadId, from: Lead.Status, to: Lead.OpenStatus }),
);

/** A lead was given up. */
export const Disqualified = DomainEvent.make(
  "crm.lead.disqualified",
  Schema.Struct({ leadId, reason: Lead.DisqualifiedReason }),
);

/**
 * A lead became a customer. `partyId` is the organisation, or the person when
 * there is none, and `contactId` the person at the organisation; `createdIds`
 * are those of the two that were not stored before.
 */
export const Converted = DomainEvent.make(
  "crm.lead.converted",
  Schema.Struct({
    leadId,
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    contactId: Schema.OptionFromNullOr(Party.PartyId),
    createdIds: Schema.Array(Party.PartyId),
  }),
);

/** A party a lead became was merged into another, which the lead now names. */
export const Repointed = DomainEvent.make(
  "crm.lead.repointed",
  Schema.Struct({
    leadId,
    partyId: Party.PartyId,
    contactId: Schema.OptionFromNullOr(Party.PartyId),
  }),
);

/**
 * Every event of this module, for `AuditTrail.subscriber`: a conversion also
 * in the trails of the parties it became.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Captured,
  Enquired,
  Updated,
  Assigned,
  StatusChanged,
  Disqualified,
  AuditTrail.tracked(Converted, {
    touches: ({ partyId, contactId }) =>
      Array.map([partyId, ...Option.toArray(contactId)], (entityId) => ({
        entityKind: Party.ENTITY,
        entityId,
      })),
  }),
  Repointed,
]);
