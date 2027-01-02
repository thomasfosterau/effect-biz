---
"@thomasfosterau/effect-biz": minor
---

A ticket names the orders, returns, serial numbers and other records that it is about, whichever module holds them: `Tickets.linkRecord` and `unlinkRecord`, `TicketQuery.record` and the events `service.ticket.record-linked` and `.record-unlinked`. What was started from a ticket, such as a return, is linked with the record it was made of. `CustomerTicket.records` has those that the customer may see, which are none until the host gives `./service/TicketRecords` a check. Providers of `Tickets` store the ticket's `records` and answer `linkRecord` and `unlinkRecord`.
