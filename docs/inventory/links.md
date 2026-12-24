# Sales, purchasing and the catalogue

Inventory learns of orders from their events, and tells them what came of them with its own. The host joins them with the subscribers below. Each looks at the document as it is now, so an event that comes late or twice does no harm.

An order that names no warehouse has the company's only one. When the company has several, nothing is set aside or expected until it names one, and a warning says so.

## Sales

From `./inventory/SalesLink`:

| Subscriber | What it does |
| --- | --- |
| `reserveOrders` | Sets stock aside for a confirmed order. A kit needs its components. An order on hold gives up what it had, and asks again when the hold is released. |
| `recordFulfilment` | Says on the order what is set aside and what left. |
| `recordDeliveries` | Says on it what the customer has. |
| `receiveReturns` | Makes a receipt of what a customer sent back: to stock, to scrap, or held for what is to be replaced or repaired. One of goods with lots waits as a draft, for somebody to say which. |

Give the `Shipments` service `SalesLink.layerShippingAddresses`, so that a shipment goes where its order says.

## Purchasing

From `./inventory/PurchasingLink`:

| Subscriber | What it does |
| --- | --- |
| `expectOrders` | Counts what an order that was sent is to bring as incoming, at what it costs. |
| `recordReceipts` | Says on the order what was accepted, held and rejected. |
| `requestPurchases` | Suggests what to buy when a rule with the route `buy` signals. |

Use `requestPurchases`, or a [planning run](../purchasing/replenishment.md#running-it-on-a-schedule) on a schedule with `PurchasingLink.layerNeeds` as its `ReplenishmentNeeds`. Both would suggest the same twice.

## The catalogue

From `./inventory/CatalogueLink`:

- `layerUsage` answers the catalogue's `InventoryUsage`: how many of a [kit](../catalogue/README.md) there are, and whether a product has moved, after which its unit can't change.
- `layerCosts` answers `ProductCosts` with what stock cost, in place of what suppliers charge.

```ts
import * as InventorySubscriber from "@thomasfosterau/effect-biz/inventory/InventorySubscriber";
import * as PurchasingLink from "@thomasfosterau/effect-biz/inventory/PurchasingLink";
import * as SalesLink from "@thomasfosterau/effect-biz/inventory/SalesLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [
  InventorySubscriber.applyDecisions,
  InventorySubscriber.evaluateRules,
  SalesLink.reserveOrders,
  SalesLink.recordFulfilment,
  SalesLink.recordDeliveries,
  SalesLink.receiveReturns,
  PurchasingLink.expectOrders,
  PurchasingLink.recordReceipts,
  PurchasingLink.requestPurchases,
];

console.log(subscribers.length); // 9
```
