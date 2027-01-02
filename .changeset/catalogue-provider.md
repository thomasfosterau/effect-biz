---
"@thomasfosterau/effect-biz": minor
---

The services in `./catalogue` are abstract, and a provider supplies them: `@thomasfosterau/effect-biz-orm` stores the catalogue in Postgres, SQLite or Cloudflare D1, and has `AudienceSubscriber` and `SupplierProductSubscriber`, which were in `./catalogue`. Its `SupplierCosts.layer` takes the place of `ProductCosts.layerSuppliers`.
