import * as PackingSlipDocument from "@thomasfosterau/effect-biz/inventory/PackingSlipDocument";
import * as CreditNoteDocument from "@thomasfosterau/effect-biz/invoicing/CreditNoteDocument";
import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
import * as PurchaseOrderDocument from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocument";
import * as QuotationDocument from "@thomasfosterau/effect-biz/sales/QuotationDocument";
import * as SalesOrderDocument from "@thomasfosterau/effect-biz/sales/SalesOrderDocument";
import * as Schema from "effect/Schema";

export const companyId = "0190a6e4-1c2d-7abc-8def-0000000000c1";

const money = (amount: string, text = `$${amount}`, currency = "AUD") => ({
  value: { amount, currency },
  text,
});
const day = (value: string, text: string) => ({ value, text });
const count = (amount: string, unit = "EA") => ({
  value: { amount, unit },
  text: `${amount} ${unit}`,
});
const share = (value: string) => ({ value: { value }, text: `${value}%` });

/** What every document has: it is from a company with a whole brand. */
const head = {
  companyId,
  locale: "en-AU",
  number: "DOC-0001",
  notice: null,
  issuer: {
    name: "Clay & Co",
    legalName: "Clay Holdings Pty Ltd",
    registrations: [{ scheme: "AU.ABN", label: "ABN", value: "51 824 753 556" }],
    addressLines: ["1 Example St", "SYDNEY NSW 2000"],
    email: "accounts@example.com",
    phone: "+61 2 5550 0100",
    website: "example.com",
    logo: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='48'%3E%3Crect width='160' height='48' fill='%230a5c4a'/%3E%3C/svg%3E",
    colour: "#0a5c4a",
    footer: "Pay to BSB 000-000, account 12345678\nThank you",
  },
  recipient: {
    name: "Acme Studios",
    legalName: "Acme Studios Pty Ltd",
    registrations: [{ scheme: "AU.ABN", label: "ABN", value: "53 004 085 616" }],
    addressLines: ["2 Sample Rd", "MELBOURNE VIC 3000"],
    email: "hello@example.com",
    phone: null,
  },
};

const sourceOf = (entityKind: string) => ({ entityKind, entityId: "1", version: 1 });

export const purchaseOrder = (
  changes: Partial<(typeof PurchaseOrderDocument.PurchaseOrderDocument.schema)["Encoded"]> = {},
) =>
  Schema.decodeEffect(PurchaseOrderDocument.PurchaseOrderDocument.schema)({
    ...head,
    type: PurchaseOrderDocument.PurchaseOrderDocument.type,
    title: PurchaseOrderDocument.PurchaseOrderDocument.labels.title,
    labels: PurchaseOrderDocument.PurchaseOrderDocument.labels,
    source: sourceOf("PurchaseOrder"),
    revision: 2,
    orderedOn: day("2027-01-02", "2 January 2027"),
    expectedOn: day("2027-01-20", "20 January 2027"),
    supplierReference: "Q-881",
    paymentTerms: "NET30",
    deliverTo: { name: "Main warehouse", addressLines: ["3 Dock Rd", "BOTANY NSW 2019"] },
    note: "Ring the bell.\nAsk for Lee.",
    lines: [
      {
        position: 1,
        supplierSku: "CL-10",
        description: "Stoneware clay, 10 kg",
        note: "White, not buff",
        quantity: count("40"),
        cancelled: count("5"),
        unitPrice: money("18.5", "$18.50"),
        discount: share("12.5"),
        freight: money("35", "$35.00"),
        total: money("682.5", "$682.50"),
        expectedOn: null,
      },
      {
        position: 2,
        supplierSku: null,
        description: "Glaze",
        note: null,
        quantity: count("12"),
        cancelled: null,
        unitPrice: money("9.995"),
        discount: null,
        freight: null,
        total: money("119.94"),
        expectedOn: day("2027-02-01", "1 February 2027"),
      },
    ],
    totals: {
      subtotal: money("767.44"),
      freight: money("35", "$35.00"),
      total: money("802.44"),
    },
    ...changes,
  });

export const packingSlip = (
  changes: Partial<(typeof PackingSlipDocument.PackingSlipDocument.schema)["Encoded"]> = {},
) =>
  Schema.decodeEffect(PackingSlipDocument.PackingSlipDocument.schema)({
    ...head,
    type: PackingSlipDocument.PackingSlipDocument.type,
    title: PackingSlipDocument.PackingSlipDocument.labels.title,
    labels: PackingSlipDocument.PackingSlipDocument.labels,
    source: sourceOf("Shipment"),
    shipFrom: { name: "Main warehouse", addressLines: ["3 Dock Rd", "BOTANY NSW 2019"] },
    shippedOn: day("2027-01-02", "2 January 2027"),
    plannedOn: null,
    orders: [
      { number: "SO-0001", customerReference: "PO 77" },
      { number: "SO-0002", customerReference: null },
    ],
    carriage: { carrier: "Example Freight", service: "Express", trackingNumber: "EF123" },
    lines: [
      {
        position: 1,
        orderNumber: "SO-0001",
        sku: "MUG-W",
        name: "Mug, white",
        quantity: count("6"),
        outstanding: count("2"),
        lots: ["L-1", "L-2"],
      },
      {
        position: 2,
        orderNumber: "SO-0002",
        sku: "BOWL",
        name: "Bowl",
        quantity: count("4"),
        outstanding: null,
        lots: [],
      },
    ],
    packages: [
      {
        position: 1,
        reference: "BOX-A",
        weight: count("4.2", "KGM"),
        trackingNumber: "EF123-1",
        contents: [
          { line: 1, quantity: count("6") },
          { line: 2, quantity: count("1") },
        ],
      },
      {
        position: 2,
        reference: null,
        weight: null,
        trackingNumber: null,
        contents: [{ line: 2, quantity: count("3") }],
      },
    ],
    ...changes,
  });

const US = (amount: string) => money(amount, `US$${amount}`, "USD");

const billed = {
  date: day("2027-01-02", "2 January 2027"),
  note: "Thanks for your order.",
  isTaxInclusive: false,
  lines: [
    {
      position: 1,
      sku: "MUG-W",
      description: "Mug, white",
      quantity: count("6"),
      unitPrice: US("20.00"),
      tax: { code: "GST", percentage: share("10"), amount: US("12.00") },
      amount: US("120.00"),
    },
    {
      position: 2,
      sku: null,
      description: "Delivery",
      quantity: null,
      unitPrice: null,
      tax: { code: "FRE", percentage: share("0"), amount: US("0.00") },
      amount: US("15.00"),
    },
  ],
  taxes: [
    {
      code: "GST",
      kind: "taxable" as const,
      percentage: share("10"),
      net: US("120.00"),
      tax: US("12.00"),
    },
    {
      code: "FRE",
      kind: "zero-rated" as const,
      percentage: share("0"),
      net: US("15.00"),
      tax: US("0.00"),
    },
  ],
  totals: { net: US("135.00"), tax: US("12.00"), total: US("147.00") },
  base: {
    rate: money("1.50"),
    rateOn: day("2027-01-01", "1 January 2027"),
    net: money("202.50"),
    tax: money("18.00"),
    total: money("220.50"),
  },
};

export const invoice = (
  changes: Partial<(typeof InvoiceDocument.InvoiceDocument.schema)["Encoded"]> = {},
) =>
  Schema.decodeEffect(InvoiceDocument.InvoiceDocument.schema)({
    ...head,
    type: InvoiceDocument.InvoiceDocument.type,
    title: InvoiceDocument.InvoiceDocument.labels.title,
    labels: InvoiceDocument.InvoiceDocument.labels,
    source: sourceOf("Invoice"),
    ...billed,
    customerReference: "PO 77",
    paymentTerms: "SPLIT",
    dueOn: day("2027-03-02", "2 March 2027"),
    instalments: [
      { dueOn: day("2027-02-01", "1 February 2027"), amount: US("73.50") },
      { dueOn: day("2027-03-02", "2 March 2027"), amount: US("73.50") },
    ],
    earlyPayment: { until: day("2027-01-12", "12 January 2027"), discount: US("2.94") },
    ...changes,
  });

export const creditNote = (
  changes: Partial<(typeof CreditNoteDocument.CreditNoteDocument.schema)["Encoded"]> = {},
) =>
  Schema.decodeEffect(CreditNoteDocument.CreditNoteDocument.schema)({
    ...head,
    type: CreditNoteDocument.CreditNoteDocument.type,
    title: CreditNoteDocument.CreditNoteDocument.labels.title,
    labels: CreditNoteDocument.CreditNoteDocument.labels,
    source: sourceOf("CreditNote"),
    ...billed,
    note: null,
    isTaxInclusive: true,
    base: null,
    invoiceNumber: "INV-0001",
    reason: "Two arrived broken",
    ...changes,
  });

const sold = {
  date: day("2027-01-02", "2 January 2027"),
  shipTo: { name: "Acme Studios", addressLines: ["4 Loading Ln", "MELBOURNE VIC 3000"] },
  paymentTerms: "NET30",
  isTaxInclusive: false,
  totals: {
    subtotal: money("215.00"),
    discount: money("15.00"),
    tax: money("20.00"),
    total: money("220.00"),
  },
};

const soldLines = [
  {
    position: 1,
    sku: "MUG-W",
    description: "Mug, white",
    note: "With your logo",
    quantity: count("6"),
    unitPrice: money("22.50"),
    discount: money("15.00"),
    amount: money("120.00"),
    requestedOn: day("2027-02-01", "1 February 2027"),
  },
  {
    position: 2,
    sku: null,
    description: "Installation",
    note: null,
    quantity: count("1", "HUR"),
    unitPrice: money("95.00"),
    discount: null,
    amount: money("95.00"),
    requestedOn: null,
  },
] as const;

export const quotation = (
  changes: Partial<(typeof QuotationDocument.QuotationDocument.schema)["Encoded"]> = {},
) =>
  Schema.decodeEffect(QuotationDocument.QuotationDocument.schema)({
    ...head,
    type: QuotationDocument.QuotationDocument.type,
    title: QuotationDocument.QuotationDocument.labels.title,
    labels: QuotationDocument.QuotationDocument.labels,
    source: sourceOf("Quotation"),
    ...sold,
    revision: 2,
    validUntil: day("2027-02-01", "1 February 2027"),
    terms: "Half up front.\nThe rest on delivery.",
    lines: soldLines,
    ...changes,
  });

export const salesOrder = (
  changes: Partial<(typeof SalesOrderDocument.SalesOrderDocument.schema)["Encoded"]> = {},
) =>
  Schema.decodeEffect(SalesOrderDocument.SalesOrderDocument.schema)({
    ...head,
    type: SalesOrderDocument.SalesOrderDocument.type,
    title: SalesOrderDocument.SalesOrderDocument.labels.title,
    labels: SalesOrderDocument.SalesOrderDocument.labels,
    source: sourceOf("SalesOrder"),
    ...sold,
    isTaxInclusive: true,
    totals: {
      subtotal: money("215.00"),
      discount: null,
      tax: money("19.55"),
      total: money("215.00"),
    },
    revision: 1,
    customerReference: "PO 77",
    requestedOn: day("2027-01-20", "20 January 2027"),
    lines: [
      { ...soldLines[0], cancelled: count("2") },
      { ...soldLines[1], cancelled: null },
    ],
    ...changes,
  });
