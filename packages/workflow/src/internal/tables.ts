/**
 * The tables of the approvals: every column, index and migration in this one
 * file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Column from "@thomasfosterau/effect-biz-sql/Column";
import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as SqlRepository from "@thomasfosterau/effect-biz-sql/SqlRepository";
import * as Tables from "@thomasfosterau/effect-biz-sql/Tables";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Account from "../Account.js";
import * as ApprovalPolicy from "../ApprovalPolicy.js";
import * as ApprovalRequest from "../ApprovalRequest.js";
import { entity as policyEntity } from "./approvalPolicies.js";
import { entity as requestEntity } from "./approvalRequests.js";
import { entity as delegationEntity } from "./delegations.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    policies: Tables.name("approval_policies"),
    requests: Tables.name("approval_requests"),
    delegations: Tables.name("approval_delegations"),
    waiting: Tables.name("approval_waiting"),
  },
  { concurrency: 1 },
);

/** How policies are stored in `table`. */
export const policyOptions = (table: string) =>
  ({
    table,
    entity: policyEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      documentType: Schema.NonEmptyString,
      rules: columns.json(ApprovalPolicy.Rules),
      allowsSelfApproval: columns.boolean,
    }),
    filterable: { companyId: "id", documentType: "text" },
  }) as const;

/** How requests are stored in `table`. */
export const requestOptions = (table: string) =>
  ({
    table,
    entity: requestEntity,
    fields: (columns: Column.Columns) => ({
      companyId: Tenancy.CompanyId,
      document: columns.json(EntityRef.EntityRef),
      attributes: columns.json(ApprovalPolicy.Attributes),
      requestedBy: columns.json(Account.Account),
      requestedAt: columns.timestamp,
      policyId: ApprovalPolicy.PolicyId,
      rule: Schema.NonEmptyString,
      allowsSelfApproval: columns.boolean,
      steps: columns.json(ApprovalRequest.Request.fields.steps),
      currentStep: Schema.Int,
      status: ApprovalRequest.Status,
      history: columns.json(ApprovalRequest.Request.fields.history),
    }),
    filterable: { companyId: "id", status: "text", requestedAt: "timestamp" },
  }) as const;

/** How delegations are stored in `table`. */
export const delegationOptions = (table: string) =>
  ({
    table,
    entity: delegationEntity,
    fields: (columns: Column.Columns) => ({
      from: columns.json(Account.Account),
      to: columns.json(Account.Account),
      startsAt: columns.timestamp,
      endsAt: columns.nullable(columns.timestamp),
    }),
    // `from` and `to` are SQL's own words.
    columns: { from: "approver", to: "delegate" },
    filterable: { startsAt: "timestamp" },
  }) as const;

/** What the statements of a migration are written with, on the current dialect. */
const writer = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const { prefix } = yield* Tables.Current;
  const timestamp = sql.literal(dialect.timestampType);
  return {
    sql,
    id: sql.literal(dialect.idType),
    json: sql.literal(dialect.jsonType),
    boolean: sql.literal(dialect.booleanType),
    timestamp,
    /** The columns every table of an entity ends with. */
    audit: sql`version integer NOT NULL,
        created_at ${timestamp} NOT NULL,
        created_by text NOT NULL,
        updated_at ${timestamp} NOT NULL,
        updated_by text NOT NULL,
        archived_at ${timestamp}`,
    /** An index's name, which is without its table's schema, where it goes anyway. */
    index: (suffix: string) => sql(`${prefix}${suffix}_idx`),
  };
});

const createPolicies: Migrator.Migration = {
  id: "0001_create_policies",
  statements: Effect.gen(function* () {
    const { sql, id, json, boolean, audit, index } = yield* writer();
    const { policies } = yield* names;
    return [
      sql`CREATE TABLE ${sql(policies)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        document_type text NOT NULL,
        rules ${json} NOT NULL,
        allows_self_approval ${boolean} NOT NULL,
        ${audit}
      )`,
      sql`CREATE UNIQUE INDEX ${index("approval_policies_document_type")} ON ${sql(policies)} (tenant_id, company_id, document_type) WHERE archived_at IS NULL`,
    ];
  }),
};

const createRequests: Migrator.Migration = {
  id: "0002_create_requests",
  statements: Effect.gen(function* () {
    const { sql, id, json, boolean, timestamp, audit, index } = yield* writer();
    const { requests, waiting } = yield* names;
    return [
      sql`CREATE TABLE ${sql(requests)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        document ${json} NOT NULL,
        document_kind text GENERATED ALWAYS AS (document ->> 'entityKind') STORED,
        document_id text GENERATED ALWAYS AS (document ->> 'entityId') STORED,
        attributes ${json} NOT NULL,
        requested_by ${json} NOT NULL,
        requested_by_type text GENERATED ALWAYS AS (requested_by ->> 'type') STORED,
        requested_by_id text GENERATED ALWAYS AS (requested_by ->> 'id') STORED,
        requested_at ${timestamp} NOT NULL,
        policy_id ${id} NOT NULL,
        rule text NOT NULL,
        allows_self_approval ${boolean} NOT NULL,
        steps ${json} NOT NULL,
        current_step integer NOT NULL,
        status text NOT NULL,
        history ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(requestOptions(requests), ["requestedAt"])),
      sql`CREATE INDEX ${index("approval_requests_document")} ON ${sql(requests)} (tenant_id, document_kind, document_id, requested_at)`,
      sql`CREATE INDEX ${index("approval_requests_requested_by")} ON ${sql(requests)} (tenant_id, requested_by_type, requested_by_id, requested_at)`,
      sql`CREATE UNIQUE INDEX ${index("approval_requests_pending")} ON ${sql(requests)} (tenant_id, document_kind, document_id) WHERE status = 'pending'`,
      sql`CREATE TABLE ${sql(waiting)} (
        tenant_id ${id} NOT NULL,
        request_id ${id} NOT NULL,
        account_type text NOT NULL,
        account_id text NOT NULL,
        PRIMARY KEY (tenant_id, account_type, account_id, request_id)
      )`,
      sql`CREATE INDEX ${index("approval_waiting_request")} ON ${sql(waiting)} (tenant_id, request_id)`,
    ];
  }),
};

const createDelegations: Migrator.Migration = {
  id: "0003_create_delegations",
  statements: Effect.gen(function* () {
    const { sql, id, json, timestamp, audit, index } = yield* writer();
    const { delegations } = yield* names;
    return [
      sql`CREATE TABLE ${sql(delegations)} (
        id ${id} PRIMARY KEY,
        tenant_id ${id} NOT NULL,
        approver ${json} NOT NULL,
        approver_type text GENERATED ALWAYS AS (approver ->> 'type') STORED,
        approver_id text GENERATED ALWAYS AS (approver ->> 'id') STORED,
        delegate ${json} NOT NULL,
        delegate_type text GENERATED ALWAYS AS (delegate ->> 'type') STORED,
        delegate_id text GENERATED ALWAYS AS (delegate ->> 'id') STORED,
        starts_at ${timestamp} NOT NULL,
        ends_at ${timestamp},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(delegationOptions(delegations), ["startsAt"])),
      sql`CREATE INDEX ${index("approval_delegations_approver")} ON ${sql(delegations)} (tenant_id, approver_type, approver_id)`,
      sql`CREATE INDEX ${index("approval_delegations_delegate")} ON ${sql(delegations)} (tenant_id, delegate_type, delegate_id)`,
    ];
  }),
};

/** The migrations, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createPolicies,
  createRequests,
  createDelegations,
];
