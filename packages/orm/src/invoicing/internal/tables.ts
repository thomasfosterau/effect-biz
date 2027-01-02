/** The tables of invoicing, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as Calculation from "@thomasfosterau/effect-biz/tax/Calculation";
import * as Conversion from "@thomasfosterau/effect-biz/tax/Conversion";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const { fields } = Invoice.Invoice;
const { fields: noteFields } = CreditNote.CreditNote;

/** The columns of an invoice in the first version, which never change. */
const firstColumns = (declare: Tables.Declare) => {
  const said = () => declare.text(Document.Text).nullable();
  return {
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
  };
};

/** The first version, which never changes. Its indexes are those of invoices still. */
const first = Tables.make((declare) => {
  const invoices = declare.entity("invoicing_invoices", Invoice.InvoiceId, firstColumns(declare));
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

/** The columns of an invoice in the second version, which never change. */
const secondColumns = (declare: Tables.Declare) => ({
  ...firstColumns(declare),
  credited: declare.json(Money.Money).nullable(),
});

/** The columns of a credit note in the second version, which never change. */
const noteColumns = (declare: Tables.Declare) => {
  const said = () => declare.text(Document.Text).nullable();
  return {
    companyId: declare.id(noteFields.companyId),
    number: declare.text(NumberSequence.DocumentNumber).named("document_number").nullable(),
    status: declare.text(Invoice.Status),
    invoiceId: declare.id(noteFields.invoiceId),
    invoiceNumber: declare.text(noteFields.invoiceNumber),
    customerId: declare.id(noteFields.customerId),
    billTo: declare.json(noteFields.billTo),
    issuer: declare.json(Document.Issuer).nullable(),
    reason: said(),
    note: said(),
    currency: declare.text(noteFields.currency),
    isTaxInclusive: declare.boolean(),
    date: declare.text(noteFields.date).named("document_date"),
    lines: declare.json(noteFields.lines),
    tax: declare.json(noteFields.tax),
    total: declare.json(noteFields.total),
    base: declare.json(noteFields.base).named("base_amounts"),
    issued: declare.json(Document.Mark).nullable(),
    voided: declare.json(Invoice.Voided).nullable(),
    extensions: declare.json(noteFields.extensions),
  };
};

/** The second version, which never changes: credit notes, and what they come to on an invoice. */
const second = Tables.make((declare) => {
  const invoices = declare.entity("invoicing_invoices", Invoice.InvoiceId, secondColumns(declare));
  const creditNotes = declare.entity(
    "invoicing_credit_notes",
    CreditNote.CreditNoteId,
    noteColumns(declare),
  );
  return {
    invoices,
    creditNotes,
    indexes: [
      ...declare.findIndexes(creditNotes, {
        invoiceId: "id",
        customerId: "id",
        status: "text",
        date: "text",
      }),
      declare.index(
        creditNotes,
        "number_key",
        [creditNotes.tenantId, creditNotes.companyId, creditNotes.number],
        { unique: true, where: isNotNull(creditNotes.number) },
      ),
      ...declare.extensionIndexes(creditNotes, creditNotes.extensions),
    ],
  };
});

/** The columns of both documents in the third version, which never change. */
const thirdColumns = (declare: Tables.Declare) => {
  const requestKey = () => declare.text(Document.RequestKey).nullable();
  return {
    invoices: { ...secondColumns(declare), requestKey: requestKey() },
    creditNotes: { ...noteColumns(declare), requestKey: requestKey() },
  };
};

/** The third version, which never changes: one document answers each request. */
const third = Tables.make((declare) => {
  const columns = thirdColumns(declare);
  const invoices = declare.entity("invoicing_invoices", Invoice.InvoiceId, columns.invoices);
  const creditNotes = declare.entity(
    "invoicing_credit_notes",
    CreditNote.CreditNoteId,
    columns.creditNotes,
  );
  return {
    invoices,
    creditNotes,
    indexes: [
      declare.index(invoices, "request_key", [invoices.tenantId, invoices.requestKey], {
        unique: true,
        where: isNotNull(invoices.requestKey),
      }),
      declare.index(creditNotes, "request_key", [creditNotes.tenantId, creditNotes.requestKey], {
        unique: true,
        where: isNotNull(creditNotes.requestKey),
      }),
    ],
  };
});

/** The columns of both documents in the fourth version, which never change. */
const fourthColumns = (declare: Tables.Declare) => {
  const { invoices, creditNotes } = thirdColumns(declare);
  return {
    invoices: { ...invoices, paidOn: declare.text(CalendarDate.CalendarDate).nullable() },
    creditNotes,
  };
};

/** The fourth version, which never changes: an invoice is paid on a day. */
const fourth = Tables.make((declare) => {
  const columns = fourthColumns(declare);
  return {
    invoices: declare.entity("invoicing_invoices", Invoice.InvoiceId, columns.invoices),
    creditNotes: declare.entity(
      "invoicing_credit_notes",
      CreditNote.CreditNoteId,
      columns.creditNotes,
    ),
  };
});

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const columns = fourthColumns(declare);
  const accountCategory = () => declare.text(Document.Text).nullable();
  return {
    invoices: declare.entity("invoicing_invoices", Invoice.InvoiceId, {
      ...columns.invoices,
      accountCategory: accountCategory(),
    }),
    creditNotes: declare.entity("invoicing_credit_notes", CreditNote.CreditNoteId, {
      ...columns.creditNotes,
      accountCategory: accountCategory(),
    }),
  };
});

/** The indexes as they have been since the third version. */
const everyIndex = Effect.map(Effect.all([first, second, third], { concurrency: 1 }), (versions) =>
  Array.flatMap(versions, (each) => each.indexes),
);

/** What a version since the third declares. */
const declaredBy = <E, R>(
  now: Effect.Effect<
    { readonly invoices: Tables.Declared; readonly creditNotes: Tables.Declared },
    E,
    R
  >,
) =>
  Effect.zipWith(
    now,
    everyIndex,
    ({ invoices, creditNotes }, all): ReadonlyArray<Tables.Declared> => [
      invoices,
      creditNotes,
      ...all,
    ],
  );

/** The migrations that make them. */
export const module = Migrations.make({
  name: "invoicing",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_invoicing",
      declared: Effect.map(first, ({ invoices, indexes }) => [invoices, ...indexes]),
    },
    {
      id: "0002_create_credit_notes",
      declared: Effect.zipWith(
        first,
        second,
        (before, { invoices, creditNotes, indexes: added }) => [
          invoices,
          creditNotes,
          ...before.indexes,
          ...added,
        ],
      ),
    },
    {
      id: "0003_add_request_keys",
      declared: declaredBy(third),
    },
    {
      id: "0004_add_paid_invoices",
      declared: declaredBy(fourth),
    },
    {
      id: "0005_add_account_category",
      declared: declaredBy(tables),
    },
  ],
});
