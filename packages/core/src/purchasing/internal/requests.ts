/**
 * The requests of the lists and reports, which the HTTP and RPC surfaces share.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Product from "../../catalogue/Product.js";
import * as Currency from "../../Currency.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as Party from "../../party/Party.js";
import * as Tenancy from "../../Tenancy.js";
import * as Document from "../Document.js";
import * as MatchData from "../MatchData.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseRequisition from "../PurchaseRequisition.js";
import * as PurchaseReturn from "../PurchaseReturn.js";
import * as RequestForQuotation from "../RequestForQuotation.js";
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

/** What a list of returns to suppliers may be filtered and sorted by. */
export const ListReturns = Api.listRequest({
  filter: {
    companyId: Tenancy.CompanyId,
    number: NumberSequence.DocumentNumber,
    orderId: PurchaseOrder.PurchaseOrderId,
    supplierId: Party.PartyId,
    status: PurchaseReturn.Status,
  },
  range: {},
  sort: ["number"],
});
/** A list of returns to suppliers, as asked for. */
export type SearchReturns = typeof ListReturns.Type;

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
