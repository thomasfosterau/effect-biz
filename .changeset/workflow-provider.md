---
"@thomasfosterau/effect-biz": minor
---

The approvals in `./workflow` are abstract, and a provider supplies them: `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. The durable `Engine` and `ApprovalWorkflow`, which were in `./workflow`, are in that package too. The table module `approvals` is now `workflow`.
