/**
 * The events an opportunity's commands record, each at version 1. None
 * carries its name or what staff wrote of it.
 *
 * See {@link Won} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Extension from "../Extension.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Lead from "./Lead.js";
import * as Opportunity from "./Opportunity.js";
import * as Pipeline from "./Pipeline.js";

/** What every event says. */
const Named = Schema.Struct({
  opportunityId: Opportunity.OpportunityId,
  companyId: Tenancy.CompanyId,
  partyId: Party.PartyId,
  pipelineId: Pipeline.PipelineId,
  stageId: Pipeline.StageId,
});

/** An opportunity was created. Its extensions are those whose schema holds no personal data. */
export const Created = DomainEvent.make(
  "crm.opportunity.created",
  Schema.Struct({
    ...Named.fields,
    leadId: Schema.OptionFromNullOr(Lead.LeadId),
    owner: Schema.OptionFromNullOr(Party.Account),
    extensions: Extension.Extensions,
  }),
);

/** An opportunity's fields changed: which, and not to what. */
export const Updated = DomainEvent.make(
  "crm.opportunity.updated",
  Schema.Struct({ ...Named.fields, changed: Schema.Array(Schema.String) }),
);

/** An opportunity moved to another stage, which `stageId` names. */
export const StageChanged = DomainEvent.make(
  "crm.opportunity.stage-changed",
  Schema.Struct({ ...Named.fields, from: Pipeline.StageId }),
);

/** What closing says. */
const Closed = Schema.Struct({
  ...Named.fields,
  value: Schema.OptionFromNullOr(Money.Money),
  reason: Schema.OptionFromNullOr(Opportunity.Reason),
});

/**
 * The sale was made.
 *
 * @example
 * ```ts
 * import * as OpportunityEvent from "@thomasfosterau/effect-biz/crm/OpportunityEvent";
 *
 * console.log(OpportunityEvent.Won.type); // "crm.opportunity.won"
 * ```
 */
export const Won = DomainEvent.make("crm.opportunity.won", Closed);

/** The sale was not made. */
export const Lost = DomainEvent.make("crm.opportunity.lost", Closed);

/** An opportunity that was won or lost is open again. */
export const Reopened = DomainEvent.make("crm.opportunity.reopened", Named);

/** An opportunity was archived. */
export const Archived = DomainEvent.make("crm.opportunity.archived", Named);

/** An archived opportunity was restored. */
export const Restored = DomainEvent.make("crm.opportunity.restored", Named);

/**
 * Every event of this module, for `AuditTrail.subscriber`: a new one also in
 * the trail of the lead it came from.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Created, {
    touches: ({ leadId }) =>
      Array.map(Option.toArray(leadId), (entityId) => ({ entityKind: Lead.ENTITY, entityId })),
  }),
  Updated,
  StageChanged,
  Won,
  Lost,
  Reopened,
  Archived,
  Restored,
]);
