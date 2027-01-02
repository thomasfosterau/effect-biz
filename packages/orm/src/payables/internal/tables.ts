/** The tables of payables, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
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
  return {
    payables,
    entries,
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

/** The migrations that make them. */
export const module = Migrations.make({
  name: "payables",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_payables",
      declared: Effect.map(tables, ({ payables, entries, indexes }) => [
        payables,
        entries,
        ...indexes,
      ]),
    },
  ],
});
