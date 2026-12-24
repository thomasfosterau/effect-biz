/**
 * The approvals in the host's database: Postgres, SQLite or Cloudflare D1.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the repositories over them, in place of each one's
 * `layerMemory`. The workflow engine's own tables are `./Engine`'s.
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
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Account from "./Account.js";
import * as ApprovalPolicyRepository from "./ApprovalPolicyRepository.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import * as ApprovalRequestRepository from "./ApprovalRequestRepository.js";
import * as DelegationRepository from "./DelegationRepository.js";
import * as Internal from "./internal/tables.js";

/**
 * The migrations of the tables {@link layer} reads and writes, as the module
 * `"approvals"`, which depends on `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "approvals",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

const given = Option.fromUndefinedOr;

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Account.Account)));

/** An instant as a dialect's columns hold it. */
const timeOn = (dialect: Dialect.Name) => Schema.encodeSync(Column.timestamp(dialect));

const requests = Layer.effect(
  ApprovalRequestRepository.ApprovalRequestRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;
    const names = yield* Internal.names;
    const waiting = sql(names.waiting);
    const idType = sql.literal(dialect.idType);

    /** Accounts as rows, given as one parameter: D1 allows a statement 100. */
    const rows = (accounts: ReadonlyArray<Account.Account>) =>
      dialect.name === "postgres"
        ? sql`SELECT type, id FROM jsonb_to_recordset(CAST(${toJson(accounts)} AS jsonb)) AS account (type text, id text)`
        : sql`SELECT json_extract(value, '$.type') AS type, json_extract(value, '$.id') AS id FROM json_each(${toJson(accounts)})`;

    const { findWhere, ...repository } = yield* SqlRepository.make({
      ...Internal.requestOptions(names.requests),
      alongside: (request, tenantId) => [
        {
          statement: sql`DELETE FROM ${waiting} WHERE tenant_id = ${tenantId} AND request_id = ${request.id}`,
        },
        {
          statement: sql`INSERT INTO ${waiting} (tenant_id, request_id, account_type, account_id) SELECT CAST(${tenantId} AS ${idType}), CAST(${request.id} AS ${idType}), account.type, account.id FROM (${rows(ApprovalRequest.waitingOn(request))}) AS account`,
        },
      ],
    });
    return ApprovalRequestRepository.ApprovalRequestRepository.of({
      ...repository,
      find: (query, page = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          findWhere(
            query,
            page,
            Arr.getSomes([
              Option.map(
                given(query.document),
                ({ entityKind, entityId }) =>
                  sql`document_kind = ${entityKind} AND document_id = ${entityId}`,
              ),
              Option.map(
                given(query.requestedBy),
                ({ type, id }) => sql`requested_by_type = ${type} AND requested_by_id = ${id}`,
              ),
              Option.map(
                given(query.waitingOn),
                (accounts) =>
                  sql`id IN (SELECT request_id FROM ${waiting} WHERE tenant_id = ${tenantId} AND (account_type, account_id) IN (${rows(accounts)}))`,
              ),
            ]),
          ),
        ),
    });
  }),
);

const delegations = Layer.effect(
  DelegationRepository.DelegationRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;
    const names = yield* Internal.names;
    const timeIn = timeOn(dialect.name);
    const { findWhere, ...repository } = yield* SqlRepository.make(
      Internal.delegationOptions(names.delegations),
    );
    return DelegationRepository.DelegationRepository.of({
      ...repository,
      find: (query, page = {}) =>
        findWhere(
          query,
          page,
          Arr.getSomes([
            Option.map(
              given(query.from),
              ({ type, id }) => sql`approver_type = ${type} AND approver_id = ${id}`,
            ),
            Option.map(
              given(query.to),
              ({ type, id }) => sql`delegate_type = ${type} AND delegate_id = ${id}`,
            ),
            Option.map(
              given(query.activeAt),
              (at) =>
                sql`starts_at <= ${timeIn(at)} AND (ends_at IS NULL OR ends_at > ${timeIn(at)})`,
            ),
          ]),
        ),
    });
  }),
);

/**
 * The repositories of the approvals over the tables {@link module}'s
 * migrations create.
 *
 * `find` filters and sorts by the fields named here, and takes every
 * condition of `RequestQuery` and `DelegationQuery`; any other field is a
 * `ValidationError`:
 *
 * - policies: company and document type;
 * - requests: company, status and when they were made;
 * - delegations: when they start.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
 * import * as ApprovalRequestRepository from "@thomasfosterau/effect-biz-workflow/ApprovalRequestRepository";
 * import * as ApprovalSql from "@thomasfosterau/effect-biz-workflow/Sql";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, ApprovalSql.module]);
 *   const requests = yield* ApprovalRequestRepository.ApprovalRequestRepository;
 *   const { items } = yield* requests.find({ waitingOn: [{ type: "User", id: "kim" }] });
 *   return items.length;
 * });
 *
 * const layer = ApprovalSql.layer.pipe(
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
  | ApprovalPolicyRepository.ApprovalPolicyRepository
  | ApprovalRequestRepository.ApprovalRequestRepository
  | DelegationRepository.DelegationRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(
  requests,
  delegations,
  Layer.effect(
    ApprovalPolicyRepository.ApprovalPolicyRepository,
    Effect.flatMap(Internal.names, (names) =>
      SqlRepository.make(Internal.policyOptions(names.policies)),
    ),
  ),
);
