/**
 * Sales over JSON:API, a group for each service, so that a host serves the
 * parts it uses. {@link InvoicingGroup} is apart from {@link OrderGroup},
 * for finance.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link quotationHandlers} for an example.
 *
 * @module
 */

import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as JsonApi from "../JsonApi.js";
import * as SalesReports from "./SalesReports.js";
import * as Internal from "./internal/api.js";
import * as Invoicing from "./Invoicing.js";
import * as Quotation from "./Quotation.js";
import type * as Quotations from "./Quotations.js";
import type * as SalesDocuments from "./SalesDocuments.js";
import * as SalesOrder from "./SalesOrder.js";
import * as SalesOrders from "./SalesOrders.js";
import * as SalesReturn from "./SalesReturn.js";
import type * as SalesReturns from "./SalesReturns.js";
import * as Groups from "./internal/httpGroups.js";
import * as Requests from "./internal/requests.js";

export {
  InvoicingGroup,
  OrderGroup,
  QuotationGroup,
  ReportGroup,
  ReturnGroup,
  SalesDocumentGroup,
} from "./internal/httpGroups.js";

const quotationOf = (quotation: Quotation.Quotation) => ({
  type: "quotations" as const,
  id: quotation.id,
  attributes: Struct.omit(quotation, ["id", "audit"]),
  meta: JsonApi.metaOf(quotation),
});

const orderOf = (order: SalesOrder.SalesOrder) => ({
  type: "sales-orders" as const,
  id: order.id,
  attributes: Struct.omit(order, ["id", "audit"]),
  meta: JsonApi.metaOf(order),
});

const entryOf = ({ orderId, ...attributes }: SalesOrder.BookEntry) => ({
  type: "order-book-entries" as const,
  id: orderId,
  attributes,
});

const returnOf = (each: SalesReturn.SalesReturn) => ({
  type: "sales-returns" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const quotationDocument = Effect.map((quotation: Quotation.Quotation) =>
  Handlers.data(quotationOf(quotation)),
);
const orderDocument = Effect.map((order: SalesOrder.SalesOrder) => Handlers.data(orderOf(order)));
const returnDocument = Effect.map((each: SalesReturn.SalesReturn) => Handlers.data(returnOf(each)));

/**
 * The handlers of {@link QuotationGroup}, over `Quotations`. The host
 * implements the group in its own API with them, as it does each group here
 * with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as SalesHttpApi from "@thomasfosterau/effect-biz/sales/HttpApi";
 *
 * // The host's API: its other groups, then the parts of sales it uses.
 * const HostApi = HttpApi.make("host")
 *   .add(SalesHttpApi.QuotationGroup)
 *   .add(SalesHttpApi.OrderGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const QuotationsLive = HttpApiBuilder.group(HostApi, "quotations", (handlers) =>
 *   handlers.handleAll(SalesHttpApi.quotationHandlers),
 * );
 * export const OrdersLive = HttpApiBuilder.group(HostApi, "sales-orders", (handlers) =>
 *   handlers.handleAll(SalesHttpApi.orderHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/quotations/{id}/accept"]?.post?.operationId); // "quotations.quotation.accept"
 * ```
 */
export const quotationHandlers: JsonApi.HandlersOf<
  typeof Groups.QuotationGroup,
  Quotations.Quotations | Api.CallerServices
> = {
  "quotation.create": ({ payload }) =>
    Internal.withQuotations((quotations) => quotations.create(payload.data.attributes)).pipe(
      quotationDocument,
    ),
  "quotation.get": ({ params }) =>
    Internal.withQuotations((quotations) => quotations.get(params.id)).pipe(quotationDocument),
  "quotation.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListQuotations, query);
      const page = yield* Internal.findQuotations({ ...request, holding: Requests.aboutOf(query) });

      return JsonApi.collectionOf(
        page,
        quotationOf,
        "/quotations",
        JsonApiQuery.canonicalPairs(Groups.quotationsQuery)(query),
      );
    }),
  "quotation.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withQuotations((quotations) =>
        quotations.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(quotationDocument),
  "quotation.add-line": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(quotationDocument),
  "quotation.update-line": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.updateLine(
        params.id,
        meta.lineId,
        Struct.omit(meta, ["lineId", "version"]),
        meta.version,
      ),
    ).pipe(quotationDocument),
  "quotation.remove-line": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.removeLine(params.id, meta.lineId, meta.version),
    ).pipe(quotationDocument),
  "quotation.reprice": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.reprice(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.send": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.send(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.accept": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.accept(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.decline": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) =>
      quotations.decline(params.id, meta.reason, meta.version),
    ).pipe(quotationDocument),
  "quotation.revise": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.revise(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.archive": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.archive(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.restore": ({ params, payload: { meta } }) =>
    Internal.withQuotations((quotations) => quotations.restore(params.id, meta.version)).pipe(
      quotationDocument,
    ),
  "quotation.expire-due": () =>
    Effect.map(
      Internal.withQuotations(({ expireDue }) => expireDue),
      (expired) => ({ meta: { expired } }),
    ),
};

/** The handlers of {@link OrderGroup}, over `SalesOrders`. */
export const orderHandlers: JsonApi.HandlersOf<
  typeof Groups.OrderGroup,
  SalesOrders.SalesOrders | Api.CallerServices
> = {
  "sales-order.create": ({ payload }) =>
    Internal.withOrders((orders) => orders.create(payload.data.attributes)).pipe(orderDocument),
  "sales-order.create-from-quotation": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.createFromQuotation(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.get": ({ params }) =>
    Internal.withOrders((orders) => orders.get(params.id)).pipe(orderDocument),
  "sales-order.list": ({ query }) =>
    Effect.gen(function* () {
      const { quotationId } = query;
      const request = yield* JsonApi.toListRequest(Requests.ListOrders, query);
      const page = yield* Internal.findOrders({
        ...request,
        holding: {
          ...Requests.aboutOf(query),
          ...(quotationId !== undefined && { quotationIds: [quotationId] }),
        },
      });

      return JsonApi.collectionOf(
        page,
        orderOf,
        "/sales-orders",
        JsonApiQuery.canonicalPairs(Groups.ordersQuery)(query),
      );
    }),
  "sales-order.book": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListOrders, query);
      const page = yield* Internal.findOrderBook({ ...request, holding: Requests.aboutOf(query) });

      return JsonApi.collectionOf(
        page,
        entryOf,
        "/order-book-entries",
        JsonApiQuery.canonicalPairs(Groups.bookQuery)(query),
      );
    }),
  "sales-order.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withOrders((orders) => orders.update(params.id, data.attributes, data.meta.version)),
    ).pipe(orderDocument),
  "sales-order.add-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.addLine(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.update-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.updateLine(
        params.id,
        meta.lineId,
        Struct.omit(meta, ["lineId", "version"]),
        meta.version,
      ),
    ).pipe(orderDocument),
  "sales-order.remove-line": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.removeLine(params.id, meta.lineId, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.reprice": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.reprice(params.id, meta.version)).pipe(orderDocument),
  "sales-order.confirm": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.confirm(params.id, meta.version)).pipe(orderDocument),
  "sales-order.place-hold": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.placeHold(params.id, meta.reason, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.release-hold": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.releaseHold(params.id, meta.holdId, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.amend": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.amend(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.cancel": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.cancel(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
  "sales-order.deliver": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.deliver(params.id, meta.lines, meta.version)).pipe(
      orderDocument,
    ),
  "sales-order.record-fulfilment": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.recordFulfilment(params.id, meta.movements, meta.version),
    ).pipe(orderDocument),
  "sales-order.close": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.close(params.id, meta.version)).pipe(orderDocument),
  "sales-order.reopen": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.reopen(params.id, meta.version)).pipe(orderDocument),
  "sales-order.record-payment": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) =>
      orders.recordPayment(params.id, meta.status, meta.version),
    ).pipe(orderDocument),
  "sales-order.archive": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.archive(params.id, meta.version)).pipe(orderDocument),
  "sales-order.restore": ({ params, payload: { meta } }) =>
    Internal.withOrders((orders) => orders.restore(params.id, meta.version)).pipe(orderDocument),
};

/** The handlers of {@link InvoicingGroup}, over `Invoicing`. */
export const invoicingHandlers: JsonApi.HandlersOf<
  typeof Groups.InvoicingGroup,
  Invoicing.Invoicing | Api.CallerServices
> = {
  "invoicing.invoiceable": ({ params }) =>
    Effect.map(
      Internal.withInvoicing((invoicing) => invoicing.invoiceable(params.id)),
      (charges) => ({ meta: { charges } }),
    ),
  "invoicing.request": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.request(params.id, meta.lines, meta.version),
    ).pipe(orderDocument),
  "invoicing.complete-milestone": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.completeMilestone(params.id, meta.milestoneId, meta.version),
    ).pipe(orderDocument),
  "invoicing.record-invoiced": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.recordInvoiced(params.id, meta.requestId, meta.reference, meta.version),
    ).pipe(orderDocument),
  "invoicing.withdraw": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.withdraw(params.id, meta.requestId, meta.version),
    ).pipe(orderDocument),
  "invoicing.record-credited": ({ params, payload: { meta } }) =>
    Internal.withInvoicing((invoicing) =>
      invoicing.recordCredited(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(orderDocument),
};

/** The handlers of {@link ReturnGroup}, over `SalesReturns`. */
export const returnHandlers: JsonApi.HandlersOf<
  typeof Groups.ReturnGroup,
  SalesReturns.SalesReturns | Api.CallerServices
> = {
  "sales-return.request": ({ payload }) =>
    Internal.withReturns((returns) => returns.request(payload.data.attributes)).pipe(
      returnDocument,
    ),
  "sales-return.get": ({ params }) =>
    Internal.withReturns((returns) => returns.get(params.id)).pipe(returnDocument),
  "sales-return.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Requests.ListReturns, query);
      const page = yield* Internal.withReturns((returns) =>
        returns.find(request.query, request.page),
      );

      return JsonApi.collectionOf(
        page,
        returnOf,
        "/sales-returns",
        JsonApiQuery.canonicalPairs(Groups.returnsQuery)(query),
      );
    }),
  "sales-return.approve": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) => returns.approve(params.id, meta.version)).pipe(
      returnDocument,
    ),
  "sales-return.reject": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) => returns.reject(params.id, meta.reason, meta.version)).pipe(
      returnDocument,
    ),
  "sales-return.receive": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) =>
      returns.receive(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(returnDocument),
  "sales-return.complete": ({ params, payload: { meta } }) =>
    Internal.withReturns((returns) =>
      returns.complete(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(returnDocument),
};

/** The handlers of {@link SalesDocumentGroup}, over `SalesDocuments`. */
export const documentHandlers: JsonApi.HandlersOf<
  typeof Groups.SalesDocumentGroup,
  SalesDocuments.SalesDocuments | Api.CallerServices
> = {
  "quotation.document": ({ params, payload }) =>
    Effect.map(
      Internal.withSalesDocuments((documents) => documents.quotation(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
  "sales-order.document": ({ params, payload }) =>
    Effect.map(
      Internal.withSalesDocuments((documents) => documents.order(params.id, payload.meta)),
      (meta) => ({ meta }),
    ),
};

/** The handlers of {@link ReportGroup}, over `SalesReports`. */
export const reportHandlers: JsonApi.HandlersOf<
  typeof Groups.ReportGroup,
  SalesReports.SalesReports | Api.CallerServices
> = {
  "bookings.query": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReports((reports) => reports.bookings(meta)),
      (answer) => ({ meta: answer }),
    ),
};
