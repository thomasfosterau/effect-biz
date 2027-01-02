/** The tables of payables, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Payable.Payable;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const payables = declare.entity("payables", Payable.PayableId, {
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

/** What was declared first. */
const owed = ({ payables, entries, indexes }: Effect.Success<typeof tables>) => [
  payables,
  entries,
  ...indexes,
];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "payables",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_payables", declared: Effect.map(tables, owed) },
    {
      id: "0002_create_payee_accounts",
      declared: Effect.map(tables, (declared) => [
        ...owed(declared),
        declared.accounts,
        declared.details,
        ...declared.accountIndexes,
      ]),
    },
  ],
});
