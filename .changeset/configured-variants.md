---
"@thomasfosterau/effect-biz": minor
---

A product can have configured variants. `Products.addConfigured` adds one with what it was configured as in words, `Pricing.quote` adds what its options cost by the host's new `ConfiguredPrices` port, and a quotation's line says what was configured. A bill of materials and a routing can be drafted and put into effect in one step, with `activate` on `create`.
