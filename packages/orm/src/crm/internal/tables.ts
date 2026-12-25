/** The tables of the CRM, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as Consent from "@thomasfosterau/effect-biz/crm/Consent";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
import * as Pipeline from "@thomasfosterau/effect-biz/crm/Pipeline";
import * as Segment from "@thomasfosterau/effect-biz/crm/Segment";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { type Expr, sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** The staff account in a column, as `./stores.ts` asks for it: an index serves only the same words. */
const accountIn = <N extends string>(column: Expr<Option.Option<Party.Account>, N>) =>
  [sql`${column} ->> 'type'`, sql`${column} ->> 'id'`] as const;

const declareLeads = (declare: Tables.Declare) => {
  const { fields } = Lead.Lead;
  const leads = declare.entity("leads", Lead.LeadId, {
    companyId: declare.id(Tenancy.CompanyId),
    person: declare.json(Lead.Name).nullable(),
    organisationName: declare.text(Schema.String).nullable(),
    email: declare.text(Schema.String).nullable(),
    phone: declare.text(Schema.String).nullable(),
    source: declare.text(Lead.Source),
    owner: declare.json(Party.Account).nullable(),
    status: declare.text(Lead.Status),
    disqualifiedReason: declare.text(Lead.DisqualifiedReason).nullable(),
    score: declare.integer(Lead.Score),
    enquiries: declare.json(fields.enquiries),
    lastEnquiryAt: declare.timestamp(),
    conversion: declare.json(Lead.Conversion).nullable(),
    extensions: declare.json(Extension.Extensions),
  });
  const { tenantId, status, owner, lastEnquiryAt } = leads;
  return {
    leads,
    indexes: [
      ...declare.findIndexes(leads, { score: "number", lastEnquiryAt: "timestamp" }),
      ...declare.extensionIndexes(leads, leads.extensions),
      declare.index(leads, "status_idx", [tenantId, status, lastEnquiryAt]),
      declare.index(leads, "owner_idx", [tenantId, ...accountIn(owner), lastEnquiryAt]),
    ],
  };
};

const declareActivities = (declare: Tables.Declare) => {
  const { fields } = Activity.Activity;
  const activities = declare.entity("activities", Activity.ActivityId, {
    type: declare.text(Activity.ActivityType),
    subject: declare.text(Schema.String),
    body: declare.text(Schema.String).nullable(),
    status: declare.text(Activity.Status),
    dueAt: declare.timestamp().nullable(),
    remindAt: declare.timestamp().nullable(),
    occurredAt: declare.timestamp().nullable(),
    at: declare.timestamp(),
    assignee: declare.json(Party.Account).nullable(),
    partyIds: declare.json(fields.partyIds),
    attendees: declare.json(fields.attendees),
    relatedTo: declare.json(fields.relatedTo),
    extensions: declare.json(Extension.Extensions),
  });
  const { tenantId, status, dueAt, remindAt, assignee } = activities;
  return {
    activities,
    indexes: [
      ...declare.findIndexes(activities, { at: "timestamp" }),
      ...declare.extensionIndexes(activities, activities.extensions),
      declare.index(activities, "due_idx", [tenantId, status, dueAt]),
      declare.index(activities, "remind_idx", [tenantId, status, remindAt]),
      declare.index(activities, "assignee_idx", [tenantId, ...accountIn(assignee), status, dueAt]),
    ],
  };
};

const declareOpportunities = (declare: Tables.Declare) => {
  const { fields } = Opportunity.Opportunity;
  const opportunities = declare.entity("opportunities", Opportunity.OpportunityId, {
    companyId: declare.id(Tenancy.CompanyId),
    name: declare.text(Schema.String),
    partyId: declare.id(Party.PartyId),
    contactId: declare.id(Party.PartyId).nullable(),
    owner: declare.json(Party.Account).nullable(),
    pipelineId: declare.id(Pipeline.PipelineId),
    stageId: declare.id(Pipeline.StageId),
    value: declare.json(Money.Money).nullable(),
    closeOn: declare.text(CalendarDate.CalendarDate).nullable(),
    probability: declare.json(Pipeline.Probability).nullable(),
    competitors: declare.json(fields.competitors),
    productIds: declare.json(fields.productIds),
    leadId: declare.id(Lead.LeadId).nullable(),
    status: declare.text(Opportunity.Status),
    closing: declare.json(Opportunity.Closing).nullable(),
    history: declare.json(fields.history),
    openedAt: declare.timestamp(),
    lastActivityAt: declare.timestamp(),
    extensions: declare.json(Extension.Extensions),
  });
  const { tenantId, contactId, owner, pipelineId, stageId, status, closeOn, lastActivityAt } =
    opportunities;
  return {
    opportunities,
    indexes: [
      ...declare.findIndexes(opportunities, { openedAt: "timestamp", partyId: "id" }),
      ...declare.extensionIndexes(opportunities, opportunities.extensions),
      declare.index(opportunities, "contact_idx", [tenantId, contactId]),
      declare.index(opportunities, "owner_idx", [tenantId, ...accountIn(owner), status, closeOn]),
      declare.index(opportunities, "pipeline_idx", [tenantId, pipelineId, status, closeOn]),
      declare.index(opportunities, "stage_idx", [tenantId, stageId, status, lastActivityAt]),
    ],
  };
};

const declareConsents = (declare: Tables.Declare) => {
  const { fields } = Consent.Consent;
  const consents = declare.entity("consents", Consent.ConsentId, {
    // It names the party and the channel, so it is no UUID.
    id: declare.text(Consent.ConsentId).primaryKey(),
    partyId: declare.id(Party.PartyId),
    channel: declare.text(Consent.Channel),
    status: declare.text(Consent.Status),
    basis: declare.text(Consent.Basis).nullable(),
    changes: declare.json(fields.changes),
  });
  return { consents, indexes: declare.findIndexes(consents, { partyId: "id" }) };
};

const declareSegments = (declare: Tables.Declare) => {
  const segments = declare.entity("segments", Segment.SegmentId, {
    name: declare.text(Schema.String),
    description: declare.text(Schema.String).nullable(),
    definition: declare.json(Segment.Definition),
    requiresConsent: declare.text(Consent.Channel).nullable(),
  });
  return { segments, indexes: declare.findIndexes(segments, {}) };
};

const declarePipelines = (declare: Tables.Declare) => {
  const pipelines = declare.entity("pipelines", Pipeline.PipelineId, {
    companyId: declare.id(Tenancy.CompanyId),
    name: declare.text(Schema.String),
    stages: declare.json(Pipeline.Pipeline.fields.stages),
  });
  return { pipelines, indexes: declare.findIndexes(pipelines, { companyId: "id" }) };
};

/** What a lead or an activity is found by that no column of its row holds, such as each of its parties. */
const declareLookups = (declare: Tables.Declare) => {
  const lookups = declare.table("crm_lookups", {
    tenantId: declare.id(Tenancy.TenantId),
    entityId: declare.id(Schema.String),
    kind: declare.text(Schema.String),
    qualifier: declare.text(Schema.String),
    value: declare.text(Schema.String),
  });
  const { tenantId, entityId, kind, qualifier, value } = lookups;
  return {
    lookups,
    indexes: [
      declare.index(lookups, "entity_idx", [tenantId, entityId]),
      declare.index(lookups, "value_idx", [tenantId, kind, value, qualifier]),
    ],
  };
};

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const { leads, indexes: ofLeads } = declareLeads(declare);
  const { consents, indexes: ofConsents } = declareConsents(declare);
  const { segments, indexes: ofSegments } = declareSegments(declare);
  const { activities, indexes: ofActivities } = declareActivities(declare);
  const { pipelines, indexes: ofPipelines } = declarePipelines(declare);
  const { opportunities, indexes: ofOpportunities } = declareOpportunities(declare);
  const { lookups, indexes: ofLookups } = declareLookups(declare);
  return {
    leads,
    consents,
    segments,
    activities,
    pipelines,
    opportunities,
    lookups,
    indexes: [
      ...ofLeads,
      ...ofConsents,
      ...ofSegments,
      ...ofActivities,
      ...ofPipelines,
      ...ofOpportunities,
      ...ofLookups,
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "crm",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_crm",
      declared: Effect.map(tables, ({ indexes, ...created }) => [
        created.leads,
        created.consents,
        created.segments,
        created.activities,
        created.pipelines,
        created.opportunities,
        created.lookups,
        ...indexes,
      ]),
    },
  ],
});
