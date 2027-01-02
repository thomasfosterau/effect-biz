/**
 * What a quotation prints for the customer it is offered to.
 *
 * It says nothing of what is the company's own business: how the prices came
 * about, who approved one, who sells it, or the opportunity it came of.
 *
 * `./SalesDocuments` reads the quotation and writes it. See
 * {@link QuotationDocument} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Printed from "../Document.js";
import * as Money from "../Money.js";
import type * as PartySnapshot from "../party/PartySnapshot.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import type * as Fields from "./internal/fields.js";
import * as SalesLine from "./Line.js";
import * as Quotation from "./Quotation.js";

/** A line of a printed quotation. */
export const Line = Schema.Struct({
  /** Its place on the document, from 1. */
  position: Schema.Int,
  /** The business's code of it. */
  sku: Schema.OptionFromNullOr(Schema.String),
  /** What it is. */
  description: SalesLine.Text,
  /** A remark on it for the customer. */
  note: Schema.OptionFromNullOr(SalesLine.Text),
  /** How much of it. */
  quantity: Printed.Count,
  /** What one of the quantity's unit costs, before the discount. */
  unitPrice: Printed.Amount,
  /** What comes off this line. */
  discount: Schema.OptionFromNullOr(Printed.Amount),
  /** What it comes to, before what comes off the whole document. */
  amount: Printed.Amount,
  /** When the customer wants it, where that is its own day. */
  requestedOn: Schema.OptionFromNullOr(Printed.Day),
});

/** A line of a printed quotation. */
export type Line = typeof Line.Type;

/** What a printed quotation and a printed order both have, but for the lines. */
export const sharedFields = {
  /** The day it is priced on. */
  date: Printed.Day,
  /** Who receives it. */
  shipTo: Printed.Place,
  /** The code of the payment terms. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  /** Whether the prices and amounts include the tax. */
  isTaxInclusive: Schema.Boolean,
  /** What the lines come to. */
  totals: Schema.Struct({
    /** The lines. */
    subtotal: Printed.Amount,
    /** What comes off the whole of it. */
    discount: Schema.OptionFromNullOr(Printed.Amount),
    /** The tax as estimated, where it is: the invoice has the tax itself. */
    tax: Schema.OptionFromNullOr(Printed.Amount),
    /** What the customer would pay, with the tax where it is estimated. */
    total: Printed.Amount,
  }),
};

/** What the parts that both have are called in English. */
export const sharedLabels = {
  draft: "Draft",
  number: "Number",
  revision: "Revision",
  date: "Date",
  customer: "Customer",
  shipTo: "Deliver to",
  requestedOn: "Requested",
  paymentTerms: "Payment terms",
  sku: "Code",
  description: "Description",
  quantity: "Quantity",
  unitPrice: "Unit price",
  lineDiscount: "Discount",
  lineAmount: "Amount",
  taxInclusive: "Amounts include tax",
  taxExclusive: "Amounts are before tax",
  subtotal: "Subtotal",
  discount: "Discount",
  tax: "Estimated tax",
  includedTax: "Estimated tax included",
  total: "Total",
} as const;

/**
 * The printed quotation: its type, its data and its labels.
 *
 * @example
 * ```ts
 * import * as QuotationDocument from "@thomasfosterau/effect-biz/sales/QuotationDocument";
 *
 * const { type, labels } = QuotationDocument.QuotationDocument;
 * console.log(type, labels.validUntil); // quotation Valid until
 * ```
 */
export const QuotationDocument = Printed.define("quotation", {
  fields: {
    ...sharedFields,
    /** Which revision it is, from 1. */
    revision: Schema.Int,
    /** The last day it can be accepted. */
    validUntil: Printed.Day,
    /** The terms it is offered on. */
    terms: Schema.OptionFromNullOr(SalesLine.Text),
    /** What is offered. */
    lines: Schema.Array(Line),
  },
  labels: {
    ...sharedLabels,
    title: "Quotation",
    declined: "Declined",
    expired: "Expired",
    validUntil: "Valid until",
    terms: "Terms",
  },
});

/** The data of a printed quotation. */
export type QuotationDocument = typeof QuotationDocument.schema.Type;

/** The data of {@link sharedFields}. */
export type Shared = Schema.Struct.Type<typeof sharedFields>;

const sum = (left: Money.Money, right: Money.Money) =>
  Money.make(BigDecimal.sum(left.amount, right.amount), left.currency);

const taken = (money: Money.Money) =>
  Option.liftPredicate(money, ({ amount }) => BigDecimal.isPositive(amount));

/** What a line of a quotation and one of an order both have that is printed. */
export interface Sold extends Pick<
  SalesLine.Line,
  | "sku"
  | "description"
  | "note"
  | "quantity"
  | "unitPrice"
  | "gross"
  | "orderDiscount"
  | "total"
  | "requestedOn"
> {}

/** What a line of a quotation or an order prints. */
export const lineOf = (line: Sold, index: number, write: Printed.Writer): Line => {
  // Its share of what comes off the whole document is in the totals instead.
  const amount = sum(line.total, line.orderDiscount);
  const discount = Money.make(
    BigDecimal.subtract(line.gross.amount, amount.amount),
    amount.currency,
  );

  return {
    position: index + 1,
    sku: line.sku,
    description: line.description,
    note: line.note,
    quantity: write.count(line.quantity),
    unitPrice: write.amount(line.unitPrice),
    discount: Option.map(taken(discount), write.amount),
    amount: write.amount(amount),
    requestedOn: Option.map(line.requestedOn, write.day),
  };
};

const placeOf = ({ displayName, addressLines }: PartySnapshot.PartySnapshot): Printed.Place => ({
  name: displayName,
  addressLines,
});

/** What a quotation and an order both print. */
export const sharedOf = (
  {
    pricedOn,
    shipTo,
    paymentTerms,
    isTaxInclusive,
    totals,
  }: Pick<Fields.Document, "pricedOn" | "shipTo" | "paymentTerms" | "isTaxInclusive" | "totals">,
  write: Printed.Writer,
): Shared => ({
  date: write.day(pricedOn),
  shipTo: placeOf(shipTo),
  paymentTerms,
  isTaxInclusive,
  totals: {
    subtotal: write.amount(totals.subtotal),
    discount: Option.map(taken(totals.discount), write.amount),
    tax: Option.map(totals.tax, write.amount),
    total: write.amount(totals.payable),
  },
});

/** What a reader of a quotation that is no offer must see first. */
const offerNotice = (status: Quotation.Status) =>
  status === "draft" || status === "declined" || status === "expired"
    ? Option.some(status)
    : Option.none();

/** What a quotation prints, as it is now and not as an earlier revision was. */
export const of = (quotation: Quotation.Quotation, write: Printed.Writer): QuotationDocument => ({
  ...write.head(QuotationDocument, {
    source: {
      entityKind: Quotation.ENTITY,
      entityId: quotation.id,
      version: quotation.audit.version,
    },
    number: Option.some(quotation.number),
    notice: offerNotice(quotation.status),
    recipient: Option.some(quotation.billTo),
  }),
  ...sharedOf(quotation, write),
  revision: quotation.revision,
  validUntil: write.day(quotation.validUntil),
  terms: quotation.terms,
  lines: Array.map(quotation.lines, (line, index) => lineOf(line, index, write)),
});
