---
"@thomasfosterau/effect-biz": minor
---

The services in `./sales` are abstract, and a provider supplies them: `@thomasfosterau/effect-biz-orm` stores sales in Postgres, SQLite or Cloudflare D1, and has `SalesSubscriber` and `CustomerOrders`, which were in `./sales`.
