/** The tables of receivables, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Receivable.Receivable;
const { fields: allocationFields } = Allocation.Allocation;
const { fields: paymentFields } = CustomerPayment.CustomerPayment;

/** The columns of a receivable in the first version, which never change. */
const receivableColumns = (declare: Tables.Declare) => ({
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

/** The first version, which never changes. */
const first = Tables.make((declare) => {
  const receivables = declare.entity(
    "receivables",
    Receivable.ReceivableId,
    receivableColumns(declare),
  );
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

/** The columns of a payment in the second version, which never change. */
const paymentColumns = (declare: Tables.Declare) => ({
  companyId: declare.id(Tenancy.CompanyId),
  customerId: declare.id(Party.PartyId),
  kind: declare.text(CustomerPayment.Kind),
  number: declare.text(NumberSequence.DocumentNumber).named("document_number"),
  date: declare.text(CalendarDate.CalendarDate).named("moved_on"),
  currency: declare.text(Currency.CurrencyCode),
  amount: declare.json(paymentFields.amount),
  base: declare.json(paymentFields.base).named("base_amount"),
  rate: declare.json(paymentFields.rate),
  method: declare.text(CustomerPayment.Method),
  reference: declare.text(Receivable.Text).nullable(),
  externalKey: declare.text(CustomerPayment.ExternalKey).nullable(),
  status: declare.text(CustomerPayment.Status),
  voided: declare.json(Receivable.TakenBack).nullable(),
});

/** The second version, which never changes. */
const second = Effect.zipWith(
  first,
  Tables.make((declare) => {
    const payments = declare.entity(
      "customer_payments",
      CustomerPayment.CustomerPaymentId,
      paymentColumns(declare),
    );
    return {
      payments,
      paymentIndexes: [
        ...declare.findIndexes(payments, { companyId: "id", customerId: "id", date: "text" }),
        declare.index(
          payments,
          "number_key",
          [payments.tenantId, payments.companyId, payments.number],
          { unique: true },
        ),
        // One payment of another system's is recorded once, however often it is heard of.
        declare.index(
          payments,
          "external_key",
          [payments.tenantId, payments.companyId, payments.externalKey],
          { unique: true, where: isNotNull(payments.externalKey) },
        ),
      ],
    };
  }),
  (before, added) => ({ ...before, ...added }),
);

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(
  second,
  Tables.make((declare) => {
    const accountCategory = () => declare.text(Receivable.Text).nullable();
    return {
      receivables: declare.entity("receivables", Receivable.ReceivableId, {
        ...receivableColumns(declare),
        accountCategory: accountCategory(),
      }),
      payments: declare.entity("customer_payments", CustomerPayment.CustomerPaymentId, {
        ...paymentColumns(declare),
        accountCategory: accountCategory(),
      }),
    };
  }),
  (before, now) => ({ ...before, ...now }),
);

/** What a version since the second declares. */
const declared = ({
  receivables,
  allocations,
  entries,
  payments,
  indexes,
  paymentIndexes,
}:
  | Effect.Success<typeof second>
  | Effect.Success<typeof tables>): ReadonlyArray<Tables.Declared> => [
  receivables,
  allocations,
  entries,
  payments,
  ...indexes,
  ...paymentIndexes,
];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "receivables",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_receivables",
      declared: Effect.map(first, ({ receivables, allocations, entries, indexes }) => [
        receivables,
        allocations,
        entries,
        ...indexes,
      ]),
    },
    {
      id: "0002_create_customer_payments",
      declared: Effect.map(second, declared),
    },
    {
      id: "0003_add_account_category",
      declared: Effect.map(tables, declared),
    },
  ],
});
