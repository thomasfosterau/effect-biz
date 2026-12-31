/**
 * The tables of the CRM: every column, index and migration in this one file,
 * for `./Sql` to read and write.
 *
 * @internal
 */

import * as CalendarDate from "../../CalendarDate.js";
import * as Extension from "../../Extension.js";
import * as Money from "../../Money.js";
import * as Tenancy from "../../Tenancy.js";
import type * as Column from "../../sql/Column.js";
import * as Dialect from "../../sql/Dialect.js";
import type * as Migrator from "../../sql/Migrator.js";
import * as SqlRepository from "../../sql/SqlRepository.js";
import * as Tables from "../../sql/Tables.js";
import * as Party from "../../party/Party.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Activity from "../Activity.js";
import * as Consent from "../Consent.js";
import * as Lead from "../Lead.js";
import * as Opportunity from "../Opportunity.js";
import * as Pipeline from "../Pipeline.js";
import * as Segment from "../Segment.js";
import { entity as activityEntity } from "./activities.js";
import { entity as consentEntity } from "./consents.js";
import { entity as leadEntity } from "./leads.js";
import { entity as opportunityEntity } from "./opportunities.js";
import { entity as pipelineEntity } from "./pipelines.js";
import { entity as segmentEntity } from "./segments.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    leads: Tables.name("leads"),
    consents: Tables.name("consents"),
    segments: Tables.name("segments"),
    activities: Tables.name("activities"),
    pipelines: Tables.name("pipelines"),
    opportunities: Tables.name("opportunities"),
    lookups: Tables.name("crm_lookups"),
  },
  { concurrency: 1 },
);

/** How leads are stored in `table`. */
export const leadOptions = (table: string) =>
  ({
    table,
    entity: leadEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      person: columns.nullable(columns.json(Lead.Name)),
      organisationName: Lead.Lead.fields.organisationName,
      email: Lead.Lead.fields.email,
      phone: Lead.Lead.fields.phone,
      source: Lead.Source,
      owner: columns.nullable(columns.json(Party.Account)),
      status: Lead.Status,
      disqualifiedReason: Lead.Lead.fields.disqualifiedReason,
      score: Lead.Score,
      enquiries: columns.json(Lead.Lead.fields.enquiries),
      lastEnquiryAt: columns.timestamp,
      conversion: columns.nullable(columns.json(Lead.Conversion)),
      extensions: columns.json(Extension.Extensions),
    }),
    filterable: {
      companyId: "id",
      source: "text",
      status: "text",
      score: "number",
      lastEnquiryAt: "timestamp",
    },
  }) as const;

/** How consents are stored in `table`. */
export const consentOptions = (table: string) =>
  ({
    table,
    entity: consentEntity,
    fields: (columns: Column.Columns) => ({
      partyId: Party.PartyId,
      channel: Consent.Channel,
      status: Consent.Status,
      basis: Consent.Consent.fields.basis,
      changes: columns.json(Consent.Consent.fields.changes),
    }),
    filterable: { partyId: "id", channel: "text", status: "text" },
  }) as const;

/** How segments are stored in `table`. */
export const segmentOptions = (table: string) =>
  ({
    table,
    entity: segmentEntity,
    fields: (columns: Column.Columns) => ({
      name: Segment.Segment.fields.name,
      description: Segment.Segment.fields.description,
      definition: columns.json(Segment.Definition),
      requiresConsent: Segment.Segment.fields.requiresConsent,
    }),
    filterable: { name: "text" },
  }) as const;

/** How activities are stored in `table`. */
export const activityOptions = (table: string) =>
  ({
    table,
    entity: activityEntity,
    fields: (columns: Column.Columns) => ({
      type: Activity.ActivityType,
      subject: Activity.Activity.fields.subject,
      body: Activity.Activity.fields.body,
      status: Activity.Status,
      dueAt: columns.nullable(columns.timestamp),
      remindAt: columns.nullable(columns.timestamp),
      occurredAt: columns.nullable(columns.timestamp),
      at: columns.timestamp,
      assignee: columns.nullable(columns.json(Party.Account)),
      partyIds: columns.json(Activity.Activity.fields.partyIds),
      attendees: columns.json(Activity.Activity.fields.attendees),
      relatedTo: columns.json(Activity.Activity.fields.relatedTo),
      extensions: columns.json(Extension.Extensions),
    }),
    filterable: { type: "text", status: "text", at: "timestamp" },
  }) as const;

/** How pipelines are stored in `table`. */
export const pipelineOptions = (table: string) =>
  ({
    table,
    entity: pipelineEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      name: Pipeline.Pipeline.fields.name,
      stages: columns.json(Pipeline.Pipeline.fields.stages),
    }),
    filterable: { companyId: "id", name: "text" },
  }) as const;

/** How opportunities are stored in `table`. */
export const opportunityOptions = (table: string) =>
  ({
    table,
    entity: opportunityEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      name: Opportunity.Opportunity.fields.name,
      partyId: Party.PartyId,
      contactId: columns.nullable(Party.PartyId),
      owner: columns.nullable(columns.json(Party.Account)),
      pipelineId: Pipeline.PipelineId,
      stageId: Pipeline.StageId,
      value: columns.nullable(columns.json(Money.Money)),
      closeOn: columns.nullable(CalendarDate.CalendarDate),
      probability: columns.nullable(columns.json(Pipeline.Probability)),
      competitors: columns.json(Opportunity.Opportunity.fields.competitors),
      productIds: columns.json(Opportunity.Opportunity.fields.productIds),
      leadId: columns.nullable(Lead.LeadId),
      status: Opportunity.Status,
      closing: columns.nullable(columns.json(Opportunity.Closing)),
      history: columns.json(Opportunity.Opportunity.fields.history),
      openedAt: columns.timestamp,
      lastActivityAt: columns.timestamp,
      extensions: columns.json(Extension.Extensions),
    }),
    filterable: {
      companyId: "id",
      name: "text",
      partyId: "id",
      pipelineId: "id",
      stageId: "id",
      status: "text",
      openedAt: "timestamp",
      lastActivityAt: "timestamp",
    },
    searchable: ["name"],
  }) as const;

/** What the statements of a migration are written with, on the current dialect. */
const writer = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { prefix } = yield* Tables.Current;

  const id = sql.literal(dialect.idType);
  const json = sql.literal(dialect.jsonType);
  const timestamp = sql.literal(dialect.timestampType);
  return {
    sql,
    id,
    json,
    timestamp,
    /** The columns every table of an entity ends with. */
    audit: sql`version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}`,
    /** An index over a tenant's rows, named without its table's schema, where it goes anyway. */
    index: (table: string, [suffix, columns]: readonly [suffix: string, columns: string]) =>
      sql`CREATE INDEX ${sql(`${prefix}${suffix}_idx`)} ON ${sql(table)} (tenant_id, ${sql.literal(columns)})`,
    /** The index that serves every extension's fields, on the one dialect that has such. */
    extensions: (table: string, name: string) =>
      dialect.name === "postgres"
        ? [
            sql`CREATE INDEX ${sql(`${prefix}${name}_extensions_idx`)} ON ${sql(table)} USING gin (extensions jsonb_path_ops)`,
          ]
        : [],
  };
});

const createLookups: Migrator.Migration = {
  id: "0001_create_lookups",
  statements: Effect.gen(function* () {
    const { sql, id, index } = yield* writer();
    const { lookups } = yield* names;

    return [
      sql`CREATE TABLE ${sql(lookups)} (
        tenant_id ${id} NOT NULL,
        entity_id ${id} NOT NULL,
        kind text NOT NULL,
        qualifier text NOT NULL,
        value text NOT NULL
      )`,
      index(lookups, ["crm_lookups_entity", "entity_id"]),
      index(lookups, ["crm_lookups_value", "kind, value, qualifier"]),
    ];
  }),
};

const createLeads: Migrator.Migration = {
  id: "0002_create_leads",
  statements: Effect.gen(function* () {
    const { sql, id, json, timestamp, audit, index, extensions } = yield* writer();
    const { leads } = yield* names;

    return [
      sql`CREATE TABLE ${sql(leads)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        person ${json},
        organisation_name text,
        email text,
        phone text,
        source text NOT NULL,
        owner ${json},
        owner_type text GENERATED ALWAYS AS (owner ->> 'type') STORED,
        owner_id text GENERATED ALWAYS AS (owner ->> 'id') STORED,
        status text NOT NULL,
        disqualified_reason text,
        score integer NOT NULL,
        enquiries ${json} NOT NULL,
        last_enquiry_at ${timestamp} NOT NULL,
        conversion ${json},
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(leadOptions(leads), ["score", "lastEnquiryAt"])),
      ...extensions(leads, "leads"),
      index(leads, ["leads_status", "status, last_enquiry_at"]),
      index(leads, ["leads_owner", "owner_type, owner_id, last_enquiry_at"]),
    ];
  }),
};

const createConsents: Migrator.Migration = {
  id: "0003_create_consents",
  statements: Effect.gen(function* () {
    const { sql, id, json, audit } = yield* writer();
    const { consents } = yield* names;

    // A consent's id is its party's and its channel, so it is text on every dialect.
    return [
      sql`CREATE TABLE ${sql(consents)} (
        id text PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        party_id ${id} NOT NULL,
        channel text NOT NULL,
        status text NOT NULL,
        basis text,
        changes ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(consentOptions(consents), ["partyId"])),
    ];
  }),
};

const createSegments: Migrator.Migration = {
  id: "0004_create_segments",
  statements: Effect.gen(function* () {
    const { sql, id, json, audit } = yield* writer();
    const { segments } = yield* names;

    return [
      sql`CREATE TABLE ${sql(segments)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        name text NOT NULL,
        description text,
        definition ${json} NOT NULL,
        requires_consent text,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(segmentOptions(segments))),
    ];
  }),
};

const createActivities: Migrator.Migration = {
  id: "0005_create_activities",
  statements: Effect.gen(function* () {
    const { sql, id, json, timestamp, audit, index, extensions } = yield* writer();
    const { activities } = yield* names;

    return [
      sql`CREATE TABLE ${sql(activities)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        type text NOT NULL,
        subject text NOT NULL,
        body text,
        status text NOT NULL,
        due_at ${timestamp},
        remind_at ${timestamp},
        occurred_at ${timestamp},
        at ${timestamp} NOT NULL,
        assignee ${json},
        assignee_type text GENERATED ALWAYS AS (assignee ->> 'type') STORED,
        assignee_id text GENERATED ALWAYS AS (assignee ->> 'id') STORED,
        party_ids ${json} NOT NULL,
        attendees ${json} NOT NULL,
        related_to ${json} NOT NULL,
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(activityOptions(activities), ["at"])),
      ...extensions(activities, "activities"),
      index(activities, ["activities_due", "status, due_at"]),
      index(activities, ["activities_remind", "status, remind_at"]),
      index(activities, ["activities_assignee", "assignee_type, assignee_id, status, due_at"]),
    ];
  }),
};

const createPipelines: Migrator.Migration = {
  id: "0006_create_pipelines",
  statements: Effect.gen(function* () {
    const { sql, id, json, audit } = yield* writer();
    const { pipelines } = yield* names;

    return [
      sql`CREATE TABLE ${sql(pipelines)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        name text NOT NULL,
        stages ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(pipelineOptions(pipelines), ["companyId"])),
    ];
  }),
};

const createOpportunities: Migrator.Migration = {
  id: "0007_create_opportunities",
  statements: Effect.gen(function* () {
    const { sql, id, json, timestamp, audit, index, extensions } = yield* writer();
    const { opportunities } = yield* names;

    return [
      sql`CREATE TABLE ${sql(opportunities)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        name text NOT NULL,
        party_id ${id} NOT NULL,
        contact_id ${id},
        owner ${json},
        owner_type text GENERATED ALWAYS AS (owner ->> 'type') STORED,
        owner_id text GENERATED ALWAYS AS (owner ->> 'id') STORED,
        pipeline_id ${id} NOT NULL,
        stage_id ${id} NOT NULL,
        value ${json},
        close_on text,
        probability ${json},
        competitors ${json} NOT NULL,
        lead_id ${id},
        status text NOT NULL,
        closing ${json},
        history ${json} NOT NULL,
        opened_at ${timestamp} NOT NULL,
        last_activity_at ${timestamp} NOT NULL,
        extensions ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(opportunityOptions(opportunities), ["openedAt", "partyId"])),
      ...extensions(opportunities, "opportunities"),
      ...Array.map(
        [
          ["opportunities_contact", "contact_id"],
          ["opportunities_owner", "owner_type, owner_id, status, close_on"],
          ["opportunities_pipeline", "pipeline_id, status, close_on"],
          ["opportunities_stage", "stage_id, status, last_activity_at"],
        ] as const,
        (each) => index(opportunities, each),
      ),
    ];
  }),
};

const addOpportunityProducts: Migrator.Migration = {
  id: "0008_add_opportunity_products",
  statements: Effect.gen(function* () {
    const { sql, json } = yield* writer();
    const { opportunities } = yield* names;

    return [
      sql`ALTER TABLE ${sql(opportunities)} ADD COLUMN product_ids ${json} NOT NULL DEFAULT '[]'`,
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createLookups,
  createLeads,
  createConsents,
  createSegments,
  createActivities,
  createPipelines,
  createOpportunities,
  addOpportunityProducts,
];
