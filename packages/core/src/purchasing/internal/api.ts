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
import * as Product from "../../catalogue/Product.js";
import * as Currency from "../../Currency.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as Party from "../../party/Party.js";
import * as Tenancy from "../../Tenancy.js";
import * as Document from "../Document.js";
import * as MatchData from "../MatchData.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseOrderDocuments from "../PurchaseOrderDocuments.js";
import * as PurchaseOrders from "../PurchaseOrders.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseRequisitions from "../PurchaseRequisitions.js";
import * as Receiving from "../Receiving.js";
import * as Replenishment from "../Replenishment.js";
import * as RequestForQuotation from "../RequestForQuotation.js";
import * as RequestsForQuotation from "../RequestsForQuotation.js";
import * as Suggestion from "../Suggestion.js";

const documentFilter = {
  companyId: Tenancy.CompanyId,
  number: NumberSequence.DocumentNumber,
  currency: Currency.CurrencyCode,
};

/** What a list of requisitions may be filtered and sorted by. */
export const ListRequisitions = Api.listRequest({
  filter: {
    ...documentFilter,
    status: PurchaseRequisition.Status,
    source: PurchaseRequisition.Source,
  },
  range: {},
  sort: ["number"],
});

/** What a list of requests for quotation may be filtered and sorted by. */
export const ListRequests = Api.listRequest({
  filter: { ...documentFilter, status: RequestForQuotation.Status },
  range: {},
  sort: ["number"],
});

/** What a list of orders may be filtered and sorted by. */
export const ListOrders = Api.listRequest({
  filter: { ...documentFilter, supplierId: Party.PartyId, status: PurchaseOrder.Status },
  range: { orderedOn: CalendarDate.CalendarDate },
  sort: ["number", "orderedOn"],
});

const suggestionFilter = {
  companyId: Tenancy.CompanyId,
  source: Suggestion.Source,
  run: Document.Text,
  variantId: Product.VariantId,
  warehouseId: Document.Text,
};

/** What a list of suggestions may be filtered and sorted by. */
export const ListSuggestions = Api.listRequest({
  filter: { ...suggestionFilter, status: Suggestion.Status },
  range: {},
  sort: ["warehouseId"],
});

const partyIds = Schema.optionalKey(Schema.Array(Party.PartyId));

/** A list of requisitions, with every condition a caller can write down. */
export const SearchRequisitions = Schema.Struct({
  ...ListRequisitions.fields,
  holding: Schema.optionalKey(
    Schema.Struct({ requesterIds: Schema.optionalKey(Schema.Array(Schema.String)), partyIds }),
  ),
});
/** A list of requisitions, as asked for. */
export type SearchRequisitions = typeof SearchRequisitions.Type;

/** A list of requests for quotation, with every condition a caller can write down. */
export const SearchRequests = Schema.Struct({
  ...ListRequests.fields,
  holding: Schema.optionalKey(Schema.Struct({ supplierIds: partyIds })),
});
/** A list of requests for quotation, as asked for. */
export type SearchRequests = typeof SearchRequests.Type;

/** A list of orders, with every condition a caller can write down. */
export const SearchOrders = Schema.Struct({
  ...ListOrders.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      requisitionIds: Schema.optionalKey(Schema.Array(Document.PurchaseRequisitionId)),
      salesOrderIds: Schema.optionalKey(Schema.Array(Document.SalesLink.fields.orderId)),
      customerIds: partyIds,
    }),
  ),
});
/** A list of orders, as asked for. */
export type SearchOrders = typeof SearchOrders.Type;

/** A list of suggestions, with every condition a caller can write down. */
export const SearchSuggestions = Schema.Struct({
  ...ListSuggestions.fields,
  holding: Schema.optionalKey(Schema.Struct({ supplierIds: partyIds })),
});
/** A list of suggestions, as asked for. */
export type SearchSuggestions = typeof SearchSuggestions.Type;

/** Which open suggestions to group by supplier and warehouse. */
export const GroupSuggestions = Schema.Struct({
  /** One company's. */
  companyId: Schema.optionalKey(Tenancy.CompanyId),
  /** One warehouse's. */
  warehouseId: Schema.optionalKey(Document.Text),
  /** One supplier's. */
  supplierId: Schema.optionalKey(Party.PartyId),
  /** Which page of them to read. */
  page: Schema.optionalKey(ListSuggestions.fields.page),
});
/** Which open suggestions to group. */
export type GroupSuggestions = typeof GroupSuggestions.Type;

/** Whose goods that are not billed to report, and which page of them. */
export const ReportUnbilled = Schema.Struct({
  ...MatchData.UnbilledQuery.fields,
  /** Which page of them to read. */
  page: Schema.optionalKey(ListOrders.fields.page),
});
/** Whose goods that are not billed to report. */
export type ReportUnbilled = typeof ReportUnbilled.Type;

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

/** Runs a call of the replenishment service as the caller. */
export const withReplenishment = <A, E extends BizError.BizError, R>(
  call: (replenishment: Replenishment.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Replenishment.Replenishment.use(call));

/** Runs a list of requisitions. */
export const findRequisitions = ({ query, page, holding }: SearchRequisitions) =>
  withRequisitions((requisitions) => requisitions.find({ ...query, ...holding }, page));

/** Runs a list of requests for quotation. */
export const findRequests = ({ query, page, holding }: SearchRequests) =>
  withRequests((requests) => requests.find({ ...query, ...holding }, page));

/** Runs a list of orders. */
export const findOrders = ({ query, page, holding }: SearchOrders) =>
  withOrders((orders) => orders.find({ ...query, ...holding }, page));

/** Runs a list of suggestions. */
export const findSuggestions = ({ query, page, holding }: SearchSuggestions) =>
  withReplenishment((replenishment) => replenishment.find({ ...query, ...holding }, page));

/** Groups the open suggestions. */
export const groupSuggestions = ({ page, supplierId, ...eq }: GroupSuggestions) =>
  withReplenishment((replenishment) =>
    replenishment.suggestions(
      { eq, ...(supplierId !== undefined && { supplierIds: [supplierId] }) },
      page,
    ),
  );

/** Reports what was received and is not billed. */
export const reportUnbilled = ({ page, ...query }: ReportUnbilled) =>
  withReceiving((receiving) => receiving.receivedNotBilled(query, page));
