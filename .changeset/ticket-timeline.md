---
"@thomasfosterau/effect-biz": minor
---

A ticket keeps when it was resolved, closed and reopened as `milestones`, which `@thomasfosterau/effect-biz-orm`'s `./service/TicketTimeline` puts on its parties' timelines.

`./service/Tickets` and `./service/CustomerTickets` are abstract services, which a provider supplies: `@thomasfosterau/effect-biz-orm` stores tickets in Postgres, SQLite or Cloudflare D1, and has the resolver and the subscribers that were in `./service`. Opening a ticket is authorised on `Ticket::"*"`.
