/** The tables of purchasing, declared once. */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull, sql } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** What every row is of. */
const ofCompany = (declare: Tables.Declare) => ({ companyId: declare.id(Tenancy.CompanyId) });

/** What every document says first. */
const numbered = (declare: Tables.Declare) => ({
  ...ofCompany(declare),
  number: declare.text(NumberSequence.DocumentNumber).named("document_number"),
  currency: declare.text(Currency.CurrencyCode),
});

const said = (declare: Tables.Declare) => declare.text(Document.Text).nullable();

const day = (declare: Tables.Declare) => declare.text(CalendarDate.CalendarDate).nullable();

const mark = (declare: Tables.Declare) => declare.json(Document.Mark).nullable();

const submission = (declare: Tables.Declare) => declare.json(Document.Submission).nullable();

const destination = (declare: Tables.Declare) => declare.json(Document.Destination).nullable();

const extensions = (declare: Tables.Declare) => declare.json(Extension.Extensions);

const requisition = PurchaseRequisition.PurchaseRequisition.fields;
const request = RequestForQuotation.RequestForQuotation.fields;
const order = PurchaseOrder.PurchaseOrder.fields;

const declareRequisitions = (declare: Tables.Declare) => {
  const requisitions = declare.entity(
    "purchase_requisitions",
    PurchaseRequisition.PurchaseRequisitionId,
    {
      ...numbered(declare),
      status: declare.text(PurchaseRequisition.Status),
      source: declare.text(PurchaseRequisition.Source),
      requester: declare.json(requisition.requester),
      requestedForId: declare.id(Party.PartyId).nullable(),
      department: said(declare),
      costCentre: said(declare),
      neededBy: day(declare),
      deliverTo: destination(declare),
      justification: said(declare),
      lines: declare.json(requisition.lines),
      total: declare.json(requisition.total),
      submission: submission(declare),
      approved: mark(declare),
      rejected: mark(declare),
      closed: mark(declare),
      extensions: extensions(declare),
    },
  );
  return {
    requisitions,
    indexes: [
      ...declare.findIndexes(requisitions, { status: "text" }),
      declare.index(
        requisitions,
        "number_key",
        [requisitions.tenantId, requisitions.companyId, requisitions.number],
        { unique: true },
      ),
      declare.index(requisitions, "needed_by_idx", [requisitions.tenantId, requisitions.neededBy], {
        where: isNotNull(requisitions.neededBy),
      }),
      ...declare.extensionIndexes(requisitions, requisitions.extensions),
    ],
  };
};

const declareRequests = (declare: Tables.Declare) => {
  const requests = declare.entity("purchase_rfqs", RequestForQuotation.RequestForQuotationId, {
    ...numbered(declare),
    status: declare.text(RequestForQuotation.Status),
    deadline: day(declare),
    note: said(declare),
    lines: declare.json(request.lines),
    supplierIds: declare.json(request.supplierIds),
    quotes: declare.json(request.quotes),
    sent: mark(declare),
    closed: mark(declare),
    extensions: extensions(declare),
  });
  return {
    requests,
    indexes: [
      ...declare.findIndexes(requests, { status: "text" }),
      declare.index(
        requests,
        "number_key",
        [requests.tenantId, requests.companyId, requests.number],
        { unique: true },
      ),
      declare.index(requests, "deadline_idx", [requests.tenantId, requests.deadline], {
        where: isNotNull(requests.deadline),
      }),
      ...declare.extensionIndexes(requests, requests.extensions),
    ],
  };
};

/** The columns of orders in the first version, which never change. */
const orderColumns = (declare: Tables.Declare) => ({
  ...numbered(declare),
  status: declare.text(PurchaseOrder.Status),
  supplierId: declare.id(Party.PartyId),
  supplier: declare.json(PartySnapshot.PartySnapshot),
  supplierReference: said(declare),
  deliverTo: destination(declare),
  shipTo: declare.json(PartySnapshot.PartySnapshot).nullable(),
  orderedOn: declare.text(CalendarDate.CalendarDate),
  expectedOn: day(declare),
  paymentTerms: declare.text(PaymentTerm.Code).nullable(),
  department: said(declare),
  costCentre: said(declare),
  note: said(declare),
  rfqId: declare.id(Document.RequestForQuotationId).nullable(),
  lines: declare.json(order.lines),
  totals: declare.json(order.totals),
  submission: submission(declare),
  approved: declare.json(PurchaseOrder.Approval).nullable(),
  rejected: mark(declare),
  sent: mark(declare),
  cancelled: mark(declare),
  closed: mark(declare),
  proposal: declare.json(PurchaseOrder.Proposal).nullable(),
  amendments: declare.json(order.amendments),
  receipts: declare.json(order.receipts),
  bills: declare.json(order.bills),
  hasUnbilled: declare.boolean(),
  extensions: extensions(declare),
});

const declareOrders = (declare: Tables.Declare) => {
  const orders = declare.entity(
    "purchase_orders",
    PurchaseOrder.PurchaseOrderId,
    orderColumns(declare),
  );
  return {
    orders,
    indexes: [
      ...declare.findIndexes(orders, { supplierId: "id", status: "text", orderedOn: "text" }),
      declare.index(orders, "number_key", [orders.tenantId, orders.companyId, orders.number], {
        unique: true,
      }),
      declare.index(orders, "expected_on_idx", [orders.tenantId, orders.expectedOn], {
        where: isNotNull(orders.expectedOn),
      }),
      declare.index(orders, "rfq_id_idx", [orders.tenantId, orders.rfqId], {
        where: isNotNull(orders.rfqId),
      }),
      // What was received and not billed is a small part of all there is.
      declare.index(orders, "unbilled_idx", [orders.tenantId, orders.companyId, orders.id], {
        where: sql`${orders.hasUnbilled}`.as(Schema.Boolean),
      }),
      ...declare.extensionIndexes(orders, orders.extensions),
    ],
  };
};

const declareSuggestions = (declare: Tables.Declare) => {
  const suggestions = declare.entity("purchase_suggestions", Suggestion.SuggestionId, {
    ...ofCompany(declare),
    source: declare.text(Suggestion.Source),
    run: declare.text(Document.Text),
    variantId: declare.id(Product.VariantId),
    warehouseId: declare.text(Suggestion.Suggestion.fields.warehouseId),
    quantity: declare.json(Suggestion.Suggestion.fields.quantity),
    neededBy: day(declare),
    proposed: declare.json(Suggestion.Proposed).nullable(),
    supplierId: declare.id(Party.PartyId).nullable(),
    status: declare.text(Suggestion.Status),
    settled: mark(declare),
    orderId: declare.id(Document.PurchaseOrderId).nullable(),
    requisitionId: declare.id(Document.PurchaseRequisitionId).nullable(),
  });
  return {
    suggestions,
    indexes: [
      ...declare.findIndexes(suggestions, { variantId: "id", status: "text" }),
      declare.index(
        suggestions,
        "supplier_id_idx",
        [suggestions.tenantId, suggestions.supplierId],
        {
          where: isNotNull(suggestions.supplierId),
        },
      ),
      // Two deliveries of one run at once suggest a thing once.
      declare.index(
        suggestions,
        "run_key",
        [
          suggestions.tenantId,
          suggestions.companyId,
          suggestions.variantId,
          suggestions.warehouseId,
          suggestions.run,
        ],
        { unique: true },
      ),
    ],
  };
};

/** What the first version declares, which never changes. */
const first = Tables.make((declare) => {
  const parts = {
    requisitions: declareRequisitions(declare),
    requests: declareRequests(declare),
    orders: declareOrders(declare),
    suggestions: declareSuggestions(declare),
  };
  return {
    ...parts.requisitions,
    ...parts.requests,
    ...parts.orders,
    ...parts.suggestions,
    indexes: [
      ...parts.requisitions.indexes,
      ...parts.requests.indexes,
      ...parts.orders.indexes,
      ...parts.suggestions.indexes,
    ],
  };
});

/** The columns of orders in the second version, which never change. */
const paidOrderColumns = (declare: Tables.Declare) => ({
  ...orderColumns(declare),
  payments: declare.json(Schema.NonEmptyArray(PurchaseOrder.Payment)).nullable(),
  paymentStatus: declare.text(PurchaseOrder.PaymentStatus).nullable(),
});

const second = Tables.make((declare) => ({
  orders: declare.entity(
    "purchase_orders",
    PurchaseOrder.PurchaseOrderId,
    paidOrderColumns(declare),
  ),
}));

const declareReturns = (declare: Tables.Declare) => {
  const { fields } = PurchaseReturn.PurchaseReturn;
  const returns = declare.entity("purchase_returns", PurchaseReturn.PurchaseReturnId, {
    ...ofCompany(declare),
    number: declare.text(NumberSequence.DocumentNumber).named("document_number"),
    orderId: declare.id(Document.PurchaseOrderId),
    supplierId: declare.id(Party.PartyId),
    supplierReference: said(declare),
    warehouseId: said(declare),
    status: declare.text(PurchaseReturn.Status),
    resolution: declare.text(PurchaseReturn.Resolution),
    lines: declare.json(fields.lines),
    credit: declare.json(fields.credit),
    sent: mark(declare),
    cancelled: mark(declare),
    credits: declare.json(Schema.NonEmptyArray(PurchaseReturn.Credit)).nullable(),
  });
  return {
    returns,
    returnIndexes: [
      ...declare.findIndexes(returns, { supplierId: "id", orderId: "id", status: "text" }),
      declare.index(returns, "number_key", [returns.tenantId, returns.companyId, returns.number], {
        unique: true,
      }),
    ],
  };
};

const third = Tables.make((declare) => ({
  orders: declare.entity("purchase_orders", PurchaseOrder.PurchaseOrderId, {
    ...paidOrderColumns(declare),
    returns: declare.json(Schema.NonEmptyArray(PurchaseOrder.Returned)).nullable(),
  }),
  ...declareReturns(declare),
}));

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(first, third, (before, now) => ({ ...before, ...now }));

/** All that a version declares. */
const everything = ({
  requisitions,
  requests,
  orders,
  suggestions,
  indexes,
}: {
  readonly requisitions: Tables.Declared;
  readonly requests: Tables.Declared;
  readonly orders: Tables.Declared;
  readonly suggestions: Tables.Declared;
  readonly indexes: ReadonlyArray<Tables.Declared>;
}): ReadonlyArray<Tables.Declared> => [requisitions, requests, orders, suggestions, ...indexes];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "purchasing",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_purchasing", declared: Effect.map(first, everything) },
    {
      id: "0002_add_order_payments",
      declared: Effect.zipWith(first, second, (before, now) => everything({ ...before, ...now })),
    },
    {
      id: "0003_add_returns",
      declared: Effect.map(tables, (now) => [
        ...everything(now),
        now.returns,
        ...now.returnIndexes,
      ]),
    },
  ],
});
