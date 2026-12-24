/** The repositories of the ledger: they check no policy or rule and record no event. */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq, gte, lte } from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import { accountEntity, journalEntity, type JournalRow, tables } from "./tables.js";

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
  const { journals, postings } = yield* tables;
  const { sql, among, inside } = yield* StorageInternal.conditions;
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(Client.make(Database.make("ledger", { postings })));
  const { findWhere, get, getMany, insert, update } = yield* Repository.make({
    table: journals,
    entity: journalEntity,
    filterable: { companyId: "id", status: "text", date: "text" },
    searchable: ["description"],
    // A posted journal is never written again, so its postings are made once.
    alongside: ({ id, companyId, status, date, currency, lines }, tenantId) =>
      status === "posted"
        ? Effect.map(
            Statements.insertAll(
              postings,
              Arr.map(HashMap.toEntries(Rules.sumsOf(lines)), ([accountId, { debit, credit }]) => ({
                tenantId,
                companyId,
                journalId: id,
                accountId,
                date,
                currency,
                debit,
                credit,
              })),
              (some) => db.insert(postings).values(some),
            ),
            Arr.map((statement) => ({ statement })),
          )
        : [],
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
  };
});

/** Both repositories, over the host's database. */
export const make = Effect.fnUntraced(function* () {
  return { accounts: yield* makeAccounts(), journals: yield* makeJournals() };
});

/** Both repositories. */
export type Stores = Effect.Success<ReturnType<typeof make>>;
