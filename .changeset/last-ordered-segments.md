---
"@thomasfosterau/effect-biz": minor
---

Segments can hold the parties that last ordered so many days ago (`lastOrdered`). `Segments.layer` now needs `party/LastOrders`: give it `layerLastOrders` of effect-biz-orm's `sales/CustomerOrders`, or `LastOrders.layerNone`.
