/**
 * What an invoice prints for its customer.
 *
 * An issued invoice prints what it was issued with. What has become of it
 * since, such as its credit notes, is not on it.
 *
 * `./InvoiceDocuments` reads the invoice and writes it. See
 * {@link InvoiceDocument} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Currency from "../Currency.js";
import * as Printed from "../Document.js";
import * as Money from "../Money.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import type * as Calculation from "../tax/Calculation.js";
import type * as Conversion from "../tax/Conversion.js";
import * as TaxCode from "../tax/TaxCode.js";
import * as Document from "./Document.js";
import * as Invoice from "./Invoice.js";

/** A line of a printed invoice or credit note. */
export const Line = Schema.Struct({
  /** Its place on the document, from 1. */
  position: Schema.Int,
  /** The business's code of it. */
  sku: Schema.OptionFromNullOr(Schema.String),
  /** What it is. */
  description: Document.Text,
  /** How much of it, where that is counted. */
  quantity: Schema.OptionFromNullOr(Printed.Count),
  /** The price of one of the quantity's unit. */
  unitPrice: Schema.OptionFromNullOr(Printed.Amount),
  /** Its tax, where that is known. */
  tax: Schema.OptionFromNullOr(
    Schema.Struct({
      /** The tax code. */
      code: TaxCode.Code,
      /** The rate. */
      percentage: Printed.Share,
      /** What it comes to. */
      amount: Printed.Amount,
    }),
  ),
  /** What it comes to: with the tax or without, as the document's prices are. */
  amount: Printed.Amount,
});

/** A line of a printed invoice or credit note. */
export type Line = typeof Line.Type;

/** The tax of one code. */
export const Tax = Schema.Struct({
  /** The tax code. */
  code: TaxCode.Code,
  /** How it is taxed. */
  kind: TaxCode.Kind,
  /** The rate. */
  percentage: Printed.Share,
  /** What its lines come to before tax. */
  net: Printed.Amount,
  /** The tax on them. */
  tax: Printed.Amount,
});

/** The tax of one code. */
export type Tax = typeof Tax.Type;

/** What a document comes to. */
export const Totals = Schema.Struct({
  /** Before tax, where the tax is known. */
  net: Schema.OptionFromNullOr(Printed.Amount),
  /** The tax, where it is known. */
  tax: Schema.OptionFromNullOr(Printed.Amount),
  /** All of it. */
  total: Printed.Amount,
});

/** What a document comes to. */
export type Totals = typeof Totals.Type;

/** What a document in a foreign currency comes to in the company's own. */
export const Base = Schema.Struct({
  /** What one of the document's currency is worth. */
  rate: Printed.Amount,
  /** The day that rate is of. */
  rateOn: Printed.Day,
  /** What it comes to before tax. */
  net: Printed.Amount,
  /** The tax on it. */
  tax: Printed.Amount,
  /** What it comes to with the tax. */
  total: Printed.Amount,
});

/** What a document in a foreign currency comes to in the company's own. */
export type Base = typeof Base.Type;

/** What a printed invoice and a printed credit note both have. */
export const sharedFields = {
  /** The day it is of. */
  date: Printed.Day,
  /** A remark on the whole of it for the customer. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** Whether the lines' prices and amounts include the tax. */
  isTaxInclusive: Schema.Boolean,
  /** What is on it. */
  lines: Schema.Array(Line),
  /** The tax of each code. */
  taxes: Schema.Array(Tax),
  /** What it comes to. */
  totals: Totals,
  /** What that is in the company's own currency, where it is in another. */
  base: Schema.OptionFromNullOr(Base),
};

/** What the parts that both have are called in English. */
export const sharedLabels = {
  draft: "Draft",
  voided: "Void",
  number: "Number",
  date: "Date",
  note: "Note",
  sku: "Code",
  description: "Description",
  quantity: "Quantity",
  unitPrice: "Unit price",
  lineTax: "Tax",
  lineAmount: "Amount",
  taxInclusive: "Amounts include tax",
  taxExclusive: "Amounts are before tax",
  taxCode: "Tax code",
  taxRate: "Rate",
  net: "Subtotal",
  tax: "Tax",
  rate: "Exchange rate",
} as const;

/**
 * The printed invoice: its type, its data and its labels.
 *
 * @example
 * ```ts
 * import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
 *
 * const { type, labels } = InvoiceDocument.InvoiceDocument;
 * console.log(type, labels.dueOn); // invoice Due
 * ```
 */
export const InvoiceDocument = Printed.define("invoice", {
  fields: {
    ...sharedFields,
    /** The customer's own reference. */
    customerReference: Schema.OptionFromNullOr(Document.Text),
    /** The code of the payment terms. */
    paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
    /** The day by which all of it is due. */
    dueOn: Printed.Day,
    /** What is due when: one payment unless the terms have several. */
    instalments: Schema.Array(Schema.Struct({ dueOn: Printed.Day, amount: Printed.Amount })),
    /** What paying all of it early takes off. */
    earlyPayment: Schema.OptionFromNullOr(
      Schema.Struct({
        /** The last day it counts. */
        until: Printed.Day,
        /** What comes off the total. */
        discount: Printed.Amount,
      }),
    ),
  },
  labels: {
    ...sharedLabels,
    title: "Invoice",
    customer: "Bill to",
    customerReference: "Your reference",
    paymentTerms: "Payment terms",
    dueOn: "Due",
    instalments: "Payments",
    earlyPayment: "Discount for paying by",
    total: "Total",
  },
});

/** The data of a printed invoice. */
export type InvoiceDocument = typeof InvoiceDocument.schema.Type;

/** What an invoice and a credit note both keep that is printed. */
export interface Billed extends Pick<
  Invoice.Invoice,
  "date" | "note" | "isTaxInclusive" | "lines" | "tax" | "total" | "base" | "currency"
> {}

/** The data of {@link sharedFields}. */
export type Shared = Schema.Struct.Type<typeof sharedFields>;

const lineOf = (
  { sku, description, quantity, unitPrice, amount }: Document.Line,
  index: number,
  taxed: Option.Option<Calculation.TaxedLine>,
  write: Printed.Writer,
): Line => ({
  position: index + 1,
  sku,
  description,
  quantity: Option.map(quantity, write.count),
  unitPrice: Option.map(unitPrice, write.amount),
  tax: Option.map(taxed, ({ code, percentage, tax }) => ({
    code,
    percentage: write.share(percentage),
    amount: write.amount(tax),
  })),
  amount: write.amount(amount),
});

const baseOf =
  (currency: Currency.CurrencyCode, write: Printed.Writer) =>
  ({ rate, net, tax, gross }: Conversion.Conversion): Option.Option<Base> =>
    rate.to === currency
      ? Option.none()
      : Option.some({
          rate: write.amount(Money.make(rate.rate.value, rate.to)),
          rateOn: write.day(rate.on),
          net: write.amount(net),
          tax: write.amount(tax),
          total: write.amount(gross),
        });

/** What an invoice and a credit note both print. */
export const sharedOf = (
  { date, note, isTaxInclusive, lines, tax, total, base, currency }: Billed,
  write: Printed.Writer,
): Shared => {
  const taxed = HashMap.fromIterable(
    Option.match(tax, {
      onNone: () => [],
      onSome: (each) => Array.map(each.lines, (line) => [line.id, line] as const),
    }),
  );
  return {
    date: write.day(date),
    note,
    isTaxInclusive,
    lines: Array.map(lines, (line, index) =>
      lineOf(line, index, HashMap.get(taxed, line.id), write),
    ),
    taxes: Option.match(tax, {
      onNone: () => [],
      onSome: ({ codes }) =>
        Array.map(codes, ({ code, kind, percentage, ...each }) => ({
          code,
          kind,
          percentage: write.share(percentage),
          net: write.amount(each.net),
          tax: write.amount(each.tax),
        })),
    }),
    totals: {
      net: Option.map(tax, ({ net }) => write.amount(net)),
      tax: Option.map(tax, (each) => write.amount(each.tax)),
      total: write.amount(total),
    },
    base: Option.flatMap(base, baseOf(currency, write)),
  };
};

/** What a reader of a document that is not in force must see first. */
export const noticeOf = (status: Invoice.Status): Option.Option<"draft" | "voided"> =>
  status === "issued" ? Option.none() : Option.some(status);

/** Who issued it, as they were; the company as it is for a draft. */
export const issuerOf = (
  issuer: Option.Option<Document.Issuer>,
): { readonly issuer?: Document.Issuer } =>
  Option.match(issuer, { onNone: () => ({}), onSome: (each) => ({ issuer: each }) });

/** What an invoice prints. */
export const of = (invoice: Invoice.Invoice, write: Printed.Writer): InvoiceDocument => ({
  ...write.head(InvoiceDocument, {
    source: {
      entityKind: Invoice.ENTITY,
      entityId: invoice.id,
      version: invoice.audit.version,
    },
    number: invoice.number,
    notice: noticeOf(invoice.status),
    recipient: Option.some(invoice.billTo),
    ...issuerOf(invoice.issuer),
  }),
  ...sharedOf(invoice, write),
  customerReference: invoice.customerReference,
  paymentTerms: invoice.paymentTerms,
  dueOn: write.day(invoice.dueOn),
  instalments: Array.map(invoice.schedule.instalments, ({ dueOn, amount }) => ({
    dueOn: write.day(dueOn),
    amount: write.amount(amount),
  })),
  earlyPayment: Option.map(invoice.schedule.earlyPayment, ({ until, discount }) => ({
    until: write.day(until),
    discount: write.amount(discount),
  })),
});
