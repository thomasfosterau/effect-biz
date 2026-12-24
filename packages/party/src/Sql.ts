/**
 * Parties and their profiles in the host's database: Postgres, SQLite or
 * Cloudflare D1.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the repositories over them, in place of
 * `PartyRepository.layerMemory` and `ProfileRepository.layerMemory`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import * as SqlRepository from "@thomasfosterau/effect-biz-sql/SqlRepository";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Struct from "effect/Struct";
import * as Lookups from "./internal/lookups.js";
import * as Internal from "./internal/tables.js";
import type * as Party from "./Party.js";
import * as PartyRepository from "./PartyRepository.js";
import * as ProfileRepository from "./ProfileRepository.js";

/**
 * The migrations of the tables {@link layer} reads and writes, as the module
 * `"party"`, which depends on `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "party",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

const lookupsJson = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ kind: Schema.String, qualifier: Schema.String, value: Schema.String }),
    ),
  ),
);

/** Text as a `LIKE` pattern matches it literally. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (match) => `\\${match}`);

/** Writes a party's lookups anew, and reads them as conditions on its row. */
const lookupTable = (sql: SqlClient.SqlClient, dialect: Dialect.Info, table: string) => {
  const isPostgres = dialect.name === "postgres";
  const id = sql.literal(dialect.idType);
  const partiesWith = (tenantId: Tenancy.TenantId, condition: Statement.Fragment) =>
    sql`id IN (SELECT party_id FROM ${sql(table)} WHERE tenant_id = ${tenantId} AND ${condition})`;
  return {
    write: (
      party: Party.Party,
      tenantId: Tenancy.TenantId,
    ): ReadonlyArray<SqlRepository.Alongside> => {
      const lookups = Lookups.lookupsOf(party);
      // One parameter for all of them: D1 allows a statement 100.
      const json = lookupsJson(lookups);
      const entries = isPostgres
        ? sql`kind, qualifier, value FROM jsonb_to_recordset(CAST(${json} AS jsonb)) AS entry (kind text, qualifier text, value text)`
        : sql`json_extract(value, '$.kind'), json_extract(value, '$.qualifier'), json_extract(value, '$.value') FROM json_each(${json})`;
      return [
        {
          statement: sql`DELETE FROM ${sql(table)} WHERE party_id = ${party.id} AND tenant_id = ${tenantId}`,
        },
        {
          // Fewer rows when another party has an identifier or an account. SQLite needs the
          // `WHERE` to tell the `ON CONFLICT` from a join's `ON`.
          statement: sql`INSERT INTO ${sql(table)} (tenant_id, party_id, kind, qualifier, value) SELECT CAST(${tenantId} AS ${id}), CAST(${party.id} AS ${id}), ${entries} WHERE true ON CONFLICT DO NOTHING RETURNING party_id`,
          rows: Arr.length(lookups),
        },
      ];
    },
    holding: (tenantId: Tenancy.TenantId, { kind, qualifier, value }: Lookups.Lookup) =>
      partiesWith(tenantId, sql`kind = ${kind} AND qualifier = ${qualifier} AND value = ${value}`),
    named: (tenantId: Tenancy.TenantId, text: string) =>
      partiesWith(
        tenantId,
        isPostgres
          ? sql`kind = 'name' AND value LIKE ${`%${escapeLike(text)}%`} ESCAPE '\\'`
          : sql`kind = 'name' AND instr(value, ${text}) > 0`,
      ),
  };
};

/**
 * The `PartyRepository` and the `ProfileRepository` over the tables
 * {@link module}'s migrations create. No two parties of a tenant can hold one
 * identifier, or one account, even when two commands commit at once: the
 * later is a `ConcurrencyConflict`, which `./Parties` runs again to fail with
 * `AlreadyExists`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Foundation from "@thomasfosterau/effect-biz-sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-sql/Migrator";
 * import * as SqlOutbox from "@thomasfosterau/effect-biz-sql/SqlOutbox";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
 * import * as Parties from "@thomasfosterau/effect-biz-party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as Sql from "@thomasfosterau/effect-biz-party/Sql";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, Sql.module]);
 *   const parties = yield* Parties.Parties;
 *   yield* parties.create({
 *     details: new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: ["Acme"] }),
 *     contactMechanisms: [{ kind: "email", value: "Accounts@example.com" }],
 *   });
 *   const found = yield* parties.find({ email: "accounts@example.com" });
 *   return found.items.map((party) => party.displayName);
 * });
 *
 * const layer = Parties.layer.pipe(
 *   Layer.provide([
 *     Sql.layer,
 *     EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
 *     Localisation.layerDefault,
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Layer.merge(Id.layer, Testing.layerSqlite)), // your own client instead
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // ["Acme"]
 * ```
 */
export const layer: Layer.Layer<
  PartyRepository.PartyRepository | ProfileRepository.ProfileRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.merge(
  Layer.effect(
    PartyRepository.PartyRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const names = yield* Internal.names;
      const lookups = lookupTable(sql, yield* Dialect.current, names.lookups);
      const { findWhere, ...repository } = yield* SqlRepository.make({
        ...Internal.partyOptions(names.parties),
        alongside: lookups.write,
      });
      return PartyRepository.PartyRepository.of({
        ...repository,
        find: (query, request = {}) =>
          Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
            findWhere(Struct.omit(query, ["search"]), request, [
              ...(query.mergedInto === undefined ? [sql`merged_into IS NULL`] : []),
              ...(query.kind === undefined ? [] : [sql`details ->> '_tag' = ${query.kind}`]),
              ...Arr.map(Lookups.conditionsOf(query), (each) => lookups.holding(tenantId, each)),
              ...Arr.map(Option.toArray(Lookups.searchOf(query)), (text) =>
                lookups.named(tenantId, text),
              ),
            ]),
          ),
      });
    }),
  ),
  Layer.effect(
    ProfileRepository.ProfileRepository,
    Effect.gen(function* () {
      const names = yield* Internal.names;
      return ProfileRepository.ProfileRepository.of({
        customers: yield* SqlRepository.make(Internal.customerOptions(names.customers)),
        suppliers: yield* SqlRepository.make(Internal.supplierOptions(names.suppliers)),
      });
    }),
  ),
);
