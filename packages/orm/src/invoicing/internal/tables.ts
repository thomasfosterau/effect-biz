/** The tables of invoicing, declared once. */

import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as Calculation from "@thomasfosterau/effect-biz/tax/Calculation";
import * as Conversion from "@thomasfosterau/effect-biz/tax/Conversion";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Invoice.Invoice;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const said = () => declare.text(Document.Text).nullable();
  const invoices = declare.entity("invoicing_invoices", Invoice.InvoiceId, {
    companyId: declare.id(fields.companyId),
    number: declare.text(NumberSequence.DocumentNumber).named("document_number").nullable(),
    status: declare.text(Invoice.Status),
    customerId: declare.id(fields.customerId),
    billTo: declare.json(fields.billTo),
    issuer: declare.json(Document.Issuer).nullable(),
    customerReference: said(),
    note: said(),
    currency: declare.text(fields.currency),
    isTaxInclusive: declare.boolean(),
    date: declare.text(fields.date).named("document_date"),
    paymentTerms: declare.text(PaymentTerm.Code).nullable(),
    dueOn: declare.text(fields.dueOn),
    schedule: declare.json(fields.schedule),
    lines: declare.json(fields.lines),
    tax: declare.json(Calculation.Calculation).nullable(),
    total: declare.json(fields.total),
    base: declare.json(Conversion.Conversion).named("base_amounts").nullable(),
    issued: declare.json(Document.Mark).nullable(),
    voided: declare.json(Invoice.Voided).nullable(),
    extensions: declare.json(fields.extensions),
  });
  return {
    invoices,
    indexes: [
      ...declare.findIndexes(invoices, {
        customerId: "id",
        status: "text",
        date: "text",
        dueOn: "text",
      }),
      // Drafts have no number, and many of them may be of one company.
      declare.index(
        invoices,
        "number_key",
        [invoices.tenantId, invoices.companyId, invoices.number],
        { unique: true, where: isNotNull(invoices.number) },
      ),
      ...declare.extensionIndexes(invoices, invoices.extensions),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "invoicing",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_invoicing",
      declared: Effect.map(tables, ({ invoices, indexes }) => [invoices, ...indexes]),
    },
  ],
});
