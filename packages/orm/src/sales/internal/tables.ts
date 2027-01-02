/** The tables of sales, declared once. */

import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import { documentFields, OpportunityId } from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerm from "@thomasfosterau/effect-biz/payment-terms/PaymentTerm";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import * as Effect from "effect/Effect";

import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** What every document says first. */
const numbered = (declare: Tables.Declare) => ({
  companyId: declare.id(Tenancy.CompanyId),
  number: declare.text(NumberSequence.DocumentNumber).named("document_number"),
  customerId: declare.id(Party.PartyId),
});

const said = (declare: Tables.Declare) => declare.text(Line.Text).nullable();

const mark = (declare: Tables.Declare) => declare.json(Quotation.Mark).nullable();

const party = (declare: Tables.Declare) => declare.id(Party.PartyId).nullable();

/** The columns that quotations and orders both have. */
const documentColumns = (declare: Tables.Declare) => ({
  ...numbered(declare),
  contactId: party(declare),
  salesRepId: party(declare),
  opportunityId: declare.id(OpportunityId).nullable(),
  billTo: declare.json(PartySnapshot.PartySnapshot),
  shipTo: declare.json(PartySnapshot.PartySnapshot),
  currency: declare.text(Currency.CurrencyCode),
  isTaxInclusive: declare.boolean(),
  pricedOn: declare.text(CalendarDate.CalendarDate),
  channel: said(declare),
  paymentTerms: declare.text(PaymentTerm.Code).nullable(),
  discount: declare.json(Line.Discount).nullable(),
  totals: declare.json(documentFields.totals),
  steps: declare.json(documentFields.steps),
  extensions: declare.json(Extension.Extensions),
});

const declareQuotations = (declare: Tables.Declare) => {
  const { fields } = Quotation.Quotation;
  const quotations = declare.entity("sales_quotations", Quotation.QuotationId, {
    ...documentColumns(declare),
    status: declare.text(Quotation.Status),
    revision: declare.integer(fields.revision),
    revisions: declare.json(fields.revisions),
    lines: declare.json(fields.lines),
    validUntil: declare.text(CalendarDate.CalendarDate),
    terms: said(declare),
    sent: mark(declare),
    closed: mark(declare),
    orderId: declare.id(SalesOrder.SalesOrderId).nullable(),
  });
  const { tenantId, companyId, salesRepId, opportunityId } = quotations;
  return {
    quotations,
    indexes: [
      ...declare.findIndexes(quotations, {
        customerId: "id",
        status: "text",
        pricedOn: "text",
        validUntil: "text",
      }),
      declare.index(quotations, "number_key", [tenantId, companyId, quotations.number], {
        unique: true,
      }),
      declare.index(quotations, "sales_rep_id_idx", [tenantId, salesRepId], {
        where: isNotNull(salesRepId),
      }),
      declare.index(quotations, "opportunity_id_idx", [tenantId, opportunityId], {
        where: isNotNull(opportunityId),
      }),
      ...declare.extensionIndexes(quotations, quotations.extensions),
    ],
  };
};

/** The columns of orders in the first version, which never change. */
const orderColumns = (declare: Tables.Declare) => {
  const { fields } = SalesOrder.SalesOrder;
  return {
    ...documentColumns(declare),
    status: declare.text(SalesOrder.Status),
    customerReference: said(declare),
    requestedOn: declare.text(CalendarDate.CalendarDate).nullable(),
    warehouseId: said(declare),
    shippingMethod: said(declare),
    shouldShipComplete: declare.boolean(),
    quotationId: declare.id(Quotation.QuotationId).nullable(),
    returnId: declare.id(SalesReturn.SalesReturnId).nullable(),
    lines: declare.json(fields.lines),
    confirmed: mark(declare),
    isReleased: declare.boolean(),
    cancelled: mark(declare),
    closed: mark(declare),
    holds: declare.json(fields.holds),
    amendments: declare.json(fields.amendments),
    invoicing: declare.text(fields.invoicing),
    milestones: declare.json(fields.milestones),
    invoiceRequests: declare.json(fields.invoiceRequests),
    credits: declare.json(fields.credits),
    paymentStatus: declare.text(SalesOrder.PaymentStatus).nullable(),
  };
};

const declareOrders = (declare: Tables.Declare) => {
  const orders = declare.entity("sales_orders", SalesOrder.SalesOrderId, orderColumns(declare));
  const { tenantId, companyId, salesRepId, opportunityId, quotationId } = orders;
  return {
    orders,
    indexes: [
      ...declare.findIndexes(orders, { customerId: "id", status: "text", pricedOn: "text" }),
      declare.index(orders, "number_key", [tenantId, companyId, orders.number], { unique: true }),
      declare.index(orders, "sales_rep_id_idx", [tenantId, salesRepId], {
        where: isNotNull(salesRepId),
      }),
      declare.index(orders, "opportunity_id_idx", [tenantId, opportunityId], {
        where: isNotNull(opportunityId),
      }),
      declare.index(orders, "quotation_id_idx", [tenantId, quotationId], {
        where: isNotNull(quotationId),
      }),
      ...declare.extensionIndexes(orders, orders.extensions),
    ],
  };
};

const declareReturns = (declare: Tables.Declare) => {
  const { fields } = SalesReturn.SalesReturn;
  const returns = declare.entity("sales_returns", SalesReturn.SalesReturnId, {
    ...numbered(declare),
    orderId: declare.id(SalesOrder.SalesOrderId),
    status: declare.text(SalesReturn.Status),
    lines: declare.json(fields.lines),
    approved: mark(declare),
    closed: mark(declare),
    credit: declare.json(SalesReturn.ReturnCredit).nullable(),
    replacementOrderId: declare.id(SalesOrder.SalesOrderId).nullable(),
  });
  return {
    returns,
    indexes: [
      ...declare.findIndexes(returns, { customerId: "id", orderId: "id", status: "text" }),
      declare.index(returns, "number_key", [returns.tenantId, returns.companyId, returns.number], {
        unique: true,
      }),
    ],
  };
};

/** What the first version declares, which never changes. */
const first = Tables.make((declare) => {
  const quoted = declareQuotations(declare);
  const ordered = declareOrders(declare);
  const returned = declareReturns(declare);
  return {
    ...quoted,
    ...ordered,
    ...returned,
    indexes: [...quoted.indexes, ...ordered.indexes, ...returned.indexes],
  };
});

const second = Tables.make((declare) => ({
  orders: declare.entity("sales_orders", SalesOrder.SalesOrderId, {
    ...orderColumns(declare),
    fulfilled: mark(declare),
  }),
}));

const upToSecond = Effect.zipWith(first, second, (before, now) => ({ ...before, ...now }));

const third = Tables.make((declare) => {
  const orders = declare.entity("sales_orders", SalesOrder.SalesOrderId, {
    ...orderColumns(declare),
    fulfilled: mark(declare),
    formerNumber: said(declare),
  });
  return {
    orders,
    added: [
      declare.index(orders, "former_number_idx", [orders.tenantId, orders.formerNumber], {
        where: isNotNull(orders.formerNumber),
      }),
    ],
  };
});

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(
  upToSecond,
  third,
  ({ indexes, ...before }, { added, orders }) => ({
    ...before,
    orders,
    indexes: [...indexes, ...added],
  }),
);

/** All that a version declares. */
const everything = ({
  quotations,
  orders,
  returns,
  indexes,
}: {
  readonly quotations: Tables.Declared;
  readonly orders: Tables.Declared;
  readonly returns: Tables.Declared;
  readonly indexes: ReadonlyArray<Tables.Declared>;
}): ReadonlyArray<Tables.Declared> => [quotations, orders, returns, ...indexes];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "sales",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_sales", declared: Effect.map(first, everything) },
    { id: "0002_add_order_fulfilled", declared: Effect.map(upToSecond, everything) },
    { id: "0003_add_former_numbers", declared: Effect.map(tables, everything) },
  ],
});
