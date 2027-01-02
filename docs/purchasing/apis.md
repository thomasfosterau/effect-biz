# Purchasing over the web (`./HttpApi`, `./Rpc` and `./Client`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `RequisitionGroup`, `requisitionHandlers` | `RequisitionRpcs`, `layerRequisitions` | `purchase-requisitions.` | `PurchaseRequisitions` |
| `RequestGroup`, `requestHandlers` | `RequestRpcs`, `layerRequests` | `requests-for-quotation.` | `RequestsForQuotation` |
| `OrderGroup`, `orderHandlers` | `OrderRpcs`, `layerOrders` | `purchase-orders.` | `PurchaseOrders` |
| `OrderDocumentGroup`, `orderDocumentHandlers` | `OrderDocumentRpcs`, `layerOrderDocuments` | `purchase-order-documents.` | `PurchaseOrderDocuments` |
| `ReceivingGroup`, `receivingHandlers` | `ReceivingRpcs`, `layerReceiving` | `purchase-receiving.` | `Receiving` |
| `ReturnGroup`, `returnHandlers` | `ReturnRpcs`, `layerReturns` | `purchase-returns.` | `PurchaseReturns` |
| `SuggestionGroup`, `suggestionHandlers` | `SuggestionRpcs`, `layerSuggestions` | `purchase-suggestions.` | `Replenishment` |

`./HttpApi` and `./Client` need `@thomasfosterau/effect-jsonapi`, an optional peer.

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

## Calling it from a browser (`./Client`)

`./Client` has typed clients of both surfaces, which load purchasing's schemas and none of its services. They send what the schemas encode, decode what comes back, and fail with the `BizError` that the service raised.

```ts
import { Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchasingClient from "@thomasfosterau/effect-biz/purchasing/Client";

const send = Effect.fn("send")(function* (id: PurchaseOrder.PurchaseOrderId, version: number) {
  const client = yield* PurchasingClient.makeHttp({
    baseUrl: "https://erp.example.com",
    // However the host tells who is calling, and for which company.
    transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken("…")),
  });
  return yield* client["purchase-orders"]
    ["purchase-order.send"]({
      params: { id },
      payload: { meta: { version } },
    })
    .pipe(
      Effect.asSome,
      // Somebody else changed it: read it again, and show that.
      Effect.catchTag("ConcurrencyConflict", () => Effect.succeedNone),
    );
});

export const onSend = (id: PurchaseOrder.PurchaseOrderId, version: number) =>
  Effect.runPromise(send(id, version).pipe(Effect.provide(FetchHttpClient.layer)));
```

`PurchasingClient.makeRpc` is the same over RPC, on the host's protocol. Both cover all of purchasing, and a part that the host doesn't serve fails when it is called. An application that calls several modules can add their groups to one API of its own, from each module's `./Client`:

```ts
import * as Client from "@thomasfosterau/effect-jsonapi/Client";
import { HttpApi } from "effect/http-api";
import * as PurchasingClient from "@thomasfosterau/effect-biz/purchasing/Client";

const Erp = HttpApi.make("erp")
  .add(PurchasingClient.OrderGroup)
  .add(PurchasingClient.ReceivingGroup);

export const makeClient = Client.make(Erp, { baseUrl: "https://erp.example.com" });
```

## What to know

- **Commands** are `POST /purchase-orders/{id}/send`, `POST /purchase-requisitions/{id}/submit` and so on, with their input in `meta`. Most of those that change something stored need `meta.version`.
- **From requisition to orders** is `POST /purchase-requisitions/{id}/convert-to-orders`, in the orders' group. It answers with several.
- **Printing** is `POST /purchase-orders/{id}/document`, with a `locale` in `meta` if it is not to be the company's. It answers with the data that a template lays out.
- **Receiving** acts on an order: `POST /purchase-orders/{id}/receive`, `/inspect`, `/record-bill`, `/match-data`. It is a group of its own, so a host can serve it to the warehouse and finance alone. The report is `GET /unbilled-purchase-orders`.
- **Returns** are made at `POST /purchase-returns`, changed while they are drafts, and then `POST /purchase-returns/{id}/send` or `/cancel`.
- **Finding** takes `partyId`, `supplierId` and the like beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** Make a supplier's portal of your own endpoints.
