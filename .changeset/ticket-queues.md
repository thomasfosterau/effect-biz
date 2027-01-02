---
"@thomasfosterau/effect-biz": minor
---

Support tickets have queues. `./service/Queues` keeps a company's teams, which give their tickets out by hand, in turn or to whoever has the fewest; `./service/TicketRouting` keeps the rules that send each new ticket to one, by its category, channel, priority, language or the customer's group; and `Tickets.moveToQueue` moves one by hand. A ticket has a `queueId` and a `language`. Providers of `Tickets` implement `moveToQueue`, and the two new services.
