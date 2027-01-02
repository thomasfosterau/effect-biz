/**
 * Each call of a service as the caller, which the HTTP and RPC handlers share.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as PurchaseOrderDocuments from "../PurchaseOrderDocuments.js";
import * as PurchaseOrders from "../PurchaseOrders.js";
import * as PurchaseRequisitions from "../PurchaseRequisitions.js";
import * as PurchaseReturns from "../PurchaseReturns.js";
import * as Receiving from "../Receiving.js";
import * as Replenishment from "../Replenishment.js";
import * as RequestsForQuotation from "../RequestsForQuotation.js";
import type * as Requests from "./requests.js";

/** Runs a call of the requisitions service as the caller. */
export const withRequisitions = <A, E extends BizError.BizError, R>(
  call: (requisitions: PurchaseRequisitions.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PurchaseRequisitions.PurchaseRequisitions.use(call));

/** Runs a call of the service of requests for quotation as the caller. */
export const withRequests = <A, E extends BizError.BizError, R>(
  call: (requests: RequestsForQuotation.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(RequestsForQuotation.RequestsForQuotation.use(call));

/** Runs a call of the purchase order service as the caller. */
export const withOrders = <A, E extends BizError.BizError, R>(
  call: (orders: PurchaseOrders.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PurchaseOrders.PurchaseOrders.use(call));

/** Runs a call of the service that prints orders as the caller. */
export const withOrderDocuments = <A, E extends BizError.BizError, R>(
  call: (documents: PurchaseOrderDocuments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PurchaseOrderDocuments.PurchaseOrderDocuments.use(call));

/** Runs a call of the receiving service as the caller. */
export const withReceiving = <A, E extends BizError.BizError, R>(
  call: (receiving: Receiving.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Receiving.Receiving.use(call));

/** Runs a call of the service of returns to suppliers as the caller. */
export const withReturns = <A, E extends BizError.BizError, R>(
  call: (returns: PurchaseReturns.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PurchaseReturns.PurchaseReturns.use(call));

/** Runs a call of the replenishment service as the caller. */
export const withReplenishment = <A, E extends BizError.BizError, R>(
  call: (replenishment: Replenishment.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Replenishment.Replenishment.use(call));

/** Runs a list of requisitions. */
export const findRequisitions = ({ query, page, holding }: Requests.SearchRequisitions) =>
  withRequisitions((requisitions) => requisitions.find({ ...query, ...holding }, page));

/** Runs a list of requests for quotation. */
export const findRequests = ({ query, page, holding }: Requests.SearchRequests) =>
  withRequests((requests) => requests.find({ ...query, ...holding }, page));

/** Runs a list of orders. */
export const findOrders = ({ query, page, holding }: Requests.SearchOrders) =>
  withOrders((orders) => orders.find({ ...query, ...holding }, page));

/** Runs a list of returns to suppliers. */
export const findReturns = ({ query, page }: Requests.SearchReturns) =>
  withReturns((returns) => returns.find({ ...query }, page));

/** Runs a list of suggestions. */
export const findSuggestions = ({ query, page, holding }: Requests.SearchSuggestions) =>
  withReplenishment((replenishment) => replenishment.find({ ...query, ...holding }, page));

/** Groups the open suggestions. */
export const groupSuggestions = ({ page, supplierId, ...eq }: Requests.GroupSuggestions) =>
  withReplenishment((replenishment) =>
    replenishment.suggestions(
      { eq, ...(supplierId !== undefined && { supplierIds: [supplierId] }) },
      page,
    ),
  );

/** Reports what was received and is not billed. */
export const reportUnbilled = ({ page, ...query }: Requests.ReportUnbilled) =>
  withReceiving((receiving) => receiving.receivedNotBilled(query, page));
