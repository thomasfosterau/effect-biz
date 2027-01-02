/** The repositories of the approvals and the processes: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Column from "../../sql/Column.js";
import * as Dialect from "../../sql/Dialect.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import type * as Delegation from "@thomasfosterau/effect-biz/workflow/Delegation";
import {
  Delegating,
  processEntity,
  Requests,
} from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Account.Account)));

/** An instant as a column of a timestamp holds it. */
const timeOn = (dialect: Dialect.Name) => Schema.encodeSync(Column.timestamp(dialect));

/** What the repositories write their conditions with, over the current database. */
const tools = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const dialect = yield* Dialect.current;
  const tables = yield* Internal.tables;
  const waiting = sql(Table.qualifiedName(tables.waiting));
  const idType = sql.literal(dialect.idType);

  /** Accounts as rows, given as one parameter: D1 allows a statement 100. */
  const rows = (accounts: ReadonlyArray<Account.Account>) =>
    dialect.name === "postgres"
      ? sql`SELECT type, id FROM jsonb_to_recordset(CAST(${toJson(accounts)} AS jsonb)) AS account (type text, id text)`
      : sql`SELECT json_extract(value, '$.type') AS type, json_extract(value, '$.id') AS id FROM json_each(${toJson(accounts)})`;

  return {
    sql,
    timeIn: timeOn(dialect.name),
    /** An account in a column, in the words of the indexes in `./tables.ts`, which serve no others. */
    isIn: (column: "requested_by" | "approver" | "delegate", { type, id }: Account.Account) =>
      sql`(${sql(column)} ->> 'type') = ${type} AND (${sql(column)} ->> 'id') = ${id}`,
    /** Writes whom a request waits for anew, with its row. */
    writeWaiting: (request: ApprovalRequest.Request, tenantId: Tenancy.TenantId) => [
      {
        statement: sql`DELETE FROM ${waiting} WHERE tenant_id = ${tenantId} AND request_id = ${request.id}`,
      },
      {
        statement: sql`INSERT INTO ${waiting} (tenant_id, request_id, account_type, account_id) SELECT CAST(${tenantId} AS ${idType}), CAST(${request.id} AS ${idType}), account.type, account.id FROM (${rows(ApprovalRequest.waitingOn(request))}) AS account`,
      },
    ],
    /** Requests that wait for any of these accounts. */
    waitsFor: (accounts: ReadonlyArray<Account.Account>, tenantId: Tenancy.TenantId) =>
      sql`id IN (SELECT request_id FROM ${waiting} WHERE tenant_id = ${tenantId} AND (account_type, account_id) IN (${rows(accounts)}))`,
  };
});

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { sql, timeIn, isIn, writeWaiting, waitsFor } = yield* tools();
  const requests = yield* Repository.make({
    table: tables.requests,
    entity: Requests.entity,
    filterable: { companyId: "id", status: "text", requestedAt: "timestamp" },
    alongside: writeWaiting,
  });
  const delegations = yield* Repository.make({
    table: tables.delegations,
    entity: Delegating.entity,
    filterable: { startsAt: "timestamp" },
  });

  return {
    processes: yield* Repository.make({
      table: tables.processes,
      entity: processEntity,
      filterable: {
        name: "text",
        documentId: "text",
        status: "text",
        startedAt: "timestamp",
      },
    }),
    policies: yield* Repository.make({
      table: tables.policies,
      entity: Entity.make(ApprovalPolicy.ENTITY, ApprovalPolicy.Policy),
      filterable: { companyId: "id", documentType: "text" },
    }),
    requests: {
      ...requests,
      find: (query: ApprovalRequest.RequestQuery, request: Page.Request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          requests.findWhere(
            query,
            request,
            Array.getSomes([
              Option.map(
                given(query.document),
                ({ entityKind, entityId }) =>
                  sql`(document ->> 'entityKind') = ${entityKind} AND (document ->> 'entityId') = ${entityId}`,
              ),
              Option.map(given(query.requestedBy), (account) => isIn("requested_by", account)),
              Option.map(given(query.waitingOn), (accounts) => waitsFor(accounts, tenantId)),
            ]),
          ),
        ),
    },
    delegations: {
      ...delegations,
      find: (query: Delegation.DelegationQuery, request: Page.Request = {}) =>
        delegations.findWhere(
          query,
          request,
          Array.getSomes([
            Option.map(given(query.from), (account) => isIn("approver", account)),
            Option.map(given(query.to), (account) => isIn("delegate", account)),
            Option.map(
              given(query.activeAt),
              (at) =>
                sql`starts_at <= ${timeIn(at)} AND (ends_at IS NULL OR ends_at > ${timeIn(at)})`,
            ),
          ]),
        ),
    },
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of the approvals and the processes over the host's database, by what they keep. */
export class WorkflowStores extends Context.Service<WorkflowStores, Repositories>()(
  "@effect-biz/orm/workflow/internal/stores/WorkflowStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(WorkflowStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, WorkflowStores> =>
    Effect.map(Effect.service(WorkflowStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutApprovals<R> =
  | Exclude<R, WorkflowStores>
  | Layer.Services<typeof WorkflowStores.layer>;
