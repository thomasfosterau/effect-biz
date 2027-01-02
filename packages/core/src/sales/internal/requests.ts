/**
 * The requests of the lists and searches, which the HTTP and RPC surfaces share.
 * A browser loads it, so nothing here may need a service.
 *
 * @internal
 */

import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Currency from "../../Currency.js";
import * as NumberSequence from "../../NumberSequence.js";
import * as Party from "../../party/Party.js";
import * as Tenancy from "../../Tenancy.js";
import * as Quotation from "../Quotation.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesReturn from "../SalesReturn.js";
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
