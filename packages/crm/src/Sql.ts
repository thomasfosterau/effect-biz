/**
 * The CRM in the host's database: Postgres, SQLite or Cloudflare D1.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the repositories over them, in place of each one's
 * `layerMemory`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Column from "@thomasfosterau/effect-biz-sql/Column";
import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as SqlRepository from "@thomasfosterau/effect-biz-sql/SqlRepository";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import type * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";
import type * as Activity from "./Activity.js";
import * as ActivityRepository from "./ActivityRepository.js";
import * as ConsentRepository from "./ConsentRepository.js";
import * as Internal from "./internal/tables.js";
import * as Lead from "./Lead.js";
import * as LeadRepository from "./LeadRepository.js";
import * as OpportunityRepository from "./OpportunityRepository.js";
import * as PipelineRepository from "./PipelineRepository.js";
import * as SegmentRepository from "./SegmentRepository.js";

/**
 * The migrations of the tables {@link layer} reads and writes, as the module
 * `"crm"`, which depends on `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "crm",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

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
  lookup("lead-name", LeadRepository.searchText(lead)),
  ...Arr.map(Option.toArray(lead.email), (email) =>
    lookup("lead-email", LeadRepository.emailKey(email)),
  ),
  ...Arr.map(Option.toArray(lead.phone), (phone) =>
    lookup("lead-phone", PartyRepository.phoneKey(phone)),
  ),
  ...Arr.flatMap(Option.toArray(lead.conversion), ({ partyId, contactId }) =>
    Arr.map([partyId, ...Option.toArray(contactId)], (id) => lookup("lead-party", id)),
  ),
];

const lookupsOfActivity = ({ partyIds, relatedTo }: Activity.Activity): ReadonlyArray<Lookup> => [
  ...Arr.map(partyIds, (id) => lookup("activity-party", id)),
  ...Arr.map(relatedTo, recordLookup),
];

const toJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Record(Schema.String, Schema.String))),
);

/** Text as a `LIKE` pattern matches it literally. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/** An instant as a dialect's columns hold it. */
const timeOn = (dialect: Dialect.Name) => Schema.encodeSync(Column.timestamp(dialect));

/** What the repositories below write their conditions with, over the current database. */
const tools = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const names = yield* Internal.names;
  const isPostgres = dialect.name === "postgres";
  const id = sql.literal(dialect.idType);
  const table = sql(names.lookups);

  /** The columns `types` names of some rows, given as one parameter: D1 allows a statement 100. */
  const rows = <K extends string>(
    types: Readonly<Record<K, string>>,
    values: ReadonlyArray<Readonly<Record<NoInfer<K>, string>>>,
  ) => {
    const columns = R.toEntries<K, string>(types);
    const json = toJson(values);
    return isPostgres
      ? sql`SELECT ${sql.literal(
          Arr.join(
            Arr.map(columns, ([name]) => name),
            ", ",
          ),
        )} FROM jsonb_to_recordset(CAST(${json} AS jsonb)) AS entry (${sql.literal(
          Arr.join(
            Arr.map(columns, ([name, type]) => `${name} ${type}`),
            ", ",
          ),
        )})`
      : sql`SELECT ${sql.literal(
          Arr.join(
            Arr.map(columns, ([name]) => `json_extract(value, '$.${name}') AS ${name}`),
            ", ",
          ),
        )} FROM json_each(${json})`;
  };

  const lookupTypes = { kind: "text", qualifier: "text", value: "text" };
  const holding = (tenantId: Tenancy.TenantId, condition: Statement.Fragment) =>
    sql`id IN (SELECT entity_id FROM ${table} WHERE tenant_id = ${tenantId} AND ${condition})`;

  return {
    sql,
    names,
    /** Writes an entity's lookups anew, with its row. */
    write:
      <A extends { readonly id: string }>(lookupsOf: (entity: A) => ReadonlyArray<Lookup>) =>
      (entity: A, tenantId: Tenancy.TenantId): ReadonlyArray<SqlRepository.Alongside> => [
        {
          statement: sql`DELETE FROM ${table} WHERE tenant_id = ${tenantId} AND entity_id = ${entity.id}`,
        },
        {
          statement: sql`INSERT INTO ${table} (tenant_id, entity_id, kind, qualifier, value) SELECT CAST(${tenantId} AS ${id}), CAST(${entity.id} AS ${id}), entry.* FROM (${rows(
            lookupTypes,
            Arr.map(lookupsOf(entity), ({ kind, qualifier, value }) => ({
              kind,
              qualifier,
              value,
            })),
          )}) AS entry`,
        },
      ],
    /** Entities with any of these lookups. */
    withAny: (tenantId: Tenancy.TenantId, lookups: ReadonlyArray<Lookup>) =>
      holding(
        tenantId,
        sql`(kind, qualifier, value) IN (${rows(
          lookupTypes,
          Arr.map(lookups, ({ kind, qualifier, value }) => ({ kind, qualifier, value })),
        )})`,
      ),
    /** Leads with this text, in lower case, in a name. */
    named: (tenantId: Tenancy.TenantId, text: string) =>
      holding(
        tenantId,
        isPostgres
          ? sql`kind = 'lead-name' AND value LIKE ${`%${escapeLike(text)}%`} ESCAPE '\\'`
          : sql`kind = 'lead-name' AND instr(value, ${text}) > 0`,
      ),
    /** Rows whose columns are one of the pairs, or triples, that `values` names. */
    among: <K extends string>(
      columns: string,
      types: Readonly<Record<K, string>>,
      values: ReadonlyArray<Readonly<Record<NoInfer<K>, string>>>,
    ) => sql`(${sql.literal(columns)}) IN (${rows(types, values)})`,
    /** Rows for which `condition` holds of any of `values`, as `entry`. */
    anyWhere: <K extends string>(
      types: Readonly<Record<K, string>>,
      values: ReadonlyArray<Readonly<Record<NoInfer<K>, string>>>,
      condition: string,
    ) =>
      sql`EXISTS (SELECT 1 FROM (${rows(types, values)}) AS entry WHERE ${sql.literal(condition)})`,
    idType: dialect.idType,
    timestampType: dialect.timestampType,
    /** An instant as a column of the database holds it. */
    timeIn: timeOn(dialect.name),
  };
});

const given = Option.fromUndefinedOr;

const accountTypes = { type: "text", id: "text" };

const openStatuses = Arr.map(Lead.OpenStatus.literals, (status) => `'${status}'`).join(", ");

const leads = Layer.effect(
  LeadRepository.LeadRepository,
  Effect.gen(function* () {
    const { sql, names, write, withAny, named } = yield* tools();
    const { findWhere, ...repository } = yield* SqlRepository.make({
      ...Internal.leadOptions(names.leads),
      alongside: write(lookupsOfLead),
    });
    return LeadRepository.LeadRepository.of({
      ...repository,
      find: (query, request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          findWhere(
            Struct.omit(query, ["search"]),
            request,
            Arr.getSomes([
              Option.map(
                Option.filter(
                  Option.map(given(query.search), (text) => text.trim().toLowerCase()),
                  (text) => text !== "",
                ),
                (text) => named(tenantId, text),
              ),
              Option.map(given(query.email), (email) =>
                withAny(tenantId, [lookup("lead-email", LeadRepository.emailKey(email))]),
              ),
              Option.map(given(query.phone), (phone) =>
                withAny(tenantId, [lookup("lead-phone", PartyRepository.phoneKey(phone))]),
              ),
              Option.map(given(query.party), (id) => withAny(tenantId, [lookup("lead-party", id)])),
              Option.map(
                given(query.owner),
                ({ type, id }) => sql`owner_type = ${type} AND owner_id = ${id}`,
              ),
              Option.map(given(query.isOpen), (isOpen) =>
                sql.literal(`status ${isOpen ? "" : "NOT "}IN (${openStatuses})`),
              ),
            ]),
          ),
        ),
    });
  }),
);

const activities = Layer.effect(
  ActivityRepository.ActivityRepository,
  Effect.gen(function* () {
    const { sql, names, write, withAny, timeIn } = yield* tools();
    const { findWhere, ...repository } = yield* SqlRepository.make({
      ...Internal.activityOptions(names.activities),
      alongside: write(lookupsOfActivity),
    });
    return ActivityRepository.ActivityRepository.of({
      ...repository,
      find: (query, request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          findWhere(
            query,
            request,
            Arr.getSomes([
              Option.map(given(query.partyIds), (ids) =>
                withAny(
                  tenantId,
                  Arr.map(ids, (id) => lookup("activity-party", id)),
                ),
              ),
              Option.map(given(query.relatedTo), (record) =>
                withAny(tenantId, [recordLookup(record)]),
              ),
              Option.map(
                given(query.assignee),
                ({ type, id }) => sql`assignee_type = ${type} AND assignee_id = ${id}`,
              ),
              Option.map(given(query.dueBefore), (at) => sql`due_at < ${timeIn(at)}`),
              Option.map(given(query.remindBy), (at) => sql`remind_at <= ${timeIn(at)}`),
            ]),
          ),
        ),
    });
  }),
);

const opportunities = Layer.effect(
  OpportunityRepository.OpportunityRepository,
  Effect.gen(function* () {
    const { sql, names, among, anyWhere, idType, timestampType } = yield* tools();
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.opportunityOptions(names.opportunities),
    );
    const partyTypes = { id: idType };
    const inactiveTypes = { stage: idType, before: timestampType };
    return OpportunityRepository.OpportunityRepository.of({
      ...repository,
      find: (query, request = {}) =>
        findWhere(
          query,
          request,
          Arr.getSomes([
            Option.map(given(query.partyIds), (ids) => {
              const parties = Arr.map(ids, (id) => ({ id }));
              return sql`(${among("party_id", partyTypes, parties)} OR ${among("contact_id", partyTypes, parties)})`;
            }),
            Option.map(given(query.owners), (owners) =>
              among(
                "owner_type, owner_id",
                accountTypes,
                Arr.map(owners, ({ type, id }) => ({ type, id })),
              ),
            ),
            Option.map(given(query.closing), () => sql`close_on IS NOT NULL`),
            Option.map(given(query.closing?.from), (from) => sql`close_on >= ${from}`),
            Option.map(given(query.closing?.to), (to) => sql`close_on <= ${to}`),
            Option.map(given(query.inactive), (inactive) =>
              anyWhere(
                inactiveTypes,
                Arr.map(inactive, ({ stageId, before }) => ({
                  stage: stageId,
                  before: DateTime.formatIso(before),
                })),
                "stage_id = entry.stage AND last_activity_at < entry.before",
              ),
            ),
          ]),
        ),
    });
  }),
);

/**
 * The repositories of the CRM over the tables {@link module}'s migrations
 * create. The party package's own `./Sql` stores the parties.
 *
 * `find` filters and sorts by the fields named here, and takes every
 * condition of `LeadQuery`, `ActivityQuery` and `OpportunityQuery`; any other
 * field is a `ValidationError`:
 *
 * - leads: company, source, status, score and the time of the last enquiry;
 * - consents: party, channel and status;
 * - segments: name;
 * - activities: type, status and `at`;
 * - pipelines: company and name;
 * - opportunities: company, name, party, pipeline, stage, status, when it was
 *   opened, and its last activity.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
 * import * as LeadRepository from "@thomasfosterau/effect-biz-crm/LeadRepository";
 * import * as CrmSql from "@thomasfosterau/effect-biz-crm/Sql";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, CrmSql.module]);
 *   const leads = yield* LeadRepository.LeadRepository;
 *   const { items } = yield* leads.find({ email: "sam@example.com", isOpen: true });
 *   return items.length;
 * });
 *
 * const layer = CrmSql.layer.pipe(
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite), // your own database instead
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // 0
 * ```
 */
export const layer: Layer.Layer<
  | LeadRepository.LeadRepository
  | ConsentRepository.ConsentRepository
  | SegmentRepository.SegmentRepository
  | ActivityRepository.ActivityRepository
  | PipelineRepository.PipelineRepository
  | OpportunityRepository.OpportunityRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(
  leads,
  activities,
  opportunities,
  Layer.effect(
    ConsentRepository.ConsentRepository,
    Effect.flatMap(Internal.names, (names) =>
      SqlRepository.make(Internal.consentOptions(names.consents)),
    ),
  ),
  Layer.effect(
    PipelineRepository.PipelineRepository,
    Effect.flatMap(Internal.names, (names) =>
      SqlRepository.make(Internal.pipelineOptions(names.pipelines)),
    ),
  ),
  Layer.effect(
    SegmentRepository.SegmentRepository,
    Effect.flatMap(Internal.names, (names) =>
      SqlRepository.make(Internal.segmentOptions(names.segments)),
    ),
  ),
);
