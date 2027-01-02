/** The tables of receivables, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Receivable.Receivable;
const { fields: allocationFields } = Allocation.Allocation;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const receivables = declare.entity("receivables", Receivable.ReceivableId, {
    companyId: declare.id(Tenancy.CompanyId),
    customerId: declare.id(Party.PartyId),
    kind: declare.text(Receivable.Kind),
    entityKind: declare.text(fields.entityKind),
    entityId: declare.text(fields.entityId),
    instalment: declare.integer(fields.instalment),
    number: declare.text(Receivable.Text).named("document_number"),
    currency: declare.text(Currency.CurrencyCode),
    amount: declare.json(fields.amount),
    base: declare.json(fields.base).named("base_amount"),
    outstanding: declare.json(fields.outstanding),
    outstandingBase: declare.json(fields.outstandingBase).named("outstanding_base_amount"),
    date: declare.text(CalendarDate.CalendarDate).named("owed_from"),
    dueOn: declare.text(CalendarDate.CalendarDate),
    status: declare.text(Receivable.Status),
    cancelled: declare.json(Receivable.TakenBack).nullable(),
  });
  const allocations = declare.entity("receivable_allocations", Allocation.AllocationId, {
    companyId: declare.id(Tenancy.CompanyId),
    owedId: declare.id(Receivable.ReceivableId),
    creditId: declare.id(Receivable.ReceivableId),
    amount: declare.json(allocationFields.amount),
    base: declare.json(allocationFields.base).named("base_amount"),
    creditBase: declare.json(allocationFields.creditBase).named("credit_base_amount"),
    on: declare.text(CalendarDate.CalendarDate).named("counts_from"),
    status: declare.text(Allocation.Status),
    undone: declare.json(Receivable.TakenBack).nullable(),
  });
  // What each receivable has changed of what is owed, which an ageing adds up.
  const entries = declare.table("receivable_entries", {
    tenantId: declare.id(Tenancy.TenantId),
    receivableId: declare.id(Receivable.ReceivableId),
    key: declare.text(Schema.NonEmptyString).named("entry_key"),
    on: declare.text(CalendarDate.CalendarDate).named("counts_from"),
    amount: declare.wholeNumber(),
    base: declare.wholeNumber().named("base_amount"),
  });
  return {
    receivables,
    allocations,
    entries,
    indexes: [
      ...declare.findIndexes(receivables, {
        companyId: "id",
        customerId: "id",
        status: "text",
        dueOn: "text",
      }),
      // One document is owed once, however often it is recorded.
      declare.index(
        receivables,
        "document_key",
        [
          receivables.tenantId,
          receivables.entityKind,
          receivables.entityId,
          receivables.instalment,
        ],
        { unique: true },
      ),
      ...declare.findIndexes(allocations, { owedId: "id", creditId: "id" }),
      declare.index(entries, "entry_key", [entries.tenantId, entries.receivableId, entries.key], {
        unique: true,
      }),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "receivables",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_receivables",
      declared: Effect.map(tables, ({ receivables, allocations, entries, indexes }) => [
        receivables,
        allocations,
        entries,
        ...indexes,
      ]),
    },
  ],
});
