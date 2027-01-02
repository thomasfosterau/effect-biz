# Serving sales over the web (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `QuotationGroup`, `quotationHandlers` | `QuotationRpcs`, `layerQuotations` | `quotations.` | `Quotations` |
| `OrderGroup`, `orderHandlers` | `OrderRpcs`, `layerOrders` | `sales-orders.` | `SalesOrders` |
| `InvoicingGroup`, `invoicingHandlers` | `InvoicingRpcs`, `layerInvoicing` | `sales-invoicing.` | `Invoicing` |
| `ReturnGroup`, `returnHandlers` | `ReturnRpcs`, `layerReturns` | `sales-returns.` | `SalesReturns` |
| `ReportGroup`, `reportHandlers` | `ReportRpcs`, `layerReports` | `sales-reports.` | `SalesReports` |
| `SalesDocumentGroup`, `documentHandlers` | `SalesDocumentRpcs`, `layerDocuments` | `sales-documents.` | `SalesDocuments` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as SalesHttpApi from "@thomasfosterau/effect-biz/sales/HttpApi";

// The host's API, with the parts of sales it uses among its groups.
const HostApi = HttpApi.make("host").add(SalesHttpApi.QuotationGroup).add(SalesHttpApi.OrderGroup);

export const QuotationsLive = HttpApiBuilder.group(HostApi, "quotations", (handlers) =>
  handlers.handleAll(SalesHttpApi.quotationHandlers),
);
export const OrdersLive = HttpApiBuilder.group(HostApi, "sales-orders", (handlers) =>
  handlers.handleAll(SalesHttpApi.orderHandlers),
);

console.log("/quotations/{id}/convert-to-order" in OpenApi.fromApi(HostApi).paths); // true
```

[The CRM's guide](../crm/apis.md) has a complete host, with its caller and its services.

- **Commands** are `POST /quotations/{id}/send`, `POST /sales-orders/{id}/confirm` and so on, with their input in `meta`. One that changes something stored needs `meta.version`.
- **From quotation to order** is `POST /quotations/{id}/convert-to-order`, in the orders' group.
- **The order book** is `GET /order-book-entries`.
- **Invoicing** acts on an order: `GET /sales-orders/{id}/invoiceable`, `POST /sales-orders/{id}/request-invoice`. It is a group of its own, so a host can serve it to finance alone.
- **[What was ordered](reports.md)** is `POST /sales-orders/bookings`, with what to add up in `meta`.
- **Printing** is `POST /quotations/{id}/document` and `POST /sales-orders/{id}/document`.
- **Finding** takes `partyId`, `salesRepId` and `opportunityId` beside `filter`, for quotations and orders. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** But for the printed documents, they show how each price came about (`steps`) and what approval it needs. Make a customer's portal of your own endpoints.
