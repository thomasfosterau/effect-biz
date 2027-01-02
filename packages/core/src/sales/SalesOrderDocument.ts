/**
 * What a sales order prints for its customer: the confirmation of what they
 * ordered.
 *
 * It says nothing of what is the company's own business: its holds, how its
 * prices came about, who sells it, or what was fulfilled, invoiced and paid.
 *
 * `./SalesDocuments` reads the order and writes it. See
 * {@link SalesOrderDocument} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Printed from "../Document.js";
import * as Quantity from "../Quantity.js";
import * as SalesLine from "./Line.js";
import * as QuotationDocument from "./QuotationDocument.js";
import * as SalesOrder from "./SalesOrder.js";

/** A line of a printed order. */
export const Line = Schema.Struct({
  // What was cancelled is not in the quantity.
  ...QuotationDocument.Line.fields,
  /** How much was cancelled, where any was. */
  cancelled: Schema.OptionFromNullOr(Printed.Count),
});

/** A line of a printed order. */
export type Line = typeof Line.Type;

/**
 * The printed sales order: its type, its data and its labels.
 *
 * @example
 * ```ts
 * import * as SalesOrderDocument from "@thomasfosterau/effect-biz/sales/SalesOrderDocument";
 *
 * const { type, labels } = SalesOrderDocument.SalesOrderDocument;
 * console.log(type, labels.title); // sales-order Order confirmation
 * ```
 */
export const SalesOrderDocument = Printed.define("sales-order", {
  fields: {
    ...QuotationDocument.sharedFields,
    /** Which version the customer has: 1 as it was confirmed, and one more for each amendment. */
    revision: Schema.Int,
    /** The customer's own reference. */
    customerReference: Schema.OptionFromNullOr(SalesLine.Text),
    /** When the customer wants it, where its lines do not say. */
    requestedOn: Schema.OptionFromNullOr(Printed.Day),
    /** What is sold. */
    lines: Schema.Array(Line),
  },
  labels: {
    ...QuotationDocument.sharedLabels,
    title: "Order confirmation",
    cancelled: "Cancelled",
    customerReference: "Your reference",
  },
});

/** The data of a printed sales order. */
export type SalesOrderDocument = typeof SalesOrderDocument.schema.Type;

/** A hold is between the company's own staff, so a held order does not say so. */
const orderNotice = (status: SalesOrder.Status) =>
  status === "draft" || status === "cancelled" ? Option.some(status) : Option.none();

/** What an order prints, as it is now. */
export const of = (order: SalesOrder.SalesOrder, write: Printed.Writer): SalesOrderDocument => ({
  ...write.head(SalesOrderDocument, {
    source: {
      entityKind: SalesOrder.ENTITY,
      entityId: order.id,
      version: order.audit.version,
    },
    number: Option.some(order.number),
    notice: orderNotice(order.status),
    recipient: Option.some(order.billTo),
  }),
  ...QuotationDocument.sharedOf(order, write),
  revision: order.amendments.length + 1,
  customerReference: order.customerReference,
  requestedOn: Option.map(order.requestedOn, write.day),
  lines: Array.map(order.lines, (line, index) => ({
    ...QuotationDocument.lineOf(line, index, write),
    cancelled: Option.map(Option.liftPredicate(line.cancelled, BigDecimal.isPositive), (amount) =>
      write.count(new Quantity.Quantity({ amount, unit: line.quantity.unit })),
    ),
  })),
});
