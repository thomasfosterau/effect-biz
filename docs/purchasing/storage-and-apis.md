# Storing purchasing documents and serving them

The purchasing repositories have a layer over a database, and the services have two web surfaces. Use either without the other.

## Storing them in a database (`./Sql`)

`Sql.layer` provides the four repositories over Postgres, SQLite or Cloudflare D1, in place of each one's `layerMemory`. Create the tables with the SQL module's [migrator](../sql/migrations.md):

```ts
import { Effect, Layer } from "effect";
import * as CatalogueSql from "@thomasfosterau/effect-biz/catalogue/Sql";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as PurchasingSql from "@thomasfosterau/effect-biz/purchasing/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as WorkflowSql from "@thomasfosterau/effect-biz/workflow/Sql";

// What purchasing, the catalogue, the parties and approvals need of the database.
const stores = Layer.mergeAll(
  PurchasingSql.layer,
  WorkflowSql.layer,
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
  WorkflowSql.module,
  PurchasingSql.module,
]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length > 0),
); // true
```

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `purchase_requisitions` | One row for each requisition, with its lines as JSON. |
| `purchase_rfqs` | One row for each request for quotation, with its lines and quotes as JSON. |
| `purchase_orders` | One row for each order, with its lines, amendments, receipts and bills as JSON. |
| `purchase_suggestions` | One row for each suggestion. |

An index makes each number one document's alone within its company, and another each need one suggestion's within a run. Orders keep the names and addresses they were sent with, and so personal data: privacy tooling must include that table.

## Web APIs (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `RequisitionGroup`, `requisitionHandlers` | `RequisitionRpcs`, `layerRequisitions` | `purchase-requisitions.` | `PurchaseRequisitions` |
| `RequestGroup`, `requestHandlers` | `RequestRpcs`, `layerRequests` | `requests-for-quotation.` | `RequestsForQuotation` |
| `OrderGroup`, `orderHandlers` | `OrderRpcs`, `layerOrders` | `purchase-orders.` | `PurchaseOrders` |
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

[The CRM's guide](../crm/storage-and-apis.md#web-apis-httpapi-and-rpc) has a complete host, with its caller and its services.

- **Commands** are `POST /purchase-orders/{id}/send`, `POST /purchase-requisitions/{id}/submit` and so on, with their input in `meta`. Most of those that change something stored need `meta.version`.
- **From requisition to orders** is `POST /purchase-requisitions/{id}/convert-to-orders`, in the orders' group. It answers with several.
- **Receiving** acts on an order: `POST /purchase-orders/{id}/receive`, `/inspect`, `/record-bill`, `/match-data`. It is a group of its own, so a host can serve it to the warehouse and finance alone. The report is `GET /unbilled-purchase-orders`.
- **Finding** takes `partyId`, `supplierId` and the like beside `filter`. RPC's `holding` takes several of each.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **These are for staff.** Make a supplier's portal of your own endpoints.
