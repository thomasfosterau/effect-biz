/** The tables of bills, declared once. */

import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as Matching from "@thomasfosterau/effect-biz/bills/Matching";
import * as Settings from "@thomasfosterau/effect-biz/bills/Settings";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNull, sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";
import { BilledOrder } from "./billedOrder.js";
import { OrderClearing } from "./clearing.js";

const { fields } = Bill.Bill;

/** The columns of bills in the first version, which never change. */
const billColumns = (declare: Tables.Declare) => {
  const mark = () => declare.json(Document.Mark).nullable();
  return {
    companyId: declare.id(Tenancy.CompanyId),
    kind: declare.text(Bill.Kind),
    number: declare.text(NumberSequence.DocumentNumber).named("document_number"),
    supplierId: declare.id(Party.PartyId),
    supplier: declare.json(fields.supplier),
    supplierNumber: declare.text(Bill.SupplierNumber),
    currency: declare.text(Currency.CurrencyCode),
    isTaxInclusive: declare.boolean(),
    date: declare.text(CalendarDate.CalendarDate).named("bill_date"),
    paymentTerms: declare.text(PaymentTerm.Code).nullable(),
    dueOn: declare.text(CalendarDate.CalendarDate),
    schedule: declare.json(fields.schedule),
    lines: declare.json(fields.lines),
    tax: declare.json(fields.tax),
    total: declare.json(fields.total),
    base: declare.json(fields.base).named("base_amounts"),
    note: declare.text(Document.Text).nullable(),
    status: declare.text(Bill.Status),
    submission: declare.json(Document.Submission).nullable(),
    approved: mark(),
    rejected: mark(),
    voided: mark(),
    extensions: declare.json(Extension.Extensions),
  };
};

/** The columns of bills since the second version, which never change either. */
const matchedColumns = (declare: Tables.Declare) => ({
  ...billColumns(declare),
  mismatches: declare.json(Schema.Array(Matching.Mismatch)).nullable(),
});

/** What the first version declares, which never changes. */
const first = Tables.make((declare) => {
  const bills = declare.entity("bills", Bill.BillId, billColumns(declare));
  return {
    bills,
    indexes: [
      ...declare.findIndexes(bills, {
        supplierId: "id",
        status: "text",
        date: "text",
        dueOn: "text",
      }),
      declare.index(bills, "number_key", [bills.tenantId, bills.companyId, bills.number], {
        unique: true,
      }),
      // Two people entering one bill at once enter it once.
      declare.index(
        bills,
        "supplier_number_key",
        [
          bills.tenantId,
          bills.companyId,
          bills.supplierId,
          bills.kind,
          sql`lower(replace(${bills.supplierNumber}, ' ', ''))`.as(Schema.String),
        ],
        { unique: true, where: isNull(bills.voided) },
      ),
      ...declare.extensionIndexes(bills, bills.extensions),
    ],
  };
});

const second = Tables.make((declare) => {
  const settings = declare.entity("bill_settings", Settings.SettingsId, {
    companyId: declare.id(Tenancy.CompanyId),
    tolerances: declare.json(Matching.Tolerances),
  });
  return {
    bills: declare.entity("bills", Bill.BillId, matchedColumns(declare)),
    settings,
    billedOrders: declare.entity("billed_orders", PurchaseOrder.PurchaseOrderId, {
      lines: declare.json(BilledOrder.fields.lines),
    }),
    added: [
      declare.index(settings, "company_key", [settings.tenantId, settings.companyId], {
        unique: true,
      }),
    ],
  };
});

/** What the second version has. */
const matching = Effect.zipWith(first, second, ({ indexes }, { added, ...now }) => ({
  ...now,
  indexes: [...indexes, ...added],
}));

const third = Tables.make((declare) => ({
  clearings: declare.entity("order_clearings", PurchaseOrder.PurchaseOrderId, {
    lines: declare.json(OrderClearing.fields.lines),
  }),
}));

/** What the third version has. */
const clearing = Effect.zipWith(matching, third, (before, added) => ({ ...before, ...added }));

/** The columns of bills since the fourth version, which never change either. */
const disputedColumns = (declare: Tables.Declare) => ({
  ...matchedColumns(declare),
  disputed: declare.json(Document.Mark).nullable(),
});

const fourth = Tables.make((declare) => ({
  bills: declare.entity("bills", Bill.BillId, disputedColumns(declare)),
}));

/** What the fourth version has. */
const disputing = Effect.zipWith(clearing, fourth, (before, now) => ({ ...before, ...now }));

/** The columns of bills since the fifth version, which never change either. */
const categorisedColumns = (declare: Tables.Declare) => ({
  ...disputedColumns(declare),
  accountCategory: declare.text(Document.Text).nullable(),
});

const fifth = Tables.make((declare) => ({
  bills: declare.entity("bills", Bill.BillId, categorisedColumns(declare)),
}));

/** What the fifth version has. */
const categorising = Effect.zipWith(disputing, fifth, (before, now) => ({ ...before, ...now }));

const sixth = Tables.make((declare) => {
  const bills = declare.entity("bills", Bill.BillId, {
    ...categorisedColumns(declare),
    returnId: declare.id(Document.PurchaseReturnId).nullable(),
  });
  const { tenantId, returnId, id } = bills;
  return { bills, added: [declare.index(bills, "return_id_idx", [tenantId, returnId, id])] };
});

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(
  categorising,
  sixth,
  ({ indexes, ...before }, { added, ...now }) => ({
    ...before,
    ...now,
    indexes: [...indexes, ...added],
  }),
);

/** All that a version since the third declares. */
const everything = ({
  bills,
  settings,
  billedOrders,
  clearings,
  indexes,
}: {
  readonly bills: Tables.Declared;
  readonly settings: Tables.Declared;
  readonly billedOrders: Tables.Declared;
  readonly clearings: Tables.Declared;
  readonly indexes: ReadonlyArray<Tables.Declared>;
}): ReadonlyArray<Tables.Declared> => [bills, settings, billedOrders, clearings, ...indexes];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "bills",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_bills",
      declared: Effect.map(first, ({ bills, indexes }) => [bills, ...indexes]),
    },
    {
      id: "0002_add_matching",
      declared: Effect.map(matching, ({ bills, settings, billedOrders, indexes }) => [
        bills,
        settings,
        billedOrders,
        ...indexes,
      ]),
    },
    {
      id: "0003_add_clearings",
      declared: Effect.map(clearing, everything),
    },
    {
      id: "0004_add_disputes",
      declared: Effect.map(disputing, everything),
    },
    {
      id: "0005_add_account_category",
      declared: Effect.map(categorising, everything),
    },
    {
      id: "0006_add_returns",
      declared: Effect.map(tables, everything),
    },
  ],
});
