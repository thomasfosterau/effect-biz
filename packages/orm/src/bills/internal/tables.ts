/** The tables of bills, declared once. */

import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNull, sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Bill.Bill;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const mark = () => declare.json(Document.Mark).nullable();
  const bills = declare.entity("bills", Bill.BillId, {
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
  });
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

/** The migrations that make them. */
export const module = Migrations.make({
  name: "bills",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_bills",
      declared: Effect.map(tables, ({ bills, indexes }) => [bills, ...indexes]),
    },
  ],
});
