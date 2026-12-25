---
"@thomasfosterau/effect-biz": minor
---

Add the inventory module, `@thomasfosterau/effect-biz/inventory` (#68 to #76). It has warehouses with nested locations; a ledger of moves that nothing changes, with levels, availability and stock as of any moment; reservations that share stock out among orders, and backorders; lots and serial numbers with tracing; valuation by first in first out, average or standard cost, with landed costs and revaluation; receipts with inspection, transfers in two steps, adjustments and stocktakes with approval, blind counts and cycle counts; shipments with picking, packing and a `Carriers` port; and replenishment rules. They are abstract services, which a provider supplies: `@thomasfosterau/effect-biz-orm` stores them. `./inventory/HttpApi` and `./inventory/Rpc` serve it.

That provider's `./inventory/SalesLink`, `./inventory/PurchasingLink` and `./inventory/CatalogueLink` join it to the other modules: orders reserve stock and learn what shipped, returns come back in, purchase orders bring stock and learn what arrived, and kits and prices go by what is there. `SalesSubscriber.recordFulfilment` now ignores what is set aside or given up for an order that was cancelled.
