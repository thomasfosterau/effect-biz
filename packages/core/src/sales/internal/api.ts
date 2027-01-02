/**
 * Each call of a service as the caller, which the HTTP and RPC handlers share.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Invoicing from "../Invoicing.js";
import * as Quotations from "../Quotations.js";
import * as SalesDocuments from "../SalesDocuments.js";
import * as SalesOrders from "../SalesOrders.js";
import * as SalesReports from "../SalesReports.js";
import * as SalesReturns from "../SalesReturns.js";
import type * as Requests from "./requests.js";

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
export const findQuotations = ({ query, page, holding: conditions }: Requests.SearchQuotations) =>
  withQuotations((quotations) => quotations.find({ ...query, ...conditions }, page));

/** Runs a list of orders. */
export const findOrders = ({ query, page, holding: conditions }: Requests.SearchOrders) =>
  withOrders((orders) => orders.find({ ...query, ...conditions }, page));

/** Reads the order book. */
export const findOrderBook = ({ query, page, holding: conditions }: Requests.SearchOrders) =>
  withOrders((orders) => orders.orderBook({ ...query, ...conditions }, page));
