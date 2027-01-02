---
"@thomasfosterau/effect-biz": minor
---

`configurator/ConfiguredOrderEvent.MoreToMake` is recorded while a sales order of configured products has its work orders planned, one for each line. A planning run proposes no work order for a variant that was configured for a customer, unless something else is made from it, it is forecast, or a replenishment rule keeps some of it.
