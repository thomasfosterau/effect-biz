# The catalogue over the web (`./HttpApi`, `./Rpc` and `./Client`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each part, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `CatalogueGroup`, `catalogueHandlers` | `CatalogueRpcs`, `layerCatalogue` | `catalogue.` | `Units`, `Categories`, `Attributes`, `Products` and `Kits` |
| `SupplierProductGroup`, `supplierProductHandlers` | `SupplierProductRpcs`, `layerSupplierProducts` | `supplier-products.` | `SupplierProducts` |
| `PricingGroup`, `pricingHandlers` | `PricingRpcs`, `layerPricing` | `pricing.` | `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing` |

`./HttpApi` and `./Client` need `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as CatalogueHttpApi from "@thomasfosterau/effect-biz/catalogue/HttpApi";

// The host's API, with the parts of the catalogue it uses among its groups.
const HostApi = HttpApi.make("host")
  .add(CatalogueHttpApi.CatalogueGroup)
  .add(CatalogueHttpApi.PricingGroup);

export const CatalogueLive = HttpApiBuilder.group(HostApi, "catalogue", (handlers) =>
  handlers.handleAll(CatalogueHttpApi.catalogueHandlers),
);
export const PricingLive = HttpApiBuilder.group(HostApi, "pricing", (handlers) =>
  handlers.handleAll(CatalogueHttpApi.pricingHandlers),
);

console.log("/pricing/quote" in OpenApi.fromApi(HostApi).paths); // true
```

[The CRM's guide](../crm/apis.md) has a complete host, with its caller and its services.

## Calling it from a browser (`./Client`)

`./Client` has typed clients of both surfaces, which load the catalogue's schemas and none of its services. [Purchasing's guide](../purchasing/apis.md#calling-it-from-a-browser-client) says what they do, and how to call several modules with one client.

```ts
import { Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as CatalogueClient from "@thomasfosterau/effect-biz/catalogue/Client";

const named = Effect.fn("named")(function* (searchText: string) {
  const { catalogue } = yield* CatalogueClient.makeHttp({
    baseUrl: "https://erp.example.com",
    // However the host tells who is calling, and for which company.
    transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken("…")),
  });
  const { data } = yield* catalogue["product.list"]({ query: { searchText } });
  return data.map(({ id, attributes }) => ({ id, name: attributes.name }));
});

export const onSearch = (searchText: string) =>
  Effect.runPromise(named(searchText).pipe(Effect.provide(FetchHttpClient.layer)));
```

`makeRpc` is the same over RPC. Both cover the whole catalogue (`CatalogueApi`, `AllCatalogueRpcs`), and a part that the host doesn't serve fails when it is called.

## What to know

- **Finding a product.** `GET /products` takes `sku`, `barcode`, `within` (a category and all beneath it) and `searchText`, beside `filter`. `POST /products/search` takes several of each, and options and components too.
- **A quote** is `POST /pricing/quote`, with its lines in `meta`. Its `steps` are for staff: leave them out of what you send a customer.
- **Versions.** A command that changes something stored needs `meta.version`.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **A public shop** should not serve `SupplierProductGroup`: it says what the business pays.
