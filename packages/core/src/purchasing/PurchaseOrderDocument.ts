/**
 * What a purchase order prints for its supplier.
 *
 * It says nothing of what is the company's own business: who approved it,
 * what it is charged to, the requisitions and sales it is for, or what was
 * received and billed.
 *
 * `./PurchaseOrderDocuments` reads the order and writes it. See
 * {@link PurchaseOrderDocument} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Printed from "../Document.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import * as Quantity from "../Quantity.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";

/** A line of a printed order. */
export const Line = Schema.Struct({
  /** Its place on the order, from 1. */
  position: Schema.Int,
  /** The supplier's code for it. */
  supplierSku: Schema.OptionFromNullOr(Schema.String),
  /** What it is. */
  description: Document.Text,
  /** A remark on it for the supplier. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** How much of it is ordered; what was cancelled is not in it. */
  quantity: Printed.Count,
  /** How much was cancelled, where any was. */
  cancelled: Schema.OptionFromNullOr(Printed.Count),
  /** What one of the quantity's unit costs, before the discount. */
  unitPrice: Printed.Amount,
  /** What the supplier takes off. */
  discount: Schema.OptionFromNullOr(Printed.Share),
  /** What the supplier charges to bring it. */
  freight: Schema.OptionFromNullOr(Printed.Amount),
  /** What it comes to, before tax. */
  total: Printed.Amount,
  /** When it is expected, where that is its own day. */
  expectedOn: Schema.OptionFromNullOr(Printed.Day),
});

/** A line of a printed order. */
export type Line = typeof Line.Type;

/**
 * The printed purchase order: its type, its data and its labels.
 *
 * @example
 * ```ts
 * import * as PurchaseOrderDocument from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocument";
 *
 * const { type, labels } = PurchaseOrderDocument.PurchaseOrderDocument;
 * console.log(type, labels.deliverTo); // purchase-order Deliver to
 * ```
 */
export const PurchaseOrderDocument = Printed.define("purchase-order", {
  fields: {
    /** Which version the supplier has: 1 as it was first sent, and one more for each amendment. */
    revision: Schema.Int,
    /** The day it is priced on. */
    orderedOn: Printed.Day,
    /** When it is expected, where its lines do not say. */
    expectedOn: Schema.OptionFromNullOr(Printed.Day),
    /** The supplier's own reference. */
    supplierReference: Schema.OptionFromNullOr(Document.Text),
    /** The code of the payment terms. */
    paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
    /** Where it goes. */
    deliverTo: Schema.OptionFromNullOr(Printed.Place),
    /** A remark on the whole of it for the supplier. */
    note: Schema.OptionFromNullOr(Document.Text),
    /** What is bought. */
    lines: Schema.Array(Line),
    /** What the lines come to, before tax. */
    totals: Schema.Struct({
      /** What the goods and the work cost. */
      subtotal: Printed.Amount,
      /** What bringing them costs. */
      freight: Printed.Amount,
      /** Both. */
      total: Printed.Amount,
    }),
  },
  labels: {
    title: "Purchase order",
    draft: "Draft",
    cancelled: "Cancelled",
    number: "Number",
    revision: "Revision",
    supplier: "Supplier",
    deliverTo: "Deliver to",
    orderedOn: "Date",
    expectedOn: "Expected",
    supplierReference: "Your reference",
    paymentTerms: "Payment terms",
    note: "Note",
    supplierSku: "Code",
    description: "Description",
    quantity: "Quantity",
    unitPrice: "Unit price",
    discount: "Discount",
    freight: "Freight",
    lineTotal: "Amount",
    subtotal: "Subtotal",
    total: "Total before tax",
  },
});

/** The data of a printed purchase order. */
export type PurchaseOrderDocument = typeof PurchaseOrderDocument.schema.Type;

/** An order is its supplier's only once it is sent, whatever was approved. */
const noticeOf = ({ status, sent }: PurchaseOrder.PurchaseOrder) => {
  if (status === "cancelled") return Option.some("cancelled" as const);
  return Option.isNone(sent) ? Option.some("draft" as const) : Option.none();
};

const lineOf =
  (write: Printed.Writer) =>
  (line: PurchaseOrder.OrderLine, index: number): Line => ({
    position: index + 1,
    supplierSku: line.supplierSku,
    description: line.description,
    note: line.note,
    quantity: write.count(line.quantity),
    cancelled: Option.map(Option.liftPredicate(line.cancelled, BigDecimal.isPositive), (amount) =>
      write.count(new Quantity.Quantity({ amount, unit: line.quantity.unit })),
    ),
    unitPrice: write.amount(line.unitPrice),
    discount: Option.map(line.discount, write.share),
    freight: Option.map(line.freight, write.amount),
    total: write.amount(line.total),
    expectedOn: Option.map(line.expectedOn, write.day),
  });

/** What an order prints, as it is: an amendment that waits for approval is not on it. */
export const of = (
  order: PurchaseOrder.PurchaseOrder,
  deliverTo: Option.Option<Printed.Place>,
  write: Printed.Writer,
): PurchaseOrderDocument => ({
  ...write.head(PurchaseOrderDocument, {
    source: {
      entityKind: PurchaseOrder.ENTITY,
      entityId: order.id,
      version: order.audit.version,
    },
    number: Option.some(order.number),
    notice: noticeOf(order),
    recipient: Option.some(order.supplier),
  }),
  revision: order.amendments.length + 1,
  orderedOn: write.day(order.orderedOn),
  expectedOn: Option.map(order.expectedOn, write.day),
  supplierReference: order.supplierReference,
  paymentTerms: order.paymentTerms,
  deliverTo,
  note: order.note,
  lines: Array.map(order.lines, lineOf(write)),
  totals: {
    subtotal: write.amount(order.totals.subtotal),
    freight: write.amount(order.totals.freight),
    total: write.amount(order.totals.total),
  },
});
