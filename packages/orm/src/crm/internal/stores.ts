/** The repositories of the CRM: they check no policy or rule and record no event. */

import type * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import type * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
import {
  ActivityCommands,
  ConsentCommands,
  LeadCommands,
  OpportunityCommands,
  PipelineCommands,
  SegmentCommands,
} from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as Column from "@thomasfosterau/effect-biz/sql/Column";
import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as SqlRepository from "@thomasfosterau/effect-biz/sql/SqlRepository";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

/** Something a lead or an activity is found by that is in no column of its row. */
interface Lookup {
  readonly kind:
    | "activity-party"
    | "activity-record"
    | "lead-email"
    | "lead-name"
    | "lead-party"
    | "lead-phone";
  /** The type of a record, and the system that holds it; empty for any other kind. */
  readonly qualifier: string;
  readonly value: string;
}

const lookup = (kind: Lookup["kind"], value: string, qualifier = ""): Lookup => ({
  kind,
  qualifier,
  value,
});

/** A record's type and system as one text, which no other pair gives. */
const qualifierOf = ({ type, system }: TimelineSource.RecordRef): string =>
  Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)))(
    system === undefined ? [type] : [type, system],
  );

const recordLookup = (record: TimelineSource.RecordRef): Lookup =>
  lookup("activity-record", record.id, qualifierOf(record));

const lookupsOfLead = (lead: Lead.Lead): ReadonlyArray<Lookup> => [
  lookup("lead-name", LeadCommands.searchText(lead)),
  ...Array.map(Option.toArray(lead.email), (email) =>
    lookup("lead-email", LeadCommands.emailKey(email)),
  ),
  ...Array.map(Option.toArray(lead.phone), (phone) =>
    lookup("lead-phone", PartyRepository.phoneKey(phone)),
  ),
  ...Array.flatMap(Option.toArray(lead.conversion), ({ partyId, contactId }) =>
    Array.map([partyId, ...Option.toArray(contactId)], (id) => lookup("lead-party", id)),
  ),
];

const lookupsOfActivity = ({ partyIds, relatedTo }: Activity.Activity): ReadonlyArray<Lookup> => [
  ...Array.map(partyIds, (id) => lookup("activity-party", id)),
  ...Array.map(relatedTo, recordLookup),
];

const toJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Record(Schema.String, Schema.String))),
);

/** Text as a `LIKE` pattern matches it literally. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

const openStatuses = Array.map(Lead.OpenStatus.literals, (status) => `'${status}'`).join(", ");

/** An instant as a column of a timestamp holds it. */
const timeOn = (dialect: Dialect.Name) => Schema.encodeSync(Column.timestamp(dialect));

/** What the repositories write their conditions with, over the current database. */
const tools = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { lookups } = yield* Internal.tables;
  const isPostgres = dialect.name === "postgres";
  const id = sql.literal(dialect.idType);
  const table = sql(Table.qualifiedName(lookups));
  const timeIn = timeOn(dialect.name);

  /** Rows of the columns `types` names, given as one parameter: D1 allows a statement 100. */
  const rows = <K extends string>(
    types: Readonly<Record<K, string>>,
    values: ReadonlyArray<Readonly<Record<NoInfer<K>, string>>>,
  ) => {
    const columns = Record.toEntries<K, string>(types);
    const listed = (write: (name: K, type: string) => string) =>
      sql.literal(
        Array.join(
          Array.map(columns, ([name, type]) => write(name, type)),
          ", ",
        ),
      );
    const json = toJson(values);
    return isPostgres
      ? sql`SELECT ${listed((name) => name)} FROM jsonb_to_recordset(CAST(${json} AS jsonb)) AS entry (${listed((name, type) => `${name} ${type}`)})`
      : sql`SELECT ${listed((name) => `json_extract(value, '$.${name}') AS ${name}`)} FROM json_each(${json})`;
  };

  const lookupRows = (lookupsOf: ReadonlyArray<Lookup>) =>
    rows(
      { kind: "text", qualifier: "text", value: "text" },
      Array.map(lookupsOf, Struct.pick(["kind", "qualifier", "value"])),
    );

  const holding = (condition: Statement.Fragment) =>
    Effect.map(
      Tenancy.currentTenant,
      (tenantId) =>
        sql`id IN (SELECT entity_id FROM ${table} WHERE tenant_id = ${tenantId} AND ${condition})`,
    );

  /** The staff accounts in a column, in the words of the indexes in `./tables.ts`, which serve no others. */
  const heldBy = (column: "owner" | "assignee", accounts: ReadonlyArray<Party.Account>) =>
    accounts.length === 1
      ? sql.and(
          Array.map(
            accounts,
            ({ type, id: accountId }) =>
              sql`(${sql(column)} ->> 'type') = ${type} AND (${sql(column)} ->> 'id') = ${accountId}`,
          ),
        )
      : sql`((${sql(column)} ->> 'type'), (${sql(column)} ->> 'id')) IN (${rows(
          { type: "text", id: "text" },
          Array.map(accounts, ({ type, id: accountId }) => ({ type, id: accountId })),
        )})`;

  return {
    sql,
    heldBy,
    /** Writes an entity's lookups anew, with its row. */
    write:
      <A extends { readonly id: string }>(lookupsOf: (entity: A) => ReadonlyArray<Lookup>) =>
      (entity: A, tenantId: Tenancy.TenantId): ReadonlyArray<SqlRepository.Alongside> => [
        {
          statement: sql`DELETE FROM ${table} WHERE tenant_id = ${tenantId} AND entity_id = ${entity.id}`,
        },
        {
          statement: sql`INSERT INTO ${table} (tenant_id, entity_id, kind, qualifier, value) SELECT CAST(${tenantId} AS ${id}), CAST(${entity.id} AS ${id}), entry.* FROM (${lookupRows(lookupsOf(entity))}) AS entry`,
        },
      ],
    /** Entities with any of these lookups. */
    withAny: (lookupsOf: ReadonlyArray<Lookup>) =>
      holding(sql`(kind, qualifier, value) IN (${lookupRows(lookupsOf)})`),
    /** Leads with this text, in lower case, in a name. */
    named: (text: string) =>
      holding(
        isPostgres
          ? sql`kind = 'lead-name' AND value LIKE ${`%${escapeLike(text)}%`} ESCAPE '\\'`
          : sql`kind = 'lead-name' AND instr(value, ${text}) > 0`,
      ),
    /** Opportunities of these stages that nothing has happened to since. */
    inactive: (stages: ReadonlyArray<Opportunity.Inactive>) =>
      sql`EXISTS (SELECT 1 FROM (${rows(
        { stage: dialect.idType, before: dialect.timestampType },
        Array.map(stages, ({ stageId, before }) => ({
          stage: stageId,
          before: DateTime.formatIso(before),
        })),
      )}) AS entry WHERE stage_id = entry.stage AND last_activity_at < entry.before)`,
    /** An instant as a column of the database holds it. */
    timeIn,
  };
});

type Tools = Effect.Success<ReturnType<typeof tools>>;

/** The conditions given, as SQL. */
const conditions = <R>(
  all: ReadonlyArray<Option.Option<Effect.Effect<Statement.Fragment, never, R>>>,
) => Effect.all(Array.getSomes(all), { concurrency: 1 });

const leadConditions = (
  { sql, withAny, named, heldBy }: Tools,
  { search, email, phone, party, owner, isOpen }: Lead.LeadQuery,
) =>
  conditions([
    Option.map(
      Option.filter(
        Option.map(given(search), (text) => text.trim().toLowerCase()),
        (text) => text !== "",
      ),
      named,
    ),
    Option.map(given(email), (value) =>
      withAny([lookup("lead-email", LeadCommands.emailKey(value))]),
    ),
    Option.map(given(phone), (value) =>
      withAny([lookup("lead-phone", PartyRepository.phoneKey(value))]),
    ),
    Option.map(given(party), (id) => withAny([lookup("lead-party", id)])),
    Option.map(given(owner), (account) => Effect.succeed(heldBy("owner", [account]))),
    Option.map(given(isOpen), (open) =>
      Effect.succeed(sql.literal(`status ${open ? "" : "NOT "}IN (${openStatuses})`)),
    ),
  ]);

const activityConditions = (
  { sql, withAny, heldBy, timeIn }: Tools,
  { partyIds, relatedTo, assignee, dueBefore, remindBy }: Activity.ActivityQuery,
) =>
  conditions([
    Option.map(given(partyIds), (ids) =>
      withAny(Array.map(ids, (id) => lookup("activity-party", id))),
    ),
    Option.map(given(relatedTo), (record) => withAny([recordLookup(record)])),
    Option.map(given(assignee), (account) => Effect.succeed(heldBy("assignee", [account]))),
    Option.map(given(dueBefore), (at) => Effect.succeed(sql`due_at < ${timeIn(at)}`)),
    Option.map(given(remindBy), (at) => Effect.succeed(sql`remind_at <= ${timeIn(at)}`)),
  ]);

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const kit = yield* tools();
  const { sql } = kit;
  const { among } = yield* StorageInternal.conditions;
  const leads = yield* Repository.make({
    table: tables.leads,
    entity: LeadCommands.entity,
    filterable: {
      companyId: "id",
      source: "text",
      status: "text",
      score: "number",
      lastEnquiryAt: "timestamp",
    },
    alongside: kit.write(lookupsOfLead),
  });
  const activities = yield* Repository.make({
    table: tables.activities,
    entity: ActivityCommands.entity,
    filterable: { type: "text", status: "text", at: "timestamp" },
    alongside: kit.write(lookupsOfActivity),
  });
  const opportunities = yield* Repository.make({
    table: tables.opportunities,
    entity: OpportunityCommands.entity,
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
  });

  return {
    leads: {
      ...leads,
      find: (query: Lead.LeadQuery, request: Page.Request = {}) =>
        Effect.flatMap(leadConditions(kit, query), (found) =>
          leads.findWhere(Struct.omit(query, ["search"]), request, found),
        ),
    },
    activities: {
      ...activities,
      find: (query: Activity.ActivityQuery, request: Page.Request = {}) =>
        Effect.flatMap(activityConditions(kit, query), (found) =>
          activities.findWhere(query, request, found),
        ),
    },
    opportunities: {
      ...opportunities,
      find: (query: Opportunity.OpportunityQuery, request: Page.Request = {}) =>
        opportunities.findWhere(
          query,
          request,
          Array.getSomes([
            Option.map(
              given(query.partyIds),
              (ids) => sql`(${sql.or([among("party_id", ids), among("contact_id", ids)])})`,
            ),
            Option.map(given(query.owners), (owners) => kit.heldBy("owner", owners)),
            Option.map(given(query.closing), () => sql`close_on IS NOT NULL`),
            Option.map(given(query.closing?.from), (from) => sql`close_on >= ${from}`),
            Option.map(given(query.closing?.to), (to) => sql`close_on <= ${to}`),
            Option.map(given(query.inactive), kit.inactive),
          ]),
        ),
    },
    consents: yield* Repository.make({
      table: tables.consents,
      entity: ConsentCommands.entity,
      filterable: { partyId: "id", channel: "text", status: "text" },
    }),
    pipelines: yield* Repository.make({
      table: tables.pipelines,
      entity: PipelineCommands.entity,
      filterable: { companyId: "id", name: "text" },
    }),
    segments: yield* Repository.make({
      table: tables.segments,
      entity: SegmentCommands.entity,
      filterable: { name: "text" },
    }),
  };
});

/** The repositories of the CRM, by what they keep. */
export type CrmRepositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of the CRM over the host's database. */
export class CrmStores extends Context.Service<CrmStores, CrmRepositories>()(
  "@effect-biz/orm/crm/internal/stores/CrmStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(CrmStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(CrmStores, make());

  /** One of them. */
  static readonly from = <K extends keyof CrmRepositories>(
    key: K,
  ): Effect.Effect<CrmRepositories[K], never, CrmStores> =>
    Effect.map(Effect.service(CrmStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutCrm<R> = Exclude<R, CrmStores> | Layer.Services<typeof CrmStores.layer>;
