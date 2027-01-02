/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Currency from "../../Currency.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as Party from "../../party/Party.js";
import * as Tenancy from "../../Tenancy.js";
import * as Invoicing from "../Invoicing.js";
import * as Line from "../Line.js";
import * as Quotation from "../Quotation.js";
import * as Quotations from "../Quotations.js";
import * as SalesDocuments from "../SalesDocuments.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesOrders from "../SalesOrders.js";
import * as SalesReports from "../SalesReports.js";
import * as SalesReturn from "../SalesReturn.js";
import * as SalesReturns from "../SalesReturns.js";
import * as Fields from "./fields.js";

const documentFilter = {
  companyId: Tenancy.CompanyId,
  customerId: Party.PartyId,
  number: NumberSequence.DocumentNumber,
  currency: Currency.CurrencyCode,
};

/** What a list of quotations may be filtered and sorted by. */
export const ListQuotations = Api.listRequest({
  filter: { ...documentFilter, status: Quotation.Status },
  range: { pricedOn: CalendarDate.CalendarDate, validUntil: CalendarDate.CalendarDate },
  sort: ["number", "pricedOn", "validUntil"],
});

/** What a list of orders, or the order book, may be filtered and sorted by. */
export const ListOrders = Api.listRequest({
  filter: { ...documentFilter, status: SalesOrder.Status },
  range: { pricedOn: CalendarDate.CalendarDate },
  sort: ["number", "pricedOn"],
});

/** What a list of returns may be filtered and sorted by. */
export const ListReturns = Api.listRequest({
  filter: {
    companyId: Tenancy.CompanyId,
    customerId: Party.PartyId,
    orderId: SalesOrder.SalesOrderId,
    number: NumberSequence.DocumentNumber,
    status: SalesReturn.Status,
  },
  range: {},
  sort: ["number"],
});

const holding = {
  partyIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  salesRepIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  opportunityIds: Schema.optionalKey(Schema.Array(Fields.OpportunityId)),
};

/** A list of quotations, with every condition a caller can write down. */
export const SearchQuotations = Schema.Struct({
  ...ListQuotations.fields,
  holding: Schema.optionalKey(Schema.Struct(holding)),
});
/** A list of quotations, as asked for. */
export type SearchQuotations = typeof SearchQuotations.Type;

/** A list of orders, with every condition a caller can write down. */
export const SearchOrders = Schema.Struct({
  ...ListOrders.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      ...holding,
      quotationIds: Schema.optionalKey(Schema.Array(Quotation.QuotationId)),
      formerNumbers: Schema.optionalKey(Schema.Array(Line.Text)),
    }),
  ),
});
/** A list of orders, as asked for. */
export type SearchOrders = typeof SearchOrders.Type;

/** The conditions that a list's parameters name. */
export const aboutOf = ({
  partyId,
  salesRepId,
  opportunityId,
}: {
  readonly partyId?: Party.PartyId;
  readonly salesRepId?: Party.PartyId;
  readonly opportunityId?: typeof Fields.OpportunityId.Type;
}) => ({
  ...(partyId !== undefined && { partyIds: [partyId] }),
  ...(salesRepId !== undefined && { salesRepIds: [salesRepId] }),
  ...(opportunityId !== undefined && { opportunityIds: [opportunityId] }),
});

/** Runs a call of the quotation service as the caller. */
export const withQuotations = <A, E extends BizError.BizError, R>(
  call: (quotations: Quotations.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Quotations.Quotations.use(call));

/** Runs a call of the sales order service as the caller. */
export const withOrders = <A, E extends BizError.BizError, R>(
  call: (orders: SalesOrders.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(SalesOrders.SalesOrders.use(call));

/** Runs a call of the service that prints quotations and orders as the caller. */
export const withSalesDocuments = <A, E extends BizError.BizError, R>(
  call: (documents: SalesDocuments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(SalesDocuments.SalesDocuments.use(call));

/** Runs a call of the invoicing service as the caller. */
export const withInvoicing = <A, E extends BizError.BizError, R>(
  call: (invoicing: Invoicing.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Invoicing.Invoicing.use(call));

/** Runs a call of the returns service as the caller. */
export const withReturns = <A, E extends BizError.BizError, R>(
  call: (returns: SalesReturns.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(SalesReturns.SalesReturns.use(call));

/** Runs a call of the reports as the caller. */
export const withReports = <A, E extends BizError.BizError, R>(
  call: (reports: SalesReports.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(SalesReports.SalesReports.use(call));

/** Runs a list of quotations. */
export const findQuotations = ({ query, page, holding: conditions }: SearchQuotations) =>
  withQuotations((quotations) => quotations.find({ ...query, ...conditions }, page));

/** Runs a list of orders. */
export const findOrders = ({ query, page, holding: conditions }: SearchOrders) =>
  withOrders((orders) => orders.find({ ...query, ...conditions }, page));

/** Reads the order book. */
export const findOrderBook = ({ query, page, holding: conditions }: SearchOrders) =>
  withOrders((orders) => orders.orderBook({ ...query, ...conditions }, page));
