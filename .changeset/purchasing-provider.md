---
"@thomasfosterau/effect-biz": minor
---

The services in `./purchasing` are abstract, and a provider supplies them: `@thomasfosterau/effect-biz-orm` stores purchasing in Postgres, SQLite or Cloudflare D1, and has the subscribers and the planning run that were in `./purchasing`.
