/**
 * The default templates, one for each type of printed document.
 *
 * See {@link all} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as PackingSlipDocument from "../inventory/PackingSlipDocument.js";
import * as CreditNoteDocument from "../invoicing/CreditNoteDocument.js";
import * as InvoiceDocument from "../invoicing/InvoiceDocument.js";
import * as PurchaseOrderDocument from "../purchasing/PurchaseOrderDocument.js";
import * as QuotationDocument from "../sales/QuotationDocument.js";
import * as SalesOrderDocument from "../sales/SalesOrderDocument.js";
import { html } from "./Html.js";
import type * as Html from "./Html.js";
import * as Page from "./Page.js";
import * as Template from "./Template.js";

const textOf = ({ text }: { readonly text: string }) => text;

const textIf = Option.map(textOf);

/** Several in one text; `None` when there are none. */
const joined = (all: ReadonlyArray<string>) =>
  Option.liftPredicate(Array.join(all, ", "), String.isNonEmpty);

const parties = (...all: ReadonlyArray<Option.Option<Html.Html>>) =>
  html`<div class="parties">${all}</div>`;

/** A labelled line beneath what a row is of. */
const labelled = (label: string, text: Option.Option<string>) =>
  Option.map(text, (each) => Page.beneath(`${label}: ${each}`));

/** A revision, but for the first. */
const revisionOf = (revision: number) =>
  Option.map(
    Option.liftPredicate(revision, (each) => each > 1),
    (each) => `${each}`,
  );

/** What is ordered of a supplier. */
export const purchaseOrder: Template.Template = Template.make(
  PurchaseOrderDocument.PurchaseOrderDocument,
  (order) => {
    const { labels, lines, totals } = order;
    const hasFreight = Array.some(lines, ({ freight }) => Option.isSome(freight));
    return Page.page(order, [
      parties(
        Page.party(labels.supplier, order.recipient),
        Page.party(labels.deliverTo, order.deliverTo),
      ),
      Page.facts([
        [labels.orderedOn, Option.some(order.orderedOn.text)],
        [labels.revision, revisionOf(order.revision)],
        [labels.expectedOn, textIf(order.expectedOn)],
        [labels.supplierReference, order.supplierReference],
        [labels.paymentTerms, order.paymentTerms],
      ]),
      Page.table(
        labels.title,
        [
          ...Page.columnIfAny(
            lines,
            labels.supplierSku,
            ({ supplierSku }) => supplierSku,
            (sku) => sku,
          ),
          {
            label: labels.description,
            kind: "name",
            cell: (line) => [
              line.description,
              Option.map(line.note, Page.beneath),
              labelled(labels.expectedOn, textIf(line.expectedOn)),
              labelled(labels.cancelled, textIf(line.cancelled)),
            ],
          },
          { label: labels.quantity, kind: "amount", cell: ({ quantity }) => quantity.text },
          { label: labels.unitPrice, kind: "amount", cell: ({ unitPrice }) => unitPrice.text },
          ...Page.columnIfAny(lines, labels.discount, ({ discount }) => discount, textOf, "amount"),
          ...Page.columnIfAny(lines, labels.freight, ({ freight }) => freight, textOf, "amount"),
          { label: labels.lineTotal, kind: "amount", cell: ({ total }) => total.text },
        ],
        lines,
      ),
      Page.sums([
        [labels.subtotal, hasFreight ? Option.some(totals.subtotal.text) : Option.none()],
        [labels.freight, hasFreight ? Option.some(totals.freight.text) : Option.none()],
        [labels.total, Option.some(totals.total.text)],
      ]),
      Page.remark(labels.note, order.note),
    ]);
  },
);

/** What is in a shipment. */
export const packingSlip: Template.Template = Template.make(
  PackingSlipDocument.PackingSlipDocument,
  (slip) => {
    const { labels, lines, orders, packages } = slip;
    const nameOf = (position: number) =>
      Option.match(Array.get(lines, position - 1), {
        onNone: () => `${position}`,
        onSome: ({ name }) => name,
      });
    return Page.page(slip, [
      parties(
        Page.party(labels.shipTo, slip.recipient),
        Page.party(labels.shipFrom, Option.some(slip.shipFrom)),
      ),
      Page.facts([
        [labels.shippedOn, textIf(slip.shippedOn)],
        [labels.plannedOn, textIf(slip.plannedOn)],
        [labels.order, joined(Array.map(orders, ({ number }) => number))],
        [
          labels.customerReference,
          joined(Array.getSomes(Array.map(orders, (order) => order.customerReference))),
        ],
        [labels.carrier, Option.map(slip.carriage, ({ carrier }) => carrier)],
        [labels.service, Option.flatMap(slip.carriage, ({ service }) => service)],
        [
          labels.trackingNumber,
          Option.flatMap(slip.carriage, ({ trackingNumber }) => trackingNumber),
        ],
      ]),
      Page.table(
        labels.title,
        [
          // With one order its number is above, and every line is of it.
          ...(orders.length > 1
            ? Page.columnIfAny(
                lines,
                labels.order,
                ({ orderNumber }) => orderNumber,
                (number) => number,
              )
            : []),
          ...Page.columnIfAny(
            lines,
            labels.sku,
            ({ sku }) => sku,
            (sku) => sku,
          ),
          {
            label: labels.name,
            kind: "name",
            cell: (line) => [line.name, labelled(labels.lots, joined(line.lots))],
          },
          { label: labels.quantity, kind: "amount", cell: ({ quantity }) => quantity.text },
          ...Page.columnIfAny(
            lines,
            labels.outstanding,
            ({ outstanding }) => outstanding,
            textOf,
            "amount",
          ),
        ],
        lines,
      ),
      // One package has everything in it, so it is worth a table only for what it says besides.
      packages.length > 1 ||
      Array.some(packages, (each) =>
        Option.isSome(
          Option.firstSomeOf<unknown>([each.reference, each.weight, each.trackingNumber]),
        ),
      )
        ? Page.table(
            labels.contents,
            [
              {
                label: labels.package,
                kind: "name",
                cell: ({ position, reference }) => Option.getOrElse(reference, () => `${position}`),
              },
              {
                label: labels.contents,
                cell: ({ contents }) =>
                  Array.map(
                    contents,
                    ({ line, quantity }) => html`<div>${nameOf(line)}, ${quantity.text}</div>`,
                  ),
              },
              ...Page.columnIfAny(
                packages,
                labels.trackingNumber,
                ({ trackingNumber }) => trackingNumber,
                (number) => number,
              ),
              ...Page.columnIfAny(
                packages,
                labels.weight,
                ({ weight }) => weight,
                textOf,
                "amount",
              ),
            ],
            packages,
          )
        : "",
    ]);
  },
);

type Shared = InvoiceDocument.Shared & {
  readonly labels: Readonly<
    Record<keyof typeof InvoiceDocument.sharedLabels | "title" | "total", string>
  >;
};

const billedLines = ({ labels, lines, isTaxInclusive }: Shared) => [
  Page.table(
    labels.title,
    [
      ...Page.columnIfAny(
        lines,
        labels.sku,
        ({ sku }) => sku,
        (sku) => sku,
      ),
      {
        label: labels.description,
        kind: "name",
        cell: ({ description }: InvoiceDocument.Line) => description,
      },
      ...Page.columnIfAny(lines, labels.quantity, ({ quantity }) => quantity, textOf, "amount"),
      ...Page.columnIfAny(lines, labels.unitPrice, ({ unitPrice }) => unitPrice, textOf, "amount"),
      ...Page.columnIfAny(
        lines,
        labels.lineTax,
        ({ tax }) => tax,
        ({ code, percentage }) => `${code} ${percentage.text}`,
        "amount",
      ),
      { label: labels.lineAmount, kind: "amount", cell: ({ amount }) => amount.text },
    ],
    lines,
  ),
  Page.beneath(isTaxInclusive ? labels.taxInclusive : labels.taxExclusive),
];

/** The totals, the tax of each code, and both in the company's own currency. */
const billedTotals = ({ labels, taxes, totals, base }: Shared, currency: Option.Option<string>) => [
  Page.sums([
    [labels.net, textIf(totals.net)],
    [labels.tax, textIf(totals.tax)],
    [labels.total, Option.some(totals.total.text)],
  ]),
  Array.isReadonlyArrayNonEmpty(taxes)
    ? Page.table(
        labels.tax,
        [
          { label: labels.taxCode, kind: "name", cell: ({ code }) => code },
          { label: labels.taxRate, kind: "amount", cell: ({ percentage }) => percentage.text },
          { label: labels.net, kind: "amount", cell: ({ net }) => net.text },
          { label: labels.tax, kind: "amount", cell: ({ tax }) => tax.text },
        ],
        taxes,
      )
    : "",
  Option.map(base, ({ rate, rateOn, net, tax, total }) =>
    Page.facts([
      [labels.rate, Option.map(currency, (from) => `1 ${from} = ${rate.text}, ${rateOn.text}`)],
      [labels.net, Option.some(net.text)],
      [labels.tax, Option.some(tax.text)],
      [labels.total, Option.some(total.text)],
    ]),
  ),
];

const currencyOf = ({ totals }: Shared) => Option.some(totals.total.value.currency);

/** What a company bills a customer. */
export const invoice: Template.Template = Template.make(
  InvoiceDocument.InvoiceDocument,
  (document) => {
    const { labels, instalments } = document;
    return Page.page(document, [
      parties(Page.party(labels.customer, document.recipient)),
      Page.facts([
        [labels.date, Option.some(document.date.text)],
        [labels.dueOn, Option.some(document.dueOn.text)],
        [labels.customerReference, document.customerReference],
        [labels.paymentTerms, document.paymentTerms],
      ]),
      billedLines(document),
      billedTotals(document, currencyOf(document)),
      instalments.length > 1
        ? Page.table<(typeof instalments)[number]>(
            labels.instalments,
            [
              { label: labels.dueOn, kind: "name", cell: ({ dueOn }) => dueOn.text },
              { label: labels.lineAmount, kind: "amount", cell: ({ amount }) => amount.text },
            ],
            instalments,
          )
        : "",
      Option.map(
        document.earlyPayment,
        ({ until, discount }) =>
          html`<p class="remark">${labels.earlyPayment} ${until.text}: ${discount.text}</p>`,
      ),
      Page.remark(labels.note, document.note),
    ]);
  },
);

/** What a company takes off an invoice. */
export const creditNote: Template.Template = Template.make(
  CreditNoteDocument.CreditNoteDocument,
  (document) => {
    const { labels } = document;
    return Page.page(document, [
      parties(Page.party(labels.customer, document.recipient)),
      Page.facts([
        [labels.date, Option.some(document.date.text)],
        [labels.invoiceNumber, Option.some(document.invoiceNumber)],
        [labels.reason, document.reason],
      ]),
      billedLines(document),
      billedTotals(document, currencyOf(document)),
      Page.remark(labels.note, document.note),
    ]);
  },
);

type Sold = QuotationDocument.Shared & {
  readonly labels: Readonly<Record<keyof typeof QuotationDocument.sharedLabels, string>>;
};

type SoldLine = QuotationDocument.Line & Partial<Pick<SalesOrderDocument.Line, "cancelled">>;

const soldLines = (
  { labels, isTaxInclusive }: Sold,
  title: string,
  lines: ReadonlyArray<SoldLine>,
  cancelled = "",
) => [
  Page.table(
    title,
    [
      ...Page.columnIfAny(
        lines,
        labels.sku,
        ({ sku }) => sku,
        (sku) => sku,
      ),
      {
        label: labels.description,
        kind: "name",
        cell: (line) => [
          line.description,
          Option.map(line.note, Page.beneath),
          labelled(labels.requestedOn, textIf(line.requestedOn)),
          labelled(cancelled, textIf(line.cancelled ?? Option.none())),
        ],
      },
      { label: labels.quantity, kind: "amount", cell: ({ quantity }) => quantity.text },
      { label: labels.unitPrice, kind: "amount", cell: ({ unitPrice }) => unitPrice.text },
      ...Page.columnIfAny(lines, labels.lineDiscount, ({ discount }) => discount, textOf, "amount"),
      { label: labels.lineAmount, kind: "amount", cell: ({ amount }) => amount.text },
    ],
    lines,
  ),
  Page.beneath(isTaxInclusive ? labels.taxInclusive : labels.taxExclusive),
];

const soldTotals = ({ labels, totals, isTaxInclusive }: Sold) => {
  const added = isTaxInclusive ? Option.none() : totals.tax;
  const hasSubtotal = Option.isSome(totals.discount) || Option.isSome(added);
  return [
    Page.sums([
      [labels.subtotal, hasSubtotal ? Option.some(totals.subtotal.text) : Option.none()],
      [labels.discount, Option.map(totals.discount, ({ text }) => `−${text}`)],
      [labels.tax, textIf(added)],
      [labels.total, Option.some(totals.total.text)],
    ]),
    // It is in the total already, so it is no part of the sum.
    isTaxInclusive ? Page.facts([[labels.includedTax, textIf(totals.tax)]]) : "",
  ];
};

/** What a customer is offered. */
export const quotation: Template.Template = Template.make(
  QuotationDocument.QuotationDocument,
  (document) => {
    const { labels } = document;
    return Page.page(document, [
      parties(
        Page.party(labels.customer, document.recipient),
        Page.party(labels.shipTo, Option.some(document.shipTo)),
      ),
      Page.facts([
        [labels.date, Option.some(document.date.text)],
        [labels.validUntil, Option.some(document.validUntil.text)],
        [labels.revision, revisionOf(document.revision)],
        [labels.paymentTerms, document.paymentTerms],
      ]),
      soldLines(document, labels.title, document.lines),
      soldTotals(document),
      Page.remark(labels.terms, document.terms),
    ]);
  },
);

/** What a customer ordered. */
export const salesOrder: Template.Template = Template.make(
  SalesOrderDocument.SalesOrderDocument,
  (document) => {
    const { labels } = document;
    return Page.page(document, [
      parties(
        Page.party(labels.customer, document.recipient),
        Page.party(labels.shipTo, Option.some(document.shipTo)),
      ),
      Page.facts([
        [labels.date, Option.some(document.date.text)],
        [labels.revision, revisionOf(document.revision)],
        [labels.requestedOn, textIf(document.requestedOn)],
        [labels.customerReference, document.customerReference],
        [labels.paymentTerms, document.paymentTerms],
      ]),
      soldLines(document, labels.title, document.lines, labels.cancelled),
      soldTotals(document),
    ]);
  },
);

/**
 * Every default template.
 *
 * @example
 * ```ts
 * import * as DefaultTemplates from "@thomasfosterau/effect-biz/templates/DefaultTemplates";
 *
 * const types = DefaultTemplates.all.map(({ type }) => type);
 * console.log(types.length, types.includes("quotation")); // 6 true
 * ```
 */
export const all: ReadonlyArray<Template.Template> = [
  quotation,
  salesOrder,
  purchaseOrder,
  packingSlip,
  invoice,
  creditNote,
];
