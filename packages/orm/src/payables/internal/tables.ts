/** The tables of payables, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Payable.Payable;

/** The columns of payables in the first version, which never change. */
const payableColumns = (declare: Tables.Declare) => ({
  companyId: declare.id(Tenancy.CompanyId),
  payeeId: declare.id(Party.PartyId),
  kind: declare.text(Payable.Kind),
  entityKind: declare.text(fields.entityKind),
  entityId: declare.text(fields.entityId),
  instalment: declare.integer(fields.instalment),
  number: declare.text(Payable.Text).named("document_number"),
  reference: declare.text(Payable.Text),
  currency: declare.text(Currency.CurrencyCode),
  amount: declare.json(fields.amount),
  base: declare.json(fields.base).named("base_amount"),
  outstanding: declare.json(fields.outstanding),
  date: declare.text(CalendarDate.CalendarDate).named("owed_from"),
  dueOn: declare.text(CalendarDate.CalendarDate),
  status: declare.text(Payable.Status),
  hold: declare.json(Payable.Hold).nullable(),
  cancelled: declare.json(Payable.Cancellation).nullable(),
});

/** Those of the third version, which never change either. */
const payableColumnsInBatches = (declare: Tables.Declare) => ({
  ...payableColumns(declare),
  paying: declare.json(Payable.Paying).nullable(),
  settlements: declare.json(Schema.NonEmptyArray(Payable.Settlement)).nullable(),
});

/** What the first two versions declare, which never changes. */
const first = Tables.make((declare) => {
  const payables = declare.entity("payables", Payable.PayableId, payableColumns(declare));
  // What each payable has changed of what is owed, which an ageing adds up.
  const entries = declare.table("payable_entries", {
    tenantId: declare.id(Tenancy.TenantId),
    payableId: declare.id(Payable.PayableId),
    key: declare.text(Schema.NonEmptyString).named("entry_key"),
    on: declare.text(CalendarDate.CalendarDate).named("counts_from"),
    amount: declare.wholeNumber(),
  });
  const accounts = declare.entity("payee_accounts", PayeeAccount.PayeeAccountId, {
    companyId: declare.id(Tenancy.CompanyId),
    payeeId: declare.id(Party.PartyId),
    currency: declare.text(Currency.CurrencyCode),
    scheme: declare.text(Schema.NonEmptyString),
    ending: declare.text(Schema.String).named("number_ending"),
    status: declare.text(PayeeAccount.Status),
    verified: declare.json(PayeeAccount.Mark).nullable(),
    retired: declare.json(PayeeAccount.Mark).nullable(),
  });
  // The name and the numbers of each: apart, so that only what pays or shows them reads them.
  const details = declare.table("payee_account_details", {
    tenantId: declare.id(Tenancy.TenantId),
    payeeAccountId: declare.id(PayeeAccount.PayeeAccountId),
    details: declare.json(Schema.RedactedFromValue(PayeeAccount.Details)),
  });
  return {
    payables,
    entries,
    accounts,
    details,
    accountIndexes: [
      ...declare.findIndexes(accounts, { companyId: "id", payeeId: "id", status: "text" }),
      declare.index(details, "account_key", [details.tenantId, details.payeeAccountId], {
        unique: true,
      }),
    ],
    indexes: [
      ...declare.findIndexes(payables, {
        companyId: "id",
        payeeId: "id",
        status: "text",
        dueOn: "text",
      }),
      // One document is owed once, however often it is recorded.
      declare.index(
        payables,
        "document_key",
        [payables.tenantId, payables.entityKind, payables.entityId, payables.instalment],
        { unique: true },
      ),
      declare.index(entries, "entry_key", [entries.tenantId, entries.payableId, entries.key], {
        unique: true,
      }),
    ],
  };
});

/** What the third version adds, which never changes. */
const added = Tables.make((declare) => {
  const mark = () => declare.json(PayeeAccount.Mark).nullable();
  const batches = declare.entity("payment_batches", Payable.PaymentBatchId, {
    companyId: declare.id(Tenancy.CompanyId),
    number: declare.text(Payable.Text).named("document_number"),
    currency: declare.text(Currency.CurrencyCode),
    payOn: declare.text(CalendarDate.CalendarDate),
    payments: declare.json(PaymentBatch.PaymentBatch.fields.payments),
    total: declare.json(PaymentBatch.PaymentBatch.fields.total),
    rate: declare.json(ExchangeRate.ExchangeRate).nullable(),
    status: declare.text(PaymentBatch.Status),
    submission: declare.json(PaymentBatch.Submission).nullable(),
    approved: mark(),
    rejected: mark(),
    exported: mark(),
    completed: mark(),
    cancelled: mark(),
  });
  return {
    payables: declare.entity("payables", Payable.PayableId, payableColumnsInBatches(declare)),
    batches,
    batchIndexes: [
      ...declare.findIndexes(batches, { companyId: "id", status: "text", payOn: "text" }),
      declare.index(batches, "number_key", [batches.tenantId, batches.companyId, batches.number], {
        unique: true,
      }),
    ],
  };
});

/** What the first three versions declare. */
const batched = Effect.zipWith(first, added, (before, now) => ({ ...before, ...now }));

/** The columns of payables in the fourth version, which never change either. */
const payableColumnsWithDisputes = (declare: Tables.Declare) => ({
  ...payableColumnsInBatches(declare),
  disputed: declare.json(Payable.Dispute).nullable(),
});

/** What the fourth version declares, which never changes. */
const disputable = Effect.zipWith(
  batched,
  Tables.make((declare) =>
    declare.entity("payables", Payable.PayableId, payableColumnsWithDisputes(declare)),
  ),
  (before, payables) => ({ ...before, payables }),
);

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(
  batched,
  Tables.make((declare) =>
    declare.entity("payables", Payable.PayableId, {
      ...payableColumnsWithDisputes(declare),
      accountCategory: declare.text(Payable.Text).nullable(),
    }),
  ),
  (before, payables) => ({ ...before, payables }),
);

/** What the first version declares. */
const owed = ({
  payables,
  entries,
  indexes,
}: Pick<Effect.Success<typeof tables>, "entries" | "indexes"> & {
  readonly payables: Tables.Declared;
}) => [payables, entries, ...indexes];

/** What the second version adds. */
const accounted = ({
  accounts,
  details,
  accountIndexes,
}: Pick<Effect.Success<typeof first>, "accounts" | "details" | "accountIndexes">) => [
  accounts,
  details,
  ...accountIndexes,
];

/** What the third version adds. */
const paid = (
  declared: Omit<Effect.Success<typeof tables>, "payables"> & {
    readonly payables: Tables.Declared;
  },
) => [...owed(declared), ...accounted(declared), declared.batches, ...declared.batchIndexes];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "payables",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_payables", declared: Effect.map(first, owed) },
    {
      id: "0002_create_payee_accounts",
      declared: Effect.map(first, (declared) => [...owed(declared), ...accounted(declared)]),
    },
    { id: "0003_create_payment_batches", declared: Effect.map(batched, paid) },
    { id: "0004_add_payable_disputes", declared: Effect.map(disputable, paid) },
    { id: "0005_add_account_category", declared: Effect.map(tables, paid) },
  ],
});
