/** The repositories of the ledger: they check no policy or rule and record no event. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as Closing from "@thomasfosterau/effect-biz/ledger/Closing";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Period from "@thomasfosterau/effect-biz/ledger/Period";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import {
  and,
  eq,
  gte,
  like,
  lte,
  notInArray,
  or,
  sql as expression,
} from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import { closingKeys } from "./rows.js";
import {
  accountEntity,
  booksEntity,
  BooksRow,
  journalEntity,
  type JournalRow,
  tables,
} from "./tables.js";

/** Which journals to find, of any company: see the ledger's `JournalQuery`. */
interface JournalsQuery
  extends
    Query.Query<JournalRow>,
    Pick<Journal.JournalQuery, "accountIds" | "keys" | "sourceIds" | "reversesIds"> {}

/** What to add up. */
export interface TotalsQuery {
  readonly companyId: Tenancy.CompanyId;
  /** The account: every one unless given. */
  readonly accountId?: Account.AccountId;
  /** The first day that counts: the beginning unless given. */
  readonly from?: CalendarDate.CalendarDate;
  /** The last day that counts: the end unless given. */
  readonly to?: CalendarDate.CalendarDate;
}

const given = Option.fromUndefinedOr;

const makeAccounts = Effect.fnUntraced(function* () {
  return yield* Repository.make({
    table: (yield* tables).accounts,
    entity: accountEntity,
    filterable: {
      companyId: "id",
      code: "text",
      name: "text",
      kind: "text",
      isGroup: "boolean",
      isControl: "boolean",
    },
    searchable: ["code", "name"],
  });
});

const makeJournals = Effect.fnUntraced(function* () {
  const { journals, postings, dimensionPostings } = yield* tables;
  const { sql, among, inside } = yield* StorageInternal.conditions;
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(
    Client.make(Database.make("ledger", { journals, postings, dimensionPostings })),
  );
  /** What a posted journal writes beside its row: what it comes to in each account, and with each dimension. */
  const postingsOf = Effect.fnUntraced(function* (
    { id, companyId, date, currency, lines }: JournalRow,
    tenantId: Tenancy.TenantId,
  ) {
    const common = { tenantId, companyId, journalId: id, date, currency };
    const inAccounts = yield* Statements.insertAll(
      postings,
      Array.map(HashMap.toEntries(Rules.sumsOf(lines)), ([accountId, sums]) => ({
        ...common,
        accountId,
        ...sums,
      })),
      (some) => db.insert(postings).values(some),
    );
    const withDimensions = yield* Statements.insertAll(
      dimensionPostings,
      Array.flatMap(Rules.dimensionedSumsOf(lines), ({ dimensions, ...sums }, part) =>
        Array.map(Record.toEntries(dimensions), ([dimension, valueId]) => ({
          ...common,
          ...sums,
          part,
          dimension,
          valueId,
        })),
      ),
      (some) => db.insert(dimensionPostings).values(some),
    );

    return Array.map([...inAccounts, ...withDimensions], (statement) => ({ statement }));
  });

  /** The journals of a company that close a year, or take that back. */
  const closingsOf = (tenantId: Tenancy.TenantId, companyId: Tenancy.CompanyId) =>
    db
      .select({ id: journals.id })
      .from(journals)
      .where(
        and(
          eq(journals.tenantId, tenantId),
          eq(journals.companyId, companyId),
          or(
            like(journals.key, `${closingKeys.closes}%`),
            like(journals.key, `${closingKeys.reopens}%`),
          ),
        ),
      );

  const { findWhere, get, getMany, insert, update } = yield* Repository.make({
    table: journals,
    entity: journalEntity,
    filterable: { companyId: "id", status: "text", date: "text" },
    searchable: ["description"],
    // A posted journal is never written again, so its postings are made once.
    alongside: (journal, tenantId) =>
      journal.status === "posted" ? postingsOf(journal, tenantId) : [],
  });

  return {
    get,
    getMany,
    insert,
    update,
    /** One page of the tenant's that match. */
    find: (
      query: JournalsQuery,
      request: Page.Request = {},
    ): Effect.Effect<
      Page.Page<JournalRow>,
      BizError.ValidationError | BizError.Unavailable,
      Tenancy.TenantContext
    > =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        findWhere(query, request, [
          ...StorageInternal.when(
            given(query.accountIds),
            (ids) =>
              sql`id IN (SELECT journal_id FROM ${sql(Table.qualifiedName(postings))} WHERE tenant_id = ${tenantId} AND ${among("account_id", ids)})`,
          ),
          ...StorageInternal.when(
            given(query.keys),
            (keys) => sql`${sql.in(journals.key.name, keys)}`,
          ),
          ...StorageInternal.when(given(query.sourceIds), (ids) =>
            inside(journals.source.name, ["entityId"], ids),
          ),
          ...StorageInternal.when(given(query.reversesIds), (ids) =>
            among(journals.reversesId.name, ids),
          ),
        ]),
      ),
    /** What the posted journals come to in each account they are posted to, by currency. */
    totals: ({ companyId, accountId, from, to }: TotalsQuery) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        Statements.read(
          db
            .select({
              accountId: postings.accountId,
              currency: postings.currency,
              debit: Statements.sum(postings.debit),
              credit: Statements.sum(postings.credit),
            })
            .from(postings)
            .where(
              and(
                eq(postings.tenantId, tenantId),
                eq(postings.companyId, companyId),
                ...Option.toArray(Option.map(given(accountId), (id) => eq(postings.accountId, id))),
                ...Option.toArray(Option.map(given(from), (day) => gte(postings.date, day))),
                ...Option.toArray(Option.map(given(to), (day) => lte(postings.date, day))),
              ),
            )
            .groupBy(postings.accountId, postings.currency),
        ),
      ),
    /**
     * What the posted journals come to in each account, after each of some
     * days up to the next: `index` is the first of the `days` that has them.
     * Journals that close a year, or take that back, are apart. It is one
     * query, so nothing that commits meanwhile is in one day and not another.
     */
    totalsBetween: (
      companyId: Tenancy.CompanyId,
      days: Array.NonEmptyReadonlyArray<CalendarDate.CalendarDate>,
    ) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
        const closings = closingsOf(tenantId, companyId);
        const whens = Array.map(
          days,
          (day, at) => expression`WHEN ${postings.date} <= ${day} THEN CAST(${at} AS integer)`,
        );
        const counted = db
          .select({
            accountId: postings.accountId,
            currency: postings.currency,
            // A column of whole numbers is selected as text, which is not added up.
            debit: expression`${postings.debit}`.as(Schema.BigInt),
            credit: expression`${postings.credit}`.as(Schema.BigInt),
            index: expression`CASE ${expression.join(whens, " ")} END`.as(Schema.Int),

            closing:
              expression`CASE WHEN ${postings.journalId} IN ${closings} THEN 1 ELSE 0 END`.as(
                Schema.Int,
              ),
          })
          .from(postings)
          .where(
            and(
              eq(postings.tenantId, tenantId),
              eq(postings.companyId, companyId),
              lte(postings.date, Array.lastNonEmpty(days)),
            ),
          )
          .as("counted");
        return Statements.read(
          db
            .select({
              accountId: counted.accountId,
              currency: counted.currency,
              index: counted.index,
              closing: counted.closing,
              debit: Statements.sum(counted.debit),
              credit: Statements.sum(counted.credit),
            })
            .from(counted)
            .groupBy(counted.accountId, counted.currency, counted.index, counted.closing),
        );
      }),
    /**
     * What the posted journals come to in each account, without a value, and
     * what of it has each value of a dimension. Journals that close a year,
     * or take that back, are left out. It is one query, so nothing that
     * commits meanwhile is in one and not the other.
     */
    totalsByDimension: (
      { companyId, from, to }: Omit<TotalsQuery, "accountId">,
      dimension: DimensionSet.Code,
    ) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
        const closings = closingsOf(tenantId, companyId);
        const all = db
          .select({
            accountId: postings.accountId,
            valueId: expression`NULL`.as(Schema.NullOr(DimensionSet.ValueId)),
            currency: postings.currency,
            debit: Statements.sum(postings.debit),
            credit: Statements.sum(postings.credit),
          })
          .from(postings)
          .where(
            and(
              eq(postings.tenantId, tenantId),
              eq(postings.companyId, companyId),
              notInArray(postings.journalId, closings),
              ...Option.toArray(Option.map(given(from), (day) => gte(postings.date, day))),
              ...Option.toArray(Option.map(given(to), (day) => lte(postings.date, day))),
            ),
          )
          .groupBy(postings.accountId, postings.currency);
        const valued = db
          .select({
            accountId: dimensionPostings.accountId,
            valueId: dimensionPostings.valueId,
            currency: dimensionPostings.currency,
            debit: Statements.sum(dimensionPostings.debit),
            credit: Statements.sum(dimensionPostings.credit),
          })
          .from(dimensionPostings)
          .where(
            and(
              eq(dimensionPostings.tenantId, tenantId),
              eq(dimensionPostings.companyId, companyId),
              eq(dimensionPostings.dimension, dimension),
              ...Option.toArray(Option.map(given(from), (day) => gte(dimensionPostings.date, day))),
              ...Option.toArray(Option.map(given(to), (day) => lte(dimensionPostings.date, day))),
            ),
          )
          .groupBy(
            dimensionPostings.accountId,
            dimensionPostings.valueId,
            dimensionPostings.currency,
          );
        return Statements.read(all.unionAll(valued));
      }),
  };
});

/** The audit fields, each of which is a column. */
const auditColumns = (audit: Audit.AuditFields) =>
  Struct.pick(audit, Struct.keys(Audit.AuditFields.fields));

/** The row of a company that has closed and chosen nothing. */
const untouched = (id: Tenancy.CompanyId, audit: Audit.AuditFields) =>
  new BooksRow({ ...Closing.untouched, id, companyId: id, audit });

/**
 * What companies have closed. A company has no row until something is posted
 * or closed, and reads as one that has closed nothing, at version 1.
 */
const makeBooks = Effect.fnUntraced(function* () {
  const { books, postings } = yield* tables;
  const { sql } = yield* StorageInternal.conditions;
  const committer = yield* SqlUnitOfWork.Committer;
  const client = yield* SqlClient.SqlClient;
  const db = yield* Effect.orDie(Client.make(Database.make("ledger", { books, postings })));
  const { get: stored } = yield* Repository.make({
    table: books,
    entity: booksEntity,
    filterable: {},
  });
  const table = sql(Table.qualifiedName(books));

  const get = (id: Tenancy.CompanyId) =>
    stored(id).pipe(
      Effect.catchTag("NotFound", () => Effect.map(Audit.created, (audit) => untouched(id, audit))),
    );

  const statementOf = (query: Statements.Query) =>
    Effect.provideService(Statements.statement(query), SqlClient.SqlClient, client);

  /** Stages a write of a company's row, which is refused unless it writes it. */
  const stage = (
    { id, audit }: BooksRow,
    tenantId: Tenancy.TenantId,
    statement: Statement.Statement<object>,
  ) =>
    SqlUnitOfWork.stage(
      committer,
      SqlUnitOfWork.guarded(statement, {
        conflict: stored(id).pipe(
          Tenancy.withTenant(tenantId),
          Effect.map((now) => now.audit.version),
          Effect.catchTag("NotFound", () => Effect.succeed(0)),
          Effect.map(
            (actual) =>
              new BizError.ConcurrencyConflict({
                entity: Period.ENTITY,
                id,
                expected: audit.version,
                actual,
              }),
          ),
        ),
      }),
    );

  /** Stages the row of a company that may have none. */
  const ensure = Effect.fnUntraced(function* (row: BooksRow, tenantId: Tenancy.TenantId) {
    if (row.audit.version !== 1) return;
    const statement = yield* statementOf(
      db
        .insert(books)
        .values([{ ...Struct.omit(row, ["audit"]), ...auditColumns(row.audit), tenantId }])
        .onConflictDoNothing(),
    );
    yield* SqlUnitOfWork.stage(committer, SqlUnitOfWork.unguarded(statement));
  });

  return {
    get,
    /** Stores a company's row in place of the one it was made from. */
    update: Effect.fnUntraced(function* (row: BooksRow) {
      const tenantId = yield* Tenancy.currentTenant;
      const audit = Audit.next(row.audit, yield* Audit.stamp);
      yield* ensure(untouched(row.id, row.audit), tenantId);
      yield* stage(
        row,
        tenantId,
        yield* statementOf(
          db
            .update(books)
            .set({ ...Struct.omit(row, ["id", "audit"]), ...auditColumns(audit) })
            .where(
              and(
                eq(books.tenantId, tenantId),
                eq(books.id, row.id),
                eq(books.version, row.audit.version),
              ),
            )
            .returning({ id: books.id }),
        ),
      );

      return new BooksRow({ ...Struct.omit(row, ["audit"]), audit });
    }),
    /**
     * What a company has closed, which stays so until the open unit of work
     * commits: one that posts and one that closes at once wait for each
     * other, and the later runs again. Call it before anything else that
     * writes, so that they take what they lock in one order.
     */
    hold: Effect.fnUntraced(function* (id: Tenancy.CompanyId) {
      const tenantId = yield* Tenancy.currentTenant;
      const row = yield* get(id);
      yield* ensure(row, tenantId);
      yield* stage(
        row,
        tenantId,
        sql`UPDATE ${table} SET version = version WHERE tenant_id = ${tenantId} AND id = ${id} AND version = ${row.audit.version} RETURNING id`,
      );

      return row;
    }),
    /**
     * Refuses to commit when anything is posted up to a day after this is
     * called. Call it once the books are held, and before adding up.
     */
    settle: Effect.fnUntraced(function* (row: BooksRow, to: CalendarDate.CalendarDate) {
      const tenantId = yield* Tenancy.currentTenant;
      const counted = yield* Statements.read(
        db
          .select({
            count: expression`CAST(COUNT(*) AS text)`.as(Schema.BigIntFromString),
          })
          .from(postings)
          .where(
            and(
              eq(postings.tenantId, tenantId),
              eq(postings.companyId, row.id),
              lte(postings.date, to),
            ),
          ),
      );
      const count = Option.match(Array.head(counted), {
        onNone: () => 0,
        onSome: (each) => Number(each.count),
      });
      yield* stage(
        row,
        tenantId,
        sql`UPDATE ${table} SET version = version WHERE tenant_id = ${tenantId} AND id = ${row.id} AND (SELECT COUNT(*) FROM ${sql(Table.qualifiedName(postings))} WHERE tenant_id = ${tenantId} AND company_id = ${row.id} AND accounting_date <= ${to}) = ${count} RETURNING id`,
      );
    }),
  };
});

/** The repositories, over the host's database. */
export const make = Effect.fnUntraced(function* () {
  return {
    accounts: yield* makeAccounts(),
    journals: yield* makeJournals(),
    books: yield* makeBooks(),
  };
});

/** The repositories. */
export type Stores = Effect.Success<ReturnType<typeof make>>;
