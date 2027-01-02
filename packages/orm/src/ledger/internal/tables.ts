/** What the ledger keeps, and the tables it is in, declared once. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Period from "@thomasfosterau/effect-biz/ledger/Period";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Constraint from "@thomasfosterau/effect-orm/Constraint";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** The id of an account that is stored here: a UUIDv7, which is one of the ledger's opaque ids. */
export const AccountRowId = Id.make("LedgerAccountId");

/** An account as it is stored: with who changed it and when, which the ledger's own does not say. */
export class AccountRow extends Schema.Class<AccountRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/ledger/AccountRow",
)({
  ...Struct.omit(Account.Account.fields, ["isArchived", "revision"]),
  id: AccountRowId,
  audit: Audit.AuditFields,
}) {}

/** Accounts as an effect-domain type and aggregate. */
export const accountEntity = Entity.make(Account.ENTITY, AccountRow);

/** The id of a journal that is stored here: a UUIDv7, which is one of the ledger's opaque ids. */
export const JournalRowId = Id.make("JournalId");

/** A journal as it is stored: with who changed it and when, which the ledger's own does not say. */
export class JournalRow extends Schema.Class<JournalRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/ledger/JournalRow",
)({
  ...Struct.omit(Journal.Journal.fields, ["revision"]),
  id: JournalRowId,
  audit: Audit.AuditFields,
}) {}

/** Journals as an effect-domain type and aggregate. */
export const journalEntity = Entity.make(Journal.ENTITY, JournalRow);

/** What a company has closed, as it is stored: by the company's id, with who changed it and when. */
export class BooksRow extends Schema.Class<BooksRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/ledger/BooksRow",
)({
  ...Struct.omit(Period.Books.fields, ["revision"]),
  id: Tenancy.CompanyId,
  audit: Audit.AuditFields,
}) {}

/** What companies have closed, as an effect-domain type and aggregate. */
export const booksEntity = Entity.make(Period.ENTITY, BooksRow);

const account = Account.Account.fields;
const journal = Journal.Journal.fields;

/** The columns of accounts in the first version, which never change. */
const accountColumns = (declare: Tables.Declare) => ({
  companyId: declare.id(Tenancy.CompanyId),
  code: declare.text(Account.Code),
  name: declare.text(account.name),
  kind: declare.text(Account.Kind),
  parentId: declare.id(Account.AccountId).nullable(),
  isGroup: declare.boolean(),
  isControl: declare.boolean(),
  description: declare.text(Schema.String).nullable(),
});

/** The tables of the first three versions, which never change. */
const original = Tables.make((declare) => {
  const accounts = declare.entity("ledger_accounts", AccountRowId, accountColumns(declare));
  const journals = declare.entity("ledger_journals", JournalRowId, {
    companyId: declare.id(Tenancy.CompanyId),
    number: declare.text(NumberSequence.DocumentNumber).named("document_number").nullable(),
    status: declare.text(Journal.Status),
    date: declare.text(CalendarDate.CalendarDate).named("accounting_date"),
    description: declare.text(journal.description),
    currency: declare.text(Currency.CurrencyCode),
    lines: declare.json(journal.lines),
    source: declare.json(EntityRef.EntityRef).nullable(),
    key: declare.text(Journal.Key).named("record_key").nullable(),
    reversesId: declare.id(Journal.JournalId).nullable(),
    postedAt: declare.timestamp().nullable(),
  });
  // What each posted journal comes to in each of its accounts, in whole minor units.
  const postings = declare.table(
    "ledger_postings",
    {
      tenantId: declare.id(Tenancy.TenantId),
      companyId: declare.id(Tenancy.CompanyId),
      journalId: declare.id(Journal.JournalId),
      accountId: declare.id(Account.AccountId),
      date: declare.text(CalendarDate.CalendarDate).named("accounting_date"),
      currency: declare.text(Currency.CurrencyCode),
      debit: declare.wholeNumber(),
      credit: declare.wholeNumber(),
    },
    (each) => [Constraint.primaryKey({ columns: [each.tenantId, each.journalId, each.accountId] })],
  );
  // What of a posted journal has dimensions: a row for each dimension of each `part`, which
  // is the lines of one account that have the same ones.
  const dimensionPostings = declare.table(
    "ledger_dimension_postings",
    {
      tenantId: declare.id(Tenancy.TenantId),
      companyId: declare.id(Tenancy.CompanyId),
      journalId: declare.id(Journal.JournalId),
      part: declare.integer(Schema.Int),
      dimension: declare.text(DimensionSet.Code),
      valueId: declare.id(DimensionSet.ValueId),
      accountId: declare.id(Account.AccountId),
      date: declare.text(CalendarDate.CalendarDate).named("accounting_date"),
      currency: declare.text(Currency.CurrencyCode),
      debit: declare.wholeNumber(),
      credit: declare.wholeNumber(),
    },
    (each) => [
      Constraint.primaryKey({
        columns: [each.tenantId, each.journalId, each.part, each.dimension],
      }),
    ],
  );
  const books = declare.entity("ledger_books", Tenancy.CompanyId, {
    companyId: declare.id(Tenancy.CompanyId),
    closedTo: declare.text(CalendarDate.CalendarDate).nullable(),
    lockedTo: declare.text(CalendarDate.CalendarDate).nullable(),
    latePostings: declare.text(Period.LatePostings),
    retainedEarningsId: declare.id(Account.AccountId).nullable(),
    closedYears: declare.json(Period.Books.fields.closedYears),
  });
  return {
    accounts,
    journals,
    postings,
    dimensionPostings,
    books,
    indexes: [
      ...declare.findIndexes(accounts, {}),
      declare.index(
        accounts,
        "code_key",
        [accounts.tenantId, accounts.companyId, lower(accounts.code)],
        { unique: true },
      ),
      ...declare.findIndexes(journals, { status: "text", date: "text" }),
      declare.index(
        journals,
        "document_number_key",
        [journals.tenantId, journals.companyId, journals.number],
        { unique: true },
      ),
      declare.index(
        journals,
        "record_key_key",
        [journals.tenantId, journals.companyId, journals.key],
        { unique: true },
      ),
      declare.index(journals, "reverses_id_key", [journals.tenantId, journals.reversesId], {
        unique: true,
      }),
      declare.index(postings, "account_idx", [
        postings.tenantId,
        postings.companyId,
        postings.accountId,
        postings.date,
      ]),
    ],
    dimensionIndexes: [
      declare.index(dimensionPostings, "value_idx", [
        dimensionPostings.tenantId,
        dimensionPostings.companyId,
        dimensionPostings.dimension,
        dimensionPostings.valueId,
        dimensionPostings.date,
      ]),
    ],
  };
});

const marked = Tables.make((declare) => ({
  accounts: declare.entity("ledger_accounts", AccountRowId, {
    ...accountColumns(declare),
    cashFlow: declare.text(Account.CashFlow).nullable(),
  }),
}));

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(original, marked, (before, now) => ({ ...before, ...now }));

/** What the first version declares. */
const first = Effect.map(original, ({ accounts, journals, postings, indexes }) => [
  accounts,
  journals,
  postings,
  ...indexes,
]);

/** What the second version declares, which never changes either. */
const second = Effect.zipWith(first, original, (before, { books }) => [...before, books]);

/** What the third version declares, which never changes either. */
const third = Effect.zipWith(
  second,
  original,
  (before, { dimensionPostings, dimensionIndexes }) => [
    ...before,
    dimensionPostings,
    ...dimensionIndexes,
  ],
);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "ledger",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_ledger", declared: first },
    { id: "0002_create_books", declared: second },
    {
      id: "0003_create_dimension_postings",
      declared: third,
    },
    {
      id: "0004_add_cash_flow",
      declared: Effect.map(
        tables,
        ({ accounts, journals, postings, books, dimensionPostings, indexes, dimensionIndexes }) => [
          accounts,
          journals,
          postings,
          ...indexes,
          books,
          dimensionPostings,
          ...dimensionIndexes,
        ],
      ),
    },
  ],
});
