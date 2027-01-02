---
"@thomasfosterau/effect-biz": minor
---

The services in `./crm` are abstract, and a provider supplies them: `@thomasfosterau/effect-biz-orm` stores the CRM in Postgres, SQLite or Cloudflare D1, and has the subscribers that were in `./crm`. Creating a lead, an activity or an opportunity is authorised on `"*"`.
