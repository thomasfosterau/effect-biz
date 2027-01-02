# Serving purchasing over the web (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `RequisitionGroup`, `requisitionHandlers` | `RequisitionRpcs`, `layerRequisitions` | `purchase-requisitions.` | `PurchaseRequisitions` |
| `RequestGroup`, `requestHandlers` | `RequestRpcs`, `layerRequests` | `requests-for-quotation.` | `RequestsForQuotation` |
| `OrderGroup`, `orderHandlers` | `OrderRpcs`, `layerOrders` | `purchase-orders.` | `PurchaseOrders` |
| `OrderDocumentGroup`, `orderDocumentHandlers` | `OrderDocumentRpcs`, `layerOrderDocuments` | `purchase-order-documents.` | `PurchaseOrderDocuments` |
| `ReceivingGroup`, `receivingHandlers` | `ReceivingRpcs`, `layerReceiving` | `purchase-receiving.` | `Receiving` |
| `SuggestionGroup`, `suggestionHandlers` | `SuggestionRpcs`, `layerSuggestions` | `purchase-suggestions.` | `Replenishment` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as PurchasingHttpApi from "@thomasfosterau/effect-biz/purchasing/HttpApi";

// The host's API, with the parts of purchasing it uses among its groups.
const HostApi = HttpApi.make("host")
  .add(PurchasingHttpApi.OrderGroup)
  .add(PurchasingHttpApi.ReceivingGroup);

export const OrdersLive = HttpApiBuilder.group(HostApi, "purchase-orders", (handlers) =>
  handlers.handleAll(PurchasingHttpApi.orderHandlers),
);
export const ReceivingLive = HttpApiBuilder.group(HostApi, "purchase-receiving", (handlers) =>
  handlers.handleAll(PurchasingHttpApi.receivingHandlers),
);

console.log("/purchase-orders/{id}/receive" in OpenApi.fromApi(HostApi).paths); // true
```

[The CRM's guide](../crm/apis.md) has a complete host, with its caller and its services.

- **Commands** are `POST /purchase-orders/{id}/send`, `POST /purchase-requisitions/{id}/submit` and so on, with their input in `meta`. Most of those that change something stored need `meta.version`.
- **From requisition to orders** is `POST /purchase-requisitions/{id}/convert-to-orders`, in the orders' group. It answers with several.
- **Printing** is `POST /purchase-orders/{id}/document`, with a `locale` in `meta` if it is not to be the company's. It answers with the data that a template lays out.
- **Receiving** acts on an order: `POST /purchase-orders/{id}/receive`, `/inspect`, `/record-bill`, `/match-data`. It is a group of its own, so a host can serve it to the warehouse and finance alone. The report is `GET /unbilled-purchase-orders`.
- **Finding** takes `partyId`, `supplierId` and the like beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** Make a supplier's portal of your own endpoints.
