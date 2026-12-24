# Storing sales documents and serving them

The sales repositories have a layer over a database, and the services have two web surfaces. Use either without the other.

## Storing them in a database (`./Sql`)

`Sql.layer` provides the three repositories over Postgres, SQLite or Cloudflare D1, in place of each one's `layerMemory`. Create the tables with the SQL module's [migrator](../sql/migrations.md):

```ts
import { Effect, Layer } from "effect";
import * as CatalogueSql from "@thomasfosterau/effect-biz/catalogue/Sql";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as SalesSql from "@thomasfosterau/effect-biz/sales/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";

// What sales, the catalogue and the parties need of the database.
const stores = Layer.mergeAll(
  SalesSql.layer,
  CatalogueSql.layer,
  PartySql.layer,
  SqlOutbox.layer(),
).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
);

const migrate = Migrator.run([
  Foundation.module,
  PartySql.module,
  CatalogueSql.module,
  SalesSql.module,
]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length > 0),
); // true
```

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `sales_quotations` | One row for each quotation, with its lines and earlier revisions as JSON. |
| `sales_orders` | One row for each order, with its lines, holds, amendments, milestones, invoice requests and credits as JSON. |
| `sales_returns` | One row for each return, with its lines as JSON. |

An index makes each number one document's alone within its company. Quotations and orders keep the names and addresses they were raised with, and so personal data: privacy tooling must include both tables.

## Web APIs (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `QuotationGroup`, `quotationHandlers` | `QuotationRpcs`, `layerQuotations` | `quotations.` | `Quotations` |
| `OrderGroup`, `orderHandlers` | `OrderRpcs`, `layerOrders` | `sales-orders.` | `SalesOrders` |
| `InvoicingGroup`, `invoicingHandlers` | `InvoicingRpcs`, `layerInvoicing` | `sales-invoicing.` | `Invoicing` |
| `ReturnGroup`, `returnHandlers` | `ReturnRpcs`, `layerReturns` | `sales-returns.` | `SalesReturns` |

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

[The CRM's guide](../crm/storage-and-apis.md#web-apis-httpapi-and-rpc) has a complete host, with its caller and its services.

- **Commands** are `POST /quotations/{id}/send`, `POST /sales-orders/{id}/confirm` and so on, with their input in `meta`. One that changes something stored needs `meta.version`.
- **From quotation to order** is `POST /quotations/{id}/convert-to-order`, in the orders' group.
- **The order book** is `GET /order-book-entries`.
- **Invoicing** acts on an order: `GET /sales-orders/{id}/invoiceable`, `POST /sales-orders/{id}/request-invoice`. It is a group of its own, so a host can serve it to finance alone.
- **Finding** takes `partyId`, `salesRepId` and `opportunityId` beside `filter`, for quotations and orders. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** They show how each price came about (`steps`) and what approval it needs. Make a customer's portal of your own endpoints.
