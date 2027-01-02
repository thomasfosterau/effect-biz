# Serving the catalogue over the web (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each part, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `CatalogueGroup`, `catalogueHandlers` | `CatalogueRpcs`, `layerCatalogue` | `catalogue.` | `Units`, `Categories`, `Attributes`, `Products` and `Kits` |
| `SupplierProductGroup`, `supplierProductHandlers` | `SupplierProductRpcs`, `layerSupplierProducts` | `supplier-products.` | `SupplierProducts` |
| `PricingGroup`, `pricingHandlers` | `PricingRpcs`, `layerPricing` | `pricing.` | `PriceLists`, `PriceListItems`, `DiscountRules` and `Pricing` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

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

- **Finding a product.** `GET /products` takes `sku`, `barcode`, `within` (a category and all beneath it) and `searchText`, beside `filter`. `POST /products/search` takes several of each, and options and components too.
- **A quote** is `POST /pricing/quote`, with its lines in `meta`. Its `steps` are for staff: leave them out of what you send a customer.
- **Versions.** A command that changes something stored needs `meta.version`.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **A public shop** should not serve `SupplierProductGroup`: it says what the business pays.
