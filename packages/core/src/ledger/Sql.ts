/**
 * The ledger in the host's database: Postgres, SQLite or Cloudflare D1.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the repositories over them, in place of each one's
 * `layerMemory`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Currency from "../Currency.js";
import * as Dialect from "../sql/Dialect.js";
import { conditions, when } from "../sql/internal/conditions.js";
import * as SqlFailure from "../sql/internal/sqlFailure.js";
import type * as Migrator from "../sql/Migrator.js";
import * as SqlRepository from "../sql/SqlRepository.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";
import * as AccountRepository from "./AccountRepository.js";
import { sumsOf } from "./internal/entries.js";
import * as Internal from "./internal/tables.js";
import type * as Journal from "./Journal.js";
import * as JournalRepository from "./JournalRepository.js";

/**
 * The tables of the ledger module, for `Migrator.run`: list it with
 * `Foundation.module`.
 */
export const module: Migrator.Module = {
  name: "ledger",
  dependsOn: ["core"],
  migrations: Internal.migrations,
};

const accounts = Layer.effect(
  AccountRepository.AccountRepository,
  Effect.flatMap(Internal.names, (names) =>
    SqlRepository.make(Internal.accountOptions(names.accounts)),
  ),
);

/** What a journal comes to in an account, for a statement's one parameter: D1 allows it 100. */
const Posting = Schema.Struct({
  accountId: Account.AccountId,
  debit: Schema.BigIntFromString,
  credit: Schema.BigIntFromString,
});

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Posting)));

const postingsOf = ({ status, lines }: Journal.Journal): ReadonlyArray<typeof Posting.Type> =>
  status === "posted"
    ? Arr.map(HashMap.toEntries(sumsOf(lines)), ([accountId, sums]) => ({ accountId, ...sums }))
    : [];

/** Sums are read as text: a driver reads an integer as a number, which is exact to 2^53 alone. */
const decodeTotals = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      account_id: Account.AccountId,
      currency: Currency.CurrencyCode,
      debit: Schema.BigIntFromString,
      credit: Schema.BigIntFromString,
    }),
  ),
);

const journals = Layer.effect(
  JournalRepository.JournalRepository,
  Effect.gen(function* () {
    const { sql, among, inside } = yield* conditions;
    const dialect = yield* Dialect.current;
    const names = yield* Internal.names;
    const postings = sql(names.postings);
    const id = sql.literal(dialect.idType);

    /** Postings as rows. */
    const rowsOf = (each: ReadonlyArray<typeof Posting.Type>) =>
      dialect.name === "postgres"
        ? sql`SELECT CAST(value ->> 'accountId' AS ${id}) AS account_id, CAST(value ->> 'debit' AS bigint) AS debit, CAST(value ->> 'credit' AS bigint) AS credit FROM jsonb_array_elements(CAST(${toJson(each)} AS jsonb))`
        : sql`SELECT json_extract(value, '$.accountId') AS account_id, CAST(json_extract(value, '$.debit') AS integer) AS debit, CAST(json_extract(value, '$.credit') AS integer) AS credit FROM json_each(${toJson(each)})`;

    const { findWhere, insert, get, getMany, update } = yield* SqlRepository.make({
      ...Internal.journalOptions(names.journals),
      alongside: (journal, tenantId) => {
        const posted = postingsOf(journal);
        return Arr.isReadonlyArrayNonEmpty(posted)
          ? [
              {
                statement: sql`INSERT INTO ${postings} (tenant_id, company_id, journal_id, account_id, accounting_date, currency, debit, credit) SELECT CAST(${tenantId} AS ${id}), CAST(${journal.companyId} AS ${id}), CAST(${journal.id} AS ${id}), posting.account_id, CAST(${journal.date} AS text), CAST(${journal.currency} AS text), posting.debit, posting.credit FROM (${rowsOf(posted)}) AS posting`,
              },
            ]
          : [];
      },
    });
    const given = Option.fromUndefinedOr;
    return JournalRepository.JournalRepository.of({
      insert,
      get,
      getMany,
      update,
      find: (query, request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          findWhere(query, request, [
            ...when(
              given(query.accountIds),
              (ids) =>
                sql`id IN (SELECT journal_id FROM ${postings} WHERE tenant_id = ${tenantId} AND ${among("account_id", ids)})`,
            ),
            ...when(given(query.keys), (keys) => sql`${sql.in("record_key", keys)}`),
            ...when(given(query.sourceIds), (ids) => inside("source", ["entityId"], ids)),
            ...when(given(query.reversesIds), (ids) => among("reverses_id", ids)),
          ]),
        ),
      totals: ({ companyId, accountIds, from, to }) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
          sql`SELECT account_id, currency, CAST(SUM(debit) AS text) AS debit, CAST(SUM(credit) AS text) AS credit FROM ${postings} WHERE ${sql.and(
            [
              sql`tenant_id = ${tenantId}`,
              sql`company_id = ${companyId}`,
              ...when(given(accountIds), (ids) => among("account_id", ids)),
              ...Option.toArray(Option.map(given(from), (day) => sql`accounting_date >= ${day}`)),
              ...Option.toArray(Option.map(given(to), (day) => sql`accounting_date <= ${day}`)),
            ],
          )} GROUP BY account_id, currency`.pipe(
            Effect.flatMap(decodeTotals),
            Effect.map(
              Arr.map(({ account_id: accountId, currency, debit, credit }) => ({
                accountId,
                currency,
                debit,
                credit,
              })),
            ),
            Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
          ),
        ),
    });
  }),
);

/**
 * The ledger module's repositories, over the tables of {@link module}.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as JournalRepository from "@thomasfosterau/effect-biz/ledger/JournalRepository";
 * import * as LedgerSql from "@thomasfosterau/effect-biz/ledger/Sql";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module, LedgerSql.module]);
 *   const journals = yield* JournalRepository.JournalRepository;
 *   return (yield* journals.find({ eq: { status: "posted" } })).items.length;
 * });
 *
 * const layer = LedgerSql.layer.pipe(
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
  AccountRepository.AccountRepository | JournalRepository.JournalRepository,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.mergeAll(accounts, journals);
