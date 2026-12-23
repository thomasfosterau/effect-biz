---
"@thomasfosterau/effect-biz": minor
---

In-memory stores (`./Memory`) now refuse an insert under an id another tenant's entity has, with `ConcurrencyConflict`, as a SQL table keyed by id does. `Testing.repositoryContract` has a case for it. A test that reuses one fixed id across tenants needs an id for each.
